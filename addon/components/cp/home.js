import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import { orderStage, orderStops, orderPins, orderIdentifier, trackingNumber, driverCoordinates, isActiveOrder } from '../../utils/order-view';
import { valueFor, arrayFor } from '../../utils/model-access';

const NAMESPACE = 'customer-portal/int/v1';
const LAYOUT_OPTION = 'customer-portal:home-layout';
const OWN_WIDGETS = /^customer-portal-/;
const CLOSED_TICKETS = ['completed', 'resolved', 'closed', 'canceled', 'cancelled', 'done', 'duplicate'];
const SETTLED_INVOICES = ['paid', 'void', 'voided', 'cancelled', 'canceled', 'draft', 'refunded', 'written_off'];

/** The sections of Home, in their first order; on by default unless `off`. */
const SECTIONS = [
    { id: 'live', key: 'cp.home.section.live' },
    { id: 'needs', key: 'cp.home.section.needs' },
    { id: 'recent', key: 'cp.home.section.recent' },
    { id: 'counts', key: 'cp.home.section.counts', off: true },
    { id: 'invoices', key: 'cp.home.section.invoices', off: true },
    { id: 'tickets', key: 'cp.home.section.tickets', off: true },
];

/**
 * Home A, "what is happening": the delivery on the way now, what needs the
 * customer, and recent orders. Each person can hide, show and reorder the
 * sections (counts, unpaid invoices, open tickets and cards other extensions
 * add start hidden); the order is kept in their own options.
 */
export default class CpHomeComponent extends Component {
    @service fetch;
    @service intl;
    @service currentUser;
    @service customerSession;
    @service customerPortalFormat;
    @service customerPortalOrderActions;
    @service('universe/widget-service') widgetService;

    @tracked orders = [];
    @tracked invoices = [];
    @tracked tickets = [];
    @tracked ordersFailed = false;
    @tracked invoicesFailed = false;
    @tracked layout = null;
    @tracked arranging = false;
    @tracked draftSections = [];
    @tracked dragging = null;

    constructor() {
        super(...arguments);
        this.layout = this.currentUser.getOption?.(LAYOUT_OPTION) ?? null;
        this.loadOrders.perform();
        this.loadInvoices.perform();
        this.loadTickets.perform();
    }

    @task *loadOrders() {
        try {
            const orders = yield this.customerPortalOrderActions.loadOrders.perform({});
            this.orders = arrayFor(orders);
            this.ordersFailed = false;
        } catch {
            this.ordersFailed = true;
        }
    }

    @task *loadInvoices() {
        try {
            const response = yield this.fetch.get('invoices', {}, { namespace: NAMESPACE });
            this.invoices = arrayFor(response?.invoices ?? response);
            this.invoicesFailed = false;
        } catch {
            this.invoicesFailed = true;
        }
    }

    @task *loadTickets() {
        try {
            const response = yield this.fetch.get('issues', {}, { namespace: NAMESPACE });
            this.tickets = arrayFor(response?.issues ?? response);
        } catch {
            this.tickets = [];
        }
    }

    @action reload() {
        this.loadOrders.perform();
        this.loadInvoices.perform();
        this.loadTickets.perform();
    }

    get firstName() {
        const name = this.currentUser.name || this.customerSession.get('name') || '';
        return String(name).split(/\s+/)[0];
    }

    get greeting() {
        if (this.isNewCustomer) return this.intl.t('cp.home.welcome', { name: this.firstName });
        const hour = new Date().getHours();
        const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening';
        return this.intl.t(`cp.home.good-${part}`, { name: this.firstName });
    }

    get isNewCustomer() {
        return !this.loadOrders.isRunning && !this.ordersFailed && this.orders.length === 0;
    }

    get canArrange() {
        return !this.loadOrders.isRunning && !this.isNewCustomer;
    }

    /* The delivery on the way now, else the next one booked. */
    get liveOrder() {
        const active = this.orders.filter((order) => isActiveOrder(order));
        return active.find((order) => orderStage(order) === 'moving') ?? active.find((order) => orderStage(order) === 'dispatched') ?? null;
    }

    get liveIsMoving() {
        return this.liveOrder && orderStage(this.liveOrder) === 'moving';
    }

    get liveId() {
        return orderIdentifier(this.liveOrder);
    }

    get liveTracking() {
        return trackingNumber(this.liveOrder);
    }

    get liveHeadline() {
        return this.customerPortalFormat.headline(this.liveOrder);
    }

