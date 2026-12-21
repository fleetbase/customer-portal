import Controller from '@ember/controller';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { inject as service } from '@ember/service';
import { task } from 'ember-concurrency';

const CUSTOMER_PORTAL_NAMESPACE = 'customer-portal/int/v1';

/**
 * Two-factor sign-in for portal customers.
 *
 * @class PortalAuthTwoFaController
 * @extends Controller
 */
export default class PortalAuthTwoFaController extends Controller {
    @service hostRouter;
    @service fetch;
    @service notifications;
    @service session;
    @service intl;

    /** The two-factor session started by the login. */
    @tracked token;

    /** The email or phone signing in. */
    @tracked identity;

    /** The client token of the code that was sent; it carries when the code expires. */
    @tracked clientToken;

    /** How the code reaches the customer: `email`, `sms` or `authenticator_app`. */
    @tracked method;

    @tracked verificationCode = '';
    @tracked twoFactorSessionExpiresAfter;
    @tracked countdownReady = false;
    @tracked isCodeExpired = false;

    /** Why the last code was refused, under the field. */
    @tracked error = null;

    queryParams = ['token', 'clientToken'];

    get isAuthenticatorApp() {
        return this.method === 'authenticator_app';
    }

    get isBusy() {
        return this.verifyCode.isRunning || this.resendCode.isRunning || this.cancelTwoFactor.isRunning;
    }

    @action setCode({ target: { value } }) {
        this.verificationCode = value.trim();
        this.error = null;
    }

    @action focus(element) {
        element.focus();
    }

    @task({ drop: true }) *verifyCode(event) {
        event?.preventDefault?.();

        const { token, verificationCode, clientToken, identity } = this;
        if (!verificationCode) {
            return;
        }

        if (!clientToken) {
            this.notifications.error(this.intl.t('auth.two-fa.verify-code.invalid-session-error-notification'));
            return;
        }

        this.error = null;

        try {
            const { authToken } = yield this.fetch.post('two-fa/verify', { token, code: verificationCode, clientToken, identity }, { namespace: CUSTOMER_PORTAL_NAMESPACE });

            // Signing in goes to `redirectTo`, which the login set; after a reload only the default is left.
            if (this.session.redirectTo === 'console') {
                this.session.setRedirect('customer-portal.portal');
            }

            this.notifications.success(this.intl.t('auth.two-fa.verify-code.verification-successful-notification'));
            yield this.session.authenticate('authenticator:fleetbase', { identity, authToken }, false, 'auth/login', { namespace: CUSTOMER_PORTAL_NAMESPACE });
        } catch (error) {
            const message = error?.message ?? '';

            if (message.includes('Too many failed verification attempts')) {
                // The server has ended this session; only a new sign-in starts another.
                this.notifications.error(message);
                yield this.hostRouter.transitionTo('customer-portal.portal-auth.login');
                return;
            }

            this.error = message.includes('Verification code has expired')
                ? this.intl.t('auth.two-fa.verify-code.verification-code-expired-notification')
                : this.intl.t('auth.two-fa.verify-code.verification-code-failed-notification');
        }
    }

    @task({ drop: true }) *resendCode() {
        this.countdownReady = false;

        try {
            const { identity, token } = this;
            const { clientToken, method } = yield this.fetch.post('two-fa/resend', { identity, token }, { namespace: CUSTOMER_PORTAL_NAMESPACE });

            if (!clientToken) {
                throw new Error('No code was sent.');
            }

            // Someone with an authenticator app who asks for a code gets one by email or SMS
            this.method = method ?? (this.isAuthenticatorApp ? 'email' : this.method);
            this.clientToken = clientToken;
            this.verificationCode = '';
            this.error = null;
            this.session.store.persist({ identity, token, clientToken, method: this.method });
            this.twoFactorSessionExpiresAfter = this.getExpirationDateFromClientToken(clientToken);
            this.countdownReady = true;
            this.isCodeExpired = false;
            this.notifications.success(this.intl.t('auth.two-fa.resend-code.verification-code-resent-notification'));
        } catch {
            this.notifications.error(this.intl.t('auth.two-fa.resend-code.verification-code-resent-error-notification'));
        }
    }

    @task({ drop: true }) *cancelTwoFactor() {
        try {
            yield this.fetch.post('two-fa/invalidate', { identity: this.identity, token: this.token }, { namespace: CUSTOMER_PORTAL_NAMESPACE });
        } catch {
            // The session also ends by itself; going back must always work.
        }

        yield this.hostRouter.transitionTo('customer-portal.portal-auth.login');
    }

    @action handleCodeExpired() {
        this.isCodeExpired = true;
        this.countdownReady = false;
    }

    /**
     * Converts a base64 encoded client token to a Date representing the expiration date.
     *
     * @method getExpirationDateFromClientToken
     * @param {string} clientToken - Base64 encoded client token.
     * @returns {Date|null} - Date representing the expiration date, or null if invalid.
     */
    getExpirationDateFromClientToken(clientToken) {
        if (!clientToken || typeof clientToken !== 'string') {
            return null;
        }

        const decoder = new TextDecoder();
        let binString;
        try {
            binString = atob(clientToken);
        } catch {
            return null;
        }
        const bytes = Uint8Array.from(binString, (m) => m.codePointAt(0));
        const decodedString = decoder.decode(bytes);

        if (typeof decodedString === 'string' && decodedString.includes('|')) {
            const parts = decodedString.split('|');
            const expiresAt = this.convertUtcToClientTime(parts[0]);

            if (!Number.isNaN(expiresAt.getTime())) {
                return expiresAt;
            }
        }

        return null;
    }

    /**
     * Converts a UTC date-time string to client time zone.
     *
     * @method convertUtcToClientTime
     * @param {string} utcDateTimeString - UTC date-time string.
     * @returns {Date} - Date in client time zone.
     */
    convertUtcToClientTime(utcDateTimeString) {
        const utcDate = new Date(utcDateTimeString);
        const clientTimezoneOffset = new Date().getTimezoneOffset();
        const clientDate = new Date(utcDate.getTime() - clientTimezoneOffset * 60 * 1000);
        return clientDate;
    }
}
