import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import errorText from '../../../utils/error-text';

const NAMESPACE = 'customer-portal/int/v1';
const PROFILE_FIELDS = ['name', 'email', 'phone', 'date_of_birth'];

export default class PortalSettingsAccountComponent extends Component {
    @service currentUser;
    @service customerSession;
    @service fetch;
    @service notifications;
    @service intl;

    @tracked form = {};
    @tracked saved = {};
    @tracked confirmingEmail = false;
    @tracked confirmPassword = '';
    @tracked confirmError = null;
    @tracked changingPassword = false;
    @tracked currentPassword = '';
    @tracked newPassword = '';
    @tracked newPasswordConfirmation = '';
    @tracked passwordError = null;
    @tracked showPassword = false;
    @tracked converting = false;

    constructor() {
        super(...arguments);
        this.resetForm();
    }

    get user() {
        return this.currentUser.user;
    }

    get isCompany() {
        return this.customerSession.accountType === 'vendor';
    }

    get accountName() {
        return this.customerSession.get('name');
    }

    readUser(field) {
        const user = this.user;
        if (!user) return '';
        const value = typeof user.get === 'function' ? user.get(field) : user[field];
        return value ?? '';
    }

    resetForm() {
        const form = {};
        PROFILE_FIELDS.forEach((field) => (form[field] = this.readUser(field)));
        if (form.date_of_birth instanceof Date) {
            form.date_of_birth = isNaN(form.date_of_birth) ? '' : form.date_of_birth.toISOString().slice(0, 10);
        } else if (typeof form.date_of_birth === 'string') {
            form.date_of_birth = form.date_of_birth.slice(0, 10);
        }
        this.form = form;
        this.saved = { ...form };
    }

    get isDirty() {
        return PROFILE_FIELDS.some((field) => (this.form[field] ?? '') !== (this.saved[field] ?? ''));
    }

    get emailChanged() {
        return (this.form.email ?? '') !== (this.saved.email ?? '');
    }

    @action update(field, event) {
        this.form = { ...this.form, [field]: event.target.value };
    }

    @action setPhone(phone) {
        this.form = { ...this.form, phone };
    }

    @action uploadPhoto(file) {
        return this.fetch.uploadFile.perform(
            file,
            {
                path: `uploads/${this.user.company_uuid}/users/${this.user.slug}`,
                subject_uuid: this.user.id,
                subject_type: 'user',
                type: 'user_avatar',
            },
            async (uploadedFile) => {
                this.user.setProperties({ avatar_uuid: uploadedFile.id, avatar_url: uploadedFile.url });
                try {
                    await this.user.save();
                    this.notifications.success(this.intl.t('cp.account.photo-saved'));
                } catch (error) {
                    this.notifications.serverError(error);
                }
            }
        );
    }

    @action saveProfile(event) {
        event?.preventDefault();
        if (this.emailChanged) {
            this.confirmPassword = '';
            this.confirmError = null;
            this.confirmingEmail = true;
            return;
        }
        this.save.perform();
    }

    @action setConfirmPassword(event) {
        this.confirmPassword = event.target.value;
        this.confirmError = null;
    }

    @action cancelConfirm() {
        this.confirmingEmail = false;
    }

    @action async confirmEmail(event) {
        event?.preventDefault();
        try {
            await this.fetch.post('users/validate-password', { password: this.confirmPassword, password_confirmation: this.confirmPassword });
        } catch (error) {
            this.confirmError = errorText(error, this.intl.t('cp.account.wrong-password'));
            return;
        }
        this.confirmingEmail = false;
        this.save.perform();
    }

    @task *save() {
        this.user.setProperties({ ...this.form, date_of_birth: this.form.date_of_birth || null });
        try {
            const user = yield this.user.save();
            this.currentUser.set('user', user);
            this.resetForm();
            this.notifications.success(this.intl.t('cp.common.saved'));
        } catch (error) {
            this.user.rollbackAttributes?.();
            this.notifications.serverError(error);
        }
    }

    get rules() {
        const value = this.newPassword ?? '';
        return [
            { label: this.intl.t('cp.account.rule-length'), ok: value.length >= 8 },
            { label: this.intl.t('cp.account.rule-case'), ok: /[a-z]/.test(value) && /[A-Z]/.test(value) },
            { label: this.intl.t('cp.account.rule-number'), ok: /\d/.test(value) },
            { label: this.intl.t('cp.account.rule-symbol'), ok: /[^A-Za-z0-9]/.test(value) },
        ];
    }

    get mismatch() {
        return Boolean(this.newPasswordConfirmation) && this.newPasswordConfirmation !== this.newPassword;
    }

    get canChangePassword() {
        return Boolean(this.currentPassword) && this.rules.every((rule) => rule.ok) && this.newPassword === this.newPasswordConfirmation;
    }

    @action openPassword() {
        this.currentPassword = '';
        this.newPassword = '';
        this.newPasswordConfirmation = '';
        this.passwordError = null;
        this.showPassword = false;
        this.changingPassword = true;
    }

    @action closePassword() {
        this.changingPassword = false;
    }

    @action toggleShowPassword() {
        this.showPassword = !this.showPassword;
    }

    @action setPasswordField(field, event) {
        this[field] = event.target.value;
        if (field === 'currentPassword') this.passwordError = null;
    }

    @task *changePassword(event) {
        event?.preventDefault();
        if (!this.canChangePassword) return;
        try {
            yield this.fetch.post(
                'account/change-password',
                { current_password: this.currentPassword, password: this.newPassword, password_confirmation: this.newPasswordConfirmation },
                { namespace: NAMESPACE }
            );
            this.changingPassword = false;
            this.notifications.success(this.intl.t('cp.account.password-changed'));
        } catch (error) {
            this.passwordError = errorText(error, this.intl.t('cp.account.wrong-password'));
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
    }
}
