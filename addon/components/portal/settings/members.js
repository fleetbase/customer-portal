import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import errorText from '../../../utils/error-text';

const NAMESPACE = 'customer-portal/int/v1';

/**
 * The people of a company account. Everyone in the company sees them; only its
 * admins add, remove, change roles and resend links (the server checks too).
 * Adding an email that already has an account asks first.
 */
export default class PortalSettingsMembersComponent extends Component {
    @service customerSession;
    @service fetch;
    @service notifications;
    @service intl;

    @tracked personnels = [];
    @tracked loadError = false;
    @tracked adding = false;
    @tracked managing = null;
    @tracked removing = null;
    @tracked converting = false;
    @tracked personnelName = '';
    @tracked personnelEmail = '';
    @tracked personnelPhone = '';
    @tracked personnelRole = 'member';
    @tracked createLogin = true;
    @tracked emailError = null;
    @tracked canManage = false;
    @tracked meUuid = null;
    /** `{ name }` while asking whether to add someone who already has an account. */
    @tracked existing = null;
    @tracked manageError = null;

    constructor() {
        super(...arguments);
        if (this.isCompanyAccount) {
            this.loadPersonnel.perform();
        }
    }

    get isCompanyAccount() {
        return this.customerSession.accountType === 'vendor';
    }

    get roleOptions() {
        return [
            { value: 'member', label: this.intl.t('cp.members.roles.member'), description: this.intl.t('cp.members.roles.member-text') },
            { value: 'admin', label: this.intl.t('cp.members.roles.admin'), description: this.intl.t('cp.members.roles.admin-text') },
        ];
    }

    roleLabel(role) {
        return this.intl.t(`cp.members.roles.${role === 'admin' ? 'admin' : 'member'}`);
    }

    statusLabel(status) {
        const key = ['active', 'invited', 'inactive', 'pending'].includes(status) ? status : 'active';
        return this.intl.t(`cp.members.status.${key}`);
    }

    get rows() {
        return this.personnels.map((personnel) => {
            const status = personnel.status ?? 'active';
            const statusLabel = this.statusLabel(status);
            return {
                personnel,
                name: personnel.name ?? personnel.public_id,
                isMe: Boolean(this.meUuid && personnel.contact_uuid === this.meUuid),
                email: personnel.email,
                roleLabel: this.roleLabel(personnel.role),
                statusLabel,
                statusWord: statusLabel.toLowerCase(),
                tone: status === 'active' ? 'is-ok' : status === 'inactive' ? '' : 'is-info',
            };
        });
    }

    get managingRole() {
        return this.roleLabel(this.managing?.role);
    }

    get managingStatus() {
        return this.statusLabel(this.managing?.status ?? 'active');
    }

    get canAddPersonnel() {
        return Boolean(this.personnelName?.trim() && this.personnelEmail?.trim());
    }

    @task *loadPersonnel() {
        try {
            const response = yield this.fetch.get('account/personnels', {}, { namespace: NAMESPACE });
            this.personnels = response?.personnels ?? [];
            this.canManage = Boolean(response?.can_manage);
            this.meUuid = response?.me ?? null;
            this.loadError = false;
        } catch {
            this.personnels = [];
            this.loadError = true;
        }
    }

    @action update(field, event) {
        this[field] = event.target.value;
        if (field === 'personnelEmail') this.emailError = null;
    }

    @action setPhone(phone) {
        this.personnelPhone = phone;
    }

    @action selectRole(role) {
        this.personnelRole = role;
    }

    @action setCreateLogin(value) {
        this.createLogin = value;
    }

    @action openAdd() {
        this.personnelName = '';
        this.personnelEmail = '';
        this.personnelPhone = '';
        this.personnelRole = 'member';
        this.createLogin = true;
        this.emailError = null;
        this.adding = true;
    }

    @action closeAdd() {
        this.adding = false;
    }

    @task *addPersonnel(event, confirm = false) {
        event?.preventDefault?.();
        if (!this.canAddPersonnel) return;
        try {
            const response = yield this.fetch.post(
                'account/personnels',
                {
                    name: this.personnelName,
                    email: this.personnelEmail,
                    phone: this.personnelPhone,
                    role: this.personnelRole,
                    create_login: this.createLogin,
                    confirm,
                },
                { namespace: NAMESPACE, rawError: true }
            );
            const personnel = response?.personnel;
            if (personnel) {
                this.personnels = [...this.personnels.filter((item) => item.contact_uuid !== personnel.contact_uuid), personnel];
            }
            this.adding = false;
            this.existing = null;
            this.notifications.success(this.createLogin ? this.intl.t('cp.members.added-invited', { name: this.personnelName }) : this.intl.t('cp.members.added'));
        } catch (error) {
            if (error?.needs_confirmation) {
                this.existing = { name: error.name || this.personnelName };
                return;
            }
            this.existing = null;
            this.emailError = errorText(error, this.intl.t('cp.members.add-failed'));
        }
    }

    @action confirmExisting() {
        return this.addPersonnel.perform(null, true);
    }

    @action cancelExisting() {
        this.existing = null;
    }

    @action openOne(personnel) {
        this.manageError = null;
        this.managing = personnel;
    }

    @action closeOne() {
        this.managing = null;
    }

    personnelKey(personnel) {
        return personnel.id ?? personnel.public_id ?? personnel.uuid;
    }

    replacePersonnel(personnel) {
        this.personnels = this.personnels.map((item) => (item.contact_uuid === personnel.contact_uuid ? personnel : item));
        if (this.managing?.contact_uuid === personnel.contact_uuid) this.managing = personnel;
    }

    @task *changeRole(role) {
        const personnel = this.managing;
        if (!personnel || personnel.role === role) return;
        this.manageError = null;
        try {
            const response = yield this.fetch.patch(`account/personnels/${this.personnelKey(personnel)}`, { role }, { namespace: NAMESPACE });
            if (response?.personnel) this.replacePersonnel(response.personnel);
            this.notifications.success(this.intl.t('cp.members.role-changed', { name: personnel.name, role: this.roleLabel(role) }));
        } catch (error) {
            this.manageError = errorText(error, this.intl.t('cp.members.role-failed'));
        }
    }

    @task *resendLink() {
        const personnel = this.managing;
        if (!personnel) return;
        this.manageError = null;
        try {
            yield this.fetch.post(`account/personnels/${this.personnelKey(personnel)}/resend`, {}, { namespace: NAMESPACE });
            this.notifications.success(this.intl.t('cp.members.resent', { email: personnel.email }));
        } catch (error) {
            this.manageError = errorText(error, this.intl.t('cp.members.resend-failed'));
        }
    }

    @action askRemove(personnel) {
        this.managing = null;
        this.removing = personnel;
    }

    @action cancelRemove() {
        this.removing = null;
    }

    @task *removePersonnel() {
        const personnel = this.removing;
        try {
            yield this.fetch.delete(`account/personnels/${this.personnelKey(personnel)}`, {}, { namespace: NAMESPACE });
            this.personnels = this.personnels.filter((item) => item !== personnel);
            this.removing = null;
            this.notifications.success(this.intl.t('cp.members.removed'));
        } catch (error) {
            this.removing = null;
            this.notifications.error(errorText(error, this.intl.t('cp.members.remove-failed')));
        }
    }

    @action openConvert() {
        this.converting = true;
    }

    @action closeConvert() {
        this.converting = false;
    }

    @action async converted() {
        this.converting = false;
        await this.customerSession.promiseCurrentCustomer();
        this.loadPersonnel.perform();
    }
}
