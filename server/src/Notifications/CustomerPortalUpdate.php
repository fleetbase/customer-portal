<?php

namespace Fleetbase\CustomerPortal\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * One short email to a portal customer: what happened and a button into the portal.
 *
 * Built from plain strings, so it queues without holding models.
 */
class CustomerPortalUpdate extends Notification implements ShouldQueue
{
    use Queueable;

    /**
     * @param string        $key     the preference it belongs to, e.g. `order_dispatched`
     * @param array<string> $lines   short sentences, in order
     * @param string|null   $courier the courier's name, shown as the sender's sign-off
     */
    public function __construct(
        public string $key,
        public string $subject,
        public array $lines,
        public string $actionText,
        public string $url,
        public ?string $courier = null,
    ) {
    }

    public function via($notifiable): array
    {
        return ['mail'];
    }

    public function toMail($notifiable): MailMessage
    {
        $message = (new MailMessage())
            ->subject($this->subject)
            ->greeting($this->subject);

        foreach ($this->lines as $line) {
            $message->line($line);
        }

        $message->action($this->actionText, $this->url)
            ->line('You can choose which emails you get under Notifications in the portal.');

        if ($this->courier) {
            $message->salutation($this->courier);
        }

        return $message;
    }

    public function toArray($notifiable): array
    {
        return [
            'key'     => $this->key,
            'subject' => $this->subject,
            'lines'   => $this->lines,
            'url'     => $this->url,
        ];
    }
}
