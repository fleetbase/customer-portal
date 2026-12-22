import Service, { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import getRoutingHost from '@fleetbase/ember-core/utils/get-routing-host';
import polyline from '@fleetbase/ember-core/utils/polyline';
import loadGoogleMaps from '../utils/load-google-maps';

const NAMESPACE = 'customer-portal/int/v1';
const PROVIDER_OPTION = 'customer-portal:map-provider';
const SINGAPORE = { center: [1.3521, 103.8198], zoom: 11 };
const ADDRESS_KEYS = ['name', 'street1', 'street2', 'city', 'province', 'postal_code', 'neighborhood', 'district', 'building', 'country', 'address'];

/**
 * What the portal's maps share: the organization's map look and routing server
 * (`map/config`), the map this person chose, the road between stops and the address
 * at a point.
 */
export default class CustomerPortalMapService extends Service {
    @service fetch;
    @service currentUser;

    @tracked settings = {};
    @tracked routing = {};
    @tracked chosenProvider = null;
    @tracked googleFailed = false;

    loading = null;
    roads = new Map();

    /** Read the settings once; without them the maps use the keyless default. */
    load() {
        this.loading ??= this.fetch
            .get('map/config', {}, { namespace: NAMESPACE })
            .then((config) => {
                this.settings = config?.map ?? {};
                this.routing = config?.routing ?? {};
                this.chosenProvider = this.currentUser.getOption(PROVIDER_OPTION);
            })
            .catch(() => {
                // Tried again by the next map.
                this.loading = null;
            });
        return this.loading;
    }

    /** Whether there is a choice: Google Maps needs the organization's key. */
    get hasGoogle() {
        return Boolean(this.settings.googleMapsApiKey) && !this.googleFailed;
    }

    /** 'google' or 'leaflet': the person's own choice, else the organization's. */
    get provider() {
        const wanted = this.chosenProvider ?? this.settings.mapProvider;
        return wanted === 'google' && this.hasGoogle ? 'google' : 'leaflet';
    }

    setProvider(provider) {
        this.chosenProvider = provider;
        this.currentUser.setOption(PROVIDER_OPTION, provider);
    }

    /** Google Maps could not be used (blocked, or the key refused): the maps go back to Leaflet. */
    failGoogle() {
        this.googleFailed = true;
    }

    /** Where a map without stops opens. */
    get startView() {
        const { defaultMapLatitude, defaultMapLongitude, defaultMapZoom, companyMapCenter } = this.settings;
        if (Number(defaultMapLatitude) || Number(defaultMapLongitude)) {
            return { center: [Number(defaultMapLatitude), Number(defaultMapLongitude)], zoom: Number(defaultMapZoom) || 11 };
        }
        if (companyMapCenter) {
            return { center: [Number(companyMapCenter.latitude), Number(companyMapCenter.longitude)], zoom: companyMapCenter.country === 'SG' ? 11 : 6 };
        }
        return SINGAPORE;
    }

    google() {
        return loadGoogleMaps(this.settings.googleMapsApiKey);
    }

    /**
     * The road through `points` (`[[lat, lng], ...]`) as `[[lat, lng], ...]`, from the
     * engine Fleet-Ops draws its routes with. Rejects when there is none.
     */
    async road(points) {
        await this.load();
        const key = points.map((point) => point.join(',')).join(';');
        if (!this.roads.has(key)) {
            const road = this.computeRoad(points);
            this.roads.set(key, road);
            road.catch(() => this.roads.delete(key));
        }
        return this.roads.get(key);
    }

    async computeRoad(points) {
        if (this.routing.display_engine === 'google' && this.hasGoogle) {
            try {
                return await this.googleRoad(points);
            } catch {
                // OSRM draws it instead.
            }
        }
        return this.osrmRoad(points);
    }

    async osrmRoad(points) {
        const { osrm_host: host, osrm_host_source: source } = this.routing;
        const base = host && ['organization', 'system'].includes(source) ? host : getRoutingHost();
        const path = points.map(([lat, lng]) => `${lng},${lat}`).join(';');
        const response = await fetch(`${base}/route/v1/driving/${path}?overview=full&geometries=polyline`);
        const geometry = response.ok ? (await response.json())?.routes?.[0]?.geometry : null;
        if (!geometry) throw new Error('No road between these stops.');
        return polyline.decode(geometry);
    }

    async googleRoad(points) {
        const maps = await this.google();
        const { Route } = await maps.importLibrary('routes');
        const at = points.map(([lat, lng]) => ({ lat, lng }));
        const { routes } = await Route.computeRoutes({
            origin: at[0],
            destination: at[at.length - 1],
            intermediates: at.slice(1, -1).map((location) => ({ location })),
            travelMode: 'DRIVING',
            fields: ['path'],
        });
        const road = (routes?.[0]?.path ?? []).map(({ lat, lng }) => [typeof lat === 'function' ? lat() : lat, typeof lng === 'function' ? lng() : lng]);
        if (road.length < 2) throw new Error('No road between these stops.');
        return road;
    }

    /** What is at a point: `{ address, saved }`, a found address and a saved place close by; each may be null. */
    async placeAt([latitude, longitude]) {
        try {
            const { address, saved } = await this.fetch.get('map/reverse', { latitude, longitude }, { namespace: NAMESPACE });
            const found = address ? Object.fromEntries(ADDRESS_KEYS.filter((key) => address[key]).map((key) => [key, address[key]])) : null;
            return { address: found, saved: saved ?? null };
        } catch {
            return { address: null, saved: null };
        }
    }
}
