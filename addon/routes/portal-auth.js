import Route from '@ember/routing/route';
import { inject as service } from '@ember/service';

/** Where the portal's address (`/customer-access/{slug}`) is kept between visits. */
const SLUG_KEY = 'customer-portal:access-slug';

export default class PortalAuthRoute extends Route {
    @service('universe/hook-service') hookService;
    @service session;
    @service hostRouter;
    @service fetch;

    /**
     * If user is authentication redirect to portal.
     *
     * @memberof LoginRoute
     * @void
     */
    beforeModel(transition) {
        this.session.prohibitAuthentication('customer-portal.portal');
        this.hookService.execute('customer-portal:auth:before-model', this.session, this.hostRouter, transition);
    }

    /**
     * The courier's name and logo, found by the portal's address. A customer who came in through
     * `/customer-access/{slug}` keeps seeing their courier on later visits.
     */
    async model(params, transition) {
        const slug = this.accessSlug(transition);
        if (!slug) return { brand: null };

        try {
            const { brand } = await this.fetch.get('auth/brand', { company: slug }, { namespace: 'customer-portal/int/v1' });
            return { brand: brand ?? null };
        } catch {
            return { brand: null };
        }
    }

    accessSlug(transition) {
        let slug = null;
        for (let info = transition?.to; info && !slug; info = info.parent) {
            slug = info.queryParams?.company ?? null;
        }
        slug ??= new URLSearchParams(window.location.search).get('company');

        try {
            if (slug) {
                window.localStorage.setItem(SLUG_KEY, slug);
            } else {
                slug = window.localStorage.getItem(SLUG_KEY);
            }
        } catch {
            // Storage can be off; the screens then show Fleetbase's logo.
        }

        return slug;
    }
}
