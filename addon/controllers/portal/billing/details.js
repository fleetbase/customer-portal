import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import { invoiceState, owedAmount, daysOverdue, invoiceIdentifier, invoiceOrderId, invoiceOrderLabel } from '../../../utils/invoice-view';

const PORTAL = 'customer-portal/int/v1';
const LEDGER = 'ledger/public';

/**
 * One invoice and paying it. Paying works as Ledger's own customer invoice page
 * does (ledger/addon/components/customer-invoice.js): the gateways come from
 * Ledger's public API, a redirect gateway (Stripe Checkout) leaves the page,
 * any other records the payment with the customer's reference.
 */
export default class PortalBillingDetailsController extends Controller {
    @service fetch;
    @service intl;
    @service notifications;
    @service currentUser;
    @service customerPortalFormat;

    queryParams = ['payment'];

    @tracked payment = null;
    @tracked invoice = null;
    @tracked company = null;
    @tracked creditNotes = [];
    @tracked gateways = [];
    @tracked gatewaysLoaded = false;
    @tracked notFound = false;
    @tracked showPay = false;
    @tracked selectedGatewayId = null;
    @tracked reference = '';
    @tracked error = null;
    @tracked justPaid = false;
    @tracked pendingMessage = null;
    @tracked walletUri = null;
    @tracked walletQr = null;
    @tracked redirecting = false;
    @tracked downloading = null;

    reset() {
        this.invoice = null;
        this.company = null;
        this.creditNotes = [];
        this.gateways = [];
        this.gatewaysLoaded = false;
        this.notFound = false;
        this.showPay = false;
        this.error = null;
        this.justPaid = false;
        this.pendingMessage = null;
        this.walletUri = null;
        this.walletQr = null;
        this.redirecting = false;
        this.reference = '';
    }

    @task({ restartable: true }) *load(id) {
        if (this.payment === 'success') this.justPaid = true;
        if (this.payment === 'cancelled') this.error = this.intl.t('cp.billing.invoice.payment-cancelled');

        try {
            const response = yield this.fetch.get(`invoices/${id}`, {}, { namespace: PORTAL });
            this.invoice = response?.invoice ?? response;
            if (!this.invoice || response?.available === false) throw new Error('not found');
        } catch {
            this.notFound = true;
            return;
        }

        const publicId = this.invoice.public_id ?? id;
        try {
            const data = yield this.fetch.get(`invoices/${publicId}`, {}, { namespace: LEDGER });
            this.company = data?.company ?? null;
            this.creditNotes = (data?.credit_notes ?? []).filter((note) => Number(note.amount) > 0);
        } catch {
            // Ledger's public page is optional: the invoice still shows.
        }
        try {
            const data = yield this.fetch.get(`invoices/${publicId}/gateways`, {}, { namespace: LEDGER });
            this.gateways = data?.gateways ?? [];
            this.selectedGatewayId = this.gateways[0]?.id ?? null;
        } catch {
            this.gateways = [];
        } finally {
            this.gatewaysLoaded = true;
        }
    }

    get publicId() {
        return this.invoice?.public_id ?? invoiceIdentifier(this.invoice);
    }

    get state() {
        return invoiceState(this.invoice);
    }

    get isOwed() {
        return ['due', 'overdue'].includes(this.state);
    }

    get isVoid() {
        return this.state === 'void';
    }

    get isPaid() {
        return this.state === 'paid';
    }

    get currency() {
        return this.invoice?.currency;
    }

    money(amount) {
        return this.customerPortalFormat.money(amount, this.currency);
    }

    get number() {
        return this.invoice?.number ?? this.publicId;
    }

    /** The line over the big number: "INV-00318, due 4 January 2027". */
    get headLabel() {
        const format = this.customerPortalFormat;
        if (this.state === 'overdue') return this.intl.t('cp.billing.invoice.head-overdue', { number: this.number, days: daysOverdue(this.invoice) });
        if (this.state === 'due' && this.invoice.due_date) return this.intl.t('cp.billing.invoice.head-due', { number: this.number, date: format.longDay(this.invoice.due_date) });
        return this.number;
    }

    get headline() {
        if (this.isOwed) return this.money(owedAmount(this.invoice));
        if (this.state === 'refunded') return this.intl.t('cp.billing.state.refunded');
        if (this.isPaid) return this.intl.t('cp.billing.state.paid');
        return this.intl.t('cp.billing.invoice.nothing-to-pay');
    }

    get companyName() {
        return this.company?.name ?? this.currentUser.companyName ?? this.intl.t('cp.brand.fallback');
    }

    get companyLogo() {
        const logo = this.company?.logo_url ?? this.currentUser.company?.logo_url;
        return logo && !/no-image|placeholder/.test(logo) ? logo : null;
    }

    get companyInitials() {
        return String(this.companyName)
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((word) => word[0])
            .join('')
            .toUpperCase();
    }

    get canPayOnline() {
        return this.isOwed && this.gatewaysLoaded && this.gateways.length > 0;
    }

    get cannotPayOnline() {
        return this.isOwed && this.gatewaysLoaded && this.gateways.length === 0;
    }

