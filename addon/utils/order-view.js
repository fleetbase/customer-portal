import { valueFor, arrayFor } from './model-access';

/**
 * What a customer reads about an order: the word for its status, how far along it
 * is, where it goes from and to, and the coordinates of every stop.
 * Orders reach the portal as plain JSON from the customer-portal API.
 */

const DONE = ['completed', 'delivered', 'done'];
const CANCELLED = ['canceled', 'cancelled'];
const FAILED = ['failed', 'failure', 'not_delivered', 'returned'];
const MOVING = ['started', 'in_progress', 'driver_enroute', 'enroute', 'en_route', 'driver_nearby', 'arrived', 'picked_up', 'pickup_completed', 'at_pickup', 'at_dropoff'];
const DISPATCHED = ['dispatched', 'assigned', 'driver_assigned', 'accepted'];

export function orderStage(order) {
    const status = String(valueFor(order, 'status') ?? '').toLowerCase();

    if (DONE.includes(status)) return 'done';
    if (CANCELLED.includes(status)) return 'cancelled';
    if (FAILED.includes(status)) return 'failed';
    if (MOVING.includes(status)) return 'moving';
    if (DISPATCHED.includes(status) || valueFor(order, 'dispatched') === true) return valueFor(order, 'started') ? 'moving' : 'dispatched';
    return 'scheduled';
}

/** The tag tone for a stage. */
export const STAGE_TONE = { done: 'ok', cancelled: '', failed: 'critical', moving: 'info', dispatched: 'info', scheduled: '' };

/** The progress step (Booked, Picked up, On the way, Delivered) a stage reaches. */
export const STAGE_STEP = { scheduled: 0, dispatched: 0, moving: 2, done: 4, failed: 3, cancelled: -1 };

/** The width of an order card's progress bar. */
export const STAGE_PROGRESS = { scheduled: 10, dispatched: 25, moving: 66, done: 100, failed: 100, cancelled: 0 };

export function isActiveOrder(order) {
    return ['scheduled', 'dispatched', 'moving'].includes(orderStage(order));
}

export function trackingNumber(order) {
    const tracking = valueFor(order, 'tracking_number');
    return (typeof tracking === 'object' ? valueFor(tracking, 'tracking_number') : tracking) ?? valueFor(order, 'tracking') ?? valueFor(order, 'public_id') ?? valueFor(order, 'id');
}

export function orderIdentifier(order) {
    return valueFor(order, 'public_id') ?? valueFor(order, 'id') ?? valueFor(order, 'uuid');
}

export function placeLabel(place) {
    if (!place) return null;
    const name = valueFor(place, 'name');
    const street = valueFor(place, 'street1');
    if (name && street && !String(name).includes(street)) return `${titleCase(name)}, ${titleCase(street)}`;
    return titleCase(name ?? street ?? valueFor(place, 'address'));
}

export function placeAddress(place) {
    return valueFor(place, 'address') ?? [valueFor(place, 'street1'), valueFor(place, 'city'), valueFor(place, 'postal_code')].filter(Boolean).join(', ');
}

/** Upper-case names (as Fleet-Ops geocoding stores them) read as words. */
export function titleCase(text) {
    if (!text || typeof text !== 'string') return text ?? null;
    if (text !== text.toUpperCase()) return text;
    return text.toLowerCase().replace(/(^|[\s\-/(,])([a-z])/g, (m, a, b) => a + b.toUpperCase());
}

export function placeCoordinates(place) {
    if (!place) return null;
    const location = valueFor(place, 'location');
    const coordinates = valueFor(location, 'coordinates');
    if (Array.isArray(coordinates) && coordinates.length === 2 && (coordinates[0] || coordinates[1])) {
        return [Number(coordinates[1]), Number(coordinates[0])];
    }
    const lat = Number(valueFor(place, 'latitude') ?? valueFor(location, 'latitude'));
    const lng = Number(valueFor(place, 'longitude') ?? valueFor(location, 'longitude'));
    return lat || lng ? [lat, lng] : null;
}

/** Every stop of an order, in driving order: pick-up, waypoints, drop-off, return. */
export function orderStops(order) {
    const payload = valueFor(order, 'payload') ?? {};
    const stops = [];
    const pickup = valueFor(payload, 'pickup');
    const dropoff = valueFor(payload, 'dropoff');
    const ret = valueFor(payload, 'return');

    if (pickup) stops.push({ role: 'pickup', place: pickup });
    arrayFor(valueFor(payload, 'waypoints')).forEach((waypoint) => {
        stops.push({ role: valueFor(waypoint, 'type') === 'pickup' ? 'pickup' : 'waypoint', place: valueFor(waypoint, 'place') ?? waypoint, waypoint });
    });
    if (dropoff) stops.push({ role: 'dropoff', place: dropoff });
    if (ret) stops.push({ role: 'return', place: ret });

    return stops.map((stop, index) => ({
        ...stop,
        index,
        letter: String.fromCharCode(65 + index),
        label: placeLabel(stop.place),
        address: placeAddress(stop.place),
        coordinates: placeCoordinates(stop.place),
    }));
}

/** The pins for `<Cp::Map>`. */
export function orderPins(order) {
    return orderStops(order)
        .filter((stop) => stop.coordinates)
        .map((stop) => ({ id: `${orderIdentifier(order)}-${stop.index}`, coordinates: stop.coordinates, label: stop.letter, isStart: stop.index === 0, title: stop.label }));
}

/** The driver's last known position, if the tracker knows it. */
export function driverCoordinates(order) {
    const tracker = valueFor(order, 'tracker_data');
    const location = valueFor(tracker, 'driver.location') ?? valueFor(order, 'driver_assigned.location');
    const coordinates = valueFor(location, 'coordinates');
    if (Array.isArray(coordinates) && (coordinates[0] || coordinates[1])) return [Number(coordinates[1]), Number(coordinates[0])];
    const lat = Number(valueFor(location, 'lat') ?? valueFor(location, 'latitude'));
    const lng = Number(valueFor(location, 'lng') ?? valueFor(location, 'longitude'));
    return lat || lng ? [lat, lng] : null;
}

/** Seconds until the order (or its active stop) arrives, when tracking is live. */
export function etaSeconds(order) {
    const eta = valueFor(order, 'eta') ?? {};
    const value = valueFor(eta, 'completion_seconds') ?? valueFor(eta, 'active_stop_seconds') ?? valueFor(order, 'tracker_data.route.duration_in_traffic_s');
    return Number(value) > 0 ? Number(value) : null;
}

export function etaAt(order) {
    const eta = valueFor(order, 'eta') ?? {};
    const at = valueFor(eta, 'completion_at') ?? valueFor(eta, 'active_stop_at');
    if (at) return new Date(at);
    const seconds = etaSeconds(order);
    return seconds ? new Date(Date.now() + seconds * 1000) : null;
}

export function isLive(order) {
    return orderStage(order) === 'moving' && Boolean(valueFor(order, 'eta.lifecycle.show_live_eta') ?? etaSeconds(order));
}

/** The time an order finished, from its tracking statuses or its last update. */
export function finishedAt(order) {
    const statuses = arrayFor(valueFor(order, 'tracking_statuses'));
    const last = statuses[statuses.length - 1];
    return new Date(valueFor(last, 'created_at') ?? valueFor(order, 'updated_at') ?? valueFor(order, 'created_at'));
}

export function distanceLabel(meters) {
    const value = Number(meters);
    if (!value) return null;
    return value >= 1000 ? `${(value / 1000).toFixed(1)} km` : `${Math.round(value)} m`;
}
