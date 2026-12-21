import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';

export default class PortalSettingsMembersComponent extends Component {
    @service customerSession;
    @service fetch;
    @service modalsManager;
    @service notifications;
    @service intl;

    @tracked personnels = [];
    @tracked personnelName;
    @tracked personnelEmail;
    @tracked personnelPhone;
    @tracked personnelRole = 'member';
    @tracked createLogin = true;

    get roleOptions() {
        return [
            { label: this.intl.t('portal.members.roles.admin'), value: 'admin' },
            { label: this.intl.t('portal.members.roles.member'), value: 'member' },
        ];
    }

    constructor() {
        super(...arguments);

        if (this.isCompanyAccount) {
            this.loadPersonnel.perform();
        }
    }

    get isCompanyAccount() {
        return this.customerSession.accountType === 'vendor';
    }

    get selectedRole() {
        return this.roleOptions.find((option) => option.value === this.personnelRole);
    }

    get hasPersonnel() {
        return this.personnels.length > 0;
    }

    get canAddPersonnel() {
        return this.personnelName && this.personnelEmail;
    }

    @action openConvertModal() {
        this.modalsManager.show('modals/portal-convert-to-company', {
            onConverted: () => {
                this.customerSession.promiseCurrentCustomer().then(() => {
                    this.loadPersonnel.perform();
                });
            },
        });
    }

    @action selectRole(role) {
        this.personnelRole = role?.value ?? 'member';
    }

    @action toggleCreateLogin(value) {
        this.createLogin = value;
    }

    clearPersonnelForm() {
        this.personnelName = '';
        this.personnelEmail = '';
        this.personnelPhone = '';
        this.personnelRole = 'member';
        this.createLogin = true;
    }

    @task *loadPersonnel() {
        try {
            const { personnels } = yield this.fetch.get('account/personnels', {}, { namespace: 'customer-portal/int/v1' });

            this.personnels = personnels ?? [];
        } catch (error) {
            this.personnels = [];
            this.notifications.serverError(error);
        }
    }

    @task *addPersonnel(event) {
        if (event instanceof Event) {
            event.preventDefault();
        }

        if (!this.canAddPersonnel) {
            this.notifications.warning(this.intl.t('portal.members.name-email-required'));
            return;
        }

        const payload = {
            name: this.personnelName,
            email: this.personnelEmail,
            phone: this.personnelPhone,
            role: this.personnelRole,
            create_login: this.createLogin,
        };

        try {
            const response = yield this.fetch.post('account/personnels', payload, { namespace: 'customer-portal/int/v1' });
            const personnel = response.personnel;

            if (personnel) {
                this.personnels = [...this.personnels.filter((item) => item.contact_uuid !== personnel.contact_uuid), personnel];
            }

            this.clearPersonnelForm();
            this.notifications.success(this.intl.t('portal.members.member-added'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action confirmRemovePersonnel(personnel) {
        this.modalsManager.confirm({
            title: this.intl.t('portal.members.remove-title', { name: personnel.name ?? personnel.public_id }),
            body: this.intl.t('portal.members.remove-body'),
            acceptButtonText: this.intl.t('portal.members.remove'),
            acceptButtonType: 'danger',
            confirm: async (modal) => {
                modal.startLoading();
                await this.removePersonnel.perform(personnel);
                modal.done();
            },
        });
    }

    @task *removePersonnel(personnel) {
        try {
            yield this.fetch.delete(`account/personnels/${personnel.id}`, {}, { namespace: 'customer-portal/int/v1' });
            this.personnels = this.personnels.filter((item) => item.id !== personnel.id);
            yield this.loadPersonnel.perform();
            this.notifications.success(this.intl.t('portal.members.member-removed'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }
}
