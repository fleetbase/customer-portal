import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { guidFor } from '@ember/object/internals';

const pad = (value) => String(value).padStart(2, '0');
const localDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

/** Step 3: when it goes, proof of delivery, the order type's own fields and notes. */
export default class CpNewOrderWhenComponent extends Component {
    @service intl;
    @tracked choosing = Boolean(this.args.wizard.draft?.scheduledAt);

    get ids() {
        const id = guidFor(this);
        return { day: `${id}-day`, time: `${id}-time`, notes: `${id}-notes` };
    }

    get draft() {
        return this.args.wizard.draft ?? {};
    }

    get isLater() {
        return this.choosing || Boolean(this.draft.scheduledAt);
    }

    get scheduled() {
        const value = this.draft.scheduledAt;
        if (!value) return null;
        const date = new Date(value);
        return isNaN(date) ? null : date;
    }

    get today() {
        return localDay(new Date());
    }

    get day() {
        return this.scheduled ? localDay(this.scheduled) : '';
    }

    get time() {
        return this.scheduled ? `${pad(this.scheduled.getHours())}:${pad(this.scheduled.getMinutes())}` : '';
    }

    get podMethods() {
        return ['scan', 'signature', 'photo'].map((value) => ({ value, label: this.intl.t(`cp.new-order.when.pod-method.${value}`) }));
    }

    get groups() {
        return this.draft.customFields?.customFieldGroups ?? [];
    }

    get missingIds() {
        return this.args.wizard.showMissingFields ? (this.draft.customFields?.missingRequiredFieldIds ?? []) : [];
    }

    get missingNames() {
        const ids = this.draft.customFields?.missingRequiredFieldIds ?? [];
        const fields = this.draft.customFields?.fields ?? [];
        const names = ids.map((id) => fields.find((field) => field.id === id)?.label).filter(Boolean);
        return names.length ? this.intl.t('cp.new-order.when.missing-text', { fields: names.join(', ') }) : null;
    }

    @action asap() {
        this.choosing = false;
        this.args.wizard.setScheduled(null);
    }

    @action later() {
        this.choosing = true;
        if (!this.draft.scheduledAt) {
            const next = new Date(Date.now() + 60 * 60 * 1000);
            next.setMinutes(0, 0, 0);
            this.write(localDay(next), `${pad(next.getHours())}:00`);
        }
    }

    @action setDay(event) {
        this.write(event.target.value, this.time || '09:00');
    }

    @action setTime(event) {
        this.write(this.day || this.today, event.target.value);
    }

    /** The same local "YYYY-MM-DDTHH:mm" the old form's date and time field sent. */
    write(day, time) {
        this.args.wizard.setScheduled(day && time ? `${day}T${time}` : null);
    }
}
