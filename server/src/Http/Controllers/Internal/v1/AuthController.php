<?php

namespace Fleetbase\CustomerPortal\Http\Controllers\Internal\v1;

use Fleetbase\Http\Controllers\Controller;
use Fleetbase\Http\Requests\LoginRequest;
use Fleetbase\Models\Company;
use Fleetbase\Models\Setting;
use Fleetbase\Models\User;
use Fleetbase\Models\VerificationCode;
use Fleetbase\Notifications\UserForgotPassword;
use Fleetbase\Support\Auth;
use Fleetbase\Support\TwoFactorAuth;
use Fleetbase\Support\Utils;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Laravel\Sanctum\PersonalAccessToken;

class AuthController extends Controller
{
    /**
     * Authenticates customer portal users only.
     */
    public function login(LoginRequest $request)
    {
        $identity  = $request->input('identity');
        $password  = $request->input('password');
        $authToken = $request->input('authToken');

        if ($authToken) {
            $personalAccessToken = PersonalAccessToken::findToken($authToken);

            if ($personalAccessToken) {
                $personalAccessToken->loadMissing('tokenable');
                $tokenOwner = $personalAccessToken->tokenable;

                if (
                    $tokenOwner instanceof User
                    && ($tokenOwner->email === $identity || $tokenOwner->phone === $identity)
                ) {
                    if ($tokenOwner->type !== 'customer') {
                        return response()->error('Console users must sign in through the Fleetbase console.', 403, ['code' => 'console_login_not_allowed']);
                    }

                    return response()->json([
                        'token' => $authToken,
                        'type'  => $tokenOwner->getType(),
                    ]);
                }
            }
        }

        $user = User::where(function ($query) use ($identity) {
            $query->where('email', $identity)->orWhere('phone', $identity);
        })->first();

        if ($user && $user->type !== 'customer') {
            return response()->error('Console users must sign in through the Fleetbase console.', 403, ['code' => 'console_login_not_allowed']);
        }

        if (!$user) {
            return response()->error('These credentials do not match our records.', 401, ['code' => 'invalid_credentials']);
        }

        if (empty($user->password)) {
            return response()->error('Password reset required to continue.', 400, ['code' => 'reset_password']);
        }

        if (Auth::isInvalidPassword($password, $user->password)) {
            return response()->error('These credentials do not match our records.', 401, ['code' => 'invalid_credentials']);
        }

        if (TwoFactorAuth::isEnabled($user)) {
            $twoFaSession = TwoFactorAuth::start($user);

            return response()->json([
                'twoFaSession' => $twoFaSession,
                'isEnabled'    => true,
            ]);
        }

        if ($user->isNotVerified() && $user->isNotAdmin()) {
            return response()->error('User is not verified.', 400, ['code' => 'not_verified']);
        }

        $user->updateLastLogin();
        $token = $user->createToken($user->uuid);

        return response()->json(['token' => $token->plainTextToken, 'type' => $user->getType()]);
    }

    /**
     * The courier's name and logo for the sign-in screens, found by the portal's address
     * (`/customer-access/{slug}`). Public: it shows only what the portal shows anyway.
     */
    public function brand(Request $request)
    {
        $slug = trim((string) $request->input('company'));
        if ($slug === '' || strlen($slug) > 120) {
            return response()->json(['brand' => null]);
        }

        $company = $this->companyFromAccessSlug($slug);
        if (!$company) {
            return response()->json(['brand' => null]);
        }

        return response()->json([
            'brand' => [
                'slug'     => $slug,
                'name'     => $company->name,
                'logo_url' => $company->logo_uuid ? $company->logo_url : null,
            ],
        ]);
    }

    /**
     * Sets a new password with the code from the reset email, for someone who has the code but
     * not the link (opened the email on another device, or the link broke).
     */
    /**
     * Emails a customer a link and code to choose a new password. The link opens the
     * portal's own reset page, not the console's. It answers the same whether or not the
     * address belongs to anyone, and sends nothing to console users.
     */
    public function forgotPassword(Request $request)
    {
        $email    = strtolower(trim((string) $request->input('email')));
        $response = ['status' => 'ok'];
        if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
            return response()->json($response);
        }

        $user = User::where('email', $email)->whereNull('deleted_at')->first();
        if (!$user || $user->type !== 'customer') {
            return response()->json($response);
        }

        // One email per address and per caller every 5 minutes, as the console's own reset does.
        $emailKey = 'customer-portal:password-reset:email:' . sha1($email);
        $ipKey    = 'customer-portal:password-reset:ip:' . sha1((string) $request->ip());
        if (!Cache::add($emailKey, true, 300) || !Cache::add($ipKey, true, 300)) {
            return response()->json($response);
        }

        VerificationCode::where('subject_uuid', $user->uuid)
            ->where('for', 'password_reset')
            ->where('status', 'active')
            ->delete();

        $verificationCode = VerificationCode::issue($user, 'password_reset', [
            'expireAfter' => Carbon::now()->addMinutes(15),
            'meta'        => ['email' => $email],
        ]);

        $code = (string) ($verificationCode->plainCode ?? $verificationCode->code);
        $url  = Utils::consoleUrl('customer-portal/auth/reset-password/' . $verificationCode->uuid, ['code' => $code]);
        $user->notify(new UserForgotPassword($verificationCode, $url));

        return response()->json($response);
    }

    public function resetPasswordWithCode(Request $request)
    {
        $request->validate([
            'email'    => 'required|email',
            'code'     => 'required|string',
            'password' => 'required|string|min:8',
        ]);

        $email = strtolower(trim((string) $request->input('email')));
        $user  = User::whereRaw('LOWER(email) = ?', [$email])->whereNull('deleted_at')->first();

        if (!$user || $user->type !== 'customer') {
            return response()->error('That code is not right.', 422, ['code' => 'wrong_code']);
        }

        $verificationCode = VerificationCode::attempt(
            VerificationCode::where(['subject_uuid' => $user->uuid, 'for' => 'password_reset', 'status' => 'active'])
                ->where(fn ($query) => $query->whereNull('expires_at')->orWhere('expires_at', '>', now()))
                ->latest(),
            (string) $request->input('code'),
            3,
            $outcome
        );

        if (!$verificationCode) {
            $locked = in_array($outcome, [VerificationCode::CHECK_LOCKED, VerificationCode::CHECK_EXPIRED], true);

            return response()->error($locked ? 'That code has expired. Send a new one.' : 'That code is not right.', 422, ['code' => $locked ? 'expired' : 'wrong_code']);
        }

        $user->changePassword($request->input('password'));
        $verificationCode->delete();

        return response()->json(['status' => 'ok']);
    }

    protected function companyFromAccessSlug(string $slug): ?Company
    {
        $settings = Setting::where('key', 'LIKE', 'company.%.customer-portal-config')->get();
        foreach ($settings as $setting) {
            $value = is_string($setting->value) ? json_decode($setting->value, true) : $setting->value;
            if (data_get($value, 'accessUrlSlug') === $slug && preg_match('/^company\.([^.]+)\.customer-portal-config$/', $setting->key, $match)) {
                return Company::where('uuid', $match[1])->first();
            }
        }

        // A portal never given its own address uses the organization's slug.
        return Company::where('slug', $slug)->first();
    }
}
