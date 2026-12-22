<?php

namespace Fleetbase\CustomerPortal\Observers;

use Fleetbase\CustomerPortal\Listeners\NotifyPortalCustomerOfOrder;
use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Fleetbase\FleetOps\Models\Order;
use Illuminate\Support\Carbon;

/**
 * Confirms a new order to its customer, whoever booked it: the customer in the portal,
 * or the courier's staff for them.
 */
class PortalOrderObserver
{
    public $afterCommit = true;

    public function created(Order $order): void
    {
        if (!PortalRecipients::isPortalAccount($order->customer)) {
            return;
        }

        // A moment later, once the order's stops, tracking number and quote are saved with it.
        $uuid = $order->uuid;
        dispatch(fn () => static::announce($uuid))->delay(now()->addSeconds(30));
    }

    public static function announce(string $orderUuid): void
    {
        $order = Order::where('uuid', $orderUuid)->withoutGlobalScopes()->first();

        // Gone, or a draft: nothing is booked.
        if (!$order || $order->status === 'draft') {
            return;
        }

        $account = $order->customer;
        if (!PortalRecipients::isPortalAccount($account)) {
            return;
        }

        $number = NotifyPortalCustomerOfOrder::number($order);
        $place  = NotifyPortalCustomerOfOrder::destination($order);
        $when   = $order->scheduled_at ? Carbon::parse($order->scheduled_at)->format('j M, g:i a') : null;

        PortalRecipients::send($account, new CustomerPortalUpdate('order_created', "Order {$number} is booked", array_filter([
            $place ? "We have your order {$number} to {$place}." : "We have your order {$number}.",
            $when ? "It is planned for {$when}." : null,
            'We will email you when a driver takes it.',
        ]), 'See the order', PortalRecipients::url('orders/' . $order->public_id), PortalRecipients::courierName($order->company_uuid)));
    }
}
