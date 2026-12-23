<?php

namespace Fleetbase\CustomerPortal\Listeners;

use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Fleetbase\FleetOps\Events\OrderCanceled;
use Fleetbase\FleetOps\Events\OrderCompleted;
use Fleetbase\FleetOps\Events\OrderDeliveryAttemptFailed;
use Fleetbase\FleetOps\Events\OrderDispatched;
use Fleetbase\FleetOps\Events\OrderFailed;
use Fleetbase\FleetOps\Models\Order;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\Cache;

/**
 * Tells a portal customer when their order is on its way, running late, close, delayed,
 * delivered or stopped.
 *
 * Fleet-Ops events, one email each. Fleet-Ops can email the customer itself when the
 * operator sets that up in its notification settings; then this one stays quiet.
 */
class NotifyPortalCustomerOfOrder implements ShouldQueue
{
    use InteractsWithQueue;

    /** The Fleet-Ops events listened to. */
    public const EVENTS = [
        OrderDispatched::class,
        OrderCompleted::class,
        OrderCanceled::class,
        OrderFailed::class,
        OrderDeliveryAttemptFailed::class,
    ];

    /** Newer Fleet-Ops events, by name: the portal still runs on a Fleet-Ops without them. */
    public const RUNNING_LATE = 'Fleetbase\\FleetOps\\Events\\OrderRunningLate';
    public const APPROACHING  = 'Fleetbase\\FleetOps\\Events\\OrderDriverApproaching';

    /** Every event to listen to that this Fleet-Ops has. */
    public static function events(): array
    {
        return array_merge(static::EVENTS, array_values(array_filter([static::RUNNING_LATE, static::APPROACHING], 'class_exists')));
    }

    public function handle($event): void
    {
        $order = $event->order ?? (method_exists($event, 'getModelRecord') ? $event->getModelRecord() : null);
        if (!$order instanceof Order) {
            return;
        }

        // Only an order's customer: never a vendor that only carries it.
        $account = $order->customer;
        if (!PortalRecipients::isPortalAccount($account)) {
            return;
        }

        [$fleetOpsNotification, $notification] = $this->describe($event, $order);
        if (!$notification) {
            return;
        }

        if ($fleetOpsNotification && PortalRecipients::fleetOpsTellsCustomer($fleetOpsNotification, $order, $account)) {
            return;
        }

        // "Running late" and "close" can be found again and again: each is sent once.
        $once = $this->onceKey($event, $order);
        if ($once && !Cache::add($once, true, now()->addDay())) {
            return;
        }

        PortalRecipients::send($account, $notification);
    }