    get liveTo() {
        const stops = orderStops(this.liveOrder);
        return stops.length > 1 ? stops[stops.length - 1].label : null;
    }

    get livePins() {
        return orderPins(this.liveOrder);
    }

    get liveRoute() {
        return arrayFor(valueFor(this.liveOrder, 'tracker_data.route.coordinates'))
            .map((point) => valueFor(point, 'coordinates') ?? point)
            .filter((point) => Array.isArray(point));
    }

    get liveDriver() {
        return driverCoordinates(this.liveOrder);
    }

    get nextScheduled() {
        return this.orders
            .filter((order) => orderStage(order) === 'scheduled' && valueFor(order, 'scheduled_at'))
            .sort((a, b) => new Date(valueFor(a, 'scheduled_at')) - new Date(valueFor(b, 'scheduled_at')))
            .find((order) => new Date(valueFor(order, 'scheduled_at')) >= new Date(Date.now() - 3600 * 1000));
    }

    /* Booked, its time has come or none was set, and no driver has it yet. */
    get waitingOrder() {
        return this.nextScheduled ? null : (this.orders.find((order) => orderStage(order) === 'scheduled') ?? null);
    }

    get waitingId() {
        return orderIdentifier(this.waitingOrder);
    }

    get waitingText() {
        const stops = orderStops(this.waitingOrder);
        const place = stops.length ? stops[stops.length - 1].label : null;
        const at = valueFor(this.waitingOrder, 'scheduled_at');
        return [place ? this.intl.t('cp.home.to-place', { place }) : null, at ? this.customerPortalFormat.dayTime(at) : null].filter(Boolean).join(', ');
    }

    get nextDeliveryText() {
        const next = this.nextScheduled;
        return next ? this.intl.t('cp.home.next-delivery', { when: this.customerPortalFormat.when(valueFor(next, 'scheduled_at')) }) : this.intl.t('cp.home.nothing-booked');
    }

    get recentOrders() {
        const live = this.liveOrder;
        return this.orders.filter((order) => order !== live).slice(0, 3);
    }

