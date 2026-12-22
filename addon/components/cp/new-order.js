import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { isBlank } from '@ember/utils';
import { later } from '@ember/runloop';
import { task, timeout } from 'ember-concurrency';
import config from 'ember-get-config';
import { arrayFor, valueFor, identifierFor } from '../../utils/model-access';
import { placeCoordinates, placeLabel, trackingNumber, orderIdentifier, titleCase } from '../../utils/order-view';

export const STEPS = ['where', 'what', 'when', 'quote'];
const DRAFT_OPTION = 'customer-portal:order-draft';

/**
 * New order, one question at a time: Where, What, When, Service Quote.
 *
 * The draft lives in the `customerPortalOrderCreation` service and is sent with
 * `customerPortalOrderActions.createOrder`, so the request keeps the shape the
 * server expects (custom fields included). "Save for later" keeps a copy for this
 * person only; a card payment through Stripe's embedded checkout comes back to this
 * page with `checkout_session_id` and `service_quote`, and the order is sent then.
 *
 * On a computer the map of the stops stays beside the panel through every step.
 */
export default class CpNewOrderComponent extends Component {
    @service customerPortalOrderActions;
    @service customerPortalOrderCreation;
    @service customerPortalOrderValidation;
    @service customerPortalFormat;
    @service customerPortalMap;
    @service customerPayment;
    @service customFieldsRegistry;
    @service currentUser;
    @service hostRouter;
    @service notifications;
    @service urlSearchParams;
    @service intl;

    /** where | what | when | quote | done | resume | off */
    @tracked step = 'where';
    @tracked isGoingBack = false;
    @tracked showMissing = false;
    @tracked showMissingFields = false;
    @tracked quoteError = false;
    @tracked payError = false;
    @tracked isFinishing = false;
    @tracked createdOrder = null;
    @tracked createdPlaces = [];
    @tracked lastQuotedRevision = null;
    @tracked savedDraft = null;

    // Sheets
    @tracked typeSheetOpen = false;
    @tracked placeSheet = null; // { field: 'pickup' | 'dropoff' | 'return' | 'waypoint', index }
    @tracked addressSheet = null; // { place, mode: 'create' | 'edit', target }
    @tracked itemSheet = null; // { index, entity }
    @tracked pick = null; // a point being chosen on the map: { target, from, point, isLoading, address, saved, title }
    @tracked payOpen = false;

    constructor() {
        super(...arguments);
        this.setup();
    }

    // ---------- reading the draft

    get draft() {
        return this.customerPortalOrderCreation.draft;
    }

    get payload() {
        return this.draft?.payload ?? {};
    }

    get orderConfigs() {
        return arrayFor(this.args.model?.orderConfigs);
    }

    get isOrderingOff() {
        return this.orderConfigs.length === 0;
    }

    get places() {
        const seen = new Set();
        return [...this.createdPlaces, ...arrayFor(this.args.model?.places)].filter((place) => {
            const id = identifierFor(place);
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
        });
    }

    get brandName() {
        return this.currentUser.companyName || this.intl.t('cp.brand.fallback');
    }

    get stepIndex() {
        return STEPS.indexOf(this.step);
    }

    get stepNumber() {
        return this.stepIndex + 1;
    }

    get isWizard() {
        return this.stepIndex > -1;
    }

    get stepBars() {
        return STEPS.map((step, index) => ({ step, on: index <= this.stepIndex }));
    }

    get stepName() {
        return this.intl.t(`cp.new-order.step.${this.step}`);
    }

    get stepTitle() {
        return this.intl.t(`cp.new-order.title.${this.step}`);
    }

    get isMulti() {
        return Boolean(this.draft?.isMultipleDropoffOrder);
    }

    get hasReturn() {
        return Boolean(this.payload.return) || this.returnOpen;
    }

    @tracked returnOpen = false;

    get canQuote() {
        return this.customerPortalOrderValidation.canQuote(this.draft);
    }

    get customFields() {
        return this.draft?.customFields;
    }

    get customFieldsValid() {
        return this.customFields?.isValidRequired !== false;
    }

    get canSubmit() {
        return this.customerPortalOrderValidation.canCreate(this.draft) && !this.customerPortalOrderActions.loadServiceQuotes.isRunning;
    }

