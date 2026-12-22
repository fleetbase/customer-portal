import { helper } from '@ember/component/helper';
import { placeLabel } from '../utils/order-view';

/** A place as a customer reads it: "Tampines Mall, 4 Tampines Central 5". */
export default helper(function cpPlaceLabel([place]) {
    return placeLabel(place);
});
