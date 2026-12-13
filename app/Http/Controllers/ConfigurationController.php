<?php

namespace App\Http\Controllers;

use App\Exceptions\GitRepositoryUnavailable;
use App\Models\BackupRun;
use App\Models\Device;
use App\Services\AuditLogger;
use App\Services\ConfigurationChanges;
use App\Services\GitHistory;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

class ConfigurationController extends Controller
{
    public function show(Request $request, Device $device, GitHistory $history, ConfigurationChanges $changes): Response
    {
        $owner = $this->historyOwner($device);
        $unavailable = false;
        try {
            $versions = $history->versions($device);
            $content = $versions === [] ? '' : $history->content($device, $versions[0]['hash']);
        } catch (GitRepositoryUnavailable) {
            Log::warning('configuration_history_unavailable');
            $versions = [];
            $content = '';
            $unavailable = true;
        }

        $archivedHistories = $device->archivedHistories()->get(['devices.id', 'devices.name', 'devices.uuid']);
        $backupRuns = BackupRun::query()->whereIn('device_id', [$device->id, ...$archivedHistories->pluck('id')->all()])
            ->with('device:id,name,deleted_at')->orderByDesc('started_at')->orderByDesc('id')
            ->paginate(25, ['id', 'device_id', 'status', 'started_at', 'finished_at', 'git_commit', 'changed'], 'backup_page');

        return Inertia::render('configurations/show', [
            'device' => $device->load(['group:id,name', 'site:id,name']),
            'versions' => $versions,
            'changes' => $changes->summary($device, array_column($versions, 'hash'), (bool) $request->user()?->role->canManageSystem()),
            'content' => $content,
            'historyUnavailable' => $unavailable,
            'historyOwner' => $owner?->only(['id', 'name']),
            'archivedHistories' => $archivedHistories->map(fn (Device $archived): array => $archived->only(['id', 'name', 'uuid'])),
            'backupRuns' => [
                'data' => $backupRuns->getCollection()->map(fn (BackupRun $run): array => [
                    'id' => $run->id, 'device_name' => $run->device->name, 'device_id' => $run->device_id,
                    'status' => $run->status, 'started_at' => $run->started_at, 'finished_at' => $run->finished_at,
                    'git_commit' => $run->git_commit, 'changed' => $run->changed,
                ]),
                'current_page' => $backupRuns->currentPage(), 'last_page' => $backupRuns->lastPage(),
            ],
        ]);
    }

    public function download(Request $request, Device $device, GitHistory $history, AuditLogger $audit): HttpResponse
    {
        $this->historyOwner($device);
        $revision = (string) $request->query('revision', 'HEAD');
        try {
            if ($device->trashed() && ! $request->query->has('revision')) {
                $revision = $history->versions($device)[0]['hash'] ?? 'HEAD';
            }
            $content = $history->content($device, $revision);
        } catch (GitRepositoryUnavailable) {
            return $this->historyUnavailableResponse();
        }
        $audit->record('configuration.exported', $device, ['revision' => $revision]);
        $filename = Str::slug($device->name) ?: $device->uuid;

        return response($content, 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="'.$filename.'-'.$revision.'.cfg"',
            'Cache-Control' => 'no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function diff(Request $request, Device $device, GitHistory $history): HttpResponse
    {
        $this->historyOwner($device);
        $validated = $request->validate([
            'from' => ['required', 'regex:/^(HEAD|[a-f0-9]{7,40})$/'],
            'to' => ['required', 'regex:/^(HEAD|[a-f0-9]{7,40})$/'],
        ]);

        try {
            $diff = $history->diff($device, $validated['from'], $validated['to']);
        } catch (GitRepositoryUnavailable) {
            return $this->historyUnavailableResponse();
        }

        return response($diff, 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Cache-Control' => 'no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private function historyUnavailableResponse(): HttpResponse
    {
        return response(__('netkeep.config.history_unavailable'), 503, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Cache-Control' => 'no-store',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    private function historyOwner(Device $device): ?Device
    {
        if (! $device->trashed()) {
            return null;
        }

        $owner = $device->historyOwners()->first();
        abort_unless($owner !== null, 404);

        return $owner;
    }
}
