<?php

namespace Fleetbase\CustomerPortal\Observers;

use Fleetbase\CustomerPortal\Listeners\NotifyPortalCustomerOfOrder;
use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Fleetbase\FleetOps\Models\Order;
use Illuminate\Support\Facades\Cache;

/**
 * Confirms a new order to its customer, whoever booked it: the customer in the portal,
 * or the courier's staff for them. Orders brought in by an import are told in one email
 * per account for the whole import, not one each.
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
        $uuid  = $order->uuid;
        $batch = data_get($order, 'meta.created_via') === 'import' ? data_get($order, 'meta.import_batch') : null;
        if ($batch) {
            static::collectImported($order, (string) $batch);

            return;
        }

        dispatch(fn () => static::announce($uuid))->delay(now()->addSeconds(30));
    }

    /** How long an import's orders are gathered before its one email goes. */
    public const IMPORT_WINDOW_SECONDS = 120;

    /**
     * Counts an imported order toward its account's email for the import. The first one
     * schedules the email; each later one pushes it back, so it goes once the import is done.
     */
    public static function collectImported(Order $order, string $batch): void
    {
        $key = static::importKey($order, $batch);
        Cache::add($key . ':count', 0, now()->addDay());
        Cache::increment($key . ':count');
        Cache::put($key . ':last', $order->uuid, now()->addDay());
        Cache::put($key . ':due', now()->addSeconds(static::IMPORT_WINDOW_SECONDS)->getTimestamp(), now()->addDay());

        if (Cache::add($key . ':scheduled', true, now()->addDay())) {
            dispatch(fn () => static::announceImport($key))->delay(now()->addSeconds(static::IMPORT_WINDOW_SECONDS + 5));
        }
    }

    protected static function importKey(Order $order, string $batch): string
    {
        return 'customer-portal:import:' . sha1($batch . '|' . $order->customer_type . '|' . $order->customer_uuid);
    }

    /** Sends an import's one email, or waits on if orders are still coming in. */
    public static function announceImport(string $key): void
    {
        $due = (int) Cache::get($key . ':due', 0);
        if ($due > now()->getTimestamp()) {
            dispatch(fn () => static::announceImport($key))->delay(now()->addSeconds($due - now()->getTimestamp() + 5));

            return;
        }

        $count = (int) Cache::pull($key . ':count', 0);
        $last  = Cache::pull($key . ':last');
        if ($count <= 0 || !$last) {
            return;
        }

        // One order is told as any other.
        if ($count === 1) {
            static::announce($last);

            return;
        }

        $order   = Order::where('uuid', $last)->withoutGlobalScopes()->first();
        $account = $order?->customer;
        if (!$order || !PortalRecipients::isPortalAccount($account)) {
            return;
        }

        PortalRecipients::send($account, new CustomerPortalUpdate('order_created', "{$count} orders were booked for you", [
            "{$count} orders were added for you at once.",
            'They are all under Orders in the portal, with their tracking numbers and plans.',
            'We will email you as drivers take them, as you chose under Notifications.',
        ], 'See your orders', PortalRecipients::url('orders'), PortalRecipients::courierName($order->company_uuid), $order->company_uuid));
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
        $when   = PortalRecipients::time($order->scheduled_at);

        PortalRecipients::send($account, new CustomerPortalUpdate('order_created', "Order {$number} is booked", array_filter([
            $place ? "We have your order {$number} to {$place}." : "We have your order {$number}.",
            $when ? "It is planned for {$when}." : null,
            'We will email you when a driver takes it.',
        ]), 'See the order', PortalRecipients::url('orders/' . $order->public_id), PortalRecipients::courierName($order->company_uuid), $order->company_uuid));
    }
}