    /** The stops on the map, lettered in driving order; a return stop is R. */
    get pins() {
        const stops = this.isMulti ? arrayFor(this.payload.waypoints).map((waypoint) => waypoint?.place) : [this.payload.pickup, this.payload.dropoff];
        const pins = stops
            .map((place, index) => ({ place, index }))
            .filter(({ place }) => place && placeCoordinates(place))
            .map(({ place, index }) => ({
                id: `draft-${index}`,
                coordinates: placeCoordinates(place),
                label: String.fromCharCode(65 + index),
                isStart: index === 0,
                title: placeLabel(place),
            }));
        if (!this.isMulti && this.payload.return && placeCoordinates(this.payload.return)) {
            pins.push({ id: 'draft-return', coordinates: placeCoordinates(this.payload.return), label: 'R', title: placeLabel(this.payload.return) });
        }
        return pins;
    }

    // ---------- the Service Quote

    get quoteOptions() {
        return arrayFor(this.draft?.serviceQuotes).map((serviceQuote) => {
            const currency = valueFor(serviceQuote, 'currency');
            return {
                model: serviceQuote,
                id: identifierFor(serviceQuote),
                name: valueFor(serviceQuote, 'service_rate_name') ?? valueFor(serviceQuote, 'service_name') ?? valueFor(serviceQuote, 'public_id'),
                requestId: valueFor(serviceQuote, 'request_id'),
                amount: valueFor(serviceQuote, 'amount'),
                currency,
                selected: serviceQuote === this.draft?.serviceQuote,
                items: arrayFor(valueFor(serviceQuote, 'items')).map((item) => ({
                    details: valueFor(item, 'details'),
                    amount: valueFor(item, 'amount'),
                    currency: valueFor(item, 'currency') ?? currency,
                })),
            };
        });
    }

    get selectedQuote() {
        return this.quoteOptions.find((option) => option.selected);
    }

    get isLoadingQuotes() {
        return this.customerPortalOrderActions.loadServiceQuotes.isRunning || this.loadQuotes.isRunning;
    }

    get paymentConfig() {
        return this.draft?.paymentConfig ?? {};
    }

    get isPaymentRequired() {
        const selected = this.draft?.serviceQuote;
        const hasServiceQuote = !isBlank(selected?.uuid ?? selected?.id ?? selected);
        return hasServiceQuote && typeof config.stripe?.publishableKey === 'string' && this.paymentConfig.paymentsEnabled === true && this.paymentConfig.paymentsOnboardCompleted === true;
    }

    get quoteAmount() {
        const selected = this.selectedQuote;
        return selected ? this.customerPortalFormat.money(selected.amount, selected.currency) : null;
    }

    get submitLabel() {
        if (this.isLoadingQuotes) return this.intl.t('cp.new-order.quote.finding');
        if (this.quoteError) return this.intl.t('cp.common.try-again');
        if (!this.quoteOptions.length) return this.intl.t('cp.new-order.quote.send-without');
        if (this.isPaymentRequired && !this.draft?.purchaseRate) return this.intl.t('cp.new-order.quote.pay-and-order', { amount: this.quoteAmount });
        return this.intl.t('cp.new-order.quote.send');
    }

    // ---------- the summary

    get summary() {
        const draft = this.draft ?? {};
        const stops = this.isMulti ? arrayFor(this.payload.waypoints).map((waypoint) => waypoint?.place) : [this.payload.pickup, this.payload.dropoff];
        const entities = arrayFor(this.payload.entities);
        const weight = entities.reduce((sum, entity) => sum + (Number(entity.weight) || 0), 0);
        const unit = entities.find((entity) => entity.weight)?.weight_unit ?? 'kg';
        return {
            collect: placeLabel(stops[0]),
            deliver: placeLabel(stops[stops.length - 1]),
            stops: stops.filter(Boolean).length,
            type: valueFor(draft.orderConfig, 'name'),
            when: draft.scheduledAt ? this.customerPortalFormat.when(draft.scheduledAt) : this.intl.t('cp.new-order.when.asap'),
            items: entities.length
                ? this.intl.t('cp.new-order.summary.items', { count: entities.length, weight: weight ? `${round(weight)} ${unit}` : '' }).replace(/,\s*$/, '')
                : this.intl.t('cp.new-order.summary.no-items'),
            proof: draft.podRequired ? this.intl.t(`cp.new-order.when.pod-method.${draft.podMethod ?? 'signature'}`) : this.intl.t('cp.new-order.summary.no-proof'),
            files: arrayFor(draft.files).length,
        };
    }

    get trackingNumber() {
        return trackingNumber(this.createdOrder);
    }

    // ---------- starting

