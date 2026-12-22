<?php

namespace Fleetbase\CustomerPortal\Observers;

use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Fleetbase\CustomerPortal\Notifications\SupportTicketCreated;
use Fleetbase\CustomerPortal\Services\PortalSupportService;
use Fleetbase\FleetOps\Models\Contact;
use Fleetbase\FleetOps\Models\Issue;
use Fleetbase\FleetOps\Models\Vendor;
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

        $line = static::STATUS_LINES[$issue->status] ?? null;
        if (!$line) {
            return;
        }

        $account = static::customerAccount($issue);
        $ticket  = $issue->title ?: ($issue->issue_id ?: $issue->public_id);

        // The person who changed it is not told what they just did.
        PortalRecipients::send($account, new CustomerPortalUpdate('ticket_updated', "Your ticket {$line}", [
            "Your support ticket \"{$ticket}\" {$line}.",
        ], 'See the ticket', PortalRecipients::url('support/' . $issue->public_id), PortalRecipients::courierName($issue->company_uuid)), session('user'));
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
