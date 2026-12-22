import Controller, { inject as controller } from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';

const CUSTOMER_PORTAL_NAMESPACE = 'customer-portal/int/v1';

/** Whether a path stays on this site: `//host` and `/\\host` would leave it. */
function isLocalPath(path) {
    return typeof path === 'string' && /^\/(?![/\\])/.test(path);
}

export default class PortalAuthLoginController extends Controller {
    @controller('portal-auth.forgot-password') forgotPasswordController;
    @service notifications;
    @service urlSearchParams;
    @service session;
    @service hostRouter;
    @service intl;
    @service fetch;

    queryParams = ['redirect', 'changed'];

    /** The page of this site to go back to after login. */
    @tracked redirect = null;

    /** Set after a new password was saved: the page says so. */
    @tracked changed = null;

    /**
     * Why the last try failed, shown above the form: `bad` (email and password do not
     * match), `three` (three tries in a row), `console` (a staff account), `net` (no answer).
     */
    @tracked notice = null;

    /** The password field shows what is typed. */
    @tracked showPassword = false;

    /** A link from an email or another page sent the customer here. */
    get cameFromLink() {
        return isLocalPath(this.redirect) && this.redirect.split('?')[0] !== '/customer-portal';
    }

    /**
     * Whether or not to remember the users session
     *
     * @var {Boolean}
     */
    @tracked rememberMe = false;

    /**
     * The identity to authenticate with
     *
     * @var {String}
     */
    @tracked identity = null;

    /**
     * The password to authenticate with
     *
     * @var {String}
     */
    @tracked password = null;

    /**
     * Login is validating user input
     *
     * @var {Boolean}
     */
    @tracked isValidating = false;

    /**
     * Login is processing
     *
     * @var {Boolean}
     */
    @tracked isLoading = false;

    /**
     * If the connection or requesst it taking too long
     *
     * @var {Boolean}
     */
    @tracked isSlowConnection = false;

    /**
     * Interval to determine when to timeout the request
     *
     * @var {Integer}
     */
    @tracked timeout = null;

    /**
     * Number of failed login attempts
     *
     * @var {Integer}
     */
    @tracked failedAttempts = 0;

    /**
     * Authentication token.
     *
     * @memberof AuthPortalLoginController
     */
    @tracked token;

    /**
     * Action to login user.
     *
     * @param {Event} event
     * @return {void}
     * @memberof AuthPortalLoginController
     */
    @action async login(event) {
        // firefox patch
        event.preventDefault();
        // get user credentials
        const { identity, password, rememberMe } = this;

        // If no identity error
        if (!identity) {
            return this.notifications.warning(this.intl.t('auth.login.no-identity-notification'));
        }

        // If no password error
        if (!password) {
            return this.notifications.warning(this.intl.t('auth.login.no-password-notification'));
        }

        // start loader
        this.set('isLoading', true);
        this.notice = null;
        this.changed = null;
        // set where to redirect on login
        this.setRedirect();

        // Submit the password first. The server only starts a two-factor session once the
        // password checks out, so the emailed/SMS code can never stand in for it.
        let response;
        try {
            response = await this.fetch.post('auth/login', { identity, password, remember: rememberMe }, { namespace: CUSTOMER_PORTAL_NAMESPACE });
        } catch (error) {
            return this.handleLoginError(error, identity);
        }

        if (response?.isEnabled === true && response.twoFaSession) {
            return this.session.store
                .persist({ identity })
                .then(() => {
                    return this.hostRouter.transitionTo('customer-portal.portal-auth.two-fa', { queryParams: { token: response.twoFaSession } }).then(() => {
                        this.reset('success');
                    });
                })
                .catch((error) => {
                    this.notifications.serverError(error);
                    this.reset('error');

                    throw error;
                });
        }

        // Establish the session with the token just issued, rather than sending the
        // password a second time.
        try {
            await this.session.authenticate('authenticator:fleetbase', { identity, authToken: response?.token }, rememberMe, 'auth/login', { namespace: CUSTOMER_PORTAL_NAMESPACE });
        } catch (error) {
            return this.handleLoginError(error, identity);
        }

        if (this.session.isAuthenticated) {
            this.success();
        }
    }

