<?php

namespace Fleetbase\CustomerPortal\Notifications;

use Fleetbase\CustomerPortal\Services\PortalSupportService;
use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Vendor;
use Fleetbase\FleetOps\Models\VendorPersonnel;
use Fleetbase\Models\Company;
use Fleetbase\Models\Setting;
use Fleetbase\Support\NotificationRegistry;
use Fleetbase\Support\Utils;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;

/**
 * Who of a customer account hears about something, and whether they want to.
 *
 * A customer account is a customer contact with a sign-in, or a vendor (company account)
 * whose active people have sign-ins. Choices are kept per account, on its meta under
 * `customer_portal.notification_preferences`; a choice never made counts as on.
 */
class PortalRecipients
{
    /** Every preference the Notifications page offers. */
    public const KEYS = [
        'order_created',
        'order_dispatched',
        'order_delayed',
        'order_canceled',
        'driver_nearby',
        'order_delivered',
        'invoice_due',
        'invoice_paid',
        'ticket_updated',
        'document_available',
    ];

    /** Is this the account a portal customer signs in for? */
    public static function isPortalAccount($account): bool
    {
        if ($account instanceof Contact) {
            return $account->type === 'customer' && filled($account->user_uuid);
        }

        return $account instanceof Vendor;
    }

    /** The account's choice for one kind of email. */
    public static function wants($account, string $key): bool
    {
        return data_get($account, "meta.customer_portal.notification_preferences.{$key}") !== false;
    }

    /** User uuids of the people who sign in for the account. */
    public static function userUuids($account): array
    {
        if ($account instanceof Contact) {
            return $account->type === 'customer' && $account->user_uuid ? [$account->user_uuid] : [];
        }

        if ($account instanceof Vendor) {
            return VendorPersonnel::where('vendor_uuid', $account->uuid)
                ->whereNotIn('status', ['inactive', 'disabled', 'suspended'])
                ->with('contact')
                ->get()
                ->pluck('contact')
                ->filter(fn ($contact) => $contact && $contact->type === 'customer')
                ->pluck('user_uuid')
                ->filter()
                ->unique()
                ->values()
                ->all();
        }

        return [];
    }

    /** The users to email, leaving out one user and any addresses already written to. */
    public static function users($account, ?string $excludeUserUuid = null, array $excludeEmails = []): Collection
    {
        $exclude = collect($excludeEmails)->filter()->map(fn ($email) => Str::lower(trim($email)))->all();

        return app(PortalSupportService::class)
            ->usersForUuids(static::userUuids($account), $excludeUserUuid)
            ->reject(fn ($user) => in_array(Str::lower((string) $user->email), $exclude, true))
            ->values();
    }

    /**
     * Email the account's people about something, if the account wants it.
     *
     * @return int how many were written to
     */
    public static function send($account, CustomerPortalUpdate $notification, ?string $excludeUserUuid = null, array $excludeEmails = []): int
    {
        if (!$account || !static::isPortalAccount($account) || !static::wants($account, $notification->key)) {
            return 0;
        }

        $users = static::users($account, $excludeUserUuid, $excludeEmails);
        if ($users->isEmpty()) {
            return 0;
        }

        Notification::send($users, $notification);

        return $users->count();
    }

    /**
     * Does Fleet-Ops already email this customer about the event? The operator can add
     * "the customer" (or this contact or vendor) to a Fleet-Ops notification in its
     * notification settings; then the portal stays quiet, so nobody hears twice.
     */
    public static function fleetOpsTellsCustomer(string $notificationClass, $order, $account): bool
    {
        if (!class_exists($notificationClass)) {
            return false;
        }

        $definition = NotificationRegistry::findNotificationRegistrationByDefinition($notificationClass);
        if (!$definition) {
            return false;
        }

        $settings = Setting::lookupForCompany($order->company_uuid, 'notification_settings', []);
        $key      = Str::camel(str_replace('\\', '', $notificationClass)) . '__' . Str::camel($definition['name']);

        foreach ((array) data_get($settings, "{$key}.notifiables", []) as $notifiable) {
            $notifiableDefinition = data_get($notifiable, 'definition');
            if ($notifiableDefinition === 'dynamic:customer') {
                return true;
            }
            if ($account && is_string($notifiableDefinition) && ltrim($notifiableDefinition, '\\') === get_class($account) && data_get($notifiable, 'key') === $account->uuid) {
                return true;
            }
        }

        return false;
    }

    /** The courier's name, to sign the email with. */
    public static function courierName(?string $companyUuid): ?string
    {
        return $companyUuid ? Company::where('uuid', $companyUuid)->value('name') : null;
    }

    /**
     * A moment to print in an email, kept as a token so each recipient reads it in their
     * own timezone: see `render()`. The format is PHP's, e.g. `j M, g:i a`.
     */
    public static function time($at, string $format = 'j M, g:i a'): ?string
    {
        if (!$at) {
            return null;
        }

        return '[[t:' . Carbon::parse($at)->getTimestamp() . '|' . $format . ']]';
    }

    /**
     * The timezone a person reads times in: their own, else the courier's, else the server's.
     */
    public static function timezoneFor($notifiable, ?string $companyUuid = null): string
    {
        $valid = fn ($zone) => is_string($zone) && $zone !== '' && in_array($zone, timezone_identifiers_list(), true);

        $own = data_get($notifiable, 'timezone');
        if ($valid($own)) {
            return $own;
        }

        $company = $companyUuid ? Company::where('uuid', $companyUuid)->value('timezone') : null;
        if ($valid($company)) {
            return $company;
        }

        return config('app.timezone') ?: 'UTC';
    }

    /** Text with its time tokens written out in a timezone. */
    public static function render(string $text, string $timezone): string
    {
        return preg_replace_callback('/\[\[t:(\d+)\|([^\]]+)\]\]/', function ($match) use ($timezone) {
            return Carbon::createFromTimestamp((int) $match[1])->setTimezone($timezone)->format($match[2]);
        }, $text);
    }

    /** A page of the portal. */
    public static function url(string $path): string
    {
        return Utils::consoleUrl('customer-portal/' . ltrim($path, '/'));
    }
}
