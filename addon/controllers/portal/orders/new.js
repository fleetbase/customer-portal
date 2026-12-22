import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { restartableTask } from 'ember-concurrency';

/** What a new order starts from. It loads in the page, so the frame shows straight away. */
export default class PortalOrdersNewController extends Controller {
    @service customerPortalOrderActions;
    @service customerPortalOrderCreation;

    queryParams = ['from'];
    @tracked from = null;
    @tracked start = null;
    @tracked failed = false;

    @restartableTask *load() {
        const orders = this.customerPortalOrderActions;
        const { from } = this;
        this.start = null;
        this.failed = false;
        try {
            const [orderConfigs, places, recentOrders, copyFrom] = yield Promise.all([
                orders.loadOrderConfigs.perform(),
                orders.loadPlaces.perform().catch(() => []),
                orders.loadOrders.perform({ limit: 3 }).catch(() => []),
                from ? orders.loadOrder.perform(from).catch(() => null) : null,
            ]);
            this.customerPortalOrderCreation.start(orderConfigs ?? []);
            this.start = { orderConfigs: orderConfigs ?? [], places: places ?? [], recentOrders: recentOrders ?? [], copyFrom };
        } catch {
            this.failed = true;
        }
    }
}
