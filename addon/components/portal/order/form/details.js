import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { debug } from '@ember/debug';

export default class PortalOrderFormDetailsComponent extends Component {
    @service customerPortalOrderCreation;
    @service customFieldsRegistry;

    podOptions = ['scan', 'signature', 'photo'];

    constructor() {
        super(...arguments);

        // The first order type is selected already: its fields have to load as well.
        if (this.args.draft?.orderConfig && !this.args.draft.customFields) {
            this.loadCustomFields(this.args.draft.orderConfig);
        }
    }

    @action async setOrderConfig(orderConfig) {
        this.customerPortalOrderCreation.setField('orderConfig', orderConfig);
        this.customerPortalOrderCreation.setField('customFields', null);

        if (orderConfig) {
            await this.loadCustomFields(orderConfig);
        }
    }

    async loadCustomFields(orderConfig) {
        try {
            const customFields = await this.customFieldsRegistry.loadSubjectCustomFields.perform(orderConfig);

            // Another type may have been chosen, or the form closed, while they loaded
            if (this.customerPortalOrderCreation.draft?.orderConfig === orderConfig) {
                this.customerPortalOrderCreation.setField('customFields', customFields);
            }
        } catch (error) {
            debug(`Error loading customer portal order custom fields: ${error.message}`);
        }
    }

    @action setInput(field, event) {
        this.customerPortalOrderCreation.setField(field, event.target.value);
    }

    @action togglePodRequired() {
        this.customerPortalOrderCreation.setField('podRequired', !this.customerPortalOrderCreation.draft?.podRequired);
    }

    @action setPodMethod(podMethod) {
        this.customerPortalOrderCreation.setField('podMethod', podMethod);
    }
}
