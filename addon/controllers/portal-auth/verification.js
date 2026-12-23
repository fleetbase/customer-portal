import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { later, cancel } from '@ember/runloop';
import { task } from 'ember-concurrency';

/** After this long without a code, the page offers to send another. */
const WAIT_TIMEOUT = 1000 * 60 * 1.25;

export default class PortalAuthVerificationController extends Controller {
    @service fetch;
    @service notifications;
    @service hostRouter;
    @service session;
    @service intl;

    /** The verification session and its token, from the link or the sign-in. */
    @tracked hello;
    @tracked token;

    /** The code, typed or from the link. */
    @tracked code;

    /** The email being confirmed, and a phone to text the code to instead. */
    @tracked email;
    @tracked phone;

    /** The verification session ended. */
    @tracked isExpired = false;

    /** The "No code yet?" page is open. */
    @tracked isHelping = false;

    /** The code was sent again (`email`) or by text (`sms`). */
    @tracked sentBy = null;

    /** Some time passed without a code: offer help. */
    @tracked stillWaiting = false;

    /** Why the code was refused, under the boxes. */
    @tracked error = null;

    /** Each wrong code draws a fresh set of boxes. */
    @tracked attempt = 0;

    queryParams = ['hello', 'token', 'code'];

    get isComplete() {
        return String(this.code ?? '').length >= 6;
    }

    get isBusy() {
        return this.verifyCode.isRunning || this.resendEmail.isRunning || this.resendBySms.isRunning;
    }

    startWaiting() {
        cancel(this.waitTimer);
        this.stillWaiting = false;
        this.waitTimer = later(this, () => (this.stillWaiting = true), WAIT_TIMEOUT);
    }

    reset() {
        cancel(this.waitTimer);
        this.isHelping = false;
        this.sentBy = null;
        this.error = null;
        this.attempt = 0;
    }

    @action changeCode(code) {
        this.code = String(code ?? '').trim();
        this.error = null;
    }

    @action completeCode(code) {
        this.changeCode(code);
        return this.verifyCode.perform();
    }

    @action openHelp() {
        this.isHelping = true;
    }

    @action closeHelp() {
        this.isHelping = false;
    }

    @task({ drop: true }) *verifyCode(event) {
        event?.preventDefault?.();
        if (!this.isComplete) {
            return;
        }

        try {
            const { status, token } = yield this.fetch.post('auth/verify-email', { token: this.token, code: this.code, email: this.email, authenticate: true });
            if (status === 'ok') {
                this.notifications.success(this.intl.t('cp.auth.verify.done'));

                if (token) {
                    this.session.manuallyAuthenticate(token);
                    return this.hostRouter.transitionTo('customer-portal.portal');
                }

                return this.hostRouter.transitionTo('customer-portal.portal-auth.login');
            }
            this.error = this.intl.t('cp.auth.code.wrong');
        } catch (error) {
            const message = String(error?.message ?? '');
            this.error = /expired/i.test(message) ? this.intl.t('cp.auth.code.expired') : this.intl.t('cp.auth.code.wrong');
        }

        this.code = '';
        this.attempt++;
    }

    @task({ drop: true }) *resendEmail(event) {
        event?.preventDefault?.();
        if (!this.email) {
            this.notifications.error(this.intl.t('cp.auth.verify.no-email'));
            return;
        }

        try {
            yield this.fetch.post('onboard/send-verification-email', { email: this.email, session: this.hello });
            this.sentBy = 'email';
            this.isHelping = false;
            this.startWaiting();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @task({ drop: true }) *resendBySms(event) {
        event?.preventDefault?.();
        if (!this.phone) {
            this.notifications.error(this.intl.t('cp.auth.verify.no-phone'));
            return;
        }

        try {
            yield this.fetch.post('onboard/send-verification-sms', { phone: this.phone, session: this.hello });
            this.sentBy = 'sms';
            this.isHelping = false;
            this.startWaiting();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }
}
