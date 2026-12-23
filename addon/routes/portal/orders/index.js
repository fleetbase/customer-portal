import Route from '@ember/routing/route';

/**
 * The order list. The controller loads the orders itself, so the page shows grey
 * lines while it waits and a note with Try again when the API fails, instead of
 * a blank page or an error page.
 */
export default class PortalOrdersIndexRoute extends Route {
    queryParams = {
        query: { refreshModel: false },
        show: { refreshModel: false },
        view: { refreshModel: false },
    };

    setupController(controller) {
        super.setupController(...arguments);
        controller.start();
    }

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.stop();
        }
    }
}
