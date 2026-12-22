/** What a customer reads about a support ticket. */
const CLOSED = ['resolved', 'closed', 'completed', 'canceled', 'cancelled', 'duplicate'];
const WAITING = ['requires-update', 'requires_update', 'awaiting-customer', 'awaiting_customer', 'pending-customer', 'waiting'];
const WORKING = ['in-progress', 'in_progress', 'in-review', 'in_review', 'escalated', 'backlogged', 'pending-review'];

export function ticketState(issue) {
    const status = String(issue?.status ?? '').toLowerCase();
    if (CLOSED.includes(status)) return 'closed';
    if (WAITING.includes(status)) return 'waiting';
    if (WORKING.includes(status)) return 'working';
    return 'open';
}

export const TICKET_TONE = { closed: '', waiting: 'warn', working: 'info', open: 'info' };

export function ticketId(issue) {
    return issue?.public_id ?? issue?.uuid ?? issue?.id ?? issue?.issue_id;
}

export function ticketNumber(issue) {
    return issue?.issue_id ?? issue?.public_id ?? issue?.id;
}

/** The categories a customer may pick (the server accepts these, see SupportController). */
export const TICKET_CATEGORIES = ['customer_complaint', 'service_quality', 'billing_discrepancies', 'customer_communication', 'order_errors'];
export const TICKET_PRIORITIES = ['low', 'medium', 'high', 'critical'];
