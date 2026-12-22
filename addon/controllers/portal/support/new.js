import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { action } from '@ember/object';

export default class PortalSupportNewController extends Controller {
    @service hostRouter;

    queryParams = ['order_id'];
    order_id = null;

    @action close() {
        this.set('order_id', null);
        this.hostRouter.transitionTo('customer-portal.portal.support.index');
    }

    @action sent() {
        this.set('order_id', null);
        this.hostRouter.transitionTo('customer-portal.portal.support.index');
    }
}
