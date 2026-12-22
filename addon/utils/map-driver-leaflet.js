import createThemedTileLayer from '@fleetbase/ember-ui/utils/themed-tile-layer';
import { resolveMapTileSource } from '@fleetbase/ember-ui/utils/map-tile-presets';
import { resolveMapTheme } from '@fleetbase/ember-ui/utils/map-theme';

const TRUCK =
    '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M2 7h11v9H2zM13 10h5l4 4v2h-9"/><circle cx="6" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></svg>';

/** `<Cp::Map>` drawn by Leaflet. `map-driver-google.js` answers to the same methods. */
export default class LeafletDriver {
    constructor(element, { interactive, view, settings, onClick }) {
        const L = globalThis.L;
        this.settings = settings;
        this.map = L.map(element, {
            zoomControl: interactive,
            attributionControl: true,
            dragging: interactive,
            touchZoom: interactive,
            scrollWheelZoom: interactive,
            doubleClickZoom: interactive,
            boxZoom: false,
            keyboard: interactive,
        }).setView(view.center, view.zoom);
        this.map.attributionControl.setPrefix(false);
        this.tiles = createThemedTileLayer(L, this.tileSource, {}).addTo(this.map);
        this.layers = L.layerGroup().addTo(this.map);
        this.map.on('click', ({ latlng }) => onClick([latlng.lat, latlng.lng]));
    }

    get tileSource() {
        return resolveMapTileSource(this.settings, resolveMapTheme(this.settings.mapTheme ?? 'auto'));
    }

    followTheme() {
        this.tiles.setSource(this.tileSource);
        return true;
    }

    clear() {
        this.layers.clearLayers();
    }

    line(points, { color, dashed, isNew }) {
        const line = globalThis.L.polyline(points, {
            color,
            weight: dashed ? 3 : 5,
            opacity: dashed ? 0.6 : 0.9,
            lineCap: 'round',
            dashArray: dashed ? '2 10' : null,
            interactive: false,
        }).addTo(this.layers);
        const path = line.getElement();
        if (isNew && !dashed && path) {
            path.setAttribute('pathLength', 1);
            path.classList.add('cp-road-new');
            path.addEventListener('animationend', () => path.classList.remove('cp-road-new'), { once: true });
        }
    }

    pin({ coordinates, label, title, kind, onClick, onMove }) {
        const L = globalThis.L;
        const size = kind === 'driver' ? 40 : kind === 'picked' ? 36 : 30;
        const icon = L.divIcon({
            className: 'cp-pin-wrap',
            html: `<span class="cp-pin ${kind ? `is-${kind}` : ''}">${kind === 'driver' ? TRUCK : escape(label ?? '')}</span>`,
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2],
        });
        const zIndexOffset = kind === 'picked' ? 1000 : kind === 'driver' ? 500 : 0;
        const marker = L.marker(coordinates, { icon, title: title ?? '', keyboard: false, draggable: Boolean(onMove), zIndexOffset }).addTo(this.layers);
        if (onMove) marker.on('dragend', () => onMove([marker.getLatLng().lat, marker.getLatLng().lng]));
        if (onClick) marker.on('click', onClick);
    }

    fit(points, [top, right, bottom, left]) {
        this.map.fitBounds(globalThis.L.latLngBounds(points), { paddingTopLeft: [left, top], paddingBottomRight: [right, bottom], maxZoom: 15, animate: false });
    }

    view(center, zoom) {
        this.map.setView(center, zoom, { animate: false });
    }

    resize() {
        this.map.invalidateSize({ animate: false });
    }

    setPicking() {
        // The crosshair comes from the stylesheet.
    }

    destroy() {
        this.map.remove();
    }
}

function escape(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