    get gatewayOptions() {
        return this.gateways.map((gateway) => {
            const redirect = isRedirectGateway(gateway);
            return {
                gateway,
                id: gateway.id,
                name: gateway.name ?? this.intl.t(redirect ? 'cp.billing.invoice.card' : 'cp.billing.invoice.other-way'),
                icon: redirect ? 'credit-card' : /bank|transfer/i.test(`${gateway.driver} ${gateway.name}`) ? 'building-columns' : 'wallet',
                help: gateway.description ?? this.intl.t(redirect ? 'cp.billing.invoice.card-help' : 'cp.billing.invoice.other-help'),
                isOn: gateway.id === this.selectedGatewayId,
            };
        });
    }

    get selectedGateway() {
        return this.gateways.find((gateway) => gateway.id === this.selectedGatewayId) ?? null;
    }

    get selectedIsRedirect() {
        return isRedirectGateway(this.selectedGateway);
    }

    get bankDetails() {
        const details = this.selectedGateway?.instructions ?? this.selectedGateway?.details ?? this.selectedGateway?.config?.instructions;
        return typeof details === 'string' ? details : null;
    }

    get lines() {
        return (this.invoice?.items ?? []).map((item) => ({
            description: item.description ?? '-',
            quantity: item.quantity ?? 1,
            unit: this.money(item.unit_price ?? item.amount),
            amount: this.money(item.amount),
        }));
    }

    get credits() {
        return this.creditNotes.map((note) => ({ note, number: note.number, amount: this.money(note.amount) }));
    }

    get creditTotal() {
        const sum = this.creditNotes.reduce((total, note) => total + Number(note.amount ?? 0), 0);
        return sum > 0 ? this.money(sum) : null;
    }

    get subtotal() {
        return this.money(this.invoice?.subtotal ?? 0);
    }

    get tax() {
        return Number(this.invoice?.tax ?? 0) > 0 ? this.money(this.invoice.tax) : null;
    }

    get total() {
        return this.money(this.invoice?.total_amount ?? this.invoice?.total ?? 0);
    }

    get paid() {
        return Number(this.invoice?.amount_paid ?? 0) > 0 ? this.money(this.invoice.amount_paid) : null;
    }

    get balance() {
        return this.money(owedAmount(this.invoice));
    }

    get orderId() {
        return invoiceOrderId(this.invoice);
    }

    get orderLabel() {
        return invoiceOrderLabel(this.invoice);
    }

    get billedTo() {
        return this.invoice?.customer?.name ?? this.invoice?.customer_name;
    }

    get dateLabel() {
        return this.customerPortalFormat.longDay(this.invoice?.date ?? this.invoice?.created_at);
    }

    get dueLabel() {
        return this.customerPortalFormat.longDay(this.invoice?.due_date);
    }

    get paidLabel() {
        return this.justPaid && this.invoice?.paid_at ? this.customerPortalFormat.day(this.invoice.paid_at) : null;
    }

    @action openPay() {
        this.showPay = true;
        this.error = null;
        this.justPaid = false;
        this.pendingMessage = null;
    }

    @action closePay() {
        this.showPay = false;
        this.error = null;
    }

    @action selectGateway(id) {
        this.selectedGatewayId = id;
    }

    @action setReference(event) {
        this.reference = event.target.value;
    }

    @task({ drop: true }) *pay() {
        this.error = null;
        if (!this.selectedGatewayId) {
            this.error = this.intl.t('cp.billing.invoice.no-online');
            return;
        }
        try {
            const data = yield this.fetch.post(`invoices/${this.publicId}/pay`, { gateway_id: this.selectedGatewayId, reference: this.reference || null }, { namespace: LEDGER });
            const url = data?.payment_url ?? data?.payment_uri ?? data?.checkout_url ?? data?.data?.taler_pay_uri;
            const qr = data?.qr_image ?? data?.data?.qr_image ?? null;

            if (typeof url === 'string' && url.startsWith('taler')) {
                this.walletUri = url;
                this.walletQr = qr ? (qr.startsWith('data:') || qr.startsWith('http') ? qr : `data:image/png;base64,${qr}`) : null;
                this.pendingMessage = data?.message ?? this.intl.t('cp.billing.invoice.wallet-ready');
                return;
            }
            if (url) {
                this.redirecting = true;
                window.location.href = url;
                return;
            }
            if (data?.payment_status === 'pending') {
                this.pendingMessage = data?.message ?? this.intl.t('cp.billing.invoice.pending');
                this.showPay = false;
                return;
            }
            this.invoice = { ...this.invoice, ...(data?.invoice ?? {}) };
            this.justPaid = true;
            this.showPay = false;
        } catch (error) {
            this.error = error?.message ?? this.intl.t('cp.billing.invoice.payment-failed-text');
        }
    }

    @action async download(note) {
        const isNote = typeof note?.number === 'string';
        const number = isNote ? note.number : this.number;
        this.downloading = number;
        try {
            await this.fetch.download(
                `invoices/${this.publicId}/${isNote ? `credit-notes/${encodeURIComponent(number)}/` : ''}pdf`,
                {},
                {
                    fileName: `${isNote ? 'credit-note' : this.isPaid ? 'receipt' : 'invoice'}-${number}.pdf`,
                    mimeType: 'application/pdf',
                    namespace: LEDGER,
                }
            );
        } catch {
            this.notifications.error(this.intl.t('cp.billing.download-failed'));
        } finally {
            this.downloading = null;
        }
    }
}

function isRedirectGateway(gateway) {
    return ['stripe', 'checkout', 'qpay', 'paypal'].some((name) =>
        String(gateway?.driver ?? '')
            .toLowerCase()
            .includes(name)
    );
}