    async setup() {
        const params = this.urlSearchParams;
        const returning = params.has('checkout_session_id') && params.has('service_quote');

        if (this.isOrderingOff) {
            this.step = 'off';
            return;
        }

        if (!this.draft) {
            this.customerPortalOrderCreation.start(this.orderConfigs);
        }

        this.loadPaymentConfig();

        if (returning) {
            this.isFinishing = true;
            this.step = 'quote';
            await this.checkForCheckoutSession();
            return;
        }

        if (this.args.model?.copyFrom) {
            this.copyFromOrder(this.args.model.copyFrom);
            this.step = 'where';
            this.loadCustomFields(this.draft.orderConfig);
            return;
        }

        this.savedDraft = this.currentUser.getOption(DRAFT_OPTION) ?? null;
        if (this.savedDraft?.payload) {
            this.step = 'resume';
            return;
        }

        this.step = 'where';
        this.loadCustomFields(this.draft.orderConfig);
    }

    get recentOrders() {
        return arrayFor(this.args.model?.recentOrders)
            .slice(0, 3)
            .map((order) => {
                const payload = valueFor(order, 'payload') ?? {};
                const from = valueFor(payload, 'pickup') ?? valueFor(arrayFor(valueFor(payload, 'waypoints'))[0], 'place');
                const to = valueFor(payload, 'dropoff') ?? valueFor(arrayFor(valueFor(payload, 'waypoints')).at(-1), 'place');
                const items = arrayFor(valueFor(payload, 'entities')).length;
                return {
                    order,
                    id: orderIdentifier(order),
                    title: this.intl.t('cp.new-order.resume.from-to', { from: placeLabel(from) ?? '-', to: placeLabel(to) ?? '-' }),
                    detail: [titleCase(valueFor(order, 'order_config.name') ?? valueFor(order, 'type')), items ? this.intl.t('cp.new-order.resume.items', { count: items }) : null]
                        .filter(Boolean)
                        .join(', '),
                };
            });
    }

    get savedDraftTitle() {
        const payload = this.savedDraft?.payload ?? {};
        const stops = this.savedDraft?.isMultipleDropoffOrder ? arrayFor(payload.waypoints).map((waypoint) => waypoint?.place) : [payload.pickup, payload.dropoff];
        return this.intl.t('cp.new-order.resume.from-to', { from: placeLabel(stops[0]) ?? '-', to: placeLabel(stops[stops.length - 1]) ?? '-' });
    }

    get savedDraftWhen() {
        return this.intl.t('cp.new-order.resume.saved', { when: this.customerPortalFormat.when(this.savedDraft?.saved_at ?? this.savedDraft?.savedAt) ?? '' });
    }

    async loadPaymentConfig() {
        try {
            const paymentConfig = await this.customerPortalOrderActions.loadPaymentConfig.perform();
            this.customerPortalOrderCreation.setField('paymentConfig', paymentConfig ?? {});
        } catch {
            // Without the payment settings an order is sent without paying here.
        }
    }

    async loadCustomFields(orderConfig, values = null) {
        if (!orderConfig) return;
        try {
            const customFields = await this.customFieldsRegistry.loadSubjectCustomFields.perform(orderConfig);
            // Another type may have been chosen, or the page closed, while they loaded.
            if (this.draft?.orderConfig === orderConfig) {
                if (Array.isArray(values) && values.length) {
                    customFields.setProperties(values.map((entry) => ({ fieldId: entry.custom_field_uuid, value: entry.value, value_type: entry.value_type })));
                }
                this.customerPortalOrderCreation.setField('customFields', customFields);
            }
        } catch {
            // An order type without custom fields, or one that failed to load, asks for none.
        }
    }

    // ---------- moving between steps

    @action goTo(step) {
        this.closeSheets();
        this.showMissing = false;
        this.isGoingBack = STEPS.indexOf(step) < this.stepIndex;
        this.step = step;
        document.querySelector('.cp-no-body')?.scrollTo?.(0, 0);
        if (step === 'quote') {
            this.loadQuotes.perform();
        }
    }

    @action next() {
        if (this.step === 'where') {
            if (!this.canQuote) {
                this.showMissing = true;
                return;
            }
            return this.goTo('what');
        }
        if (this.step === 'what') return this.goTo('when');
        if (this.step === 'when') {
            if (!this.customFieldsValid) {
                this.showMissingFields = true;
                return;
            }
            return this.goTo('quote');
        }
        if (this.step === 'quote') return this.submit();
    }

