<?php

namespace Fleetbase\CustomerPortal\Http\Controllers\Internal\v1;

use Fleetbase\CustomerPortal\Services\PortalAccountResolver;
use Fleetbase\FleetOps\Http\Controllers\Internal\v1\SettingController as FleetOpsSettingController;
use Fleetbase\FleetOps\Http\Resources\v1\Place as PlaceResource;
use Fleetbase\FleetOps\Models\Place;
use Fleetbase\FleetOps\Support\Geocoding;
use Fleetbase\FleetOps\Support\PlaceSearch;
use Fleetbase\FleetOps\Support\Utils;
use Fleetbase\Http\Controllers\Controller;
use Fleetbase\LaravelMysqlSpatial\Types\Point;
use Illuminate\Http\Request;

/**
 * What the portal's maps need: the organization's map look and routing server, and
 * the address at a point a customer picked on the map.
 */
class MapController extends Controller
{
    /** The map settings a customer's browser may have. */
    protected const MAP_KEYS = [
        'mapProvider',
        'mapTheme',
        'leafletTilePreset',
        'stadiaApiKey',
        'maptilerApiKey',
        'leafletTileUrl',
        'leafletDarkTileUrl',
        'googleMapsApiKey',
        'googleMapsMapId',
        'googleMapsMapType',
        'defaultMapLatitude',
        'defaultMapLongitude',
        'defaultMapZoom',
        'companyMapCenter',
    ];

    /** The routing settings a customer's browser may have. */
    protected const ROUTING_KEYS = ['display_engine', 'osrm_host', 'osrm_host_source'];

    /** A saved place this near the picked point is offered instead of a copy of it. */
    protected const SAVED_PLACE_METERS = 100;

    public function __construct(protected PortalAccountResolver $accountResolver)
    {
    }

    public function config()
    {
        return response()->json([
            'map'     => $this->settings('getMapSettings', self::MAP_KEYS),
            'routing' => $this->settings('getRoutingSettings', self::ROUTING_KEYS),
        ]);
    }

    public function reverse(Request $request)
    {
        $request->validate([
            'latitude'  => ['required', 'numeric', 'between:-90,90'],
            'longitude' => ['required', 'numeric', 'between:-180,180'],
        ]);

        $context   = $this->accountResolver->resolve();
        $latitude  = (float) $request->input('latitude');
        $longitude = (float) $request->input('longitude');
        $address   = null;

        if (Geocoding::canGeocode('reverse')) {
            $address = PlaceSearch::geocode(null, $latitude, $longitude)->first();
        }

        $saved = Place::where('company_uuid', session('company'))
            ->where('owner_uuid', $context['account']->uuid)
            ->where('owner_type', Utils::getMutationType($context['account']))
            ->distanceSphere('location', new Point($latitude, $longitude), self::SAVED_PLACE_METERS)
            ->orderByDistanceSphere('location', new Point($latitude, $longitude))
            ->first();

        return response()->json([
            'address' => $address ? (new PlaceResource($address))->resolve() : null,
            'saved'   => $saved ? (new PlaceResource($saved))->resolve() : null,
        ]);
    }

    /** Fleet-Ops' own settings, cut to `$keys`; empty when they cannot be read, so the map falls back to its defaults. */
    protected function settings(string $method, array $keys): array
    {
        try {
            return array_intersect_key((array) app(FleetOpsSettingController::class)->{$method}()->getData(true), array_flip($keys));
        } catch (\Throwable $e) {
            report($e);

            return [];
        }
    }
}
