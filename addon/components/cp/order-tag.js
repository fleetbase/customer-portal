import Component from '@glimmer/component';
import { inject as service } from '@ember/service';

/** An order's status in a customer's words: Scheduled, On the way, Delivered. */
export default class CpOrderTagComponent extends Component {
    @service customerPortalFormat;

    get label() {
        return this.customerPortalFormat.statusLabel(this.args.order);
    }

    get tone() {
        return this.customerPortalFormat.statusTone(this.args.order);
    }
}
