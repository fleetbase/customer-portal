<?php

namespace Fleetbase\CustomerPortal\Listeners;

use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Fleetbase\Support\Utils;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Carbon;

/**
 * Tells a portal customer about a new invoice to pay and a payment that arrived.
 *
 * Ledger emails the invoice, and a receipt when asked, to the customer's billing address.
 * The people who sign in for the account hear about it here, except anyone Ledger
 * just wrote to: nobody gets the same news twice.
 */
class NotifyPortalCustomerOfInvoice implements ShouldQueue
{
    use InteractsWithQueue;

    /** Let Ledger finish its own email first, to know who it wrote to. */
    public $delay = 60;

    /** Ledger's events, by name: the portal runs without them if Ledger is not there. */
    public const SENT = 'Fleetbase\\Ledger\\Events\\InvoiceSent';
    public const PAID = 'Fleetbase\\Ledger\\Events\\InvoicePaid';

    public static function events(): array
    {
        return array_values(array_filter([static::SENT, static::PAID], 'class_exists'));
    }

    public function handle($event): void
    {
        $invoice = $event->invoice ?? null;
        if (!$invoice) {
            return;
        }

        $invoice = $invoice->fresh(['customer']) ?? $invoice;
        $account = $invoice->customer;
        if (!PortalRecipients::isPortalAccount($account)) {
            return;
        }

        $paid    = is_a($event, static::PAID);
        $number  = $invoice->number ?: $invoice->public_id;
        $url     = PortalRecipients::url('billing/' . $invoice->public_id);
        $courier = PortalRecipients::courierName($invoice->company_uuid);

        if ($paid) {
            $amount       = static::money($invoice->amount_paid, $invoice->currency);
            $notification = new CustomerPortalUpdate('invoice_paid', "Invoice {$number} is paid", [
                "We received {$amount} for invoice {$number}. Thank you.",
            ], 'See the invoice', $url, $courier, $invoice->company_uuid);
            $ledgerEvents = ['receipt'];
        } else {
            // A voided or already paid invoice is nothing to pay.
            if ((int) $invoice->balance <= 0) {
                return;
            }
            $amount       = static::money($invoice->balance, $invoice->currency);
            $due          = $invoice->due_date ? Carbon::parse($invoice->due_date)->format('j M Y') : null;
            $notification = new CustomerPortalUpdate('invoice_due', "New invoice {$number}", array_filter([
                "Invoice {$number} for {$amount} is ready.",
                $due ? "Please pay by {$due}." : null,
            ]), 'See and pay the invoice', $url, $courier, $invoice->company_uuid);
            $ledgerEvents = ['sent', 'reminded'];
        }

        PortalRecipients::send($account, $notification, null, static::ledgerRecipients($invoice, $ledgerEvents));
    }

    /** The addresses Ledger wrote to about this invoice since a moment (the last hour by default). */
    public static function ledgerRecipients($invoice, array $events, $since = null): array
    {
        $activity = 'Fleetbase\\Ledger\\Models\\InvoiceActivity';
        if (!class_exists($activity)) {
            return [];
        }

        return $activity::where('invoice_uuid', $invoice->uuid)
            ->whereIn('event', $events)
            ->where('created_at', '>=', $since ?? now()->subHour())
            ->get()
            ->flatMap(fn ($row) => array_merge([data_get($row->meta, 'to')], (array) data_get($row->meta, 'cc', [])))
            ->filter()
            ->values()
            ->all();
    }

    public static function money($amount, ?string $currency): string
    {
        return Utils::moneyFormat((int) $amount, $currency ?: 'USD');
    }
}
