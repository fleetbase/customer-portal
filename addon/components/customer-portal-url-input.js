import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';

/**
 * The name in the portal's address, after `<origin>/customer-access/`. It keeps to
 * small letters, numbers and dashes as it is typed (a space becomes a dash) and
 * passes the cleaned name to `@onChange`.
 */
export default class CustomerPortalUrlInputComponent extends Component {
    @tracked value = this.args.value ?? '';

    get prefix() {
        return `${window.location.host}/customer-access/`;
    }

    static clean(text) {
        return String(text ?? '')
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^a-z0-9-]/g, '');
    }

    @action input(event) {
        const cleaned = CustomerPortalUrlInputComponent.clean(event.target.value);
        if (cleaned !== event.target.value) {
            event.target.value = cleaned;
        }
        this.value = cleaned;
        if (typeof this.args.onChange === 'function') {
            this.args.onChange(cleaned);
        }
    }
}
