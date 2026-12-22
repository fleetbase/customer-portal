import Route from '@ember/routing/route';

/** The choices load in the page, so the frame and a loading state show straight away. */
export default class PortalNotificationsRoute extends Route {
    setupController(controller) {
        super.setupController(...arguments);
        controller.load.perform();
    }
}
