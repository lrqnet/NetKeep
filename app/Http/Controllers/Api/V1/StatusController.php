<?php

namespace App\Http\Controllers\Api\V1;

use App\Http\Controllers\Controller;
use App\Models;
use App\Services\CollectionCoverage;
use App\Services\OxidizedClient;
use Illuminate\Http\JsonResponse;

class StatusController extends Controller
{
    public function index(OxidizedClient $engine, CollectionCoverage $coverage): JsonResponse
    {
        $report = $coverage->report();
        $counts = fn (string $field) => Models\Device::query()->select($field)->selectRaw('count(*) as total')->groupBy($field)->toBase()->pluck('total', $field);

        return response()->json(['data' => [
            'version' => config('netkeep.version'),
            'setup_completed' => Models\Organization::query()
                ->whereNotNull('setup_completed_at')->exists(),
            'status' => $counts('status'),
            'approval_status' => $counts('approval_status'),
            'coverage' => ['stats' => $report['stats'], 'capacity' => $report['capacity']],
            'last_successful_collection' => Models\Device::query()->max('last_backup_at'),
            'engine' => $engine->health(),
        ]]);
    }
}
