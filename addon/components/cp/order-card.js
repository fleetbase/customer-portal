import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { htmlSafe } from '@ember/template';
import { orderStops, trackingNumber, orderIdentifier } from '../../utils/order-view';

/** One order in a list on a phone: number, status, from and to, progress, the time that matters. */
export default class CpOrderCardComponent extends Component {
    @service customerPortalFormat;

    get id() {
        return orderIdentifier(this.args.order);
    }

    get tracking() {
        return trackingNumber(this.args.order);
    }

    get stops() {
        return orderStops(this.args.order);
    }

    get from() {
        return this.stops[0]?.label;
    }

    get to() {
        return this.stops.length > 1 ? this.stops[this.stops.length - 1].label : null;
    }

    get headline() {
        return this.customerPortalFormat.headline(this.args.order);
    }

    get progressStyle() {
        return htmlSafe(`width:${this.customerPortalFormat.progress(this.args.order)}%`);
    }
}
