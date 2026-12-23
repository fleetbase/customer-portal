import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { inject as service } from '@ember/service';
import { task } from 'ember-concurrency';
import {
    orderStage,
    orderStops,
    orderPins,
    orderIdentifier,
    trackingNumber,
    driverCoordinates,
    etaAt,
    isLive,
    finishedAt,
    titleCase,
    distanceLabel,
    STAGE_STEP,
} from '../../../utils/order-view';
import { invoiceState, STATE_TONE } from '../../../utils/invoice-view';
import { arrayFor, valueFor } from '../../../utils/model-access';

const CLOSED = ['done', 'cancelled'];
const LABEL_TYPES = ['label', 'order_label', 'shipping_label'];

/**
 * One order: the map, and a panel that says what is happening, what comes next and
 * everything about the order. Sheets: More, Label, Share, Reschedule, Cancel,
 * Add documents, Delete a document, Proof photo.
 */
export default class CpOrdersDetailsComponent extends Component {
    @service customerPortalOrderActions;
    @service customerPortalFormat;
    @service hostRouter;
    @service notifications;
    @service intl;

    @tracked sheet = null;
    @tracked proof = null;
    @tracked fitVersion = 0;
    @tracked showAllStops = false;
    @tracked rescheduleDay = '';
    @tracked rescheduleTime = '';
    @tracked cancelReason = '';

    get order() {
        return this.args.order;
    }

    get id() {
        return orderIdentifier(this.order);
    }

    get stage() {
        return orderStage(this.order);
    }

    /** Why it was cancelled, when the customer or the courier said. */
    get cancelReasonText() {
        const reason = valueFor(this.order, 'cancel_reason') ?? valueFor(this.order, 'meta.customer_portal.cancel_reason');
        return this.stage === 'cancelled' && reason ? String(reason) : null;
    }

    /** The order's invoice, when Ledger has sent one: `{ id, number, label, tone }`. */
    get invoice() {
        const invoice = valueFor(this.order, 'invoice');
        if (!invoice || !(invoice.id ?? invoice.uuid)) return null;
        const state = invoiceState(invoice);
        return {
            id: invoice.id ?? invoice.uuid,
            number: invoice.number ?? invoice.id,
            label: this.intl.t(`cp.billing.state.${state}`),
            tone: STATE_TONE[state],
        };
    }

    get live() {
        return isLive(this.order);
    }

    get statusLabel() {
        return this.customerPortalFormat.statusLabel(this.order);
    }

    get statusTone() {
        return this.customerPortalFormat.statusTone(this.order);
    }

    get stops() {
        return orderStops(this.order);
    }

    get tracker() {
        return valueFor(this.order, 'tracker_data') ?? {};
    }

    /* The map */

    get pins() {
        // A new array when "Centre the map" is pressed, so the map fits the stops again.
        this.fitVersion;
        return [...orderPins(this.order)];
    }

    get road() {
        return arrayFor(valueFor(this.tracker, 'route.coordinates'))
            .map((point) => valueFor(point, 'coordinates') ?? point)
            .filter((point) => Array.isArray(point) && point.length === 2)
            .map(([lat, lng]) => [Number(lat), Number(lng)]);
    }

    get driver() {
        return this.live ? driverCoordinates(this.order) : null;
    }

    /* The headline */

    get isLate() {
        return this.lateMinutes >= 10;
    }

    get lateMinutes() {
        if (this.stage !== 'moving') return 0;
        const at = etaAt(this.order);
        const planned = valueFor(this.order, 'time_window_end') ?? valueFor(this.stops[this.stops.length - 1], 'place.time_window_end');
        if (!at || !planned) return 0;
        return Math.round((at.getTime() - new Date(planned).getTime()) / 60000);
    }

    get headline() {
        if (this.isLate) return this.intl.t('cp.orders.d.now-arriving', { time: this.customerPortalFormat.time(etaAt(this.order)) });
        return this.customerPortalFormat.headline(this.order);
    }