    @action back() {
        const index = this.stepIndex;
        if (index > 0) this.goTo(STEPS[index - 1]);
    }

    @action close() {
        this.customerPortalOrderCreation.reset();
        this.hostRouter.transitionTo('customer-portal.portal.orders.index');
    }

    // ---------- Save for later and carrying on

    @action saveForLater() {
        const savedAt = new Date().toISOString();
        const summary = this.intl.t('cp.new-order.resume.from-to', { from: this.summary.collect ?? '-', to: this.summary.deliver ?? '-' });
        // Home lists it as "Order not finished": `summary` and `saved_at` are what it reads.
        this.currentUser.setOption(DRAFT_OPTION, { ...this.snapshot(), step: this.step, summary, saved_at: savedAt, savedAt });
        this.notifications.success(this.intl.t('cp.new-order.saved-for-later'));
        this.customerPortalOrderCreation.reset();
        this.hostRouter.transitionTo('customer-portal.portal.orders.index');
    }

    @action carryOn() {
        this.restore(this.savedDraft);
        const step = STEPS.includes(this.savedDraft?.step) ? this.savedDraft.step : 'where';
        this.savedDraft = null;
        this.goTo(step === 'quote' ? 'quote' : step);
    }

    @action startAgain() {
        this.currentUser.setOption(DRAFT_OPTION, null);
        this.savedDraft = null;
        this.customerPortalOrderCreation.start(this.orderConfigs);
        this.loadPaymentConfig();
        this.loadCustomFields(this.draft.orderConfig);
        this.createdOrder = null;
        this.goTo('where');
    }

    @action repeat(order) {
        this.currentUser.setOption(DRAFT_OPTION, null);
        this.savedDraft = null;
        this.customerPortalOrderCreation.start(this.orderConfigs);
        this.loadPaymentConfig();
        this.copyFromOrder(order);
        this.loadCustomFields(this.draft.orderConfig);
        this.goTo('where');
    }

    /** The draft as plain data that can be stored and read back. */
    snapshot() {
        const draft = this.draft ?? {};
        const serialize = (place) => this.customerPortalOrderActions.serializePlace(place);
        const quote = draft.serviceQuote;
        return {
            orderConfigId: identifierFor(draft.orderConfig),
            isMultipleDropoffOrder: Boolean(draft.isMultipleDropoffOrder),
            payload: {
                pickup: serialize(draft.payload?.pickup),
                dropoff: serialize(draft.payload?.dropoff),
                return: serialize(draft.payload?.return),
                waypoints: arrayFor(draft.payload?.waypoints).map((waypoint) => ({ type: waypoint?.type, place: serialize(waypoint?.place) })),
                entities: arrayFor(draft.payload?.entities).map((entity) => ({ ...entity })),
            },
            podRequired: Boolean(draft.podRequired),
            podMethod: draft.podMethod ?? null,
            scheduledAt: draft.scheduledAt ?? null,
            notes: draft.notes ?? null,
            files: arrayFor(draft.files).map((file) => ({
                uuid: valueFor(file, 'uuid'),
                id: valueFor(file, 'id'),
                public_id: valueFor(file, 'public_id'),
                original_filename: valueFor(file, 'original_filename') ?? valueFor(file, 'name'),
                file_size: valueFor(file, 'file_size'),
                url: valueFor(file, 'url'),
            })),
            customFieldValues: draft.customFields?.serialize?.() ?? draft.customFieldValues ?? [],
            serviceQuote: quote
                ? {
                      uuid: valueFor(quote, 'uuid'),
                      id: valueFor(quote, 'id'),
                      public_id: valueFor(quote, 'public_id'),
                      amount: valueFor(quote, 'amount'),
                      currency: valueFor(quote, 'currency'),
                      service_rate_name: valueFor(quote, 'service_rate_name'),
                      request_id: valueFor(quote, 'request_id'),
                      items: arrayFor(valueFor(quote, 'items')).map((item) => ({
                          details: valueFor(item, 'details'),
                          amount: valueFor(item, 'amount'),
                          currency: valueFor(item, 'currency'),
                      })),
                  }
                : null,
        };
    }

