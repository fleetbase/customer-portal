import Component from '@glimmer/component';
import { action } from '@ember/object';
import createThemedTileLayer from '@fleetbase/ember-ui/utils/themed-tile-layer';
import { resolveMapTileSource } from '@fleetbase/ember-ui/utils/map-tile-presets';
import { resolveMapTheme, onConsoleThemeChange } from '@fleetbase/ember-ui/utils/map-theme';

const SINGAPORE = [1.3521, 103.8198];

/**
 * A map of stops, the road between them and the driver, drawn with Leaflet on
 * tiles that follow the light or dark theme.
 *
 * - `@pins`: `[{ id, coordinates: [lat, lng], label, isStart, title }]`
 * - `@route`: `[[lat, lng], ...]` the road; without it a line joins the pins
 * - `@driver`: `[lat, lng]`
 * - `@padding`: `[top, right, bottom, left]` pixels the map keeps clear when it
 *   fits the stops in, for a panel or a card drawn over it
 * - `@interactive`: drag and zoom (off by default: a phone scrolls the page instead)
 * - `@onPinMove(pin, [lat, lng])`: pins can be dragged, and a tap on the map moves
 *   the first pin there (or places one when there is none); the view then stays put
 */
export default class CpMapComponent extends Component {
    map = null;
    layers = null;
    tiles = null;
    stopWatching = null;

    get L() {
        return globalThis.L;
    }

    @action setup(element) {
        const L = this.L;
        if (!L) return;

        const interactive = Boolean(this.args.interactive);
        this.map = L.map(element, {
            zoomControl: interactive,
            attributionControl: true,
            dragging: interactive,
            touchZoom: interactive,
            scrollWheelZoom: interactive,
            doubleClickZoom: interactive,
            boxZoom: false,
            keyboard: interactive,
        }).setView(SINGAPORE, 11);
        this.map.attributionControl.setPrefix(false);
        this.tiles = createThemedTileLayer(L, this.tileSource, {});
        this.tiles.addTo(this.map);
        this.layers = L.layerGroup().addTo(this.map);
        if (typeof this.args.onPinMove === 'function') {
            this.map.on('click', (event) => this.movePin((this.args.pins ?? [])[0] ?? null, event.latlng));
        }
        this.stopWatching = onConsoleThemeChange(() => {
            this.tiles?.setSource?.(this.tileSource);
            this.draw();
        });
        this.resizeObserver = new ResizeObserver(() => {
            this.map?.invalidateSize();
            this.fit();
        });
        this.resizeObserver.observe(element);
        this.draw();
    }

    get tileSource() {
        return resolveMapTileSource(this.args.tileSource ?? null, resolveMapTheme('auto'));
    }

    get routeColor() {
        const value = getComputedStyle(document.body).getPropertyValue('--fb-map-route').trim();
        return value || '#2563eb';
    }

    @action draw() {
        const L = this.L;
        if (!this.map || !L) return;

        this.layers.clearLayers();
        const pins = (this.args.pins ?? []).filter((pin) => pin?.coordinates);
        const route = (this.args.route ?? []).filter((point) => Array.isArray(point) && (point[0] || point[1]));
        const line = route.length > 1 ? route : pins.map((pin) => pin.coordinates);

        if (line.length > 1) {
            L.polyline(line, { color: this.routeColor, weight: 5, opacity: 0.9, lineCap: 'round', dashArray: this.args.planned ? '2 10' : null, interactive: false }).addTo(this.layers);
        }

        pins.forEach((pin) => {
            const icon = L.divIcon({
                className: 'cp-pin-wrap',
                html: `<span class="cp-pin ${pin.isStart ? 'is-start' : ''}">${escape(pin.label ?? '')}</span>`,
                iconSize: [30, 30],
                iconAnchor: [15, 15],
            });
            const draggable = typeof this.args.onPinMove === 'function';
            const marker = L.marker(pin.coordinates, { icon, title: pin.title ?? '', keyboard: false, draggable }).addTo(this.layers);
            if (draggable) {
                marker.on('dragend', () => this.movePin(pin, marker.getLatLng()));
            }
            if (typeof this.args.onPinClick === 'function') {
                marker.on('click', () => this.args.onPinClick(pin));
            }
        });

        if (this.args.driver) {
            const icon = L.divIcon({
                className: 'cp-pin-wrap',
                html: '<span class="cp-pin is-driver"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M2 7h11v9H2zM13 10h5l4 4v2h-9"/><circle cx="6" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></svg></span>',
                iconSize: [40, 40],
                iconAnchor: [20, 20],
            });
            L.marker(this.args.driver, { icon, keyboard: false, zIndexOffset: 500 }).addTo(this.layers);
        }

        if (this.keepView) {
            this.keepView = false;
            return;
        }
        this.fit();
    }

    /** A pin moved by hand: the map keeps its view so the pin stays under the finger. */
    movePin(pin, latlng) {
        if (!latlng) return;
        this.keepView = true;
        this.args.onPinMove(pin, [Number(latlng.lat.toFixed(7)), Number(latlng.lng.toFixed(7))]);
    }

    fit() {
        const L = this.L;
        if (!this.map || !L) return;
        const points = [...(this.args.pins ?? []).map((pin) => pin?.coordinates), this.args.driver].filter(Boolean);
        const [top, right, bottom, left] = this.args.padding ?? [40, 40, 40, 40];

        if (points.length === 1) {
            this.map.setView(points[0], 14, { animate: false });
        } else if (points.length > 1) {
            this.map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [left, top], paddingBottomRight: [right, bottom], maxZoom: 15, animate: false });
        } else if (this.args.center) {
            this.map.setView(this.args.center, 12, { animate: false });
        }
    }

    @action teardown() {
        this.stopWatching?.();
        this.resizeObserver?.disconnect();
        this.map?.remove();
        this.map = null;
    }
}

function escape(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
