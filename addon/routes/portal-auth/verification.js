import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

export default class PortalAuthVerificationRoute extends Route {
    @service session;
    @service fetch;
    @service hostRouter;

    queryParams = {
        token: {
            refreshModel: false,
            replace: true,
        },
        code: {
            refreshModel: false,
        },
        hello: {
            refreshModel: false,
        },
    };

    beforeModel(transition) {
        let { token } = transition.to.queryParams;

        return this.session.store.restore().then((restored) => {
            const { email } = restored ?? {};

            return this.fetch.post('auth/validate-verification-session', { email, token }).then(({ valid }) => {
                if (!valid) {
                    return this.hostRouter.transitionTo('customer-portal.portal-auth.login');
                }
            });
        });
    }

    async setupController(controller) {
        super.setupController(...arguments);
        const restored = await this.session.store.restore();
        controller.email = restored?.email;
    }
}
