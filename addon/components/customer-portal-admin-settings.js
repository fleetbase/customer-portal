import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';
import { isEmpty } from '@ember/utils';
import { restartableTask, task, timeout } from 'ember-concurrency';
import config from 'ember-get-config';
import { initials } from '../controllers/portal';

/**
 * The courier's settings for the customer portal, inside the console's Settings
 * window: where customers sign in, what they can order, which Service Quotes they
 * see, card payment, the look, and settings other extensions add.
 */
export default class CustomerPortalAdminSettingsComponent extends Component {
    @service fetch;
    @service notifications;
    @service intl;
    @service currentUser;
    @service hostRouter;
    @service router;

    @tracked accessUrlSlug;
    @tracked accessUrlSlugValidation;
    @tracked orderConfigs = [];
    @tracked serviceRates = [];
    @tracked enabledOrderConfigIds = [];
    @tracked enabledServiceRateIds = [];
    @tracked paymentsEnabled = false;
    @tracked paymentsOnboardCompleted = false;
    @tracked saved = null;
    @tracked loadFailed = false;

    constructor() {
        super(...arguments);
        this.getConfig.perform();
    }

    get isStripeEnabled() {
        return window.stripeInstance !== undefined || !isEmpty(config.stripe?.publishableKey);
    }

    get slugError() {
        const validation = this.accessUrlSlugValidation;
        if (!this.accessUrlSlug) return null;
        if (!validation || validation.valid !== false) return null;
        if (validation.code === 'already_taken') return this.intl.t('cp.admin.address-taken');
        if (validation.code === 'invalid') return this.intl.t('cp.admin.address-invalid');
        return validation.message ?? this.intl.t('cp.admin.address-invalid');
    }

    /** The line under the address: checking, taken, free. */
    get slugStatus() {
        if (this.setAccessUrlSlug.isRunning) return this.intl.t('cp.admin.checking');
        if (this.slugError) return this.slugError;
        if (this.accessUrlSlug) return this.intl.t('cp.admin.address-free');
        return this.intl.t('cp.admin.address-empty');
    }

    get canTakeCards() {
        return this.paymentsEnabled || (this.isStripeEnabled && this.paymentsOnboardCompleted);
    }

    get portalUrl() {
        return `${window.location.origin}/customer-access/${this.accessUrlSlug ?? ''}`;
    }

    get brandName() {
        return this.currentUser.companyName || this.currentUser.company?.name || '';
    }

    get brandLogo() {
        const logo = this.currentUser.company?.logo_url;
        return logo && !/no-image|placeholder/.test(logo) ? logo : null;
    }

    get brandInitials() {
        return initials(this.brandName);
    }

    get snapshot() {
        return {
            slug: this.accessUrlSlug ?? '',
            orders: [...this.enabledOrderConfigIds].sort().join(','),
            rates: [...this.enabledServiceRateIds].sort().join(','),
            pay: this.paymentsEnabled,
        };
    }

    /** The settings changed since the last load or save, for the window's settings bar. */
    get changes() {
        if (!this.saved) return [];
        const now = this.snapshot;
        const names = { slug: 'cp.admin.address', orders: 'cp.admin.order-types', rates: 'cp.admin.quotes', pay: 'cp.admin.pay-by-card' };
        return Object.keys(now)
            .filter((key) => now[key] !== this.saved[key])
            .map((key) => this.intl.t(names[key]));
    }

    get orderRows() {
        return this.orderConfigs.map((record) => ({
            record,
            label: record.name ?? record.key,
            help: record.name ? record.key : null,
            on: this.enabledOrderConfigIds.includes(this.identifier(record)),
        }));
    }

    get rateRows() {
        return this.serviceRates.map((record) => ({
            record,
            label: record.service_name ?? record.name ?? record.public_id,
            help: record.currency,
            on: this.enabledServiceRateIds.includes(this.identifier(record)),
        }));
    }

    /** The console's router: this page renders in the console's Settings window, where there is no `hostRouter`. */
    get consoleRouter() {
        return this.hostRouter ?? this.router;
    }

    identifier(record) {
        return record?.uuid ?? record?.id ?? record?.public_id;
    }

