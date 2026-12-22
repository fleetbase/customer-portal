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
 * Escape, the scrim and the close button call `@onClose`. Focus moves into the
 * sheet when it opens and back to where it was when it closes.
 */
export default class CpSheetComponent extends Component {
    destination = document.body;
    previousFocus = null;

    @action setup(element) {
        this.element = element;
        this.previousFocus = document.activeElement;
        document.addEventListener('keydown', this.keydown);
        const first = element.querySelector('.cp-sheet-body input, .cp-sheet-body textarea, .cp-sheet-body button, .cp-sheet-head button');
        first?.focus({ preventScroll: true });
    }

    @action teardown() {
        document.removeEventListener('keydown', this.keydown);
        if (this.previousFocus && document.contains(this.previousFocus)) {
            this.previousFocus.focus({ preventScroll: true });
        }
    }

    @action keydown(event) {
        if (event.key === 'Escape' && this.element?.isConnected) {
            // Only the sheet opened last answers Escape.
            const sheets = document.querySelectorAll('.cp-sheet-scrim');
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
