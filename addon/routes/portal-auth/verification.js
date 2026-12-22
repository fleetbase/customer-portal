import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

export default class PortalAuthVerificationRoute extends Route {
    @service session;
    @service fetch;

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

    /** An old link says so on the page, with a way back to sign in. */
    async model(params) {
        const restored = await this.session.store.restore();
        const email = restored?.email;

        try {
            const { valid } = await this.fetch.post('auth/validate-verification-session', { email, token: params.token });
            return { email, valid: Boolean(valid) };
        } catch {
            return { email, valid: false };
        }
    }

    setupController(controller, model) {
        super.setupController(...arguments);
        controller.email = model.email;
        controller.isExpired = !model.valid;
        controller.startWaiting();
    }

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.reset();
        }
    }
}
