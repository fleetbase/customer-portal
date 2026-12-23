<?php

namespace Fleetbase\CustomerPortal\Observers;

use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Fleetbase\CustomerPortal\Notifications\SupportTicketCreated;
use Fleetbase\CustomerPortal\Notifications\SupportTicketReopened;
use Fleetbase\CustomerPortal\Services\PortalSupportService;
use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Issue;
use Fleetbase\FleetOps\Models\Vendor;
use Fleetbase\Models\User;
use Illuminate\Support\Facades\Notification;

class IssueObserver
{
    public function created(Issue $issue): void
    {
        /** @var PortalSupportService $supportService */
        $supportService = app(PortalSupportService::class);

        if (!$supportService->isCustomerPortalIssue($issue)) {
            return;
        }

        $recipients = $supportService->operatorUsersForIssue($issue, $issue->reported_by_uuid);

        if ($recipients->isEmpty()) {
            return;
        }

        Notification::send($recipients, new SupportTicketCreated($issue->loadMissing('reporter')));
    }

    /** Ticket states the customer hears about, and how to say them. */
    public const STATUS_LINES = [
        'requires-update'   => 'is waiting for your reply',
        'requires_update'   => 'is waiting for your reply',
        'awaiting-customer' => 'is waiting for your reply',
        'in-progress'       => 'is being worked on',
        'in_progress'       => 'is being worked on',
        'resolved'          => 'was resolved',
        'closed'            => 'was closed',
        'completed'         => 'was resolved',
    ];

    /** Tells the customer when the courier moves their ticket on. */
    public function updated(Issue $issue): void
    {
        if (!$issue->wasChanged('status')) {
            return;
        }

        /** @var PortalSupportService $supportService */
        $supportService = app(PortalSupportService::class);
        if (!$supportService->isCustomerPortalIssue($issue)) {
            return;
        }

        // A customer opened it again from the portal: the courier's team hears, the customer does not.
        if (static::wasReopenedByCustomer($issue)) {
            $reopenedBy = data_get($issue, 'meta.customer_portal.reopened_by_uuid');
            $recipients = $supportService->operatorUsersForIssue($issue, $reopenedBy);
            if ($recipients->isNotEmpty()) {
                $name = $reopenedBy ? User::where('uuid', $reopenedBy)->value('name') : null;
                Notification::send($recipients, new SupportTicketReopened($issue, $name));
            }

            return;
        }

        $line = static::STATUS_LINES[$issue->status] ?? null;
        if (!$line) {
            return;
        }

        $account = static::customerAccount($issue);
        $ticket  = $issue->title ?: ($issue->issue_id ?: $issue->public_id);

        // The person who changed it is not told what they just did.
        PortalRecipients::send($account, new CustomerPortalUpdate('ticket_updated', "Your ticket {$line}", [
            "Your support ticket \"{$ticket}\" {$line}.",
        ], 'See the ticket', PortalRecipients::url('support/' . $issue->public_id), PortalRecipients::courierName($issue->company_uuid), $issue->company_uuid), session('user'));
    }

    /** Statuses a ticket is opened again from. */
    public const CLOSED_STATUSES = ['resolved', 'closed', 'done', 'canceled', 'cancelled', 'completed'];

    /** Did this change open a closed ticket again, by the portal's Open again? */
    public static function wasReopenedByCustomer(Issue $issue): bool
    {
        $from = strtolower((string) $issue->getOriginal('status'));
        $to   = strtolower((string) $issue->status);

        return in_array($from, static::CLOSED_STATUSES, true)
            && !in_array($to, static::CLOSED_STATUSES, true)
            && $issue->wasChanged('meta')
            && filled(data_get($issue, 'meta.customer_portal.reopened_at'));
    }

    /** The customer account a portal ticket belongs to. */
    public static function customerAccount(Issue $issue)
    {
        $uuid = data_get($issue, 'meta.customer_portal.customer_uuid');

        return data_get($issue, 'meta.customer_portal.customer_type') === 'vendor'
            ? Vendor::where('uuid', $uuid)->first()
            : Contact::where('uuid', $uuid)->first();
    }
}
