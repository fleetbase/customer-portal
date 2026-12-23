import Route from '@ember/routing/route';

/** The places load in the page, so the frame and a loading state show straight away. */
export default class PortalAddressBookRoute extends Route {
    setupController(controller) {
        super.setupController(...arguments);
        controller.load.perform();
    }

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.setProperties({ query: '', editing: null, deleting: null });
        }
    }
}
