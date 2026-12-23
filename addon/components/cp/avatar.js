import Component from '@glimmer/component';
import { initials } from '../../controllers/portal';

/** A person's photo, or their initials when they have none. */
export default class CpAvatarComponent extends Component {
    get photo() {
        const url = this.args.url ?? this.args.user?.avatarUrl ?? this.args.user?.avatar_url;
        return url && !/no-avatar|default-avatar/.test(url) ? url : null;
    }

    get initials() {
        return initials(this.args.name ?? this.args.user?.name);
    }
}
