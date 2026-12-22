<?php

namespace Fleetbase\CustomerPortal\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Tells someone they were added to a company account in the customer portal, with a link to set
 * a password (first time) or to sign in (they already have one).
 */
class MemberAdded extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(
        public string $companyName,
        public ?string $inviterName,
        public string $url,
        public bool $needsPassword,
    ) {
    }

    public function via($notifiable): array
    {
        return ['mail'];
    }

    public function toMail($notifiable): MailMessage
    {
        $by = $this->inviterName ? "{$this->inviterName} added you" : 'You were added';

        $message = (new MailMessage())
            ->subject("You were added to {$this->companyName}")
            ->greeting('Hello' . ($notifiable->name ? ' ' . $notifiable->name : '') . ',')
            ->line("{$by} to {$this->companyName}. You can now book deliveries, follow orders and see invoices for the company.");

        if ($this->needsPassword) {
            return $message
                ->line('Choose a password to sign in. The link works for 7 days.')
                ->action('Choose a password', $this->url);
        }

        return $message
            ->line('Sign in with the email and password you already use.')
            ->action('Sign in', $this->url);
    }
}
