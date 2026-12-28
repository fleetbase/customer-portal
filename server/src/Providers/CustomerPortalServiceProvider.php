<?php

namespace Fleetbase\CustomerPortal\Providers;

use Fleetbase\CustomerPortal\Listeners\NotifyPortalCustomerOfInvoice;
use Fleetbase\CustomerPortal\Listeners\NotifyPortalCustomerOfOrder;
use Fleetbase\FleetOps\Models\Issue;
use Fleetbase\FleetOps\Models\Order;
use Fleetbase\FleetOps\Providers\FleetOpsServiceProvider;
use Fleetbase\Ledger\Providers\LedgerServiceProvider;
use Fleetbase\Models\Comment;
use Fleetbase\Models\File;
use Fleetbase\Providers\CoreServiceProvider;
use Illuminate\Support\Facades\Event;

if (!class_exists(CoreServiceProvider::class)) {
    throw new \Exception('Customer Portal cannot be loaded without `fleetbase/core-api` installed!');
}

if (!class_exists(FleetOpsServiceProvider::class)) {
    throw new \Exception('Customer Portal cannot be loaded without `fleetbase/fleetops-api` installed!');
}

if (!class_exists(LedgerServiceProvider::class)) {
    throw new \Exception('Customer Portal cannot be loaded without `fleetbase/ledger-api` installed!');
}

/**
 * Starter extension service provider.
 */
class CustomerPortalServiceProvider extends CoreServiceProvider
{
    /**
     * The console commands registered with the service provider.
     *
     * @var array
     */
    public $commands = [
        \Fleetbase\CustomerPortal\Console\Commands\SendPortalInvoiceReminders::class,
    ];

    /**
     * The observers registered with the service provider.
     *
     * @var array
     */
    public $observers = [
        Comment::class => \Fleetbase\CustomerPortal\Observers\CommentObserver::class,
        Issue::class   => \Fleetbase\CustomerPortal\Observers\IssueObserver::class,
        Order::class   => \Fleetbase\CustomerPortal\Observers\PortalOrderObserver::class,
        File::class    => \Fleetbase\CustomerPortal\Observers\PortalFileObserver::class,
    ];

    /**
     * Register any application services.
     *
     * Within the register method, you should only bind things into the
     * service container. You should never attempt to register any event
     * listeners, routes, or any other piece of functionality within the
     * register method.
     *
     * More information on this can be found in the Laravel documentation:
     * https://laravel.com/docs/8.x/providers
     *
     * @return void
     */
    public function register()
    {
        $this->app->register(CoreServiceProvider::class);
    }

    /**
     * Bootstrap any package services.
     *
     * @return void
     *
     * @throws \Exception if the `fleetbase/core-api` package is not installed
     */
    public function boot()
    {
        \Fleetbase\CustomerPortal\Support\CustomerPortalMailPreviews::register();
        $this->registerObservers();
        $this->registerCommands();
        $this->registerCustomerNotifications();
        $this->scheduleCommands(function ($schedule) {
            // Invoice reminders for portal customers, once a day in the morning.
            $schedule->command('customer-portal:send-invoice-reminders')->dailyAt('08:30')->withoutOverlapping(60);
        });
        $this->registerExpansionsFrom(__DIR__ . '/../Expansions');
        $this->loadRoutesFrom(__DIR__ . '/../routes.php');
        $this->loadMigrationsFrom(__DIR__ . '/../../migrations');
    }

    /**
     * Email portal customers about their orders and invoices, as their Notifications page
     * lets them choose. Order created, documents and tickets go through the observers.
     */
    protected function registerCustomerNotifications(): void
    {
        foreach (NotifyPortalCustomerOfOrder::events() as $event) {
            Event::listen($event, NotifyPortalCustomerOfOrder::class);
        }

        foreach (NotifyPortalCustomerOfInvoice::events() as $event) {
            Event::listen($event, NotifyPortalCustomerOfInvoice::class);
        }
    }
}