    restore(state = {}) {
        const orderConfig = this.orderConfigs.find((candidate) => identifierFor(candidate) === state.orderConfigId) ?? this.orderConfigs[0];
        const base = this.customerPortalOrderCreation.start(this.orderConfigs);
        this.customerPortalOrderCreation.draft = {
            ...base,
            orderConfig,
            isMultipleDropoffOrder: Boolean(state.isMultipleDropoffOrder),
            payload: {
                ...base.payload,
                ...(state.payload ?? {}),
                waypoints: arrayFor(state.payload?.waypoints),
                entities: arrayFor(state.payload?.entities),
            },
            podRequired: Boolean(state.podRequired),
            podMethod: state.podMethod ?? null,
            scheduledAt: state.scheduledAt ?? null,
            notes: state.notes ?? null,
            files: arrayFor(state.files),
            customFieldValues: arrayFor(state.customFieldValues),
            serviceQuote: state.serviceQuote ?? null,
            serviceQuotes: state.serviceQuote ? [state.serviceQuote] : [],
            paymentConfig: this.draft?.paymentConfig ?? null,
        };
        this.loadPaymentConfig();
        this.loadCustomFields(orderConfig, state.customFieldValues);
    }

    /** "Order again" and `?from=`: the stops, items and choices of an earlier order. */
    copyFromOrder(order) {
        const payload = valueFor(order, 'payload') ?? {};
        const configId = valueFor(order, 'order_config_uuid') ?? valueFor(order, 'order_config.uuid');
        const orderConfig =
            this.orderConfigs.find((candidate) => [valueFor(candidate, 'uuid'), valueFor(candidate, 'id'), valueFor(candidate, 'public_id')].includes(configId)) ?? this.draft.orderConfig;
        const waypoints = arrayFor(valueFor(payload, 'waypoints'));
        const strip = (entity) => ({
            name: valueFor(entity, 'name'),
            sku: valueFor(entity, 'sku'),
            type: valueFor(entity, 'type'),
            description: valueFor(entity, 'description'),
            weight: valueFor(entity, 'weight'),
            weight_unit: valueFor(entity, 'weight_unit') ?? 'kg',
            length: valueFor(entity, 'length'),
            width: valueFor(entity, 'width'),
            height: valueFor(entity, 'height'),
            dimensions_unit: valueFor(entity, 'dimensions_unit') ?? 'cm',
        });
        this.customerPortalOrderCreation.draft = {
            ...this.draft,
            orderConfig,
            isMultipleDropoffOrder: waypoints.length > 0,
            payload: {
                pickup: waypoints.length ? null : valueFor(payload, 'pickup'),
                dropoff: waypoints.length ? null : valueFor(payload, 'dropoff'),
                return: valueFor(payload, 'return'),
                waypoints: waypoints.map((waypoint, index) => ({ place: valueFor(waypoint, 'place') ?? waypoint, type: valueFor(waypoint, 'type') ?? (index === 0 ? 'pickup' : 'dropoff') })),
                entities: arrayFor(valueFor(payload, 'entities')).map(strip),
            },
            podRequired: Boolean(valueFor(order, 'pod_required')),
            podMethod: valueFor(order, 'pod_method'),
            notes: valueFor(order, 'notes'),
            scheduledAt: null,
        };
        this.customerPortalOrderCreation.invalidateServiceQuotes();
    }

    // ---------- step 1: where

    /** A flyout leaves the panel in use, so whatever opens next takes its place. */
    closeSheets() {
        this.typeSheetOpen = false;
        this.placeSheet = null;
        this.addressSheet = null;
        this.itemSheet = null;
        this.endPick();
    }

    @action openTypeSheet() {
        this.closeSheets();
        this.typeSheetOpen = true;
    }

    @action closeTypeSheet() {
        this.typeSheetOpen = false;
    }

    @action pickOrderConfig(orderConfig) {
        this.typeSheetOpen = false;
        if (orderConfig === this.draft?.orderConfig) return;
        this.customerPortalOrderCreation.setField('orderConfig', orderConfig);
        this.customerPortalOrderCreation.setField('customFields', null);
        this.loadCustomFields(orderConfig);
    }

    get openPlaceSheets() {
        return this.placeSheet ? [{ ...this.placeSheet, key: `${this.placeSheet.field}-${this.placeSheet.index}` }] : [];
    }

    @action openPlaceSheet(field, index = null) {
        this.closeSheets();
        this.placeSheet = { field, index };
    }

    @action closePlaceSheet() {
        this.placeSheet = null;
    }

    get placeSheetTitle() {
        return this.stopName(this.placeSheet);
    }

    stopName(target) {
        if (!target) return '';
        if (target.field === 'waypoint') return this.intl.t('cp.new-order.where.stop-n', { n: target.index + 1 });
        return this.intl.t(`cp.new-order.where.${target.field}`);
    }

