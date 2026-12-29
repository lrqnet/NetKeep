<?php

namespace App\Http\Controllers;

use App\Actions\Admin\CreateDestination;
use App\Actions\Admin\DestinationSummary;
use App\Actions\Admin\MirrorGit;
use App\Actions\Admin\QueueBackup;
use App\Actions\Admin\UpdateDestination;
use App\Enums\BackupDestinationRunStatus;
use App\Exceptions\ActionFailed;
use App\Models\BackupDestination;
use App\Services\RestoreDrillReport;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class DataProtectionController extends Controller
{
    public function index(): Response
    {
        $destinations = BackupDestination::query()
            ->where('is_system', false)
            ->with(['latestArchive', 'latestSuccessfulArchive'])
            ->orderBy('name')
            ->get()
            ->map(DestinationSummary::for(...));

        return Inertia::render('data-protection/index', [
            'destinations' => $destinations,
            'restoreDrill' => app(RestoreDrillReport::class)->latest(),
            'googleCallbackUrl' => route('data-protection.google.callback'),
            'summary' => [
                'active' => $destinations->where('enabled', true)->count(),
                'paused' => $destinations->where('enabled', false)->count(),
                'failed' => $destinations
                    ->filter(fn (array $destination): bool => ($destination['last_run']['status'] ?? null)
                        === BackupDestinationRunStatus::Failed->value)
                    ->count(),
            ],
        ]);
    }

    public function store(Request $request, CreateDestination $action): RedirectResponse
    {
        $action->handle($request);

        return back()->with('success', __('netkeep.data_protection.destination_created'));
    }

    public function update(Request $request, BackupDestination $destination, UpdateDestination $action): RedirectResponse
    {
        $action->handle($request, $destination);
        if ($request->has('minimum_copies')) {
            return back()->with('success', __('netkeep.data_protection.retention_updated'));
        }

        return back()->with(
            'success',
            __($destination->enabled
                ? 'netkeep.data_protection.destination_enabled'
                : 'netkeep.data_protection.destination_paused'),
        );
    }

    public function runBackup(BackupDestination $destination, QueueBackup $action): RedirectResponse
    {
        $action->handle($destination);

        return back()->with('success', __('netkeep.data_protection.backup_queued'));
    }

    public function mirrorGit(BackupDestination $destination, MirrorGit $action): RedirectResponse
    {
        try {
            $action->handle($destination);
        } catch (ActionFailed $failure) {
            return $this->refuse($failure);
        }

        return back()->with('success', __('netkeep.data_protection.mirror_updated'));
    }
}
