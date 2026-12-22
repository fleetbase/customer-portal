import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { task } from 'ember-concurrency';
import { ticketState, TICKET_TONE, ticketId, ticketNumber } from '../../../utils/ticket-view';

/** The customer's support tickets: a table on a computer, rows on a phone. */
export default class CpSupportTicketsComponent extends Component {
    @service fetch;
    @service intl;
    @service customerPortalFormat;

    @tracked issues = [];
    @tracked loaded = false;
    @tracked failed = false;

    constructor() {
        super(...arguments);
        this.load.perform();
    }

    @task({ restartable: true }) *load() {
        this.failed = false;
        try {
            const response = yield this.fetch.get('issues', {}, { namespace: 'customer-portal/int/v1' });
            this.issues = response?.issues ?? (Array.isArray(response) ? response : []);
            this.loaded = true;
        } catch {
            this.failed = true;
        }
    }

    get isLoading() {
        return !this.loaded && !this.failed;
    }

    get rows() {
        return this.issues.map((issue) => {
            const state = ticketState(issue);
            return {
                id: ticketId(issue),
                title: issue.title ?? ticketNumber(issue),
                number: ticketNumber(issue),
                priority: this.label('priority', issue.priority),
                state,
                tone: TICKET_TONE[state],
                stateLabel: this.intl.t(`cp.support.state.${state}`),
                updated: this.customerPortalFormat.dayTime(issue.updated_at ?? issue.created_at) ?? '-',
                orderId: issue.order_id ?? null,
                orderLabel: issue.order_tracking_number ?? issue.order_id ?? null,
            };
        });
    }

    label(kind, value) {
        if (!value) return '-';
        const key = `cp.support.${kind}.${value}`;
        return this.intl.exists(key)
            ? this.intl.t(key)
            : String(value)
                  .replace(/[_-]+/g, ' ')
                  .replace(/^./, (c) => c.toUpperCase());
    }
}
