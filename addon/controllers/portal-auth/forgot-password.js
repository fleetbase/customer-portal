import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';

export default class PortalAuthForgotPasswordController extends Controller {
    @service fetch;
    @service intl;

    /** The email the link goes to. */
    @tracked email;

    /** Why the customer is here: `reset` (the courier reset passwords) or `expired` (an old link). */
    @tracked reason = null;

    /** Whether the link was sent. */
    @tracked isSent = false;

    /** Why sending failed, under the field. */
    @tracked error = null;

    queryParams = ['email', 'reason'];

    /** Sends a link to choose a new password. */
    @task({ drop: true }) *sendSecureLink(event) {
        event?.preventDefault?.();
        this.error = null;

        try {
            // The portal's own endpoint: its email links to the portal's reset page, not the console's.
            yield this.fetch.post('auth/forgot-password', { email: this.email }, { namespace: 'customer-portal/int/v1' });
            this.isSent = true;
            this.reason = null;
        } catch (error) {
            this.error = error?.message || this.intl.t('cp.auth.forgot.failed');
        }
    }

    @action useAnotherEmail() {
        this.isSent = false;
        this.email = null;
    }
}