    get placeSheetCurrent() {
        const sheet = this.placeSheet;
        if (!sheet) return null;
        return sheet.field === 'waypoint' ? this.payload.waypoints?.[sheet.index]?.place : this.payload[sheet.field];
    }

    get placeSheetWaypointType() {
        const sheet = this.placeSheet;
        return sheet?.field === 'waypoint' ? (this.payload.waypoints?.[sheet.index]?.type ?? (sheet.index === 0 ? 'pickup' : 'dropoff')) : null;
    }

    @action setWaypointType(type) {
        this.customerPortalOrderCreation.setWaypointType(this.placeSheet.index, type);
    }

    @action choosePlace(place) {
        this.applyPlace(this.placeSheet, place);
        this.placeSheet = null;
        this.showMissing = false;
    }

    applyPlace(target, place) {
        if (!target) return;
        if (target.field === 'waypoint') {
            if (target.index >= arrayFor(this.payload.waypoints).length) {
                this.customerPortalOrderCreation.addWaypoint();
            }
            this.customerPortalOrderCreation.setWaypoint(target.index, place);
        } else {
            this.customerPortalOrderCreation.setPayloadField(target.field, place);
        }
    }

    @action addReturn() {
        this.returnOpen = true;
        this.openPlaceSheet('return');
    }

    @action removeReturn() {
        this.returnOpen = false;
        this.customerPortalOrderCreation.setPayloadField('return', null);
    }

    @action moreStops() {
        this.customerPortalOrderCreation.toggleMultiDrop(true);
    }

    @action twoStops() {
        this.customerPortalOrderCreation.toggleMultiDrop(false);
    }

    @action addStop() {
        this.openPlaceSheet('waypoint', arrayFor(this.payload.waypoints).length);
    }

    @action removeStop(index) {
        this.customerPortalOrderCreation.removeWaypoint(index);
    }

    @action sortStops({ sourceIndex, targetIndex }) {
        this.customerPortalOrderCreation.sortWaypoints(sourceIndex, targetIndex);
    }

    @action moveStop(index, by) {
        this.customerPortalOrderCreation.sortWaypoints(index, index + by);
    }

    // ---------- choosing on the map, as Fleet-Ops does it

    /** The stop is chosen by a tap on the map; the address there is offered beside it. */
    @action startPick() {
        const target = this.placeSheet;
        const from = placeCoordinates(this.placeSheetCurrent);
        this.closeSheets();
        this.pick = { target, from };
        document.addEventListener('keydown', this.pickKeydown);
    }

    get pickStopName() {
        return this.stopName(this.pick?.target);
    }

    get pickLabel() {
        const { field, index } = this.pick?.target ?? {};
        if (field === 'waypoint') return String.fromCharCode(65 + index);
        return { pickup: 'A', dropoff: 'B', return: 'R' }[field] ?? '';
    }

    pickKeydown = (event) => {
        if (event.key === 'Escape') this.cancelPick();
    };

    @action async pickPoint(point) {
        const pick = { target: this.pick.target, from: this.pick.from, point, isLoading: true };
        this.pick = pick;
        const { address, saved } = await this.customerPortalMap.placeAt(point);
        // Another point was tapped, or choosing ended, while the address was looked up.
        if (this.pick !== pick) return;
        const at = point.map((value) => value.toFixed(5)).join(', ');
        this.pick = { ...pick, isLoading: false, address, saved, title: placeLabel(address) || at };
    }

    @action usePicked(savedPlace) {
        const { target, point, address, title } = this.pick;
        const [latitude, longitude] = point;
        const place = savedPlace ?? {
            ...(address ?? { name: this.intl.t('cp.new-order.pick.pin'), street1: title }),
            latitude,
            longitude,
            location: { type: 'Point', coordinates: [longitude, latitude] },
        };
        this.endPick();
        this.applyPlace(target, place);
        this.showMissing = false;
    }

    @action cancelPick() {
        const target = this.pick?.target;
        this.endPick();
        this.placeSheet = target ?? null;
    }

    endPick() {
        document.removeEventListener('keydown', this.pickKeydown);
        this.pick = null;
    }

    willDestroy() {
        super.willDestroy(...arguments);
        document.removeEventListener('keydown', this.pickKeydown);
    }

    // ---------- the address sheet