    get subline() {
        const format = this.customerPortalFormat;
        switch (this.stage) {
            case 'moving': {
                if (this.isLate) {
                    const minutes = this.lateMinutes;
                    if (minutes < 120) return this.intl.t('cp.orders.d.late-by', { minutes });
                    if (minutes < 2880) return this.intl.t('cp.orders.d.late-by-hours', { hours: Math.round(minutes / 60) });
                    return this.intl.t('cp.orders.d.late-by-days', { days: Math.round(minutes / 1440) });
                }
                const before = Number(valueFor(this.tracker, 'progress.remaining_stops') ?? 0) - 1;
                if (before === 1) return this.intl.t('cp.orders.d.one-stop-before');
                if (before > 1) return this.intl.t('cp.orders.d.stops-before', { count: before });
                return this.intl.t('cp.orders.d.yours-next');
            }
            case 'dispatched':
                return this.intl.t('cp.orders.d.dispatched-sub');
            case 'done': {
                const by = this.proofs.find((proof) => proof.remarks)?.remarks;
                const day = format.longDay(finishedAt(this.order));
                return by ? this.intl.t('cp.orders.d.done-sub-by', { day, name: by }) : day;
            }
            case 'failed':
                return this.failReason ?? this.intl.t('cp.orders.d.failed-sub', { time: format.dayTime(finishedAt(this.order)) });
            case 'cancelled':
                return this.intl.t('cp.orders.d.cancelled-sub', { day: format.longDay(finishedAt(this.order)) });
            default:
                return this.intl.t('cp.orders.d.scheduled-sub');
        }
    }

    get failReason() {
        const last = this.activities[0];
        return last?.details && last.details !== last.status ? last.details : null;
    }

    /* Progress: Booked, Picked up, On the way, Delivered */

    get steps() {
        let current = STAGE_STEP[this.stage] ?? 0;
        if (this.stage === 'moving' && !Number(valueFor(this.tracker, 'progress.completed_stops'))) current = 1;
        const failed = this.stage === 'failed';
        const names = ['booked', 'picked-up', 'on-the-way', failed ? 'not-delivered' : 'delivered'];
        return names.map((name, index) => ({
            label: this.intl.t(`cp.orders.d.step.${name}`),
            className: index < current ? 'is-done' : index === current ? `is-now${failed ? ' is-bad' : ''}` : '',
            current: index === current,
        }));
    }

    get showSteps() {
        return this.stage !== 'cancelled';
    }

    /* Tracking number, label, share */

    get tracking() {
        return trackingNumber(this.order);
    }

    get qrCode() {
        const qr = valueFor(this.order, 'tracking_number.qr_code') ?? valueFor(this.order, 'qr_code');
        return qr ? `data:image/png;base64,${qr}` : null;
    }

    get labelUrl() {
        const files = arrayFor(valueFor(this.order, 'files'));
        const labelFile = files.find((file) => LABEL_TYPES.includes(valueFor(file, 'type')) || valueFor(file, 'meta.type') === 'label');
        return valueFor(this.order, 'label_url') ?? valueFor(this.order, 'tracking_number.label_url') ?? valueFor(labelFile, 'url');
    }

    get shareUrl() {
        return valueFor(this.order, 'tracking_number.url') ?? valueFor(this.order, 'tracking_number.qr_code_content');
    }

    get destination() {
        return this.stops[this.stops.length - 1];
    }

    get canModify() {
        return !CLOSED.includes(this.stage);
    }

    get canShare() {
        return this.stage !== 'cancelled' && Boolean(this.shareUrl);
    }

    get orderAgainFirst() {
        return this.stage === 'done' || this.stage === 'cancelled';
    }

    /* Proof of delivery */

    get proofs() {
        const proofs = arrayFor(valueFor(this.order, 'proofs') ?? valueFor(this.order, 'pod') ?? valueFor(this.order, 'proof_of_delivery'));
        return proofs.map((proof) => {
            const type = valueFor(proof, 'type') ?? (valueFor(proof, 'raw') ? 'signature' : 'photo');
            return {
                id: valueFor(proof, 'public_id') ?? valueFor(proof, 'id'),
                type,
                url: type === 'signature' ? (valueFor(proof, 'raw') ?? valueFor(proof, 'url')) : (valueFor(proof, 'url') ?? valueFor(proof, 'raw')),
                remarks: valueFor(proof, 'remarks'),
                when: this.customerPortalFormat.dayTime(valueFor(proof, 'created_at')),
                icon: type === 'signature' ? 'signature' : type === 'photo' ? 'image' : 'qrcode',
                name: this.intl.t(`cp.orders.d.proof-kind.${['signature', 'photo'].includes(type) ? type : 'scan'}`),
            };
        });
    }

