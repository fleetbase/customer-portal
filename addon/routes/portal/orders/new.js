import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/**
 * A new order. `?from=<order id>` starts it as a copy of an earlier order ("Order
 * again"); Stripe's checkout comes back here with `checkout_session_id` and
 * `service_quote`, and the order is sent then.
 */
export default class PortalOrdersNewRoute extends Route {
    @service customerPortalOrderCreation;

    queryParams = {
        from: { refreshModel: true },
    };

    model({ from }) {
        return { from };
    }

    setupController(controller, model) {
        super.setupController(controller, model);
        controller.load.perform();
    }

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.load.cancelAll();
            controller.from = null;
            controller.start = null;
            this.customerPortalOrderCreation.reset();
        }
    }
}