    @action newAddress() {
        const target = this.placeSheet;
        this.placeSheet = null;
        this.addressSheet = { mode: 'create', target, place: {} };
    }

    @action editAddress() {
        const target = this.placeSheet;
        const current = this.placeSheetCurrent;
        this.placeSheet = null;
        this.addressSheet = { mode: 'edit', target, place: editablePlace(current) };
    }

    @action closeAddressSheet() {
        const target = this.addressSheet?.target;
        this.addressSheet = null;
        if (target) this.placeSheet = target;
    }

    @task *saveAddress(place) {
        const { mode, target } = this.addressSheet ?? {};
        try {
            let saved;
            if (mode === 'edit' && this.customerPortalOrderActions.identifier(place)) {
                saved = yield this.customerPortalOrderActions.updatePlace.perform(place);
                const id = this.customerPortalOrderActions.identifier(saved);
                this.createdPlaces = this.createdPlaces.map((candidate) => (this.customerPortalOrderActions.identifier(candidate) === id ? saved : candidate));
            } else {
                saved = yield this.customerPortalOrderActions.createPlace.perform(place);
                this.createdPlaces = [saved, ...this.createdPlaces];
            }
            this.applyPlace(target, saved);
            this.addressSheet = null;
            this.showMissing = false;
            this.notifications.success(this.intl.t(mode === 'edit' ? 'cp.new-order.address.updated' : 'cp.new-order.address.saved'));
        } catch (error) {
            this.notifications.serverError(error);
        }
    }

    // ---------- step 2: what

    @action openItem(index = null) {
        this.closeSheets();
        const entities = arrayFor(this.payload.entities);
        const entity =
            index === null
                ? { name: null, sku: null, type: null, description: null, weight: null, weight_unit: 'kg', length: null, width: null, height: null, dimensions_unit: 'cm' }
                : { ...entities[index] };
        this.itemSheet = { index, entity };
    }

    @action closeItem() {
        this.itemSheet = null;
    }

    @action saveItem(entity) {
        const entities = [...arrayFor(this.payload.entities)];
        if (this.itemSheet.index === null) {
            entities.push(entity);
        } else {
            entities[this.itemSheet.index] = entity;
        }
        this.customerPortalOrderCreation.setPayloadField('entities', entities);
        this.itemSheet = null;
    }

    @action removeItem(index) {
        const entities = [...arrayFor(this.payload.entities)];
        entities.splice(index, 1);
        this.customerPortalOrderCreation.setPayloadField('entities', entities);
    }

    // ---------- step 3: when

    @action setScheduled(value) {
        this.customerPortalOrderCreation.setField('scheduledAt', value || null);
    }

    @action togglePod(on) {
        this.customerPortalOrderCreation.setField('podRequired', on);
        if (on && !this.draft.podMethod) {
            this.customerPortalOrderCreation.setField('podMethod', 'signature');
        }
    }

    @action setPodMethod(method) {
        this.customerPortalOrderCreation.setField('podMethod', method);
    }

    @action setNotes(event) {
        this.customerPortalOrderCreation.setField('notes', event.target.value);
    }

    @action setCustomField(value, customField) {
        this.customFields?.setFieldValue(value, customField);
        // The draft is replaced so the step sees whether required fields are filled.
        this.customerPortalOrderCreation.draft = { ...this.draft };
    }

    // ---------- step 4: the Service Quote

    @task *loadQuotes() {
        if (!this.canQuote) return;
        const revision = this.draft?.quoteRevision;
        if (this.lastQuotedRevision === revision && !this.quoteError && arrayFor(this.draft?.serviceQuotes).length) return;
        this.quoteError = false;
        this.lastQuotedRevision = revision;
        try {
            const serviceQuotes = yield this.customerPortalOrderActions.loadServiceQuotes.perform(this.draft);
            this.customerPortalOrderCreation.setServiceQuotes(serviceQuotes);
        } catch (error) {
            if (error?.name === 'TaskCancelation') return;
            this.quoteError = true;
            this.lastQuotedRevision = null;
        }
    }

    @action retryQuotes() {
        this.lastQuotedRevision = null;
        this.loadQuotes.perform();
    }

    @action pickQuote(serviceQuote) {
        this.customerPortalOrderCreation.setField('serviceQuote', serviceQuote);
    }

    @action async submit() {
        if (this.quoteError) {
            return this.retryQuotes();
        }
        if (this.isLoadingQuotes) return;
        if (!this.canSubmit) {
            this.notifications.warning(this.intl.t('cp.new-order.quote.not-ready'));
            return;
        }
        if (this.isPaymentRequired && !this.draft?.purchaseRate) {
            this.payError = false;
            this.payOpen = true;
            return;
        }
        await this.createOrder.perform();
    }

