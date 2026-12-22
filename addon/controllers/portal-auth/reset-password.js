import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';

export default class PortalAuthResetPasswordController extends Controller {
    @service fetch;
    @service hostRouter;
    @service intl;

    /** The code from the email; the link usually carries it. */
    @tracked code;

    /** The new password. */
    @tracked password;

    @tracked showPassword = false;

    /** The link is old or was used. */
    @tracked isExpired = false;

    /** Why saving failed: under the code field when it is the code, else under the password. */
    @tracked codeError = null;
    @tracked error = null;

    /** The email, when the page opened from "I have a code" with no link. */
    @tracked email;

    queryParams = ['code', 'email'];

    /** No link: the email and the code are typed. */
    get byCode() {
        return Boolean(this.model?.byCode);
    }

    /** The code came with the link: no need to type it. */
    get asksForCode() {
        return this.byCode || !this.codeFromLink || Boolean(this.codeError);
    }

    get codeFromLink() {
        return String(this.code ?? '').length > 0 && !this.typedCode;
    }

    /** The customer typed or fixed the code themselves. */
    @tracked typedCode = false;

    get rules() {
        const value = String(this.password ?? '');
        return [
            { text: this.intl.t('cp.auth.rules.length'), ok: value.length >= 8 },
            { text: this.intl.t('cp.auth.rules.case'), ok: /[a-z]/.test(value) && /[A-Z]/.test(value) },
            { text: this.intl.t('cp.auth.rules.number'), ok: /\d/.test(value) },
            { text: this.intl.t('cp.auth.rules.symbol'), ok: /[^A-Za-z0-9]/.test(value) },
        ];
    }

    get isStrong() {
        return this.rules.every((rule) => rule.ok);
    }

    @action toggleShowPassword() {
        this.showPassword = !this.showPassword;
    }

    @action setCode(event) {
        this.typedCode = true;
        this.code = event.target.value.trim();
        this.codeError = null;
    }

    @task({ drop: true }) *resetPassword(event) {
        event?.preventDefault?.();
        if (!this.isStrong) {
            return;
        }

        const { code, password } = this;
        const { id } = this.model;
        this.error = null;
        this.codeError = null;

        try {
            if (this.byCode) {
                yield this.fetch.post('auth/reset-password-with-code', { email: this.email, code, password }, { namespace: 'customer-portal/int/v1' });
            } else {
                yield this.fetch.post('auth/reset-password', { link: id, code, password, password_confirmation: password });
            }
        } catch (error) {
            const message = String(error?.message ?? '');
            if (this.byCode && /expired/i.test(message)) {
                this.codeError = this.intl.t('cp.auth.code.expired');
                this.typedCode = true;
            } else if (/code/i.test(message)) {
                this.codeError = this.intl.t('cp.auth.reset.wrong-code');
                this.typedCode = true;
            } else if (/expired|invalid link|not found/i.test(message)) {
                this.isExpired = true;
            } else {
                this.error = message || this.intl.t('cp.auth.reset.failed');
            }
            return;
        }

        this.password = null;
        yield this.hostRouter.transitionTo('customer-portal.portal-auth.login', { queryParams: { changed: 1 } });
    }
}
