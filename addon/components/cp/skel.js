import Component from '@glimmer/component';
import { htmlSafe } from '@ember/template';

/** Grey lines where a list is about to show. */
export default class CpSkelComponent extends Component {
    get rows() {
        const count = Number(this.args.rows ?? 4);
        return Array.from({ length: count }, (_, index) => ({
            a: htmlSafe(`width:${70 - (index % 5) * 7}%`),
            b: htmlSafe(`width:${45 - (index % 5) * 4}%`),
        }));
    }
}
