<?php

namespace Fleetbase\CustomerPortal\Http\Controllers\Internal\v1;

use Fleetbase\CustomerPortal\Notifications\MemberAdded;
use Fleetbase\CustomerPortal\Services\PortalAccountResolver;
use Fleetbase\FleetOps\Http\Resources\v1\Contact as ContactResource;
use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Vendor;
use Fleetbase\FleetOps\Models\VendorPersonnel;
use Fleetbase\Http\Controllers\Controller;
use Fleetbase\Models\User;
use Fleetbase\Models\VerificationCode;
use Fleetbase\Support\Utils;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

class AccountPersonnelController extends Controller
{
    public function __construct(protected PortalAccountResolver $accountResolver)
    {
    }

    /**
     * The company's people. Everyone in the company sees them; only its admins may change them.
     */
    public function index()
    {
        $vendor = $this->resolveVendorAccount();
        $me     = $this->membership($vendor);

        $personnels = VendorPersonnel::where('vendor_uuid', $vendor->uuid)
            ->with('contact')
            ->latest()
            ->get()
            ->map(fn (VendorPersonnel $personnel) => $this->personnelPayload($personnel, $vendor));

        return response()->json([
            'personnels' => $personnels->values(),
            'can_manage' => $this->isAdmin($vendor, $me),
            'me'         => $me?->contact_uuid,
        ]);
    }

    /**
     * Adds a person. When the email already belongs to someone (a customer of this organization or
     * anyone with a login), the answer is 409 until the admin confirms with `confirm`, and then the
     * existing person is added rather than a copy.
     */
    public function store(Request $request)
    {
        $vendor = $this->resolveVendorAccount();
        $this->requireAdmin($vendor);

        $request->validate([
            'name'    => 'required|string|max:255',
            'email'   => 'required|email|max:255',
            'phone'   => 'nullable|string',
            'role'    => 'nullable|in:admin,member',
            'confirm' => 'nullable|boolean',
        ]);

        $email = strtolower(trim((string) $request->input('email')));

        $exists = VendorPersonnel::where('vendor_uuid', $vendor->uuid)
            ->whereHas('contact', fn ($query) => $query->whereRaw('LOWER(email) = ?', [$email]))
            ->exists();

        if ($exists) {
            return response()->error('This person is already a member of this company account.', 422);
        }

        $existingContact = Contact::where(['company_uuid' => session('company'), 'type' => 'customer'])->whereRaw('LOWER(email) = ?', [$email])->first();
        $existingUser    = User::whereRaw('LOWER(email) = ?', [$email])->whereNull('deleted_at')->first();

        if ($existingUser && $existingUser->type !== 'customer') {
            return response()->error('This email belongs to the courier\'s own team. Use another email.', 422);
        }

        if (($existingContact || $existingUser) && !$request->boolean('confirm')) {
            // The name is only one this organization already knows; a login elsewhere stays private.
            return response()->json([
                'needs_confirmation' => true,
                'name'               => $existingContact?->name ?: $request->input('name'),
                'errors'             => ['This person already has an account.'],
            ], 409);
        }

        $contact = $existingContact ?: $this->createContact($request);

        $personnel = VendorPersonnel::updateOrCreate(
            ['vendor_uuid' => $vendor->uuid, 'contact_uuid' => $contact->uuid],
            [
                'role'            => $request->input('role', 'member'),
                'status'          => 'active',
                'invited_by_uuid' => session('user'),
            ]
        );

        if ($request->boolean('create_login', true)) {
            if (!$contact->user_uuid) {
                $contact->createUser();
                $contact->save();
            }
            $contact->refresh();
            $this->sendWelcome($vendor, $contact, empty($contact->getUser()?->password));
        }

        return response()->json([
            'personnel' => $this->personnelPayload($personnel->load('contact'), $vendor),
        ]);
    }

    /**
     * Changes a person's role. The company always keeps one admin.
     */
    public function update(Request $request, string $contactId)
    {
        $vendor = $this->resolveVendorAccount();
        $this->requireAdmin($vendor);

        $request->validate(['role' => 'required|in:admin,member']);

        $personnel = $this->findPersonnel($vendor, $contactId);
        $role      = $request->input('role');

        if ($role === 'member' && $this->isLastAdmin($vendor, $personnel)) {
            return response()->error('A company account needs at least one admin. Make someone else an admin first.', 422);
        }

        $personnel->update(['role' => $role]);

        return response()->json([
            'personnel' => $this->personnelPayload($personnel->load('contact'), $vendor),
        ]);
    }

    /**
     * Emails the person a link again: a new password link if they never set one, else a sign-in link.
     */
    public function resend(string $contactId)
    {
        $vendor = $this->resolveVendorAccount();
        $this->requireAdmin($vendor);

        $personnel = $this->findPersonnel($vendor, $contactId);
        $contact   = $personnel->contact;

        if (!$contact?->email) {
            return response()->error('This person has no email address.', 422);
        }

        if (!$contact->user_uuid) {
            $contact->createUser();
            $contact->save();
            $contact->refresh();
        }

        $user = $contact->getUser();
        $this->sendWelcome($vendor, $contact, empty($user?->password));

        return response()->json(['status' => 'ok']);
    }

    public function destroy(string $contactId)
    {
        $vendor = $this->resolveVendorAccount();
        $this->requireAdmin($vendor);

        $personnel = $this->findPersonnel($vendor, $contactId);

        if ($this->isLastAdmin($vendor, $personnel)) {
            return response()->error('A company account needs at least one admin. Make someone else an admin first.', 422);
        }

        $personnel->delete();

        return response()->json(['status' => 'ok']);
    }