    get podMethod() {
        if (!valueFor(this.order, 'pod_required')) return this.intl.t('cp.orders.d.not-needed');
        const method = valueFor(this.order, 'pod_method');
        return ['signature', 'photo', 'scan', 'qr_scan'].includes(method) ? this.intl.t(`cp.orders.d.proof-kind.${method === 'qr_scan' ? 'scan' : method}`) : titleCase(humanize(method));
    }

    /* Live tracking */

    get liveRows() {
        const format = this.customerPortalFormat;
        const next = valueFor(this.tracker, 'next_stop') ?? valueFor(this.tracker, 'active_stop');
        const confidence = valueFor(this.tracker, 'confidence') ?? valueFor(this.order, 'eta.confidence');
        let confidenceLabel = null;
        if (typeof confidence === 'number') confidenceLabel = `${Math.round(confidence > 1 ? confidence : confidence * 100)}%`;
        else if (['high', 'medium', 'low'].includes(confidence)) confidenceLabel = this.intl.t(`cp.orders.d.confidence.${confidence}`);
        else if (confidence) confidenceLabel = titleCase(humanize(confidence));
        return [
            { label: this.intl.t('cp.orders.d.next-stop'), value: titleCase(valueFor(next, 'name')) ?? valueFor(next, 'address') },
            { label: this.intl.t('cp.orders.d.left-to-drive'), value: distanceLabel(valueFor(this.tracker, 'progress.remaining_distance_m') ?? valueFor(this.tracker, 'route.distance_m')) },
            { label: this.intl.t('cp.orders.d.confidence-label'), value: confidenceLabel },
            { label: this.intl.t('cp.orders.d.updated'), value: format.ago(valueFor(this.tracker, 'generated_at') ?? valueFor(this.order, 'updated_at')) },
        ].filter((row) => row.value);
    }

    /* Route: the destination first, as the mockup reads */

    get routeStops() {
        const format = this.customerPortalFormat;
        const trackerStops = arrayFor(valueFor(this.tracker, 'stops'));
        const legs = arrayFor(valueFor(this.tracker, 'route.legs'));
        const active = valueFor(this.tracker, 'active_stop');
        const closed = CLOSED.includes(this.stage) || this.stage === 'failed';
        const same = (a, b) =>
            a && b && ((valueFor(a, 'uuid') && valueFor(a, 'uuid') === valueFor(b, 'uuid')) || (valueFor(a, 'public_id') && valueFor(a, 'public_id') === valueFor(b, 'public_id')));

        const rows = this.stops.map((stop) => {
            const tracked = trackerStops.find((entry) => same(entry, stop.place));
            const leg = legs.find((entry) => same(valueFor(entry, 'stop'), stop.place));
            const completed = Boolean(valueFor(tracked, 'completed')) || (this.stage === 'done' && true);
            const isActive = !closed && same(active, stop.place);
            let time = null;
            if (completed) time = format.time(valueFor(tracked, 'status_at'));
            else if (!closed && this.live) {
                const at = valueFor(leg, 'eta_at');
                const seconds = Number(valueFor(leg, 'eta_seconds') ?? 0);
                time = format.time(at ?? (seconds ? new Date(Date.now() + seconds * 1000) : null));
            }
            const role = this.intl.t(`cp.orders.d.role.${stop.role}`);
            const state = completed ? this.intl.t('cp.orders.d.stop-done') : isActive ? this.intl.t('cp.orders.d.stop-next') : null;
            const distance = stop.index === this.stops.length - 1 ? distanceLabel(valueFor(this.tracker, 'route.distance_m') ?? valueFor(this.order, 'distance')) : null;
            return {
                title: stop.label ?? stop.address ?? this.intl.t('cp.order.no-address'),
                sub: [state ? `${role}, ${state.toLowerCase()}` : role, distance].filter(Boolean).join('. '),
                time,
                isOn: isActive || (this.stage === 'done' && stop.index === this.stops.length - 1),
            };
        });
        return rows.reverse();
    }

    get visibleRouteStops() {
        const rows = this.routeStops;
        if (this.showAllStops || rows.length <= 3) return rows;
        return [rows[0], rows[rows.length - 1]];
    }

    get hiddenStopCount() {
        return this.routeStops.length > 3 && !this.showAllStops ? this.routeStops.length - 2 : 0;
    }

    /* Activity */

