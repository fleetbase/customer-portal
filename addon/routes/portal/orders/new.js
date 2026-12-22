import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/**
 * A new order. `?from=<order id>` starts it as a copy of an earlier order ("Order
 * again"); Stripe's checkout comes back here with `checkout_session_id` and
 * `service_quote`, and the order is sent then.
 */
export default class PortalOrdersNewRoute extends Route {
    @service customerPortalOrderActions;
    @service customerPortalOrderCreation;

    queryParams = {
        from: { refreshModel: true },
    };

    async model({ from }) {
        const orders = this.customerPortalOrderActions;
        const [orderConfigs, places, recentOrders, copyFrom] = await Promise.all([
            orders.loadOrderConfigs.perform(),
            orders.loadPlaces.perform().catch(() => []),
            orders.loadOrders.perform({ limit: 3 }).catch(() => []),
            from ? orders.loadOrder.perform(from).catch(() => null) : null,
        ]);
        this.customerPortalOrderCreation.start(orderConfigs ?? []);
        return { orderConfigs: orderConfigs ?? [], places: places ?? [], recentOrders: recentOrders ?? [], copyFrom };
    }

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.from = null;
            this.customerPortalOrderCreation.reset();
        }
    }
}
