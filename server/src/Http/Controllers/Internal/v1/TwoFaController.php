<?php

namespace Fleetbase\CustomerPortal\Http\Controllers\Internal\v1;

use Fleetbase\Http\Controllers\Controller;
use Fleetbase\Http\Requests\TwoFaValidationRequest;
use Fleetbase\Models\User;
use Fleetbase\Models\VerificationCode;
use Fleetbase\Support\TwoFactorAuth;
use Illuminate\Support\Carbon;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;

class TwoFaController extends Controller
{
    /**
     * Retained for older portals, which call this before submitting the password.
     *
     * It used to start a 2FA session from the identity alone, which let the emailed/SMS
     * code stand in for the password and revealed which accounts exist and have 2FA
     * enabled. A 2FA session is now only started by `auth/login` once the password checks
     * out, so this always reports 2FA as off and older portals continue to the password login.
     */
    public function checkTwoFactor(Request $request)
    {
        return response()->json([
            'twoFaSession'   => null,
            'isTwoFaEnabled' => false,
        ]);
    }

    /**
     * Validate a customer two-factor authentication session.
     */
    public function validateSession(TwoFaValidationRequest $request)
    {
        $token       = $request->input('token');
        $identity    = $request->input('identity');
        $clientToken = $request->input('clientToken');

        $user = $this->resolveCustomerByIdentity($identity);

        try {
            $validClientToken = TwoFactorAuth::getClientSessionTokenFromTwoFaSession($token, $identity, $clientToken);

            return response()->json([
                'clientToken' => $validClientToken,
                'method'      => $this->challengeMethod($identity, $validClientToken),
                'channels'    => $this->channels($user),
                'expired'     => false,
            ]);
        } catch (\Exception $e) {
            $errorMessage = $e->getMessage();

            if (Str::contains($errorMessage, ['2FA Verification', 'expired'])) {
                return response()->json([
                    'expired' => true,
                ]);
            }

            return response()->error($errorMessage);
        }
    }

    /**
     * Verify a customer two-factor authentication code.
     */
    public function verifyCode(Request $request)
    {
        $code        = $request->input('code');
        $token       = $request->input('token');
        $clientToken = $request->input('clientToken');

        try {
            $authToken           = TwoFactorAuth::verifyCode($code, $token, $clientToken);
            $personalAccessToken = PersonalAccessToken::findToken($authToken);
            $tokenOwner          = $personalAccessToken?->tokenable;

            if (!$tokenOwner instanceof User || $tokenOwner->type !== 'customer') {
                $personalAccessToken?->delete();

                if ($tokenOwner instanceof User) {
                    return response()->error('Console users must sign in through the Fleetbase console.', 403, ['code' => 'console_login_not_allowed']);
                }

                return response()->error('These credentials do not match our records.', 401, ['code' => 'invalid_credentials']);
            }

            return response()->json([
                'authToken' => $authToken,
            ]);
        } catch (\Exception $e) {
            return response()->error($e->getMessage());
        }
    }

    /**
     * Resend a customer two-factor authentication verification code.
     */
    public function resendCode(Request $request)
    {
        $identity = $request->input('identity');
        $token    = $request->input('token');

        $user   = $this->resolveCustomerByIdentity($identity);
        $method = $request->input('method');

        try {
            // A chosen channel (email or text) sends the code there, whatever the account's default.
            if (in_array($method, ['email', 'sms'], true)) {
                if (!TwoFactorAuth::validateSessionToken((string) $token, $identity)) {
                    throw new \Exception('2FA session is invalid.');
                }

                $verificationCode = $this->sendCodeBy($user, $method);
                $clientToken      = TwoFactorAuth::createClientSessionToken($verificationCode);

                return response()->json([
                    'clientToken' => $clientToken,
                    'method'      => $method,
                    'channels'    => $this->channels($user),
                ]);
            }

            $clientToken = TwoFactorAuth::resendCode($identity, $token);

            return response()->json([
                'clientToken' => $clientToken,
                'method'      => $this->challengeMethod($identity, $clientToken),
                'channels'    => $this->channels($user),
            ]);
        } catch (\Exception $e) {
            return response()->error($e->getMessage());
        }
    }

    /**
     * Invalidate a customer two-factor authentication session.
     */
    public function invalidateSession(Request $request)
    {
        $identity = $request->input('identity');
        $token    = $request->input('token');

        $this->resolveCustomerByIdentity($identity);

        try {
            $ok = TwoFactorAuth::forgetTwoFaSession($token, $identity);

            return response()->json([
                'ok' => $ok,
            ]);
        } catch (\Exception $e) {
            return response()->json(['ok' => false]);
        }
    }

    /**
     * How the code of a client token reaches the customer, so the page can say where to look.
     * Null on a core-api from before authenticator apps, where every code is sent.
     */
    /**
     * Where a code can go, masked: the screen offers the other one as "Get the code another way".
     */
    protected function channels(User $user): array
    {
        $channels = [];
        if ($user->email) {
            [$local, $domain] = array_pad(explode('@', $user->email, 2), 2, '');
            $channels[]       = ['method' => 'email', 'to' => mb_substr($local, 0, 1) . '•••@' . $domain];
        }
        if ($user->phone) {
            $channels[] = ['method' => 'sms', 'to' => '•••• ' . substr(preg_replace('/\D/', '', $user->phone), -4)];
        }
        if (TwoFactorAuth::usesAuthenticatorApp($user)) {
            $channels[] = ['method' => 'authenticator_app', 'to' => null];
        }

        return $channels;
    }

    protected function sendCodeBy(User $user, string $method): VerificationCode
    {
        $expiresAfter    = Carbon::now()->addSeconds(61);
        $messageCallback = fn ($verificationCode) => $verificationCode->code . ' is your ' . config('app.name') . ' 2FA Code';

        if ($method === 'sms') {
            if (!$user->phone) {
                throw new \Exception('No phone number to send 2FA code to.');
            }

            return VerificationCode::generateSmsVerificationFor($user, '2fa', ['messageCallback' => $messageCallback, 'expiresAfter' => $expiresAfter]);
        }

        if (!$user->email) {
            throw new \Exception('No email to send 2FA code to.');
        }

        return VerificationCode::generateEmailVerificationFor($user, '2fa', [
            'subject'      => $messageCallback,
            'content'      => fn ($verificationCode) => 'Your two-factor authentication code is: ' . $verificationCode->code,
            'expiresAfter' => $expiresAfter,
        ]);
    }

    protected function challengeMethod(string $identity, string $clientToken): ?string
    {
        return method_exists(TwoFactorAuth::class, 'getChallengeMethod') ? TwoFactorAuth::getChallengeMethod($identity, $clientToken) : null;
    }

    protected function resolveCustomerByIdentity(?string $identity): User
    {
        if (!$identity) {
            abort(401, 'These credentials do not match our records.');
        }

        $user = User::where(function ($query) use ($identity) {
            $query->where('email', $identity)->orWhere('phone', $identity);
        })->first();

        if (!$user || $user->type !== 'customer') {
            if ($user) {
                throw new HttpResponseException(response()->error('Console users must sign in through the Fleetbase console.', 403, ['code' => 'console_login_not_allowed']));
            }

            abort(401, 'These credentials do not match our records.');
        }

        return $user;
    }
}
