import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { orderStops, trackingNumber, orderIdentifier, titleCase } from '../../utils/order-view';
import { valueFor } from '../../utils/model-access';

export default class CpOrderListComponent extends Component {
    @service customerPortalFormat;

    get rows() {
        return (this.args.orders ?? []).map((order) => {
            const stops = orderStops(order);
            return {
                order,
                id: orderIdentifier(order),
                tracking: trackingNumber(order),
                from: stops[0]?.label,
                to: stops.length > 1 ? stops[stops.length - 1].label : null,
                scheduled: this.customerPortalFormat.dayTime(valueFor(order, 'scheduled_at') ?? valueFor(order, 'created_at')),
                type: titleCase(valueFor(order, 'order_config.name') ?? humanize(valueFor(order, 'type'))),
            };
        });
    }
}

function humanize(text) {
    if (!text) return null;
    const words = String(text).replace(/[_-]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}
