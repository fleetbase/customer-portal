import Route from '@ember/routing/route';

/**
 * One order. The controller loads it, so the page shows grey lines while it waits
 * and "We cannot find this order" when the API says no, and it refreshes the order
 * every 30 seconds while it is on the way.
 */
export default class PortalOrdersDetailsRoute extends Route {
    model({ id }) {
        return { id };
    }

    setupController(controller, model) {
        super.setupController(controller, model);
        controller.open(model.id);
    }

    resetController(controller) {
        controller.close();
    }
}