    /**
     * The signed-in person's place in the company.
     */
    protected function membership(Vendor $vendor): ?VendorPersonnel
    {
        return VendorPersonnel::where(['vendor_uuid' => $vendor->uuid, 'status' => 'active'])
            ->whereHas('contact', fn ($query) => $query->where(['company_uuid' => session('company'), 'user_uuid' => session('user')]))
            ->first();
    }

    /**
     * Admins are the people with the admin role. A company from before roles were used, with no
     * admin at all, treats its longest-standing person as the admin.
     */
    protected function isAdmin(Vendor $vendor, ?VendorPersonnel $personnel): bool
    {
        if (!$personnel) {
            return false;
        }

        if ($personnel->role === 'admin') {
            return true;
        }

        return $this->adminsOf($vendor)->isEmpty() && $this->oldestOf($vendor)?->uuid === $personnel->uuid;
    }

    protected function requireAdmin(Vendor $vendor): void
    {
        abort_unless($this->isAdmin($vendor, $this->membership($vendor)), 403, 'Only the company account\'s admins can change its members.');
    }

    protected function adminsOf(Vendor $vendor)
    {
        return VendorPersonnel::where(['vendor_uuid' => $vendor->uuid, 'role' => 'admin', 'status' => 'active'])->get();
    }

    protected function oldestOf(Vendor $vendor): ?VendorPersonnel
    {
        return VendorPersonnel::where(['vendor_uuid' => $vendor->uuid, 'status' => 'active'])->oldest()->first();
    }

    /**
     * Whether taking this person's admin role away would leave the company without one.
     */
    protected function isLastAdmin(Vendor $vendor, VendorPersonnel $personnel): bool
    {
        $admins = $this->adminsOf($vendor);
        if ($admins->isEmpty()) {
            return $this->oldestOf($vendor)?->uuid === $personnel->uuid;
        }

        return $personnel->role === 'admin' && $admins->count() === 1;
    }

    protected function findPersonnel(Vendor $vendor, string $contactId): VendorPersonnel
    {
        $contact = Contact::where('company_uuid', session('company'))
            ->where(fn ($query) => $query->where('public_id', $contactId)->orWhere('uuid', $contactId))
            ->firstOrFail();

        return VendorPersonnel::where(['vendor_uuid' => $vendor->uuid, 'contact_uuid' => $contact->uuid])->with('contact')->firstOrFail();
    }

    /**
     * Emails the person that they were added. Someone without a password gets a link to set one;
     * someone with a login gets a link to sign in.
     */
    protected function sendWelcome(Vendor $vendor, Contact $contact, bool $needsPassword): void
    {
        $user = $contact->getUser();
        if (!$user || !$user->email) {
            return;
        }

        $url = Utils::consoleUrl('customer-portal/auth/login');
        if ($needsPassword) {
            VerificationCode::where(['subject_uuid' => $user->uuid, 'for' => 'password_reset', 'status' => 'active'])->delete();
            $verificationCode = VerificationCode::issue($user, 'password_reset', [
                'expireAfter' => Carbon::now()->addDays(7),
                'meta'        => ['email' => $user->email, 'reason' => 'member_added'],
            ]);
            $url = Utils::consoleUrl('customer-portal/auth/reset-password/' . $verificationCode->uuid, ['code' => $verificationCode->plainCode]);
        }

        $inviter = Contact::where(['company_uuid' => session('company'), 'user_uuid' => session('user')])->value('name');

        try {
            $user->notify(new MemberAdded($vendor->name, $inviter, $url, $needsPassword));
        } catch (\Throwable $e) {
            report($e);
        }
    }

    protected function resolveVendorAccount(?array $context = null): Vendor
    {
        $context ??= $this->accountResolver->resolve();

        abort_if($context['account_type'] !== 'vendor' || !$context['account'] instanceof Vendor, 403, 'A company customer account is required to manage personnel.');

        return $context['account'];
    }

    /**
     * A new contact for the member. Customers never see or pick the organization's other
     * contacts: those are other customers.
     */
    protected function createContact(Request $request): Contact
    {
        return Contact::create([
            'company_uuid' => session('company'),
            'name'         => $request->input('name'),
            'email'        => $request->input('email'),
            'phone'        => $request->input('phone'),
            'type'         => 'customer',
        ]);
    }

    protected function personnelPayload(VendorPersonnel $personnel, ?Vendor $vendor = null): array
    {
        $contact = $personnel->contact;
        $isAdmin = $personnel->role === 'admin' || ($vendor && $this->adminsOf($vendor)->isEmpty() && $this->oldestOf($vendor)?->uuid === $personnel->uuid);

        return [
            'id'              => $contact?->public_id,
            'uuid'            => $contact?->uuid,
            'contact_uuid'    => $contact?->uuid,
            'public_id'       => $contact?->public_id,
            'name'            => $contact?->name,
            'email'           => $contact?->email,
            'phone'           => $contact?->phone,
            'photo_url'       => $contact?->photo_url,
            'role'            => $isAdmin ? 'admin' : 'member',
            'has_login'       => (bool) $contact?->user_uuid,
            'status'          => $personnel->status ?? 'active',
            'invited_by_uuid' => $personnel->invited_by_uuid,
            'contact'         => $contact ? (new ContactResource($contact))->resolve() : null,
        ];
    }
}
