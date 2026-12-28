<?php

namespace Fleetbase\CustomerPortal\Support;

use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\IssueCommentCreated;
use Fleetbase\CustomerPortal\Notifications\MemberAdded;
use Fleetbase\CustomerPortal\Notifications\SupportTicketCreated;
use Fleetbase\CustomerPortal\Notifications\SupportTicketReopened;
use Fleetbase\FleetOps\Models\Issue;
use Fleetbase\Models\Comment;
use Fleetbase\Support\MailPreviews;
use Fleetbase\Support\MailSamples;
use Fleetbase\Support\Utils;

/**
 * Customer Portal's emails, for core's MailPreviews (System admin › Messaging › Previews).
 */
class CustomerPortalMailPreviews
{
    public static function register(): void
    {
        // Core releases before the previews do not have the registry
        class_exists(MailPreviews::class) && static::registerSamples();
    }

    protected static function registerSamples(): void
    {
        MailPreviews::register('Customer Portal', [
            [
                'class'  => CustomerPortalUpdate::class,
                'name'   => 'Order booked',
                'group'  => 'Orders',
                'sent'   => 'When an order is created for a portal customer',
                'to'     => 'The customer, as they chose in the portal',
                'sample' => fn () => static::update('order_created', 'Order NF-1042 is booked', ['We have your order NF-1042 to Harbour Foods.', 'We will email you when a driver takes it.'], 'See the order'),
            ],
            [
                'class'  => CustomerPortalUpdate::class,
                'name'   => 'Order running late',
                'group'  => 'Orders',
                'sent'   => 'When an order will arrive late',
                'to'     => 'The customer, as they chose in the portal',
                'sample' => fn () => static::update('order_delayed', 'Order NF-1042 is running late', ['Order NF-1042 to Harbour Foods will arrive about 25 minutes late.', 'You can follow it live in the portal; the arrival time there is kept up to date.'], 'Follow the order'),
            ],
            [
                'class'  => CustomerPortalUpdate::class,
                'name'   => 'Driver almost there',
                'group'  => 'Orders',
                'sent'   => 'When the driver is close to a stop',
                'to'     => 'The customer, as they chose in the portal',
                'sample' => fn () => static::update('driver_nearby', 'The driver is almost there with order NF-1042', ['The driver with order NF-1042 is about 8 min away.', 'Please be ready to receive it.'], 'Follow the order'),
            ],
            [
                'class'  => MemberAdded::class,
                'name'   => 'Added to a portal account',
                'group'  => 'Access',
                'sent'   => 'When someone is added to a customer\'s portal account',
                'to'     => 'The person added',
                'sample' => fn () => new MemberAdded('Harbour Foods', 'Maya Chen', Utils::consoleUrl('customer-portal'), true),
            ],
            [
                'class'  => SupportTicketCreated::class,
                'name'   => 'New support ticket',
                'group'  => 'Support',
                'sent'   => 'When a customer opens a support ticket',
                'to'     => 'The operator\'s support staff',
                'sample' => fn () => new SupportTicketCreated(static::ticket()),
            ],
            [
                'class'  => IssueCommentCreated::class,
                'name'   => 'Reply on a ticket',
                'group'  => 'Support',
                'sent'   => 'When someone replies on a support ticket',
                'to'     => 'The other side of the ticket',
                'sample' => fn () => new IssueCommentCreated(static::ticket(), static::reply(), 'customer'),
            ],
            [
                'class'  => SupportTicketReopened::class,
                'name'   => 'Ticket opened again',
                'group'  => 'Support',
                'sent'   => 'When a customer opens a closed ticket again',
                'to'     => 'The operator\'s support staff',
                'sample' => fn () => new SupportTicketReopened(static::ticket(), 'Harbour Foods'),
            ],
        ]);
    }

    protected static function update(string $key, string $subject, array $lines, string $action): CustomerPortalUpdate
    {
        return new CustomerPortalUpdate($key, $subject, $lines, $action, Utils::consoleUrl('customer-portal/orders'), 'Northline Freight', MailSamples::COMPANY_UUID);
    }

    protected static function ticket(): Issue
    {
        return MailSamples::model(Issue::class, [
            'public_id' => 'issue_sample',
            'issue_id'  => 'ISS-1042',
            'title'     => 'Missing carton',
            'report'    => 'One carton was missing from the delivery on Tuesday.',
            'priority'  => 'high',
            'status'    => 'open',
        ], ['reporter' => MailSamples::user(['name' => 'Harbour Foods'])]);
    }

    protected static function reply(): Comment
    {
        return MailSamples::model(Comment::class, ['content' => 'We found the carton and it goes out tomorrow morning.'], ['author' => MailSamples::user()]);
    }
}
