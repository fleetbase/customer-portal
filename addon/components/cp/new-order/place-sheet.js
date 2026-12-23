import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { restartableTask, timeout } from 'ember-concurrency';
import { valueFor } from '../../../utils/model-access';
import { placeLabel, placeAddress, placeCoordinates } from '../../../utils/order-view';

/**
 * Where a stop is: the saved places first, and as you type, saved places that match
 * and addresses found by the search (`places/search`).
 */
export default class CpNewOrderPlaceSheetComponent extends Component {
    @service customerPortalOrderActions;
    @tracked query = '';
    @tracked results = [];

    get rows() {
        const query = this.query.trim().toLowerCase();
        const saved = this.args.wizard.places
            .filter((place) => !query || `${valueFor(place, 'name') ?? ''} ${placeAddress(place) ?? ''}`.toLowerCase().includes(query))
            .map((place) => ({ place, saved: true }));
        const savedIds = new Set(saved.map(({ place }) => valueFor(place, 'uuid')).filter(Boolean));
        const found = query.length >= 2 ? this.results.filter((place) => !savedIds.has(valueFor(place, 'uuid'))).map((place) => ({ place, saved: false })) : [];
        return [...saved.slice(0, query ? 5 : 20), ...found].map((row) => ({
            ...row,
            label: placeLabel(row.place) ?? '-',
            detail: placeAddress(row.place),
        }));
    }

    @action search(event) {
        this.query = event.target.value;
        this.searchPlaces.perform(this.query);
    }

    @action clear() {
        this.query = '';
        this.results = [];
    }

    @restartableTask *searchPlaces(query) {
        const text = (query ?? '').trim();
        if (text.length < 2) {
            this.results = [];
            return;
        }
        yield timeout(350);
        const center = this.args.wizard.pins[0]?.coordinates ?? placeCoordinates(this.args.wizard.places[0]);
        try {
            this.results = yield this.customerPortalOrderActions.searchPlaceCandidates.perform({
                query: text,
                geo: true,
                latitude: center?.[0],
                longitude: center?.[1],
            });
        } catch {
            this.results = [];
        }
    }
}
