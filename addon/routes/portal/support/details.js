import Route from '@ember/routing/route';

/** The ticket loads in the page, so the frame and a loading state show straight away. */
export default class PortalSupportDetailsRoute extends Route {
    model(params) {
        return { id: params.id };
    }

    setupController(controller, model) {
        super.setupController(...arguments);
        controller.reset();
        controller.load.perform(model.id);
    }
}
