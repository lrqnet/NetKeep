<?php

namespace App\Http\Controllers;

use App\Models\BackupRun;
use App\Models\Device;
use App\Services\CollectionCoverage;
use App\Services\OxidizedClient;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class DashboardController extends Controller
{
    public function __invoke(Request $request, OxidizedClient $oxidized, CollectionCoverage $coverage): Response
    {
        $report = $coverage->report();
        $fields = ['id', 'name', 'status', 'last_backup_at', 'device_group_id', 'site_id'];
        if ($request->user()->role->canManageInventory()) {
            $fields[] = 'ip_address';
        }

        return Inertia::render('dashboard', [
            'stats' => $report['stats'],
            'coverage' => ['capacity' => $report['capacity'], 'sites' => $report['sites']],
            'engine' => Inertia::defer(fn (): array => $oxidized->health(), 'engine', rescue: true),
            'recentDevices' => Device::query()
                ->with(['group:id,name', 'site:id,name'])
                ->latest('updated_at')
                ->limit(8)
                ->get($fields),
            'recentChanges' => BackupRun::query()
                ->with('device:id,name,deleted_at')
                ->where('changed', true)
                ->latest('finished_at')
                ->limit(8)
                ->get(['id', 'device_id', 'finished_at'])
                ->filter(fn (BackupRun $run): bool => $run->device !== null)
                ->map(fn (BackupRun $run): array => [
                    'id' => $run->id,
                    'finished_at' => $run->finished_at,
                    'device' => [
                        'id' => $run->device->id,
                        'name' => $run->device->name,
                        'can_view' => ! $run->device->trashed() || $run->device->historyOwners()->exists(),
                    ],
                ])->values(),
        ]);
    }
}