    /* Invoices and tickets that need the customer, most urgent first. */
    get unpaidInvoices() {
        const today = new Date();
        return this.invoices
            .filter((invoice) => !SETTLED_INVOICES.includes(String(valueFor(invoice, 'status') ?? '').toLowerCase()) && Number(valueFor(invoice, 'balance') ?? 0) > 0)
            .map((invoice) => {
                const due = this.customerPortalFormat.toDate(valueFor(invoice, 'due_date'));
                const days = due ? Math.floor((today - due) / 86400000) : 0;
                const overdue = due && days > 0;
                return {
                    id: valueFor(invoice, 'public_id') ?? valueFor(invoice, 'uuid'),
                    number: valueFor(invoice, 'number'),
                    overdue,
                    due,
                    when: overdue
                        ? this.intl.t('cp.home.overdue-by', { days })
                        : due
                          ? this.intl.t('cp.home.due-on', { day: this.customerPortalFormat.day(due) })
                          : this.intl.t('cp.home.to-pay'),
                    amount: this.customerPortalFormat.money(valueFor(invoice, 'balance'), valueFor(invoice, 'currency')),
                };
            })
            .sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));
    }

    get openTickets() {
        return this.tickets
            .filter((ticket) => !CLOSED_TICKETS.includes(String(valueFor(ticket, 'status') ?? '').toLowerCase()))
            .map((ticket) => ({
                id: valueFor(ticket, 'public_id') ?? valueFor(ticket, 'uuid'),
                title: valueFor(ticket, 'title') ?? valueFor(ticket, 'report') ?? valueFor(ticket, 'public_id'),
                status: valueFor(ticket, 'status'),
                when: this.intl.t('cp.home.updated', { when: this.customerPortalFormat.dayTime(valueFor(ticket, 'updated_at') ?? valueFor(ticket, 'created_at')) }),
            }));
    }

    get needs() {
        const invoices = this.unpaidInvoices.slice(0, 3).map((invoice) => ({
            route: 'portal.billing.details',
            model: invoice.id,
            icon: 'file-invoice-dollar',
            tone: invoice.overdue ? 'is-alert' : '',
            title: invoice.overdue ? this.intl.t('cp.home.invoice-overdue', { days: Math.max(1, Math.floor((new Date() - invoice.due) / 86400000)) }) : this.intl.t('cp.home.invoice-due'),
            text: `${invoice.number}${invoice.overdue ? '' : `, ${invoice.when}`}`,
            amount: invoice.amount,
        }));
        const tickets = this.openTickets
            .filter((ticket) => ['requires-update', 'requires_update', 'pending-review', 'waiting', 'awaiting-customer'].includes(String(ticket.status).toLowerCase()))
            .slice(0, 2)
            .map((ticket) => ({ route: 'portal.support.details', model: ticket.id, icon: 'comment', tone: 'is-info', title: this.intl.t('cp.home.support-waiting'), text: ticket.title }));
        const draft = this.currentUser.getOption?.('customer-portal:order-draft');
        const unfinished = draft
            ? [
                  {
                      route: 'portal.orders.new',
                      icon: 'pen',
                      tone: '',
                      title: this.intl.t('cp.home.order-unfinished'),
                      text: draft.summary ?? this.customerPortalFormat.dayTime(draft.saved_at) ?? '',
                  },
              ]
            : [];
        return [...invoices, ...tickets, ...unfinished];
    }

    get counts() {
        return {
            active: this.orders.filter((order) => isActiveOrder(order)).length,
            completed: this.orders.filter((order) => orderStage(order) === 'done').length,
            unpaid: this.unpaidInvoices.length,
            tickets: this.openTickets.length,
        };
    }

    /* Layout */
    get extensionWidgets() {
        try {
            return arrayFor(this.widgetService.getWidgets('customer-portal')).filter((widget) => !OWN_WIDGETS.test(widget.id ?? ''));
        } catch {
            return [];
        }
    }

    get allSections() {
        return [
            ...SECTIONS.map((section) => ({ id: section.id, label: this.intl.t(section.key), on: !section.off })),
            ...this.extensionWidgets.map((widget) => ({ id: `ext:${widget.id}`, label: widget.name ?? widget.id, on: false, widget })),
        ];
    }

    /** The saved order and switches applied to every known section; new sections join at the end. */
    sectionsFrom(layout) {
        const known = new Map(this.allSections.map((section) => [section.id, section]));
        const ordered = [];
        arrayFor(layout).forEach((saved) => {
            const section = known.get(saved?.id);
            if (section) {
                ordered.push({ ...section, on: Boolean(saved.on) });
                known.delete(saved.id);
            }
        });
        return [...ordered, ...known.values()];
    }

    get sections() {
        return this.sectionsFrom(this.layout);
    }

    /** The sections shown, without empty ones; on a computer a delivery and "Needs you" right after it sit side by side. */
    get visibleSections() {
        const shown = this.sections.filter((section) => section.on && !(section.id === 'needs' && !this.needs.length && !this.invoicesFailed));
        return shown.map((section, index) => {
            const next = shown[index + 1];
            const previous = shown[index - 1];
            let pair = '';
            if (section.id === 'live' && next?.id === 'needs') pair = 'is-left';
            if (section.id === 'needs' && previous?.id === 'live') pair = 'is-right';
            return { ...section, pair };
        });
    }

    @action openArrange() {
        this.draftSections = this.sections.map((section) => ({ ...section }));
        this.arranging = true;
    }

    @action closeArrange() {
        this.arranging = false;
    }

    @action toggleSection(id) {
        this.draftSections = this.draftSections.map((section) => (section.id === id ? { ...section, on: !section.on } : section));
    }

    @action move(id, step) {
        const list = [...this.draftSections];
        const from = list.findIndex((section) => section.id === id);
        const to = Math.min(Math.max(from + step, 0), list.length - 1);
        if (from === to) return;
        const [section] = list.splice(from, 1);
        list.splice(to, 0, section);
        this.draftSections = list;
    }

    @action dragStart(id, event) {
        this.dragging = id;
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
    }

    @action dragOver(id, event) {
        event.preventDefault();
        if (!this.dragging || this.dragging === id) return;
        const list = [...this.draftSections];
        const from = list.findIndex((section) => section.id === this.dragging);
        const to = list.findIndex((section) => section.id === id);
        const [section] = list.splice(from, 1);
        list.splice(to, 0, section);
        this.draftSections = list;
    }

    @action dragEnd() {
        this.dragging = null;
    }

    @action resetArrange() {
        this.draftSections = this.sectionsFrom(null);
    }

    @action saveArrange() {
        const layout = this.draftSections.map(({ id, on }) => ({ id, on }));
        this.layout = layout;
        this.currentUser.setOption?.(LAYOUT_OPTION, layout);
        this.arranging = false;
    }
}
