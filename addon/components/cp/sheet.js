import Component from '@glimmer/component';
import { action } from '@ember/object';

/**
 * A sheet: it rises from the bottom on a phone and is a dialog on a computer.
 *
 *   <Cp::Sheet @title="Filter orders" @onClose={{this.close}}>
 *       ...fields...
 *       <:footer><button class="cp-btn">Clear</button></:footer>
 *   </Cp::Sheet>
 *
 * With `@flyout={{true}}` it opens beside the new order panel on a computer, over the map,
 * and the panel and the map stay in use; a phone gets the same sheet from the bottom.
 *
 * Escape, the scrim and the close button call `@onClose`. Focus moves into the
 * sheet when it opens and back to where it was when it closes.
 */
export default class CpSheetComponent extends Component {
    destination = document.body;
    previousFocus = null;

    get isBeside() {
        return Boolean(this.args.flyout) && window.matchMedia('(width >= 768px)').matches;
    }

    @action setup(element) {
        this.element = element;
        this.previousFocus = document.activeElement;
        document.addEventListener('keydown', this.keydown);
        if (this.args.flyout) {
            this.place();
            window.addEventListener('resize', this.place);
        }
        const first = element.querySelector('.cp-sheet-body input, .cp-sheet-body textarea, .cp-sheet-body button, .cp-sheet-head button');
        first?.focus({ preventScroll: true });
    }

    @action teardown() {
        this.leave();
        document.removeEventListener('keydown', this.keydown);
        window.removeEventListener('resize', this.place);
        if (this.previousFocus && document.contains(this.previousFocus)) {
            this.previousFocus.focus({ preventScroll: true });
        }
    }

    /** The sheet is gone from the page at once; a copy of it plays the way out. */
    leave() {
        if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
        const ghost = this.element.cloneNode(true);
        ghost.classList.add('is-leaving');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        ghost.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'));
        document.body.appendChild(ghost);
        setTimeout(() => ghost.remove(), 180);
    }

    /** A flyout fills the space to the right of the panel it belongs to. */
    @action place() {
        const panel = document.querySelector('.cp-no-panel')?.getBoundingClientRect();
        if (!panel) return;
        this.element.style.setProperty('--cp-flyout-left', `${panel.right}px`);
        this.element.style.setProperty('--cp-flyout-top', `${panel.top}px`);
    }

    @action keydown(event) {
        if (event.key === 'Escape' && this.element?.isConnected) {
            // Only the sheet opened last answers Escape.
            const sheets = document.querySelectorAll('.cp-sheet-scrim:not(.is-leaving)');
            if (sheets[sheets.length - 1] === this.element) {
                event.stopPropagation();
                this.close();
            }
        }
    }

    @action clickScrim(event) {
        if (event.target === event.currentTarget) {
            this.close();
        }
    }

    @action close() {
        if (typeof this.args.onClose === 'function') {
            this.args.onClose();
        }
    }
}