    /**
     * The email for an event, and the Fleet-Ops notification it would repeat.
     *
     * @return array{0: ?string, 1: ?CustomerPortalUpdate}
     */
    protected function describe($event, Order $order): array
    {
        $number  = static::number($order);
        $place   = static::destination($order);
        $url     = PortalRecipients::url('orders/' . $order->public_id);
        $courier = PortalRecipients::courierName($order->company_uuid);
        $to      = $place ? " to {$place}" : '';

        if (is_a($event, static::RUNNING_LATE)) {
            $minutes = isset($event->minutesLate) && $event->minutesLate > 0 ? (int) $event->minutesLate : null;
            $late    = $minutes ? static::duration($minutes) . ' later than planned' : 'later than planned';
            $why     = ($event->reason ?? null) === 'late_departure' ? 'It has not left yet.' : 'The driver is behind the planned time.';

            return ['Fleetbase\\FleetOps\\Notifications\\OrderRunningLate', new CustomerPortalUpdate('order_delayed', "Order {$number} is running late", [
                "Order {$number}{$to} will arrive {$late}.",
                $why,
                'You can follow it live in the portal; the arrival time there is kept up to date.',
            ], 'Follow the order', $url, $courier, $order->company_uuid)];
        }

        if (is_a($event, static::APPROACHING)) {
            $stop    = isset($event->place) && $event->place ? ($event->place->name ?: $event->place->street1 ?: null) : null;
            $minutes = isset($event->etaSeconds) && $event->etaSeconds > 0 ? max(1, (int) round($event->etaSeconds / 60)) : null;
            $at      = $stop ? " at {$stop}" : $to;

            return ['Fleetbase\\FleetOps\\Notifications\\OrderDriverApproaching', new CustomerPortalUpdate('driver_nearby', "The driver is almost there with order {$number}", array_filter([
                $minutes ? "The driver with order {$number} is about {$minutes} min away{$at}." : "The driver with order {$number} is close{$at}.",
                'Please be ready to receive it.',
            ]), 'Follow the order', $url, $courier, $order->company_uuid)];
        }

        // Before OrderFailed: a failed attempt is one, and is retried.
        if ($event instanceof OrderDeliveryAttemptFailed) {
            $reason = static::reason($event);

            // Fleet-Ops sends its "order failed" notification for an attempt too.
            return [\Fleetbase\FleetOps\Notifications\OrderFailed::class, new CustomerPortalUpdate('order_delayed', "Order {$number} is delayed", array_filter([
                "The driver could not deliver order {$number}{$to} this time.",
                $reason ? "Reason: {$reason}" : null,
                'The courier will try again or get in touch with you.',
            ]), 'Follow the order', $url, $courier, $order->company_uuid)];
        }

        if ($event instanceof OrderDispatched) {
            return [\Fleetbase\FleetOps\Notifications\OrderDispatched::class, new CustomerPortalUpdate('order_dispatched', "Order {$number} is on its way", [
                "Order {$number}{$to} has left with a driver.",
                'You can follow it live in the portal.',
            ], 'Follow the order', $url, $courier, $order->company_uuid)];
        }

        if ($event instanceof OrderCompleted) {
            return [\Fleetbase\FleetOps\Notifications\OrderCompleted::class, new CustomerPortalUpdate('order_delivered', "Order {$number} was delivered", [
                "Order {$number} arrived{$to}.",
                'Proof of delivery and documents are on the order.',
            ], 'See the order', $url, $courier, $order->company_uuid)];
        }

        if ($event instanceof OrderCanceled) {
            $reason = static::reason($event);

            return [\Fleetbase\FleetOps\Notifications\OrderCanceled::class, new CustomerPortalUpdate('order_canceled', "Order {$number} was canceled", array_filter([
                "Order {$number}{$to} was canceled.",
                $reason ? "Reason: {$reason}" : null,
            ]), 'See the order', $url, $courier, $order->company_uuid)];
        }

        if ($event instanceof OrderFailed) {
            $reason = static::reason($event);

            return [\Fleetbase\FleetOps\Notifications\OrderFailed::class, new CustomerPortalUpdate('order_canceled', "Order {$number} could not be delivered", array_filter([
                "Order {$number}{$to} could not be delivered.",
                $reason ? "Reason: {$reason}" : null,
                'Get in touch through the portal if you need it sent again.',
            ]), 'See the order', $url, $courier, $order->company_uuid)];
        }

        return [null, null];
    }

    /** The cache key that makes an event's email go once, or null to always send. */
    protected function onceKey($event, Order $order): ?string
    {
        if (is_a($event, static::RUNNING_LATE)) {
            return 'customer-portal:late:' . $order->uuid . ':' . ($event->reason ?? 'late');
        }

        if (is_a($event, static::APPROACHING)) {
            $place = isset($event->place) && $event->place ? $event->place->uuid : 'stop';

            return 'customer-portal:approaching:' . $order->uuid . ':' . $place;
        }

        return null;
    }

    /** "25 minutes", "2 hours", "3 days". */
    public static function duration(int $minutes): string
    {
        if ($minutes < 120) {
            return $minutes . ' ' . ($minutes === 1 ? 'minute' : 'minutes');
        }

        if ($minutes < 2880) {
            $hours = (int) round($minutes / 60);

            return $hours . ' hours';
        }

        return ((int) round($minutes / 1440)) . ' days';
    }

    public static function number(Order $order): string
    {
        $order->loadMissing('trackingNumber');

        return $order->trackingNumber?->tracking_number ?: $order->public_id;
    }

    /** The last stop's name or address. */
    public static function destination(Order $order): ?string
    {
        $order->loadMissing(['payload.dropoff', 'payload.waypoints']);
        $payload = $order->payload;
        $place   = $payload?->dropoff ?? $payload?->waypoints?->last();

        return $place ? ($place->name ?: $place->street1 ?: $place->address ?? null) : null;
    }

    protected static function reason($event): ?string
    {
        $activity = $event->activity ?? null;
        $reason   = $activity ? $activity->get('details') : null;

        return is_string($reason) && trim($reason) !== '' ? trim($reason) : null;
    }
}
