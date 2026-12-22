import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';

/** Turns a personal account into a company account. `@onConverted` runs when it worked. */
export default class CpSettingsConvertSheetComponent extends Component {
    @service customerSession;
    @service fetch;
    @service notifications;
    @service intl;

    @tracked name = this.customerSession.get('name') ?? '';
    @tracked email = this.customerSession.get('email') ?? '';
    @tracked phone = this.customerSession.get('phone') ?? '';

    @action update(field, event) {
        this[field] = event.target.value;
    }

    @action setPhone(phone) {
        this.phone = phone;
    }

    @task *convert(event) {
        event?.preventDefault();
        try {
            yield this.fetch.post('account/convert-to-vendor', { name: this.name, email: this.email, phone: this.phone }, { namespace: 'customer-portal/int/v1' });
            this.notifications.success(this.intl.t('cp.account.converted'));
            yield this.args.onConverted?.();
        } catch (error) {
            this.notifications.serverError(error);
        }
    }
}
