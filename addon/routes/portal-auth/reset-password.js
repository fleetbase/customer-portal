import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/** The id the page takes when there is no link, only a code. */
export const BY_CODE = 'code';

export default class PortalAuthResetPasswordRoute extends Route {
    @service fetch;

    async model({ id }) {
        // `code`: the customer has the code from the email but not its link.
        if (id === BY_CODE) {
            return { id, byCode: true };
        }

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