    get activities() {
        return arrayFor(valueFor(this.order, 'tracking_statuses'))
            .map((status) => ({
                status: valueFor(status, 'status'),
                details: valueFor(status, 'details'),
                at: valueFor(status, 'created_at'),
            }))
            .sort((a, b) => new Date(b.at ?? 0) - new Date(a.at ?? 0))
            .map((row) => ({ ...row, time: this.customerPortalFormat.isToday(new Date(row.at)) ? this.customerPortalFormat.time(row.at) : this.customerPortalFormat.dayTime(row.at) }));
    }

    /* Items */

    get items() {
        return arrayFor(valueFor(this.order, 'payload.entities')).map((entity) => {
            const weight = valueFor(entity, 'weight');
            const length = valueFor(entity, 'length');
            const parts = [
                titleCase(humanize(valueFor(entity, 'type'))),
                weight ? `${weight} ${valueFor(entity, 'weight_unit') ?? ''}`.trim() : null,
                length ? `${length} × ${valueFor(entity, 'width') ?? '-'} × ${valueFor(entity, 'height') ?? '-'} ${valueFor(entity, 'dimensions_unit') ?? ''}`.trim() : null,
            ].filter(Boolean);
            const description = valueFor(entity, 'description');
            return {
                name: valueFor(entity, 'name') ?? this.intl.t('cp.orders.d.unnamed-item'),
                sub: [parts.join(', '), description].filter(Boolean).join('. '),
            };
        });
    }

    /* Service Quote */

    get purchaseRate() {
        return valueFor(this.order, 'purchase_rate');
    }

    get serviceQuote() {
        return valueFor(this.purchaseRate, 'service_quote');
    }

    get currency() {
        return valueFor(this.serviceQuote, 'currency') ?? valueFor(this.purchaseRate, 'currency') ?? valueFor(this.order, 'currency');
    }

    get quoteLines() {
        return arrayFor(valueFor(this.serviceQuote, 'items')).map((item) => ({
            label: valueFor(item, 'details') ?? valueFor(item, 'code') ?? '-',
            amount: this.customerPortalFormat.money(valueFor(item, 'amount', 0), this.currency),
        }));
    }

    get quoteSubtotal() {
        return arrayFor(valueFor(this.serviceQuote, 'items')).reduce((sum, item) => sum + Number(valueFor(item, 'amount', 0)), 0);
    }

    get quoteTax() {
        return Number(valueFor(this.purchaseRate, 'tax') ?? valueFor(this.serviceQuote, 'tax') ?? 0);
    }

    get quoteTotal() {
        return Number(valueFor(this.serviceQuote, 'amount') ?? valueFor(this.purchaseRate, 'amount') ?? this.quoteSubtotal);
    }

    get quote() {
        if (!this.purchaseRate) return null;
        const money = (value) => this.customerPortalFormat.money(value, this.currency);
        const adjusted = this.quoteTax > 0 || this.quoteSubtotal !== this.quoteTotal;
        return {
            service: valueFor(this.serviceQuote, 'service_name') ?? valueFor(this.serviceQuote, 'service_rate_name') ?? valueFor(this.serviceQuote, 'service_rate.name'),
            lines: this.quoteLines,
            subtotal: adjusted && this.quoteLines.length ? money(this.quoteSubtotal) : null,
            tax: this.quoteTax ? money(this.quoteTax) : null,
            total: money(this.quoteTotal),
        };
    }

    /* Details */

    get detailRows() {
        const format = this.customerPortalFormat;
        return [
            { label: this.intl.t('cp.orders.d.type'), value: titleCase(valueFor(this.order, 'order_config.name')) ?? titleCase(humanize(valueFor(this.order, 'type'))) },
            { label: this.intl.t('cp.orders.d.scheduled'), value: format.dayTime(valueFor(this.order, 'scheduled_at')) },
            { label: this.intl.t('cp.orders.d.created'), value: format.dayTime(valueFor(this.order, 'created_at')) },
            { label: this.intl.t('cp.orders.d.dispatched'), value: format.dayTime(valueFor(this.order, 'dispatched_at')) },
            { label: this.intl.t('cp.orders.d.proof'), value: this.podMethod },
        ].filter((row) => row.value);
    }

    get hasCustomFields() {
        return arrayFor(valueFor(this.order, 'custom_field_values')).length > 0;
    }

    get notes() {
        return valueFor(this.order, 'notes');
    }

    /* Sheets */

