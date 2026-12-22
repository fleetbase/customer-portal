import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import { TICKET_CATEGORIES, TICKET_PRIORITIES } from '../../../utils/ticket-view';
import { trackingNumber, orderIdentifier } from '../../../utils/order-view';

/**
 * The new ticket sheet. `@orderId` picks the order it is about (from an order's
 * "Get help"); `@onSent` runs once the ticket is saved.
 */
export default class CpSupportNewTicketComponent extends Component {
    @service fetch;
    @service intl;
    @service notifications;

    @tracked title = '';
    @tracked report = '';
    @tracked category = '';
    @tracked priority = 'medium';
    @tracked tags = [];
    @tracked tagDraft = '';
    @tracked orderId = this.args.orderId ?? '';
    @tracked orders = [];
    @tracked tried = false;
    @tracked files = [];

    constructor() {
        super(...arguments);
        this.loadOrders.perform();
    }

    @task *loadOrders() {
        try {
            const response = yield this.fetch.get('orders', {}, { namespace: 'customer-portal/int/v1' });
            this.orders = response?.orders ?? (Array.isArray(response) ? response : []);
        } catch {
            this.orders = [];
        }
    }

    get orderOptions() {
        const options = this.orders.map((order) => ({ value: orderIdentifier(order), uuid: order.uuid, label: trackingNumber(order) }));
        // An order from a link that is not in the first page still shows by its number.
        if (this.args.orderId && !options.some((option) => [option.value, option.uuid].includes(this.args.orderId))) {
            options.unshift({ value: this.args.orderId, label: this.args.orderId });
        }
        return options.map((option) => (option.uuid === this.orderId ? { ...option, value: this.orderId } : option));
    }

    get subtitle() {
        if (!this.args.orderId) return null;
        const option = this.orderOptions.find((o) => o.value === this.args.orderId);
        return this.intl.t('cp.support.form.from-order', { order: option?.label ?? this.args.orderId });
    }

    get categories() {
        return TICKET_CATEGORIES.map((value) => ({ value, label: this.intl.t(`cp.support.category.${value}`) }));
    }

    get priorities() {
        return TICKET_PRIORITIES.map((value) => ({ value, label: this.intl.t(`cp.support.priority.${value}`) }));
    }

    get subjectError() {
        return this.tried && !this.title.trim();
    }

    get detailsError() {
        return this.tried && !this.report.trim();
    }

    @action set(field, event) {
        this[field] = event.target.value;
    }

    @action tagKey(event) {
        if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            this.addTag();
        }
    }

    @action addTag() {
        const tag = this.tagDraft.trim();
        if (tag && !this.tags.includes(tag)) {
            this.tags = [...this.tags, tag];
        }
        this.tagDraft = '';
    }

    @action removeTag(index) {
        this.tags = this.tags.filter((_, i) => i !== index);
    }

    @action setFiles(files) {
        this.files = files;
    }

    @action submit(event) {
        event.preventDefault();
        this.send.perform();
    }

    @task({ drop: true }) *send() {
        this.tried = true;
        if (this.subjectError || this.detailsError) {
            document.querySelector(this.subjectError ? '#cp-ticket-subject' : '#cp-ticket-details')?.focus();
            return;
        }
        if (this.tagDraft.trim()) this.addTag();
        try {
            const response = yield this.fetch.post(
                'issues',
                {
                    title: this.title.trim(),
                    report: this.report.trim(),
                    type: 'customer',
                    category: this.category || null,
                    priority: this.priority,
                    order: this.orderId || null,
                    tags: this.tags,
                    files: this.files.map((file) => file.id),
                },
                { namespace: 'customer-portal/int/v1' }
            );
            this.notifications.success(this.intl.t('cp.support.sent'));
            this.args.onSent?.(response?.issue);
        } catch (error) {
            this.notifications.serverError(error);
        }
    }
}
