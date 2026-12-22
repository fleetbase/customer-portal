<?php

namespace Fleetbase\CustomerPortal\Console\Commands;

use Fleetbase\CustomerPortal\Listeners\NotifyPortalCustomerOfInvoice;
use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Log;

/**
 * Reminds the people who sign in for a customer account of an invoice they have not paid:
 * two days before it is due, the day after, then every seven days, three times at most.
 *
 * Each reminder is kept on the invoice (meta `customer_portal.reminders`), so none goes twice.
 * Anyone Ledger itself reminded in the last day is left out. Runs daily; does nothing
 * without Ledger.
 */
class SendPortalInvoiceReminders extends Command
{
    /** Days before the due date for the "due soon" reminder. */
    public const DAYS_BEFORE = 2;

    /** Days between overdue reminders, and how many at most. */
    public const OVERDUE_EVERY = 7;
    public const OVERDUE_MAX   = 3;

    protected $signature = 'customer-portal:send-invoice-reminders {--dry-run : List what would be sent, send nothing}';

    protected $description = 'Emails portal customers about invoices due soon or overdue, as their Notifications page allows';

    public function handle(): int
    {
        $invoiceClass = 'Fleetbase\\Ledger\\Models\\Invoice';
        if (!class_exists($invoiceClass)) {
            $this->info('Ledger is not installed: no reminders.');

            return self::SUCCESS;
        }

        $dryRun = (bool) $this->option('dry-run');
        $today  = Carbon::now()->startOfDay();
        $open   = defined($invoiceClass . '::OPEN_STATUSES') ? $invoiceClass::OPEN_STATUSES : ['sent', 'viewed', 'partial', 'overdue'];
        $sent   = 0;

        $invoiceClass::query()
            ->whereIn('status', $open)
            ->whereNotNull('sent_at')
            ->whereNotNull('due_date')
            ->where('balance', '>', 0)
            // Due within the window, or overdue for no longer than three reminders can cover.
            ->whereDate('due_date', '<=', $today->copy()->addDays(static::DAYS_BEFORE)->toDateString())
            ->whereDate('due_date', '>=', $today->copy()->subDays(1 + static::OVERDUE_EVERY * static::OVERDUE_MAX)->toDateString())
            ->with('customer')
            ->chunkById(200, function ($invoices) use ($today, $dryRun, &$sent) {
                foreach ($invoices as $invoice) {
                    try {
                        $sent += $this->remind($invoice, $today, $dryRun);
                    } catch (\Throwable $e) {
                        // One invoice going wrong does not keep the others from their reminders.
                        Log::warning('[Customer Portal] Invoice reminder was not sent.', ['invoice' => $invoice->uuid, 'error' => $e->getMessage()]);
                    }
                }
            }, 'id');

        $this->info(($dryRun ? 'Would send ' : 'Sent ') . "{$sent} invoice reminders.");

        return self::SUCCESS;
    }

    /** Sends the reminder an invoice is owed today, if any. How many people it went to. */
    protected function remind($invoice, Carbon $today, bool $dryRun): int
    {
        $account = $invoice->customer;
        if (!PortalRecipients::isPortalAccount($account) || (int) $invoice->balance <= 0) {
            return 0;
        }

        $kind = static::kindDue($invoice, $today);
        if (!$kind) {
            return 0;
        }

        $number  = $invoice->number ?: $invoice->public_id;
        $amount  = NotifyPortalCustomerOfInvoice::money($invoice->balance, $invoice->currency);
        $due     = Carbon::parse($invoice->due_date)->format('j M Y');
        $url     = PortalRecipients::url('billing/' . $invoice->public_id);
        $courier = PortalRecipients::courierName($invoice->company_uuid);

        $notification = $kind === 'due_soon'
            ? new CustomerPortalUpdate('invoice_due', "Invoice {$number} is due on {$due}", [
                "Invoice {$number} for {$amount} is due on {$due}.",
                'You can pay it in the portal.',
            ], 'See and pay the invoice', $url, $courier, $invoice->company_uuid)
            : new CustomerPortalUpdate('invoice_due', "Invoice {$number} is overdue", [
                "Invoice {$number} for {$amount} was due on {$due} and is not paid yet.",
                'Please pay it in the portal, or reply to your courier if something is wrong with it.',
            ], 'See and pay the invoice', $url, $courier, $invoice->company_uuid);

        if ($dryRun) {
            $this->line("{$number}: {$kind}");

            return 1;
        }

        $count = PortalRecipients::send($account, $notification, null, NotifyPortalCustomerOfInvoice::ledgerRecipients($invoice, ['sent', 'reminded'], now()->subDay()));

        // Kept even when nobody wanted it, so the account's choice is asked once per reminder.
        static::record($invoice, $kind, $today);

        return $count;
    }

    /** Which reminder an invoice is owed today: `due_soon`, `overdue`, or none. */
    public static function kindDue($invoice, Carbon $today): ?string
    {
        $due       = Carbon::parse($invoice->due_date)->startOfDay();
        $reminders = (array) data_get($invoice->meta, 'customer_portal.reminders', []);

        if ($due->greaterThanOrEqualTo($today)) {
            $soon = $due->copy()->subDays(static::DAYS_BEFORE);

            return $today->greaterThanOrEqualTo($soon) && empty($reminders['due_soon']) ? 'due_soon' : null;
        }

        $overdue = array_values((array) ($reminders['overdue'] ?? []));
        if (count($overdue) >= static::OVERDUE_MAX) {
            return null;
        }

        $last = end($overdue);
        if ($last && Carbon::parse($last)->startOfDay()->addDays(static::OVERDUE_EVERY)->greaterThan($today)) {
            return null;
        }

        return 'overdue';
    }

    /** Keeps a sent reminder on the invoice, without its observers running. */
    protected static function record($invoice, string $kind, Carbon $today): void
    {
        $meta = (array) ($invoice->meta ?? []);
        if ($kind === 'due_soon') {
            data_set($meta, 'customer_portal.reminders.due_soon', $today->toDateString());
        } else {
            $overdue   = (array) data_get($meta, 'customer_portal.reminders.overdue', []);
            $overdue[] = $today->toDateString();
            data_set($meta, 'customer_portal.reminders.overdue', array_values($overdue));
        }

        $invoice->meta = $meta;
        $invoice->saveQuietly();
    }
}
