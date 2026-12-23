import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { arrayFor } from '../../../utils/model-access';
import { entityTypeLabel } from './item-sheet';

/** Step 2: the items, and the documents that go with the order. */
export default class CpNewOrderWhatComponent extends Component {
    @service intl;

    get items() {
        return arrayFor(this.args.wizard.payload.entities).map((entity, index) => {
            const parts = [
                entityTypeLabel(this.intl, entity.type),
                entity.weight ? `${entity.weight} ${entity.weight_unit ?? 'kg'}` : null,
                entity.length ? `${entity.length} × ${entity.width ?? '-'} × ${entity.height ?? '-'} ${entity.dimensions_unit ?? 'cm'}` : null,
            ];
            return {
                index,
                name: entity.name || entity.description || this.intl.t('cp.new-order.what.item-n', { n: index + 1 }),
                detail: parts.filter(Boolean).join(', '),
            };
        });
    }
}