    @task *createOrder() {
        try {
            const order = yield this.customerPortalOrderActions.createOrder.perform(this.draft);
            this.createdOrder = order;
            this.currentUser.setOption(DRAFT_OPTION, null);
            this.customerPortalOrderCreation.reset();
            this.isFinishing = false;
            this.step = 'done';
        } catch (error) {
            this.isFinishing = false;
            this.notifications.serverError(error);
        }
    }

    @action closePay() {
        this.payOpen = false;
    }

    /** Stripe's embedded checkout, mounted into the pay sheet. */
    @action async mountCheckout(element) {
        try {
            await this.customerPayment.loadAndInitialize();
            const checkout = await this.customerPayment.initEmbeddedCheckout({ fetchClientSecret: this.fetchClientSecret });
            this.checkout = checkout;
            this.saveForCheckout(this.draft.serviceQuote);
            checkout.mount(element);
        } catch (error) {
            this.payOpen = false;
            this.payError = true;
            this.notifications.serverError(error, this.intl.t('cp.new-order.pay.failed'));
        }
    }

    @action unmountCheckout() {
        try {
            this.checkout?.destroy();
        } catch {
            // Already gone.
        }
        this.checkout = null;
    }

    @action async fetchClientSecret() {
        const { clientSecret } = await this.customerPortalOrderActions.createStripeCheckoutSession.perform(this.draft.serviceQuote, window.location.pathname);
        return clientSecret;
    }

    saveForCheckout(serviceQuote) {
        const serviceQuoteId = serviceQuote?.uuid ?? serviceQuote?.id;
        if (!serviceQuoteId) return;
        this.currentUser.setOption(`order:state:${serviceQuoteId}`, { draft: this.snapshot(), serviceQuote: this.snapshot().serviceQuote });
    }

    async checkForCheckoutSession() {
        const checkoutSessionId = this.urlSearchParams.get('checkout_session_id');
        const serviceQuoteId = this.urlSearchParams.get('service_quote');
        const state = this.currentUser.getOption(`order:state:${serviceQuoteId}`);

        if (state?.draft) {
            this.restore({ ...state.draft, serviceQuote: state.serviceQuote ?? state.draft.serviceQuote });
        } else {
            this.customerPortalOrderCreation.setField('serviceQuote', { uuid: serviceQuoteId });
        }

        await timeout(300);

        try {
            const { status, purchaseRate } = await this.customerPortalOrderActions.getStripeCheckoutSessionStatus.perform(this.draft.serviceQuote, checkoutSessionId);
            this.urlSearchParams.removeParamFromCurrentUrl('checkout_session_id');
            this.urlSearchParams.removeParamFromCurrentUrl('service_quote');
            if (purchaseRate) {
                this.customerPortalOrderCreation.setField('purchaseRate', purchaseRate);
            }
            if (status === 'complete' || status === 'purchase_complete') {
                await this.createOrder.perform();
                this.currentUser.setOption(`order:state:${serviceQuoteId}`, undefined);
                return;
            }
            this.payError = true;
        } catch (error) {
            this.payError = true;
            this.notifications.serverError(error);
        }
        this.isFinishing = false;
        this.lastQuotedRevision = this.draft?.quoteRevision;
    }

    // ---------- after sending

    @action follow() {
        this.hostRouter.transitionTo('customer-portal.portal.orders.details', orderIdentifier(this.createdOrder));
    }

    @action sendAnother() {
        later(this, this.startAgain, 0);
    }
}

function round(value) {
    return Math.round(value * 100) / 100;
}

export function editablePlace(place = {}) {
    if (!place) return {};
    const read = (key) => valueFor(place, key);
    return {
        id: typeof read('id') === 'string' ? read('id') : null,
        public_id: read('public_id'),
        uuid: read('uuid'),
        name: read('name'),
        street1: read('street1') ?? read('address'),
        street2: read('street2'),
        neighborhood: read('neighborhood'),
        building: read('building'),
        security_access_code: read('security_access_code'),
        postal_code: read('postal_code'),
        city: read('city'),
        province: read('province'),
        country: read('country'),
        phone: read('phone'),
        latitude: read('latitude'),
        longitude: read('longitude'),
        location: read('location'),
        address: read('address'),
    };
}
