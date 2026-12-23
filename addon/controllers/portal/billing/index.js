import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import { invoiceState, owedAmount, daysOverdue, STATE_TONE, invoiceIdentifier, invoiceOrderId, invoiceOrderLabel } from '../../../utils/invoice-view';

export default class PortalBillingIndexController extends Controller {
    @service fetch;
    @service intl;
    @service notifications;
    @service customerPortalFormat;

    queryParams = ['show'];

    @tracked show = 'pay';
    @tracked invoices = [];
    @tracked available = true;
    @tracked failed = false;
    @tracked loaded = false;
    @tracked downloading = null;

    @task({ restartable: true }) *load() {
        this.failed = false;
        try {
            const response = yield this.fetch.get('invoices', {}, { namespace: 'customer-portal/int/v1' });
            this.invoices = response?.invoices ?? (Array.isArray(response) ? response : []);
            this.available = response?.available !== false;
            this.loaded = true;
        } catch {
            this.failed = true;
        }
    }

    get isLoading() {
        return !this.loaded && !this.failed;
    }

    get rows() {
        const format = this.customerPortalFormat;
        return this.invoices.map((invoice) => {
            const state = invoiceState(invoice);
            const owed = owedAmount(invoice);
            return {
                invoice,
                state,
                id: invoiceIdentifier(invoice),
                number: invoice.number ?? invoiceIdentifier(invoice),
                orderId: invoiceOrderId(invoice),
                orderLabel: invoiceOrderLabel(invoice),
                due: format.day(invoice.due_date) ?? '-',
                tone: STATE_TONE[state],
                stateLabel: this.intl.t(`cp.billing.state.${state}`),
                owed,
                toPay: format.money(owed, invoice.currency),
                line: this.lineFor(invoice, state),
                isOwed: owed > 0,
                isPaid: state === 'paid',
                isOverdue: state === 'overdue',
            };
        });
    }

    lineFor(invoice, state) {
        const format = this.customerPortalFormat;
        switch (state) {
            case 'overdue':
                return this.intl.t('cp.billing.line.overdue', { days: daysOverdue(invoice) });
            case 'due':
                return invoice.due_date ? this.intl.t('cp.billing.line.due', { date: format.day(invoice.due_date) }) : this.intl.t('cp.billing.state.due');
            case 'paid':
                return invoice.paid_at ? this.intl.t('cp.billing.line.paid', { date: format.day(invoice.paid_at) }) : this.intl.t('cp.billing.state.paid');
            case 'void':
                return this.intl.t('cp.billing.line.void');
            default:
                return this.intl.t(`cp.billing.state.${state}`);
        }
    }

    get owedRows() {
        return this.rows.filter((row) => row.isOwed);
    }

    get visibleRows() {
        if (this.show === 'paid') return this.rows.filter((row) => ['paid', 'refunded'].includes(row.state));
        if (this.show === 'all') return this.rows;
        return this.owedRows;
    }

    get isPayTab() {
        return this.show !== 'paid' && this.show !== 'all';
    }

    /** "S$70.87", or one total per currency joined with "+". */
    totalOf(rows) {
        const byCurrency = new Map();
        rows.forEach((row) => byCurrency.set(row.invoice.currency, (byCurrency.get(row.invoice.currency) ?? 0) + row.owed));
        return [...byCurrency.entries()]
            .filter(([, amount]) => amount > 0)
            .map(([currency, amount]) => this.customerPortalFormat.money(amount, currency))
            .join(' + ');
    }

    get toPayTotal() {
        return this.totalOf(this.owedRows);
    }

    get overdueTotal() {
        return this.totalOf(this.owedRows.filter((row) => row.isOverdue));
    }

    get hasInvoices() {
        return this.invoices.length > 0;
    }

    get showSummary() {
        return this.show !== 'paid' && this.owedRows.length > 0;
    }

    @action setShow(show) {
        this.show = show;
    }

    @action async downloadReceipt(row) {
        this.downloading = row.id;
        try {
            await this.fetch.download(`invoices/${row.id}/pdf`, {}, { fileName: `receipt-${row.number}.pdf`, mimeType: 'application/pdf', namespace: 'ledger/public' });
        } catch {
            this.notifications.error(this.intl.t('cp.billing.download-failed'));
        } finally {
            this.downloading = null;
        }
    }
}
