import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { restartableTask, task } from 'ember-concurrency';
import { placeLabel, placeAddress } from '../../utils/order-view';

const NAMESPACE = 'customer-portal/int/v1';

export default class PortalAddressBookController extends Controller {
    @service fetch;
    @service notifications;
    @service intl;

    @tracked query = '';
    @tracked editing = null;
    @tracked deleting = null;
    /** null until they are loaded */
    @tracked places = null;
    @tracked failed = false;

    @restartableTask *load() {
        this.places = null;
        this.failed = false;
        try {
            const response = yield this.fetch.get('address-book', {}, { namespace: NAMESPACE });
            this.places = response?.places ?? [];
        } catch {
            this.failed = true;
        }
    }

    get rows() {
        return (this.places ?? []).map((place) => ({
            place,
            name: placeLabel({ name: place.name }) ?? placeLabel(place) ?? place.public_id,
            address: placeAddress(place),
        }));
    }

    get filtered() {
        const query = this.query.trim().toLowerCase();
        if (!query) return this.rows;
        return this.rows.filter((row) => `${row.name} ${row.address} ${row.place.phone ?? ''} ${row.place.postal_code ?? ''}`.toLowerCase().includes(query));
    }

    @action search(event) {
        this.query = event.target.value;
    }

    @action clearSearch() {
        this.query = '';
    }

    @action createPlace() {
        this.editing = {};
    }

    @action editPlace(place) {
        this.editing = place;
    }

    @action closeSheet() {
        this.editing = null;
    }

    @action askDelete(place) {
        this.editing = null;
        this.deleting = place;
    }

    @action cancelDelete() {
        this.deleting = null;
    }

    @action async savePlace(data) {
        const id = this.identifier(data);
        try {
            const response = id ? await this.fetch.patch(`places/${id}`, data, { namespace: NAMESPACE }) : await this.fetch.post('places', data, { namespace: NAMESPACE });
            const saved = response?.place ?? response;
            const places = [...(this.places ?? [])];
            const index = places.findIndex((candidate) => this.identifier(candidate) === this.identifier(saved));
            if (index > -1) {
                places.splice(index, 1, saved);
            } else {
                places.unshift(saved);
            }
            this.places = places;
            this.editing = null;
            this.notifications.success(this.intl.t('cp.places.saved'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    @task *deletePlace() {
        const place = this.deleting;
        try {
            yield this.fetch.delete(`places/${this.identifier(place)}`, {}, { namespace: NAMESPACE });
            this.places = this.places.filter((candidate) => this.identifier(candidate) !== this.identifier(place));
            this.deleting = null;
            this.notifications.success(this.intl.t('cp.places.deleted'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    identifier(place) {
        return place?.uuid ?? place?.public_id ?? (typeof place?.id === 'string' ? place.id : null);
    }
}
