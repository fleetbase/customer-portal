import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { guidFor } from '@ember/object/internals';
import { restartableTask, timeout } from 'ember-concurrency';
import { placeCoordinates } from '../../../utils/order-view';

const FIELDS = ['uuid', 'public_id', 'name', 'street1', 'street2', 'neighborhood', 'building', 'security_access_code', 'postal_code', 'city', 'province', 'country', 'phone'];

/**
 * A saved place, new or changed, in a sheet: name, street with a search that fills
 * in the rest, the smaller address parts, a pin on the map and a phone number.
 * It stands alone, so the address book and a new order can both use it.
 *
 *   <Cp::Settings::PlaceSheet @place={{this.editing}} @onSave={{this.save}} @onCancel={{this.close}} @onDelete={{this.askDelete}} />
 *
 * `@onSave(data)` gets a plain object (with `latitude` and `longitude` when the place
 * has a pin) and may return a promise; the sheet shows it is saving until it settles.
 * `@onDelete`, when given, puts a Delete button in place of Cancel.
 */
export default class CpSettingsPlaceSheetComponent extends Component {
    @service fetch;
    @service intl;
    @service customerPortalMap;

    formId = `${guidFor(this)}-place`;

    @tracked data;
    @tracked results = [];
    @tracked streetError = null;
    @tracked isSaving = false;
    @tracked showCoordinates = false;

    constructor() {
        super(...arguments);
        const place = this.args.place ?? {};
        const data = {};
        FIELDS.forEach((field) => (data[field] = place[field] ?? null));
        data.street1 = data.street1 ?? place.address ?? null;
        const coordinates = placeCoordinates(place);
        data.latitude = coordinates ? String(coordinates[0]) : '';
        data.longitude = coordinates ? String(coordinates[1]) : '';
        this.data = data;
    }

    get isEditing() {
        return Boolean(this.data.uuid || this.data.public_id);
    }

    get coordinates() {
        const lat = parseFloat(this.data.latitude);
        const lng = parseFloat(this.data.longitude);
        return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? [lat, lng] : null;
    }

    get pins() {
        return this.coordinates ? [{ id: 'place', coordinates: this.coordinates, label: '' }] : [];
    }

    get center() {
        return this.coordinates;
    }

    get coordinatesLabel() {
        const c = this.coordinates;
        return c ? this.intl.t('cp.places.pin-at', { lat: c[0].toFixed(4), lng: c[1].toFixed(4) }) : null;
    }

    @action update(field, event) {
        this.data = { ...this.data, [field]: event.target.value };
    }

    @action setCountry(country) {
        this.data = { ...this.data, country };
    }

    @action setPhone(phone) {
        this.data = { ...this.data, phone };
    }

    /**
     * The pin was dragged, or the map tapped: those are the place's coordinates now. A form
     * without a street gets the address that is there.
     */
    @action async movePin(pin, [latitude, longitude]) {
        this.data = { ...this.data, latitude: String(latitude), longitude: String(longitude) };
        if (this.data.street1) return;
        const { address } = await this.customerPortalMap.placeAt([latitude, longitude]);
        const isStillThere = this.data.latitude === String(latitude) && this.data.longitude === String(longitude);
        if (address && isStillThere && !this.data.street1 && !this.isDestroying) {
            this.pick(address);
        }
    }

    @action toggleCoordinates() {
        this.showCoordinates = !this.showCoordinates;
    }

    @action searchStreet(event) {
        this.data = { ...this.data, street1: event.target.value };
        this.streetError = null;
        this.lookup.perform(event.target.value);
    }

    @restartableTask *lookup(query) {
        if (!query || query.length < 2) {
            this.results = [];
            return;
        }
        yield timeout(250);
        try {
            const results = yield this.fetch.get('places/lookup', { query }, { namespace: 'customer-portal/int/v1' });
            this.results = (Array.isArray(results) ? results : (results?.places ?? [])).slice(0, 6);
        } catch {
            this.results = [];
        }
    }

    @action pick(result) {
        const next = { ...this.data };
        FIELDS.filter((field) => !['uuid', 'public_id', 'name', 'phone'].includes(field)).forEach((field) => {
            if (result[field] !== undefined && result[field] !== null) next[field] = result[field];
        });
        next.street1 = result.street1 ?? result.address ?? next.street1;
        if (!next.name && result.name) next.name = result.name;
        const coordinates = placeCoordinates(result);
        if (coordinates) {
            next.latitude = String(coordinates[0]);
            next.longitude = String(coordinates[1]);
        }
        this.data = next;
        this.results = [];
    }

    @action async submit(event) {
        event?.preventDefault();
        if (!this.data.street1 && !this.coordinates) {
            this.streetError = this.intl.t('cp.places.street-required');
            return;
        }
        const payload = { ...this.data };
        if (this.coordinates) {
            payload.latitude = this.coordinates[0];
            payload.longitude = this.coordinates[1];
        } else {
            delete payload.latitude;
            delete payload.longitude;
        }
        this.isSaving = true;
        try {
            await this.args.onSave?.(payload);
        } finally {
            if (!this.isDestroying && !this.isDestroyed) {
                this.isSaving = false;
            }
        }
    }

    @action cancel() {
        this.args.onCancel?.();
    }

    @action remove() {
        this.args.onDelete?.();
    }
}
