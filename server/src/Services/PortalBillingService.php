<?php

namespace Fleetbase\CustomerPortal\Services;

use Fleetbase\FleetOps\Support\Utils;

class PortalBillingService
{
    public function __construct(protected PortalAccountResolver $accountResolver)
    {
    }

    public function isAvailable(): bool
    {
        return class_exists(\Fleetbase\Ledger\Models\Invoice::class) && class_exists(\Fleetbase\Ledger\Http\Resources\v1\Invoice::class);
    }

    public function invoices(int $limit = 100): array
    {
        if (!$this->isAvailable()) {
            return [
                'available' => false,
                'invoices'  => [],
            ];
        }

        $context  = $this->accountResolver->resolve();
        $invoices = $this->accountInvoicesQuery($context)->latest()->limit($limit)->get();

        return [
            'available' => true,
            'invoices'  => $this->withOrderLinks($invoices, \Fleetbase\Ledger\Http\Resources\v1\Invoice::collection($invoices)->resolve()),
        ];
    }

    public function invoice(string $id): array
    {
        abort_unless($this->isAvailable(), 404, 'Billing is not available for this customer portal.');

        $context = $this->accountResolver->resolve();
        $invoice = $this->accountInvoicesQuery($context)
            ->where(function ($query) use ($id) {
                $query->where('uuid', $id)->orWhere('public_id', $id);
            })
            ->firstOrFail();

        return [
            'available' => true,
            'invoice'   => $this->withOrderLinks(collect([$invoice]), [(new \Fleetbase\Ledger\Http\Resources\v1\Invoice($invoice))->resolve()])[0],
        ];
    }

    public function summary(): array
    {
        if (!$this->isAvailable()) {
            return [
                'available' => false,
                'balance'   => 0,
                'currency'  => null,
                'unpaid'    => 0,
            ];
        }

        $context = $this->accountResolver->resolve();
        // Only invoices that ask for money: drafts are not sent yet, and paid, refunded,
        // void and cancelled ones owe nothing whatever balance they carry.
        $query   = $this->accountInvoicesQuery($context)
            ->whereNotIn('status', ['draft', 'paid', 'refunded', 'void', 'voided', 'cancelled', 'canceled'])
            ->where('balance', '>', 0);

        return [
            'available' => true,
            'balance'   => (clone $query)->sum('balance'),
            'currency'  => (clone $query)->value('currency'),
            'unpaid'    => (clone $query)->count(),
        ];
    }

    /**
     * The account's invoice for an order, if Ledger has one: `{ id, uuid, number, status,
     * balance, currency }`, or null. Drafts are not shown, as they are not sent yet.
     */
    public function invoiceForOrder($order, array $context): ?array
    {
        if (!$this->isAvailable() || !$order) {
            return null;
        }

        try {
            $invoice = $this->accountInvoicesQuery($context)
                ->where('order_uuid', $order->uuid)
                ->where('status', '!=', 'draft')
                ->latest()
                ->first();
        } catch (\Throwable) {
            return null;
        }

        if (!$invoice) {
            return null;
        }

        return [
            'id'       => $invoice->public_id,
            'uuid'     => $invoice->uuid,
            'number'   => $invoice->number,
            'status'   => $invoice->status,
            'balance'  => (int) $invoice->getRawOriginal('balance'),
            'currency' => $invoice->currency,
            'due_date' => $invoice->due_date?->toDateString(),
        ];
    }

    /**
     * Fill each invoice's `order_uuid`, `order_public_id` and `order_tracking_number`
     * where Ledger left them empty: an invoice made from an order's transaction, or
     * whose order Ledger could not load, still links to its order.
     *
     * @param \Illuminate\Support\Collection $invoices the models, in the same order as `$rows`
     */
    protected function withOrderLinks($invoices, array $rows): array
    {
        $invoices = $invoices->values();
        $keyFor   = function ($invoice) {
            if ($invoice->order_uuid) {
                return ['uuid', $invoice->order_uuid];
            }
            if ($invoice->subject_uuid && str_contains((string) $invoice->subject_type, 'Order')) {
                return ['uuid', $invoice->subject_uuid];
            }
            if ($invoice->transaction_uuid) {
                return ['transaction_uuid', $invoice->transaction_uuid];
            }

            return null;
        };

        $missing = $invoices->filter(fn ($invoice, $index) => blank(data_get($rows, "{$index}.order_tracking_number")) && $keyFor($invoice));
        if ($missing->isEmpty()) {
            return $rows;
        }

        try {
            $keys   = $missing->map($keyFor);
            $orders = \Fleetbase\FleetOps\Models\Order::withoutGlobalScopes()
                ->where('company_uuid', session('company'))
                ->where(function ($query) use ($keys) {
                    $query->whereIn('uuid', $keys->where(0, 'uuid')->pluck(1)->all())
                        ->orWhereIn('transaction_uuid', $keys->where(0, 'transaction_uuid')->pluck(1)->all());
                })
                ->with('trackingNumber')
                ->get();
        } catch (\Throwable) {
            return $rows;
        }

        foreach ($missing as $index => $invoice) {
            [$column, $value] = $keyFor($invoice);
            $order            = $orders->firstWhere($column, $value);
            if (!$order) {
                continue;
            }
            $rows[$index]['order_uuid']            = $order->uuid;
            $rows[$index]['order_public_id']       = $order->public_id;
            $rows[$index]['order_tracking_number'] = data_get($order, 'trackingNumber.tracking_number');
        }

        return $rows;
    }

    protected function accountInvoicesQuery(array $context)
    {
        return \Fleetbase\Ledger\Models\Invoice::where('company_uuid', session('company'))
            ->where('customer_uuid', $context['account']->uuid)
            ->where('customer_type', Utils::getMutationType($context['account']));
    }
}
