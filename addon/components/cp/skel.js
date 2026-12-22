import Component from '@glimmer/component';
import { htmlSafe } from '@ember/template';

const width = (percent) => htmlSafe(`width:${percent}%`);

/**
 * Grey shapes where something is about to show, in the shape of what is coming.
 *
 * - `@kind="lines"` (the default): a card of text lines
 * - `@kind="list"`: rows with an icon and two lines
 * - `@kind="table"`: a table of `@cols` columns on a computer, a list on a phone
 * - `@kind="form"`: labels and fields
 * - `@kind="toggles"`: a card of labelled switches
 */
export default class CpSkelComponent extends Component {
    get kind() {
        return this.args.kind ?? 'lines';
    }

    get rows() {
        const count = Number(this.args.rows ?? 4);
        const cols = Number(this.args.cols ?? 5);
        return Array.from({ length: count }, (_, row) => ({
            a: width(70 - (row % 5) * 7),
            b: width(45 - (row % 5) * 4),
            cells: Array.from({ length: cols }, (_, col) => width(82 - ((row * 3 + col * 5) % 7) * 6)),
        }));
    }
}