    @action openSheet(name) {
        if (name === 'reschedule') {
            const current = new Date(valueFor(this.order, 'scheduled_at') ?? Date.now() + 86400000);
            const pad = (n) => String(n).padStart(2, '0');
            this.rescheduleDay = `${current.getFullYear()}-${pad(current.getMonth() + 1)}-${pad(current.getDate())}`;
            this.rescheduleTime = `${pad(current.getHours())}:${pad(current.getMinutes())}`;
        }
        if (name === 'cancel') this.cancelReason = '';
        this.sheet = name;
    }

    @action closeSheet() {
        this.sheet = null;
        this.proof = null;
    }

    @action openProof(proof) {
        this.proof = proof;
        this.sheet = 'proof';
    }

    @action centreMap() {
        this.fitVersion++;
    }

    @action toggleStops() {
        this.showAllStops = !this.showAllStops;
    }

    @action async copy(text) {
        if (!text) return;
        try {
            await navigator.clipboard.writeText(text);
            this.notifications.success(this.intl.t('cp.common.copied'));
        } catch {
            this.notifications.info(text);
        }
    }

    @action getHelp() {
        this.sheet = null;
        this.hostRouter.transitionTo('customer-portal.portal.support.new', { queryParams: { order_id: this.customerPortalOrderActions.identifier(this.order) } });
    }

    @action orderAgain() {
        this.sheet = null;
        this.hostRouter.transitionTo('customer-portal.portal.orders.new', { queryParams: { from: this.id } });
    }

    @action downloadLabel() {
        if (this.labelUrl) window.open(this.labelUrl, '_blank', 'noopener,noreferrer');
    }

    /** Prints the label as it shows in the sheet: the QR code, the number and where it goes. */
    @action printLabel() {
        const win = window.open('', '_blank', 'width=480,height=640');
        if (!win) return;
        const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
        win.document.write(
            `<!doctype html><title>${esc(this.tracking)}</title><body style="font-family:system-ui,sans-serif;text-align:center;padding:24px">${
                this.qrCode ? `<img src="${this.qrCode}" width="220" height="220" alt="">` : ''
            }<h2>${esc(this.tracking)}</h2><p>${esc(this.destination?.address)}</p></body>`
        );
        win.document.close();
        win.focus();
        setTimeout(() => win.print(), 300);
    }

    @action async nativeShare() {
        try {
            await navigator.share({ title: this.tracking, url: this.shareUrl });
        } catch {
            // The person closed the share menu.
        }
    }

    get canNativeShare() {
        return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
    }

    get shareMail() {
        const text = this.intl.t('cp.orders.d.share-text', { tracking: this.tracking, url: this.shareUrl });
        return `mailto:?subject=${encodeURIComponent(this.tracking)}&body=${encodeURIComponent(text)}`;
    }

    get shareText() {
        const text = this.intl.t('cp.orders.d.share-text', { tracking: this.tracking, url: this.shareUrl });
        return `sms:?&body=${encodeURIComponent(text)}`;
    }

    @action setRescheduleDay(event) {
        this.rescheduleDay = event.target.value;
    }

    @action setRescheduleTime(event) {
        this.rescheduleTime = event.target.value;
    }

    @action setCancelReason(event) {
        this.cancelReason = event.target.value;
    }

    get rescheduleAt() {
        if (!this.rescheduleDay || !this.rescheduleTime) return null;
        const date = new Date(`${this.rescheduleDay}T${this.rescheduleTime}:00`);
        return isNaN(date) ? null : date;
    }

    @task *reschedule() {
        const at = this.rescheduleAt;
        if (!at) {
            this.notifications.warning(this.intl.t('cp.orders.d.choose-time'));
            return;
        }
        try {
            const order = yield this.customerPortalOrderActions.rescheduleOrderDetails.perform(this.order, at.toISOString());
            this.args.onUpdate?.(order);
            this.sheet = null;
            this.notifications.success(this.intl.t('cp.orders.d.moved-to', { when: this.customerPortalFormat.dayTime(at) }));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @task *cancel() {
        try {
            const order = yield this.customerPortalOrderActions.cancelOrderDetails.perform(this.order, this.cancelReason?.trim() || null);
            this.args.onUpdate?.(order);
            this.sheet = null;
            this.notifications.success(this.intl.t('cp.orders.d.cancelled-toast'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }
}

function humanize(text) {
    if (!text) return null;
    const words = String(text).replace(/[_-]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}
