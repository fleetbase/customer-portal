import Controller from '@ember/controller';
import { inject as service } from '@ember/service';
import { tracked } from '@glimmer/tracking';
import { action } from '@ember/object';
import { localeTag, languageName } from '@fleetbase/ember-ui/components/layout/top-bar';

/** Pages under "More" on a phone: the More tab lights up for them. */
const MORE_ROUTES = ['support', 'documents', 'address-book', 'notifications', 'settings', 'more', 'virtual', 'account'];

export default class PortalController extends Controller {
    @service universe;
    @service session;
    @service currentUser;
    @service customerSession;
    @service hostRouter;
    @service language;
    @service theme;
    @service intl;

    @tracked menuOpen = false;
    @tracked languageOpen = false;

    get brandName() {
        return this.currentUser.companyName || this.currentUser.company?.name || this.intl.t('cp.brand.fallback');
    }

    get brandLogo() {
        const logo = this.currentUser.company?.logo_url;
        return logo && !/no-image|placeholder/.test(logo) ? logo : null;
    }

    get brandInitials() {
        return initials(this.brandName);
    }

    get accountName() {
        return this.customerSession.get('name') || this.currentUser.name;
    }

    get routeName() {
        return this.hostRouter.currentRouteName ?? '';
    }

    get inMore() {
        const name = this.routeName.replace(/^customer-portal\.portal\./, '');
        return MORE_ROUTES.some((route) => name === route || name.startsWith(`${route}.`));
    }

    /** A new order on a phone takes the whole screen, with its own bar of buttons. */
    get hideTabs() {
        return this.routeName.startsWith('customer-portal.portal.orders.new');
    }

    get isDark() {
        return this.theme.currentTheme === 'dark';
    }

    get languageLabel() {
        const tag = localeTag(this.language.currentLocale);
        return languageName(tag, tag) ?? tag;
    }

    @action toggleMenu(event) {
        event?.stopPropagation();
        this.menuOpen = !this.menuOpen;
    }

    @action closeMenu() {
        this.menuOpen = false;
    }

    @action menuKey(event) {
        if (event.key === 'Escape') {
            this.menuOpen = false;
            document.querySelector('.cp-account')?.focus();
        }
    }

    @action closeMenuOnPick(event) {
        if (event.target.closest('a')) {
            this.menuOpen = false;
        }
    }

    @action openLanguage() {
        this.menuOpen = false;
        this.languageOpen = true;
    }

    @action closeLanguage() {
        this.languageOpen = false;
    }

    @action toggleDark() {
        this.theme.setTheme(this.isDark ? 'light' : 'dark');
    }

    @action openMenuItem(menuItem, event) {
        event?.preventDefault();
        this.universe.transitionMenuItem('customer-portal.portal.virtual', menuItem);
    }

    @action invalidateSession() {
        this.menuOpen = false;
        this.session.invalidateWithLoader();
    }
}

export function initials(name) {
    return (
        String(name ?? '')
            .split(/\s+/)
            .filter(Boolean)
            .slice(0, 2)
            .map((word) => word[0])
            .join('')
            .toUpperCase() || '?'
    );
}
