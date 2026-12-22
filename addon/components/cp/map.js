import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { onConsoleThemeChange } from '@fleetbase/ember-ui/utils/map-theme';
import LeafletDriver from '../../utils/map-driver-leaflet';
import GoogleDriver from '../../utils/map-driver-google';

/**
 * A map of stops, the road between them and the driver, drawn by Leaflet or Google
 * Maps (the organization's choice, or the person's own when both can be used).
 *
 * - `@pins`: `[{ id, coordinates: [lat, lng], label, isStart, title }]`
 * - `@route`: `[[lat, lng], ...]` the road, when it is known. Without it the map asks
 *   for the road through `@stops` (`[[lat, lng], ...]`, the pins by default); a dashed
 *   line stands in only when there is no road to be had.
 * - `@driver`: `[lat, lng]`
 * - `@padding`: `[top, right, bottom, left]` pixels the map keeps clear when it
 *   fits the stops in, for a panel or a card drawn over it
 * - `@interactive`: drag and zoom (off by default: a phone scrolls the page instead)
 * - `@switchable={{false}}`: no choice of map on this one
 * - `@onPinMove(pin, [lat, lng])`: pins can be dragged, and a tap on the map moves
 *   the first pin there (or places one when there is none); the view then stays put
 * - `@picking`, `@picked`, `@onPick([lat, lng])`: a point is being chosen. A tap puts a
 *   pin at `@picked` that can be dragged; `@pickFrom` is where to start looking.
 */
export default class CpMapComponent extends Component {
    @service customerPortalMap;

    @tracked menuOpen = false;
    @tracked isLoading = true;

    driver = null;
    element = null;
    road = null;
    build = 0;

    get stops() {
        return (this.args.stops ?? (this.args.pins ?? []).map((pin) => pin?.coordinates)).filter(Boolean);
    }

    get canSwitch() {
        return Boolean(this.args.interactive) && this.args.switchable !== false && this.customerPortalMap.hasGoogle;
    }

    get provider() {
        return this.customerPortalMap.provider;
    }

    @action async setup(element) {
        this.element = element;
        this.stopWatching = onConsoleThemeChange(() => {
            if (!this.driver) return;
            if (this.driver.followTheme()) this.draw();
            else this.start();
        });
        this.resizeObserver = new ResizeObserver(() => this.resized());
        this.resizeObserver.observe(element);
        await this.customerPortalMap.load();
        if (!this.isGone) await this.start();
    }

    get isGone() {
        return this.isDestroying || this.isDestroyed;
    }

    /** Make the map with the provider in use, in place of the one there is. */
    @action async start() {
        if (!this.element || !globalThis.L) return;
        const build = ++this.build;
        const provider = this.provider;
        const { settings, startView: view } = this.customerPortalMap;
        const options = { interactive: Boolean(this.args.interactive), view, settings, onClick: (point) => this.clicked(point) };

        this.driver?.destroy();
        this.driver = null;
        // Each map gets an element of its own: neither library hands one back clean.
        const canvas = document.createElement('div');
        canvas.className = 'cp-map-canvas';
        this.element.replaceChildren(canvas);

        if (provider === 'google') {
            try {
                const refused = globalThis.gm_authFailure;
                globalThis.gm_authFailure = () => {
                    refused?.();
                    if (!this.customerPortalMap.isDestroyed) this.customerPortalMap.failGoogle();
                };
                const driver = await GoogleDriver.create(await this.customerPortalMap.google(), canvas, options);
                if (build !== this.build || this.isGone) return driver.destroy();
                this.driver = driver;
            } catch {
                if (!this.isGone) this.customerPortalMap.failGoogle();
                return;
            }
        } else {
            this.driver = new LeafletDriver(canvas, options);
        }

        this.isLoading = false;
        this.driver.setPicking(Boolean(this.args.picking));
        this.draw();
        if (this.args.picking) this.fit();
    }

    get routeColor() {
        return getComputedStyle(document.body).getPropertyValue('--fb-map-route').trim() || '#2563eb';
    }

