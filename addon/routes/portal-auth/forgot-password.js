import Route from '@ember/routing/route';

export default class PortalAuthForgotPasswordRoute extends Route {
    queryParams = {
        email: {
            refreshModel: false,
        },
        reason: {
            refreshModel: false,
            replace: true,
        },
    };

    resetController(controller, isExiting) {
        if (isExiting) {
            controller.isSent = false;
            controller.error = null;
            controller.reason = null;
        }
    }
}
