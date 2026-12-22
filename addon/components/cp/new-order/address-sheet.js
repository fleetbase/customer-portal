import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action, set, setProperties } from '@ember/object';
import { guidFor } from '@ember/object/internals';
import { restartableTask, timeout } from 'ember-concurrency';

/**
 * A new address, or changes to one, with a search that fills the rest in
 * (`places/lookup`) and a pin to drag if the search put it in the wrong spot.
 */
export default class CpNewOrderAddressSheetComponent extends Component {
    @service fetch;
    @service intl;
    @tracked lookupResults = [];
    @tracked showError = false;

    place = withSetProperties({ ...(this.args.place ?? {}) });

    get isEdit() {
        return this.args.mode === 'edit';
    }

    get ids() {
        const id = guidFor(this);
        return Object.fromEntries(['name', 'street1', 'postal_code', 'city', 'province'].map((key) => [key, `${id}-${key}`]));
    }

    get pairs() {
        const id = guidFor(this);
        return [
            ['street2', 'unit'],
            ['building', 'building'],
            ['neighborhood', 'neighbourhood'],
            ['security_access_code', 'access-code'],
        ].map(([key, label]) => ({ key, id: `${id}-${key}`, label: this.intl.t(`cp.new-order.address.${label}`) }));
    }

    @action update(key, eventOrValue) {
        const value = eventOrValue?.target ? eventOrValue.target.value : eventOrValue;
        set(this.place, key, value);
    }

    @action searchStreet(event) {
        const query = event.target.value;
        set(this.place, 'street1', query);
        this.showError = false;
        this.lookup.perform(query);
    }

    @restartableTask *lookup(query) {
        if (!query || query.length < 2) {
            this.lookupResults = [];
            return;
        }
        yield timeout(250);
        try {
            const results = yield this.fetch.get('places/lookup', { query }, { namespace: 'customer-portal/int/v1' });
            this.lookupResults = (Array.isArray(results) ? results : (results?.places ?? [])).slice(0, 6);
        } catch {
            this.lookupResults = [];
        }
    }

    @action pickLookup(result) {
        setProperties(this.place, { ...result });
        this.lookupResults = [];
    }

    @action save() {
        if (!this.place.street1) {
            this.showError = true;
            return;
        }
        const place = { ...this.place };
        delete place.setProperties;
        if (!place.address) place.address = place.street1;
        this.args.onSave?.(place);
    }
}

function withSetProperties(place) {
    place.setProperties = (properties = {}) => setProperties(place, properties);
    return place;
}