    /** The road for the stops there are now; asks for it when it is not known yet. */
    findRoad() {
        const given = (this.args.route ?? []).filter((point) => Array.isArray(point) && (point[0] || point[1]));
        if (given.length > 1) return { points: given };

        const stops = this.stops;
        if (stops.length < 2) return null;
        const key = stops.map((stop) => stop.join(',')).join(';');
        if (this.road?.key !== key) {
            const road = (this.road = { key, points: null });
            this.customerPortalMap
                .road(stops)
                .then((points) => (road.points = points))
                .catch(() => (road.isMissing = true))
                .then(() => {
                    if (this.road === road && !this.isGone) this.draw();
                });
        }
        return this.road.isMissing ? { points: stops, dashed: true } : this.road;
    }

    @action draw() {
        const { driver } = this;
        if (!driver) return;

        driver.clear();
        const road = this.findRoad();
        if (road?.points) {
            driver.line(road.points, { color: this.routeColor, dashed: road.dashed, isNew: road === this.road && !road.wasDrawn });
            road.wasDrawn = true;
        }

        const canMove = typeof this.args.onPinMove === 'function';
        const canClick = typeof this.args.onPinClick === 'function';
        (this.args.pins ?? [])
            .filter((pin) => pin?.coordinates)
            .forEach((pin) =>
                driver.pin({
                    ...pin,
                    kind: pin.isStart ? 'start' : null,
                    onMove: canMove ? (to) => this.movePin(pin, to) : null,
                    onClick: canClick ? () => this.args.onPinClick(pin) : null,
                })
            );
        if (this.args.driver) {
            driver.pin({ coordinates: this.args.driver, kind: 'driver' });
        }
        if (this.args.picked) {
            driver.pin({ coordinates: this.args.picked, kind: 'picked', label: this.args.pickedLabel ?? '', onMove: (to) => this.args.onPick?.(rounded(to)) });
        }

        if (this.keepView || this.args.picking) {
            this.keepView = false;
            return;
        }
        this.fit();
    }

    /** Choosing a point began or ended: a stop that has a place is where to start looking. */
    @action pickingChanged() {
        if (!this.driver) return;
        this.driver.setPicking(Boolean(this.args.picking));
        if (this.args.picking && this.args.pickFrom) {
            this.driver.view(this.args.pickFrom, 16);
        } else if (!this.args.picking) {
            this.draw();
        }
    }

    clicked(point) {
        this.menuOpen = false;
        if (this.args.picking) {
            this.args.onPick?.(rounded(point));
        } else if (typeof this.args.onPinMove === 'function') {
            this.movePin((this.args.pins ?? [])[0] ?? null, point);
        }
    }

    /** A pin moved by hand: the map keeps its view so the pin stays under the finger. */
    movePin(pin, to) {
        this.keepView = true;
        this.args.onPinMove(pin, rounded(to));
    }

    fit() {
        if (!this.driver) return;
        const road = this.args.route?.length > 1 ? this.args.route : (this.road?.points ?? []);
        const pins = [...(this.args.pins ?? []).map((pin) => pin?.coordinates), this.args.driver].filter(Boolean);

        if (pins.length === 1) {
            this.driver.view(pins[0], 14);
        } else if (pins.length > 1) {
            this.driver.fit([...pins, ...(this.stops.length > 1 ? road : [])], this.args.padding ?? [40, 40, 40, 40]);
        } else if (this.args.center) {
            this.driver.view(this.args.center, 12);
        }
    }

    /** A map that was hidden (a phone shows it only while a point is chosen) fits its stops when it is first seen. */
    resized() {
        const isSeen = this.element.clientWidth > 0;
        const wasSeen = this.wasSeen;
        this.wasSeen = isSeen;
        if (!this.driver || !isSeen) return;
        this.driver.resize();
        if (this.args.picking && wasSeen) return;
        if (this.args.picking && this.args.pickFrom) this.driver.view(this.args.pickFrom, 16);
        else this.fit();
    }

    // ---------- choosing the map

    @action toggleMenu() {
        this.menuOpen = !this.menuOpen;
    }

    @action choose(provider) {
        this.menuOpen = false;
        this.customerPortalMap.setProvider(provider);
    }

    @action teardown() {
        this.build++;
        this.stopWatching?.();
        this.resizeObserver?.disconnect();
        this.driver?.destroy();
        this.driver = null;
    }
}

function rounded([lat, lng]) {
    return [Number(lat.toFixed(7)), Number(lng.toFixed(7))];
}
