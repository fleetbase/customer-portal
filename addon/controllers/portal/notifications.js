import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { restartableTask, timeout } from 'ember-concurrency';

export const DEFAULT_PREFERENCES = {
    order_created: true,
    order_dispatched: true,
    order_delayed: true,
    order_canceled: true,
    driver_nearby: true,
    order_delivered: true,
    invoice_due: true,
    invoice_paid: true,
    ticket_updated: true,
    document_available: true,
};

const GROUPS = [
    // "Driver nearby" waits for Fleet-Ops to tell when a driver is close; nothing sends it yet.
    { key: 'orders', keys: ['order_created', 'order_dispatched', 'order_delayed', 'order_canceled', 'order_delivered'] },
    { key: 'billing', keys: ['invoice_due', 'invoice_paid'] },
    { key: 'support', keys: ['ticket_updated'] },
    { key: 'documents', keys: ['document_available'] },
];

/** The customer's notification choices. A change saves by itself, a moment later. */
export default class PortalNotificationsController extends Controller {
    @service fetch;
    @service notifications;
    @service customerSession;
    @service currentUser;
    @service intl;

    @tracked preferences = { ...DEFAULT_PREFERENCES };

    get email() {
        return this.customerSession.get('email') || this.currentUser.email;
    }

    get groups() {
        return GROUPS.map((group) => ({
            key: group.key,
            title: this.intl.t(`cp.notifications.groups.${group.key}`),
            items: group.keys.map((key) => ({ key, label: this.intl.t(`cp.notifications.labels.${key}`), enabled: this.preferences[key] !== false })),
        }));
    }

    @action setPreference(key, value) {
        this.preferences = { ...this.preferences, [key]: value };
        this.save.perform();
    }

    @restartableTask *save() {
        yield timeout(400);
        try {
            const response = yield this.fetch.post('notification-preferences', { preferences: this.preferences }, { namespace: 'customer-portal/int/v1' });
            if (response?.preferences) {
                this.preferences = { ...DEFAULT_PREFERENCES, ...response.preferences };
            }
            this.notifications.success(this.intl.t('cp.common.saved'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }
}
