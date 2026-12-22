import { darkMapPalette, resolveMapTheme, toHex } from '@fleetbase/ember-ui/utils/map-theme';

const hidden = [{ visibility: 'off' }];
const PLAIN = [
    { featureType: 'poi', stylers: hidden },
    { featureType: 'transit', stylers: hidden },
    { elementType: 'labels.icon', stylers: hidden },
];

/** The same dark look the Leaflet tiles have, from the console's `--fb-map-*` colours. */
function darkStyles() {
    const palette = darkMapPalette();
    const color = (name) => [{ color: toHex(palette[name]) }];
    return [
        { featureType: 'landscape', elementType: 'geometry', stylers: color('land') },
        { elementType: 'labels.text.fill', stylers: color('label') },
        { elementType: 'labels.text.stroke', stylers: color('halo') },
        { featureType: 'administrative', elementType: 'geometry.stroke', stylers: color('border') },
        { featureType: 'road', elementType: 'geometry', stylers: color('road') },
        { featureType: 'road', elementType: 'geometry.stroke', stylers: color('halo') },
        { featureType: 'road.highway', elementType: 'geometry', stylers: color('border') },
        { featureType: 'water', elementType: 'geometry', stylers: color('water') },
    ];
}

/** `<Cp::Map>` drawn by Google Maps. `map-driver-leaflet.js` answers to the same methods. */
export default class GoogleDriver {
    items = [];

    static async create(maps, element, options) {
        const [{ Map: GoogleMap, Polyline }, { Marker }, { LatLngBounds }] = await Promise.all([maps.importLibrary('maps'), maps.importLibrary('marker'), maps.importLibrary('core')]);
        return new GoogleDriver({ GoogleMap, Polyline, Marker, LatLngBounds, event: maps.event }, element, options);
    }

    constructor(library, element, { interactive, view, settings, onClick }) {
        this.library = library;
        const dark = resolveMapTheme(settings.mapTheme ?? 'auto') === 'dark';
        const mapTypeId = settings.googleMapsMapType || 'roadmap';
        const mapId = settings.googleMapsMapId || null;
        const themed = ['roadmap', 'terrain'].includes(mapTypeId);
        this.map = new library.GoogleMap(element, {
            center: point(view.center),
            zoom: view.zoom,
            mapTypeId,
            disableDefaultUI: true,
            zoomControl: interactive,
            // LEFT_TOP, where Leaflet has its zoom buttons.
            zoomControlOptions: { position: 5 },
            gestureHandling: interactive ? 'greedy' : 'none',
            keyboardShortcuts: interactive,
            clickableIcons: false,
            // A map with a Map ID takes its look from colorScheme, not from styles.
            ...(mapId ? { mapId, colorScheme: dark ? 'DARK' : 'LIGHT' } : { styles: dark && themed ? [...darkStyles(), ...PLAIN] : PLAIN }),
        });
        this.map.addListener('click', ({ latLng }) => onClick([latLng.lat(), latLng.lng()]));
    }

    /** The look is set when the map is made, so another theme takes another map. */
    followTheme() {
        return false;
    }

    clear() {
        this.items.forEach((item) => {
            this.library.event.clearInstanceListeners(item);
            item.setMap(null);
        });
        this.items = [];
    }

    line(points, { color, dashed }) {
        const dots = { icon: { path: 'M 0,0 0,0.01', strokeColor: color, strokeOpacity: 0.7, strokeWeight: 4 }, offset: '0', repeat: '11px' };
        this.items.push(
            new this.library.Polyline({
                map: this.map,
                path: points.map(point),
                clickable: false,
                strokeColor: color,
                strokeWeight: 5,
                strokeOpacity: dashed ? 0 : 0.9,
                icons: dashed ? [dots] : [],
            })
        );
    }

    pin({ coordinates, label, title, kind, onClick, onMove }) {
        const size = kind === 'driver' ? 40 : kind === 'picked' ? 36 : 30;
        const marker = new this.library.Marker({
            map: this.map,
            position: point(coordinates),
            title: title ?? '',
            draggable: Boolean(onMove),
            clickable: Boolean(onClick || onMove),
            zIndex: kind === 'picked' ? 1000 : kind === 'driver' ? 500 : 1,
            icon: { url: pinImage(label, kind, size), anchor: { x: size / 2, y: size / 2 }, scaledSize: { width: size, height: size } },
        });
        if (onMove) marker.addListener('dragend', ({ latLng }) => onMove([latLng.lat(), latLng.lng()]));
        if (onClick) marker.addListener('click', onClick);
        this.items.push(marker);
    }

    fit(points, [top, right, bottom, left]) {
        const bounds = new this.library.LatLngBounds();
        points.forEach((at) => bounds.extend(point(at)));
        this.map.fitBounds(bounds, { top, right, bottom, left });
        this.library.event.addListenerOnce(this.map, 'idle', () => {
            if (this.map.getZoom() > 15) this.map.setZoom(15);
        });
    }

    view(center, zoom) {
        this.map.setCenter(point(center));
        this.map.setZoom(zoom);
    }

    resize() {
        // Google Maps follows its element by itself.
    }

    setPicking(on) {
        this.map.setOptions({ draggableCursor: on ? 'crosshair' : null });
    }

    destroy() {
        this.clear();
        this.library.event.clearInstanceListeners(this.map);
        this.map.getDiv().replaceChildren();
    }
}

function point([lat, lng]) {
    return { lat, lng };
}

/** The pins of `.cp-pin`, as pictures: Google's plain markers take no HTML. */
function pinImage(label, kind, size) {
    const style = getComputedStyle(document.body);
    const route = style.getPropertyValue('--fb-map-route').trim() || '#2563eb';
    const surface = style.getPropertyValue('--fb-surface').trim() || '#ffffff';
    const [fill, ink] = kind === 'start' ? [surface, route] : [route, '#ffffff'];
    const middle = size / 2;
    const inside =
        kind === 'driver'
            ? `<g transform="translate(10 10) scale(.84)" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round"><path d="M2 7h11v9H2zM13 10h5l4 4v2h-9"/><circle cx="6" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></g>`
            : `<text x="${middle}" y="${middle + 4.5}" text-anchor="middle" font-family="Inter, Arial, sans-serif" font-size="13" font-weight="700" fill="${ink}">${escape(label ?? '')}</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${middle}" cy="${middle}" r="${middle - 2}" fill="${fill}" stroke="${kind === 'start' ? route : surface}" stroke-width="${kind === 'start' ? 4 : 3}"/>${inside}</svg>`;
    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function escape(text) {
    return String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
