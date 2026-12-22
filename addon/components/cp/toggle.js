import Component from '@glimmer/component';
import { action } from '@ember/object';
import { guidFor } from '@ember/object/internals';

/** A labelled on and off switch. `@onChange` gets the new value. */
export default class CpToggleComponent extends Component {
    labelId = `${guidFor(this)}-label`;

    @action toggle() {
        if (typeof this.args.onChange === 'function') {
            this.args.onChange(!this.args.checked);
        }
    }
}