    /**
     * Route a failed login to the right follow-up.
     *
     * @param {Error} error
     * @param {String} identity
     * @return {void}
     */
    handleLoginError(error, identity) {
        this.failedAttempts++;

        // Handle unverified user
        if (error.toString().includes('not verified')) {
            return this.sendUserForEmailVerification(identity);
        }

        // Handle password reset required
        if (error.toString().includes('reset required')) {
            return this.sendUserForPasswordReset(identity);
        }

        return this.failure(error);
    }

    @action toggleShowPassword() {
        this.showPassword = !this.showPassword;
    }

    /** The courier's public tracking page, which needs no account. */
    @action trackOrder() {
        return this.hostRouter.transitionTo('virtual', 'track-order');
    }

    /**
     * Transition to forgot password screen, if email is set - set it.
     */
    @action forgotPassword() {
        return this.hostRouter.transitionTo('customer-portal.portal-auth.forgot-password').then(() => {
            if (this.identity) {
                this.forgotPasswordController.email = this.identity;
            }
        });
    }

    /**
     * Creates an email verification session and transitions user to verification route.
     *
     * @param {String} email
     * @return {Promise<Transition>}
     * @memberof AuthPortalLoginController
     */
    @action sendUserForEmailVerification(email) {
        return this.fetch.post('auth/create-verification-session', { email, send: true }).then(({ token, session }) => {
            return this.session.store.persist({ email }).then(() => {
                this.notifications.warning(this.intl.t('auth.login.unverified-notification'));
                return this.hostRouter.transitionTo('customer-portal.portal-auth.verification', { queryParams: { token, hello: session } }).then(() => {
                    this.reset('error');
                });
            });
        });
    }

    /**
     * Sends user to forgot password flow.
     *
     * @param {String} email
     * @return {Promise<Transition>}
     * @memberof AuthPortalLoginController
     */
    @action sendUserForPasswordReset(email) {
        return this.hostRouter.transitionTo('customer-portal.portal-auth.forgot-password', { queryParams: { email, reason: 'reset' } }).then(() => {
            this.reset('error');
        });
    }

    /**
     * Transition the user back to console.
     *
     * @memberof PortalAuthLoginController
     */
    @action transitionToConsole() {
        this.hostRouter.transitionTo('auth.login');
    }

    /** Which notice a failed sign-in shows. */
    noticeFor(error) {
        const message = String(error?.message ?? error ?? '');

        if (/console users|console_login_not_allowed/i.test(message)) {
            return 'console';
        }

        if (/failed to fetch|networkerror|network request|load failed|timed? ?out/i.test(message) || error?.status === 0) {
            return 'net';
        }

        return this.failedAttempts >= 3 ? 'three' : 'bad';
    }

    /**
     * Sets where to send the customer after login: back to the page that sent them here with
     * `?redirect=` (the order tracking page does), otherwise the portal.
     *
     * @void
     */
    setRedirect() {
        const redirect = this.redirect || this.urlSearchParams.get('redirect');

        this.session.setRedirect(isLocalPath(redirect) ? redirect : 'customer-portal.portal');
    }

    /**
     * Handles the authentication success
     *
     * @void
     */
    success() {
        this.reset('success');
    }

    /**
     * Handles the authentication failure
     *
     * @param {String} error An error message
     * @void
     */
    failure(error) {
        // The page says what went wrong above the form, instead of a toast that goes away.
        this.notice = this.noticeFor(error);
        this.reset('error');
    }

    /**
     * Handles the request slow connection
     *
     * @void
     */
    slowConnection() {
        this.notifications.error(this.intl.t('auth.login.slow-connection-message'));
    }

    /**
     * Reset the login form
     *
     * @param {String} type
     * @void
     */
    reset(type) {
        // reset login form state
        this.isLoading = false;
        this.isSlowConnection = false;
        // reset login form state depending on type of reset
        switch (type) {
            case 'success':
                this.identity = null;
                this.redirect = null;
                this.password = null;
                this.notice = null;
                this.failedAttempts = 0;
                this.isValidating = false;
                break;
            case 'error':
            case 'fail':
                this.password = null;
                break;
        }
        // clearTimeout(this.timeout);
    }
}
