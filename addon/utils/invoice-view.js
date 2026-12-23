/**
 * What a customer reads about an invoice: whether anything is left to pay.
 * A cancelled (void) invoice never asks for money, whatever balance the API sends.
 */
const PAID = ['paid', 'refund_pending', 'partial_refund_pending'];
const VOID = ['void', 'cancelled', 'canceled'];

export function invoiceState(invoice) {
    const status = String(invoice?.status ?? '').toLowerCase();
    if (VOID.includes(status)) return 'void';
    if (status === 'refunded') return 'refunded';
    if (PAID.includes(status)) return 'paid';
    if (Number(invoice?.balance ?? 0) <= 0) return status === 'draft' ? 'draft' : 'paid';
    const due = invoice?.due_date ? new Date(invoice.due_date) : null;
    if (status === 'overdue' || (due && due.getTime() < startOfToday())) return 'overdue';
    return 'due';
}

export function isOwed(invoice) {
    return ['due', 'overdue'].includes(invoiceState(invoice));
}

/** What is left to pay: nothing unless the invoice is owed. */
export function owedAmount(invoice) {
    return isOwed(invoice) ? Number(invoice?.balance ?? 0) : 0;
}

export function daysOverdue(invoice) {
    const due = invoice?.due_date ? new Date(invoice.due_date) : null;
    if (!due) return 0;
    return Math.max(1, Math.floor((startOfToday() - new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime()) / 86400000));
}

export const STATE_TONE = { due: 'info', overdue: 'critical', paid: 'ok', refunded: '', void: '', draft: '' };

export function invoiceIdentifier(invoice) {
    return invoice?.public_id ?? invoice?.id ?? invoice?.uuid;
}

export function invoiceOrderId(invoice) {
    return invoice?.order_public_id ?? invoice?.order_uuid ?? null;
}

export function invoiceOrderLabel(invoice) {
    return invoice?.order_tracking_number ?? invoice?.order?.tracking_number?.tracking_number ?? invoice?.order_public_id ?? null;
}

function startOfToday() {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}