    @task *getConfig() {
        try {
            const response = yield this.fetch.get('settings/config', {}, { namespace: 'customer-portal/int/v1' });
            if (response) {
                this.accessUrlSlug = response.accessUrlSlug;
                this.accessUrlSlugValidation = response.accessUrlSlugValidation;
                this.orderConfigs = response.orderConfigs ?? [];
                this.serviceRates = response.serviceRates ?? [];
                this.enabledOrderConfigIds = response.enabledOrderConfigIds ?? [];
                this.enabledServiceRateIds = response.enabledServiceRateIds ?? [];
                this.paymentsEnabled = response.paymentsEnabled === true;
                this.paymentsOnboardCompleted = response.paymentsOnboardCompleted === true;
            }
            this.saved = this.snapshot;
            this.loadFailed = false;
        } catch (error) {
            this.loadFailed = true;
            this.notifications.serverError(error);
        }
    }

    @task *saveConfig() {
        if (!this.accessUrlSlug || this.slugError) {
            this.notifications.warning(this.slugError ?? this.intl.t('cp.admin.address-empty'));
            throw new Error(this.slugError ?? 'address');
        }
        yield this.setAccessUrlSlug.last;

        const customerPortalConfig = {
            accessUrlSlug: this.accessUrlSlug,
            enabledOrderConfigIds: this.enabledOrderConfigIds,
            enabledServiceRateIds: this.enabledServiceRateIds,
            paymentsEnabled: this.paymentsEnabled,
        };

        try {
            const response = yield this.fetch.post('settings/config', { customerPortalConfig }, { namespace: 'customer-portal/int/v1' });
            this.enabledOrderConfigIds = response.enabledOrderConfigIds ?? this.enabledOrderConfigIds;
            this.enabledServiceRateIds = response.enabledServiceRateIds ?? this.enabledServiceRateIds;
            this.paymentsEnabled = response.paymentsEnabled === true;
            this.paymentsOnboardCompleted = response.paymentsOnboardCompleted === true;
            this.saved = this.snapshot;
            this.notifications.success(this.intl.t('cp.common.saved'));
        } catch (error) {
            this.notifications.serverError(error);
            throw error;
        }
    }

    /** Back to the values last loaded or saved. */
    @action discard() {
        if (!this.saved) return;
        this.accessUrlSlug = this.saved.slug;
        this.accessUrlSlugValidation = null;
        this.enabledOrderConfigIds = this.saved.orders ? this.saved.orders.split(',') : [];
        this.enabledServiceRateIds = this.saved.rates ? this.saved.rates.split(',') : [];
        this.paymentsEnabled = this.saved.pay;
    }

    @action openPortal() {
        window.open(this.portalUrl, '_blank', 'noopener');
    }

    @restartableTask *setAccessUrlSlug(accessUrlSlug = '') {
        this.accessUrlSlug = accessUrlSlug;
        this.accessUrlSlugValidation = null;
        if (!accessUrlSlug) return;
        yield timeout(300);

        try {
            this.accessUrlSlugValidation = yield this.fetch.post('settings/validate-access-url', { accessUrlSlug }, { namespace: 'customer-portal/int/v1' });
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @action async copyLink() {
        try {
            await navigator.clipboard.writeText(this.portalUrl);
            this.notifications.success(this.intl.t('cp.common.copied'));
        } catch {
            this.notifications.info(this.portalUrl);
        }
    }

    @action finishStripe() {
        this.consoleRouter.transitionTo('console.fleet-ops.settings.payments.onboard');
    }

    @action openOrganization() {
        this.consoleRouter.transitionTo('console.settings.index');
    }

    @action toggleOrderConfig(orderConfig) {
        this.enabledOrderConfigIds = this.toggleIdentifier(this.enabledOrderConfigIds, this.identifier(orderConfig));
    }

    @action toggleServiceRate(serviceRate) {
        this.enabledServiceRateIds = this.toggleIdentifier(this.enabledServiceRateIds, this.identifier(serviceRate));
    }

    @action togglePayments(enabled) {
        if (enabled && !this.isStripeEnabled) {
            this.paymentsEnabled = false;
            return this.notifications.warning(this.intl.t('cp.admin.stripe-missing'));
        }

        if (enabled && !this.paymentsOnboardCompleted) {
            this.paymentsEnabled = false;
            return this.notifications.warning(this.intl.t('cp.admin.stripe-setup'));
        }

        this.paymentsEnabled = enabled;
    }

    toggleIdentifier(ids = [], id) {
        if (!id) {
            return ids;
        }

        if (ids.includes(id)) {
            return ids.filter((candidate) => candidate !== id);
        }

        return [...ids, id];
    }
}
