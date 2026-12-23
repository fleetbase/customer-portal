<?php

namespace Fleetbase\CustomerPortal\Notifications;

use Fleetbase\FleetOps\Models\Issue;
use Fleetbase\Support\Utils;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Tells the courier's team that a customer opened a resolved or closed ticket again from the
 * portal. Sent to the same people as a new ticket (`SupportTicketCreated`).
 */
class SupportTicketReopened extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(protected Issue $issue, protected ?string $customerName = null)
    {
    }

    public function via($notifiable): array
    {
        return ['mail'];
    }

    public function toMail($notifiable): MailMessage
    {
        $ticketId = $this->issue->issue_id ?: $this->issue->public_id;
        $title    = $this->issue->title ? " \"{$this->issue->title}\"" : '';
        $customer = $this->customerName ?: 'The customer';

        return (new MailMessage())
            ->subject("Ticket {$ticketId} was opened again")
            ->greeting("Ticket {$ticketId} was opened again")
            ->line("{$customer} opened support ticket {$ticketId}{$title} again from the customer portal.")
            ->line('It is open now and waits for your reply.')
            ->action('View Ticket', Utils::consoleUrl('fleet-ops/management/issues/' . $this->issue->public_id));
    }
}
