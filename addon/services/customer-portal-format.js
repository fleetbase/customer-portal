import Service, { inject as service } from '@ember/service';
import formatCurrency from '@fleetbase/ember-ui/utils/format-currency';
import { orderStage, etaAt, finishedAt, isLive, STAGE_TONE, STAGE_PROGRESS } from '../utils/order-view';

/**
 * Words and times as a customer reads them: "2:35 pm", "21 Dec", "Arriving 2:35 to
 * 2:50 pm". Times follow the portal's language; day names never show a year
 * unless it is another year.
 */
export default class CustomerPortalFormatService extends Service {
    @service intl;

    get locale() {
        return this.intl.primaryLocale ?? 'en-us';
    }

    toDate(value) {
        if (!value) return null;
        const date = value instanceof Date ? value : new Date(value);
        return isNaN(date) ? null : date;
    }

    time(value) {
        const date = this.toDate(value);
        if (!date) return null;
        return new Intl.DateTimeFormat(this.locale, { hour: 'numeric', minute: '2-digit' }).format(date).replace(/\s?([AP])M$/i, (m, a) => ` ${a.toLowerCase()}m`);
    }

    day(value) {
        const date = this.toDate(value);
        if (!date) return null;
        const sameYear = date.getFullYear() === new Date().getFullYear();
        return new Intl.DateTimeFormat(this.locale, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) }).format(date);
    }

    longDay(value) {
        const date = this.toDate(value);
        if (!date) return null;
        return new Intl.DateTimeFormat(this.locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
    }

    dayTime(value) {
        const date = this.toDate(value);
        if (!date) return null;
        return `${this.day(date)}, ${this.time(date)}`;
    }

    isToday(date) {
        const now = new Date();
        return date && date.toDateString() === now.toDateString();
    }

    isTomorrow(date) {
        const next = new Date();
        next.setDate(next.getDate() + 1);
        return date && date.toDateString() === next.toDateString();
    }

    /** "Today, 2:00 pm", "Tomorrow, 9:00 am" or "22 Dec, 9:00 am". */
    when(value) {
        const date = this.toDate(value);
        if (!date) return null;
        if (this.isToday(date)) return this.intl.t('cp.time.today-at', { time: this.time(date) });
        if (this.isTomorrow(date)) return this.intl.t('cp.time.tomorrow-at', { time: this.time(date) });
        return this.dayTime(date);
    }

    /** "12 seconds ago", "5 minutes ago". */
    ago(value) {
        const date = this.toDate(value);
        if (!date) return null;
        const seconds = Math.round((date.getTime() - Date.now()) / 1000);
        const rtf = new Intl.RelativeTimeFormat(this.locale, { numeric: 'auto' });
        const abs = Math.abs(seconds);
        if (abs < 60) return rtf.format(seconds, 'second');
        if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
        if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
        return this.dayTime(date);
    }

    money(amount, currency) {
        return formatCurrency(Number(amount ?? 0), currency || 'USD');
    }

    stage(order) {
        return orderStage(order);
    }

    statusLabel(order) {
        return this.intl.t(`cp.order.stage.${orderStage(order)}`);
    }

    statusTone(order) {
        return STAGE_TONE[orderStage(order)];
    }

    progress(order) {
        return STAGE_PROGRESS[orderStage(order)];
    }

    /** The one line that says what is happening with an order. */
    headline(order) {
        const stage = orderStage(order);
        const scheduled = this.toDate(order?.scheduled_at);

        if (stage === 'moving') {
            const at = etaAt(order);
            if (at && isLive(order)) {
                const end = new Date(at.getTime() + 15 * 60 * 1000);
                return this.intl.t('cp.order.headline.arriving', { from: this.time(at), to: this.time(end) });
            }
            return this.intl.t('cp.order.headline.on-the-way');
        }
        if (stage === 'done') return this.intl.t('cp.order.headline.delivered', { when: this.dayTime(finishedAt(order)) });
        if (stage === 'failed') return this.intl.t('cp.order.headline.failed');
        if (stage === 'cancelled') return this.intl.t('cp.order.headline.cancelled', { when: this.day(finishedAt(order)) });
        if (stage === 'dispatched') return this.intl.t('cp.order.headline.dispatched');
        if (scheduled) return this.intl.t('cp.order.headline.scheduled', { when: this.when(scheduled) });
        return this.intl.t('cp.order.headline.created');
    }
}
