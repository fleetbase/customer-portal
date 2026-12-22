import Component from '@glimmer/component';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { guidFor } from '@ember/object/internals';

/** The 29 kinds of item the order form has always offered. */
export const ENTITY_TYPES = [
    { value: 'entity', label: 'Entity' },
    { value: 'parcel', label: 'Parcel' },
    { value: 'package', label: 'Package' },
    { value: 'product', label: 'Product' },
    { value: 'item', label: 'Item' },
    { value: 'sku', label: 'SKU / Inventory Unit' },
    { value: 'document', label: 'Document' },
    { value: 'envelope', label: 'Envelope' },
    { value: 'box', label: 'Box' },
    { value: 'carton', label: 'Carton' },
    { value: 'case', label: 'Case' },
    { value: 'bundle', label: 'Bundle' },
    { value: 'bag', label: 'Bag' },
    { value: 'tote', label: 'Tote' },
    { value: 'crate', label: 'Crate' },
    { value: 'pallet', label: 'Pallet' },
    { value: 'container', label: 'Container' },
    { value: 'freight', label: 'Freight' },
    { value: 'cargo', label: 'Cargo' },
    { value: 'equipment', label: 'Equipment' },
    { value: 'machinery', label: 'Machinery' },
    { value: 'asset', label: 'Asset' },
    { value: 'return', label: 'Return' },
    { value: 'sample', label: 'Sample' },
    { value: 'spare_part', label: 'Spare Part' },
    { value: 'medical_supply', label: 'Medical Supply' },
    { value: 'food', label: 'Food' },
    { value: 'beverage', label: 'Beverage' },
    { value: 'retail_goods', label: 'Retail Goods' },
];

export function entityTypeLabel(intl, value) {
    if (!value) return null;
    const type = ENTITY_TYPES.find((candidate) => candidate.value === value);
    return intl.t(`portal.orders.entity-types.${value}.label`, { default: type?.label ?? value });
}

/**
 * One item: name, kind, description, weight and size, each with its unit.
 * It edits a copy; Save hands the copy back.
 */
export default class CpNewOrderItemSheetComponent extends Component {
    @service intl;
    @tracked entity = { weight_unit: 'kg', dimensions_unit: 'cm', ...(this.args.entity ?? {}) };

    weightUnits = ['kg', 'lb'];
    dimensionUnits = ['cm', 'in'];

    get types() {
        return ENTITY_TYPES.map((type) => ({ value: type.value, label: entityTypeLabel(this.intl, type.value) }));
    }

    get sides() {
        return [
            { key: 'length', label: this.intl.t('cp.new-order.item.length') },
            { key: 'width', label: this.intl.t('cp.new-order.item.width') },
            { key: 'height', label: this.intl.t('cp.new-order.item.height') },
        ];
    }

    @action id(key) {
        return `${guidFor(this)}-${key}`;
    }

    @action update(key, event) {
        this.entity = { ...this.entity, [key]: event.target.value || null };
    }

    @action choose(key, value) {
        this.entity = { ...this.entity, [key]: value };
    }

    @action save() {
        this.args.onSave?.({ ...this.entity });
    }
}
