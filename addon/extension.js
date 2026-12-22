import { MenuItem, ExtensionComponent, Hook } from '@fleetbase/ember-core/contracts';

export default {
    setupExtension(app, universe) {
        const hookService = universe.getService('hook');
        const menuService = universe.getService('menu');
        const widgetService = universe.getService('widget');
        const registryService = universe.getService('registry');

        // Register hook to catch urls and load customer portal
        hookService.registerHook(
            new Hook('application:before-model', (session, router, transition) => {
                if (universe.initialLocation) {
                    const exiting = transition && transition.from && typeof transition.from.name === 'string' && transition.from.name.startsWith('customer-portal');
                    const pathname = universe.initialLocation.pathname;
                    const validPathname = typeof pathname === 'string' && pathname.startsWith('/customer-access/') && pathname.split('/').filter(Boolean).length === 2;
                    if (validPathname && !exiting) {
                        router.transitionTo('customer-portal', { queryParams: { company: pathname.replace('/customer-access/', '') } });
                    }
                }
            })
        );

        // Register hook to redirect customers to portal
        hookService.registerHook(
            new Hook('console:before-model', (session, router) => {
                if (session.data.authenticated.type === 'customer') {
                    return router.transitionTo(session.isAuthenticated ? 'customer-portal.portal' : 'customer-portal.portal-auth.login');
                }
            })
        );

        // Create registries
        registryService.createRegistries(['customer-portal:sidebar', 'customer-portal:auth:login']);

        // Register the customer portal dashboard
        this.registerWidgets(widgetService);

        // register a customer portal login button on login page
        menuService.registerMenuItem(
            'auth:login',
            new MenuItem({
                title: 'Customer Portal',
                route: 'customer-portal.portal-auth.login',
                icon: 'person',
                type: 'default',
                // btn-auth (ember-ui): the sign-in page's neutral button, matching the
                // console's "Continue with ..." provider buttons, hover included.
                wrapperClass: 'btn-block btn-auth',
                onClick: async () => {
                    const router = app.lookup('service:router');
                    if (router) {
                        router.transitionTo('customer-portal.portal-auth.login');
                    }
                },
            })
        );

        // Register organization level admin settings to the settings
        menuService.registerSettingsMenuItem(
            new MenuItem({
                title: 'Customer Portal',
                icon: 'users-gear',
                slug: 'customer-portal',
                index: 3,
                view: 'index',
                component: new ExtensionComponent('@fleetbase/customer-portal-engine', 'customer-portal-admin-settings'),
                onClick: (menuItem) => {
                    const router = app.lookup('service:router');
                    if (router) {
                        return router.transitionTo('console.settings.virtual', menuItem.slug);
                    }
                },
            })
        );
    },

    /**
     * Home is built from its own sections now; other extensions can still add
     * cards to the `customer-portal` dashboard, and Home offers them as sections.
     */
    registerWidgets(widgetService) {
        widgetService.registerDashboard('customer-portal');
        widgetService.registerDashboard('customer-portal-overview');
        widgetService.registerDashboard('customer-portal-overview-v2');
    },
};
