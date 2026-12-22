import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { restartableTask, task, timeout } from 'ember-concurrency';
import { orderStage, isActiveOrder, orderStops, orderPins, orderIdentifier, placeCoordinates } from '../../../utils/order-view';
import { valueFor } from '../../../utils/model-access';

const PAGE = 25;
const EMPTY_FILTERS = { status: '', type: '', from: '', to: '', place: '', sort: 'newest' };

/**
 * Orders: search, Active / Delivered / All, a filter sheet, a table or cards, and a map.
 *
 * The API filters by search text and by active or delivered, a page of 25 at a time;
 * "Show more" adds the next page. The filter sheet (status, type, dates, place, sort)
 * works on the orders loaded.
 */
export default class PortalOrdersIndexController extends Controller {
    @service customerPortalOrderActions;
    @service customerPortalFormat;
    @service hostRouter;
    @service intl;
    @service currentUser;
    @service notifications;

    queryParams = ['query', 'show', 'view'];

    @tracked query = '';
    @tracked show = 'active';
    @tracked view = 'list';
    @tracked hasMore = false;
    @tracked nextOffset = 0;
    @tracked orders = [];
    @tracked summary = null;
    @tracked configs = null;
    @tracked error = null;
    @tracked loaded = false;
    @tracked filters = { ...EMPTY_FILTERS };
    @tracked draftFilters = { ...EMPTY_FILTERS };
    @tracked filterOpen = false;
    @tracked selectedId = null;

    start() {
        this.load.perform();
        this.loadSide.perform();
    }

    stop() {
        this.load.cancelAll();
        this.search.cancelAll();
        this.filterOpen = false;
    }

    get pageParams() {
        return {
            query: this.query?.trim(),
            completed: this.show === 'done' ? 1 : null,
            active: this.show === 'active' ? 1 : null,
            limit: PAGE,
        };
    }

    /** The first page, for the search and the segment as they are now. */
    @restartableTask *load() {
        this.error = null;
        this.loadMore.cancelAll();
        try {
            const page = yield this.customerPortalOrderActions.loadOrderPage.perform({ ...this.pageParams, offset: 0 });
            this.orders = page.orders;
            this.hasMore = page.hasMore;
            this.nextOffset = page.nextOffset;
        } catch (error) {
            this.error = error;
        } finally {
            this.loaded = true;
        }
    }

    /** The counts and the order types: neither stops the list showing when it fails. */
    @task *loadSide() {
        try {
            this.summary = yield this.customerPortalOrderActions.loadOrderSummary.perform();
        } catch {
            this.summary = null;
        }
        try {
            const configs = yield this.customerPortalOrderActions.loadOrderConfigs.perform();
            this.configs = Array.isArray(configs) ? configs : (configs?.toArray?.() ?? configs?.order_configs ?? []);
        } catch {
            this.configs = null;
        }
    }

    @restartableTask *search(value) {
        yield timeout(300);
        this.query = value;
        yield this.load.perform();
    }

    get isLoading() {
        return !this.loaded || (this.load.isRunning && !this.orders.length);
    }

    /** Ordering is off when the courier offers no order type to customers. */
    get orderingOff() {
        return Array.isArray(this.configs) && this.configs.length === 0;
    }

    get brandName() {
        return this.currentUser.companyName || this.intl.t('cp.brand.fallback');
    }

    get hasFilters() {
        return this.filterCount > 0;
    }

    /** Nothing at all yet: no search, no filter, and the API has no order for this account. */
    get hasNoOrders() {
        if (this.query || this.hasFilters || this.orders.length) return false;
        return this.summary ? Number(this.summary.total) === 0 : this.show === 'all';
    }

    get emptyTitle() {
        return this.intl.t(`cp.orders.none-in.${this.show}`);
    }

    get typeOptions() {
        const names = new Map();
        (this.configs ?? []).forEach((config) => {
            const key = valueFor(config, 'key') ?? valueFor(config, 'namespace');
            const name = valueFor(config, 'name');
            if (key || name) names.set(key ?? name, name ?? key);
        });
        this.orders.forEach((order) => {
            const key = valueFor(order, 'type');
            if (key && !names.has(key)) names.set(key, valueFor(order, 'order_config.name') ?? humanize(key));
        });
        return [...names.entries()].map(([value, label]) => ({ value, label }));
    }

    get placeOptions() {
        const places = new Map();
        this.orders.forEach((order) => orderStops(order).forEach((stop) => stop.label && places.set(stop.label, stop.label)));
        return [...places.keys()].sort();
    }

    get stageOptions() {
        return ['scheduled', 'dispatched', 'moving', 'done', 'failed', 'cancelled'].map((value) => ({ value, label: this.intl.t(`cp.order.stage.${value}`) }));
    }

    get activeCount() {
        return this.summary?.active ?? this.orders.filter(isActiveOrder).length;
    }

    /** The orders the segment and the filter sheet leave, in the chosen order. */
    get visibleOrders() {
        return this.filterOrders(this.filters);
    }

