import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

export default class PortalAuthResetPasswordRoute extends Route {
    @service fetch;

    async model({ id }) {
        try {
            const result = await this.fetch.get('auth/validate-verification', { id });
            return { id, ...(result ?? {}) };
        } catch {
            return { id, is_valid: false };
        }
    }

    setupController(controller, model) {
        super.setupController(...arguments);
        // An old or used link says so on the page and offers a new one.
        controller.isExpired = model?.is_valid === false;
        controller.error = null;
        controller.codeError = null;
    }

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.password = null;
            controller.showPassword = false;
            controller.typedCode = false;
        }
    }
}
