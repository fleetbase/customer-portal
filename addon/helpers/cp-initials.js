import { helper } from '@ember/component/helper';
import { initials } from '../controllers/portal';

/** Up to two capitals from a name, for a tile in place of a missing logo. */
export default helper(function cpInitials([name]) {
    return initials(name);
});