    filterOrders(filters) {
        const { status, type, from, to, place, sort } = filters;
        const fromDate = from ? new Date(`${from}T00:00:00`) : null;
        const toDate = to ? new Date(`${to}T23:59:59`) : null;

        const list = this.orders.filter((order) => {
            const stage = orderStage(order);
            if (this.show === 'active' && !isActiveOrder(order)) return false;
            if (this.show === 'done' && stage !== 'done') return false;
            if (status && stage !== status) return false;
            if (type && valueFor(order, 'type') !== type) return false;
            const when = new Date(valueFor(order, 'scheduled_at') ?? valueFor(order, 'created_at'));
            if (fromDate && when < fromDate) return false;
            if (toDate && when > toDate) return false;
            if (place && !orderStops(order).some((stop) => stop.label === place)) return false;
            return true;
        });

        const time = (order) => new Date(valueFor(order, 'scheduled_at') ?? valueFor(order, 'created_at')).getTime() || 0;
        if (sort === 'soonest') list.sort((a, b) => time(a) - time(b));
        else if (sort === 'latest') list.sort((a, b) => time(b) - time(a));
        return list;
    }

    get filterCount() {
        const { status, type, from, to, place, sort } = this.filters;
        return [status, type, from || to, place, sort !== 'newest' ? sort : ''].filter(Boolean).length;
    }

    get draftMatchCount() {
        return this.filterOrders(this.draftFilters).length;
    }

    get canShowMore() {
        return this.hasMore;
    }

    get totalForSegment() {
        if (!this.summary) return null;
        return this.show === 'done' ? this.summary.completed : this.show === 'all' ? this.summary.total : this.summary.active;
    }

    get isMap() {
        return this.view === 'map';
    }

    get selectedOrder() {
        const list = this.visibleOrders;
        return list.find((order) => orderIdentifier(order) === this.selectedId) ?? list[0] ?? null;
    }

    /** One pin per order where it goes; the chosen order shows all its stops. */
    get mapPins() {
        const selected = this.selectedOrder;
        const pins = [];
        this.visibleOrders.forEach((order, index) => {
            const id = orderIdentifier(order);
            if (order === selected) {
                orderPins(order).forEach((pin) => pins.push({ ...pin, orderId: id }));
                return;
            }
            const stops = orderStops(order).filter((stop) => stop.coordinates);
            const last = stops[stops.length - 1];
            if (last) pins.push({ id: `${id}-end`, orderId: id, coordinates: last.coordinates, label: String(index + 1), title: last.label });
        });
        return pins;
    }

    get mapRoute() {
        const selected = this.selectedOrder;
        if (!selected) return [];
        const road = (valueFor(selected, 'tracker_data.route.coordinates') ?? [])
            .map((point) => valueFor(point, 'coordinates') ?? point)
            .filter((point) => Array.isArray(point) && point.length === 2)
            .map(([lat, lng]) => [Number(lat), Number(lng)]);
        return road;
    }

    /** The stops the map finds a road through when the tracker has none: the selected order's, never every pin's. */
    get mapStops() {
        return this.selectedOrder
            ? orderStops(this.selectedOrder)
                  .map((stop) => placeCoordinates(stop.place))
                  .filter(Boolean)
            : [];
    }

    @action onSearchInput(event) {
        this.search.perform(event.target.value);
    }

    @action clearSearch() {
        this.search.cancelAll();
        this.query = '';
        this.load.perform();
    }

    @action setShow(value) {
        if (this.show === value) return;
        this.show = value;
        this.load.perform();
    }

    @action toggleView() {
        this.view = this.isMap ? 'list' : 'map';
    }

    @action showMore() {
        this.loadMore.perform();
    }

    /** The next page, added under the orders shown; an order already shown is not added twice. */
    @task({ drop: true }) *loadMore() {
        try {
            const page = yield this.customerPortalOrderActions.loadOrderPage.perform({ ...this.pageParams, offset: this.nextOffset });
            const seen = new Set(this.orders.map((order) => orderIdentifier(order)));
            this.orders = [...this.orders, ...page.orders.filter((order) => !seen.has(orderIdentifier(order)))];
            this.hasMore = page.hasMore;
            this.nextOffset = page.nextOffset;
        } catch (error) {
            this.error = null;
            this.notifications.serverError(error);
        }
    }

    @action retry() {
        this.load.perform();
        if (!this.summary || !this.configs) this.loadSide.perform();
    }

    @action openFilter() {
        this.draftFilters = { ...this.filters };
        this.filterOpen = true;
    }

    @action closeFilter() {
        this.filterOpen = false;
    }

    @action setDraft(key, event) {
        this.draftFilters = { ...this.draftFilters, [key]: event?.target ? event.target.value : event };
    }

    @action clearFilters() {
        this.draftFilters = { ...EMPTY_FILTERS };
        this.filters = { ...EMPTY_FILTERS };
        this.filterOpen = false;
    }

    @action applyFilters() {
        this.filters = { ...this.draftFilters };
        this.filterOpen = false;
    }

    @action selectOrder(order) {
        this.selectedId = orderIdentifier(order);
    }

    @action selectPin(pin) {
        if (pin?.orderId) this.selectedId = pin.orderId;
    }
}

function humanize(text) {
    const words = String(text ?? '')
        .replace(/[_-]+/g, ' ')
        .trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}
