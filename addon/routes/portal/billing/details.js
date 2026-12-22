import Route from '@ember/routing/route';

/** The invoice loads in the page: the portal API for the invoice, Ledger's public API for paying it. */
export default class PortalBillingDetailsRoute extends Route {
    model(params) {
        return { id: params.id };
    }

    setupController(controller, model) {
        super.setupController(...arguments);
        controller.reset();
        controller.load.perform(model.id);
    }
}
