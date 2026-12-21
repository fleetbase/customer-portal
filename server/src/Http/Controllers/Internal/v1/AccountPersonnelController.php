<?php

namespace Fleetbase\CustomerPortal\Http\Controllers\Internal\v1;

use Fleetbase\CustomerPortal\Services\PortalAccountResolver;
use Fleetbase\FleetOps\Http\Resources\v1\Contact as ContactResource;
use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Vendor;
use Fleetbase\FleetOps\Models\VendorPersonnel;
use Fleetbase\Http\Controllers\Controller;
use Illuminate\Http\Request;

class AccountPersonnelController extends Controller
{
    public function __construct(protected PortalAccountResolver $accountResolver)
    {
    }

    public function index()
    {
        $vendor = $this->resolveVendorAccount();

        $personnels = VendorPersonnel::where('vendor_uuid', $vendor->uuid)
            ->with('contact')
            ->latest()
            ->get()
            ->map(fn (VendorPersonnel $personnel) => $this->personnelPayload($personnel));

        return response()->json(['personnels' => $personnels->values()]);
    }

    public function store(Request $request)
    {
        $vendor = $this->resolveVendorAccount();

        $request->validate([
            'name'  => 'required|string|max:255',
            'email' => 'required|email|max:255',
            'phone' => 'nullable|string',
            'role'  => 'nullable|in:admin,member',
        ]);

        $exists = VendorPersonnel::where('vendor_uuid', $vendor->uuid)
            ->whereHas('contact', fn ($query) => $query->where('email', $request->input('email')))
            ->exists();

        if ($exists) {
            return response()->error('This contact is already a member of this company account.', 422);
        }

        $contact = $this->createContact($request);

        $personnel = VendorPersonnel::updateOrCreate(
            ['vendor_uuid' => $vendor->uuid, 'contact_uuid' => $contact->uuid],
            [
                'role'            => $request->input('role', 'member'),
                'status'          => $request->input('status', 'active'),
                'invited_by_uuid' => session('user'),
            ]
        );

        if ($request->boolean('create_login', true)) {
            $contact->createUser();
        }

        return response()->json([
            'personnel' => $this->personnelPayload($personnel->load('contact')),
        ]);
    }

    public function destroy(string $contactId)
    {
        $vendor  = $this->resolveVendorAccount();
        $contact = Contact::findByIdOrFail($contactId);

        VendorPersonnel::where(['vendor_uuid' => $vendor->uuid, 'contact_uuid' => $contact->uuid])->delete();

        return response()->json(['status' => 'ok']);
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

    protected function personnelPayload(VendorPersonnel $personnel): array
    {
        $contact = $personnel->contact;

        return [
            'id'              => $contact?->public_id,
            'uuid'            => $contact?->uuid,
            'contact_uuid'    => $contact?->uuid,
            'public_id'       => $contact?->public_id,
            'name'            => $contact?->name,
            'email'           => $contact?->email,
            'phone'           => $contact?->phone,
            'photo_url'       => $contact?->photo_url,
            'role'            => $personnel->role ?? 'member',
            'status'          => $personnel->status ?? 'active',
            'invited_by_uuid' => $personnel->invited_by_uuid,
            'contact'         => $contact ? (new ContactResource($contact))->resolve() : null,
        ];
    }
}
