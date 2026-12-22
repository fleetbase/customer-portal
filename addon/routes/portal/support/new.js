import Route from '@ember/routing/route';

/** A new ticket is a sheet over the list. `?order_id=` says which order it is about. */
export default class PortalSupportNewRoute extends Route {
    queryParams = {
        order_id: { refreshModel: false },
    };
}
