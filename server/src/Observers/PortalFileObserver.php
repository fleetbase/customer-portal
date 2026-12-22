<?php

namespace Fleetbase\CustomerPortal\Observers;

use Fleetbase\CustomerPortal\Listeners\NotifyPortalCustomerOfOrder;
use Fleetbase\CustomerPortal\Notifications\CustomerPortalUpdate;
use Fleetbase\CustomerPortal\Notifications\PortalRecipients;
use Fleetbase\FleetOps\Models\Order;
use Fleetbase\Models\File;
use Illuminate\Support\Facades\Cache;

/**
 * Tells a portal customer when the courier adds a document to one of their orders.
 *
 * Several files added together make one email: one per order in ten minutes.
 */
class PortalFileObserver
{
    public $afterCommit = true;

    public function saved(File $file): void
    {
        if (!$file->subject_uuid || !($file->wasRecentlyCreated || $file->wasChanged('subject_uuid'))) {
            return;
        }

        $order = Order::where('uuid', $file->subject_uuid)->withoutGlobalScopes()->first();
        if (!$order) {
            return;
        }

        $account = $order->customer;
        if (!PortalRecipients::isPortalAccount($account)) {
            return;
        }

        // The customer's own uploads are no news to them.
        if ($file->uploader_uuid && in_array($file->uploader_uuid, PortalRecipients::userUuids($account), true)) {
            return;
        }

        if (!Cache::add('customer-portal:document-notice:' . $order->uuid, true, now()->addMinutes(10))) {
            return;
        }

        $number = NotifyPortalCustomerOfOrder::number($order);
        $name   = $file->original_filename ?: 'A document';

        PortalRecipients::send($account, new CustomerPortalUpdate('document_available', "A document was added to order {$number}", [
            "{$name} was added to order {$number}.",
        ], 'See the documents', PortalRecipients::url('orders/' . $order->public_id), PortalRecipients::courierName($order->company_uuid), $order->company_uuid));
    }
}
