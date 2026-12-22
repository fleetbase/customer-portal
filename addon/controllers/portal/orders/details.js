import Controller from '@ember/controller';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { inject as service } from '@ember/service';
import { restartableTask, timeout } from 'ember-concurrency';
import { isLive } from '../../../utils/order-view';

const REFRESH = 30000;

export default class PortalOrdersDetailsController extends Controller {
    @service customerPortalOrderActions;

    @tracked order = null;
    @tracked missing = false;

    open(id) {
        this.order = null;
        this.missing = false;
        this.load.perform(id);
    }

    close() {
        this.load.cancelAll();
        this.refresh.cancelAll();
    }

    @restartableTask *load(id) {
        try {
            this.order = yield this.customerPortalOrderActions.loadOrderDetails.perform(id);
            this.missing = !this.order;
            this.refresh.perform(id);
        } catch {
            this.missing = true;
        }
    }

    /** While the order moves, its ETA and the driver follow along. */
    @restartableTask *refresh(id) {
        while (this.order && isLive(this.order)) {
            yield timeout(REFRESH);
            try {
                this.order = yield this.customerPortalOrderActions.loadOrderDetails.perform(id);
            } catch {
                // Keep what is on screen; the next try may work.
            }
        }
    }

    @action update(order) {
        if (order) this.order = order;
    }
}
