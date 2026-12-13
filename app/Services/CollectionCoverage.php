<?php

namespace App\Services;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Models\BackupRun;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Models\Organization;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;

class CollectionCoverage
{
    public const FILTERS = ['active', 'healthy', 'failing', 'never', 'overdue', 'stale', 'changed', 'queued'];

    private const SAMPLE_LIMIT = 5000;

    /** @param Builder<Device> $query */
    public function filter(Builder $query, string $filter): void
    {
        $query->where('devices.enabled', true)
            ->where('devices.approval_status', DeviceApprovalStatus::Approved);
        match ($filter) {
            'active' => null,
            'healthy' => $query->where('devices.status', DeviceStatus::Healthy),
            'failing' => $query->where('devices.status', DeviceStatus::Failing),
            'never' => $query->whereNull('devices.last_backup_at'),
            'overdue' => $query->whereRaw(CollectionDeadline::dueTimestampSql(DB::getDriverName()).' < ?', [now()->timestamp]),
            'stale' => $query->where(fn ($query) => $query->whereNull('devices.last_backup_at')
                ->orWhere('devices.last_backup_at', '<', now()->subDay())),
            'changed' => $query->whereIn('devices.id', $this->changes()),
            'queued' => $query->whereIn('devices.id', $this->queue()->select('device_id')),
            default => throw new \InvalidArgumentException('unsupported_coverage_filter'),
        };
    }

    /** @return Builder<BackupRun> */
    private function changes(): Builder
    {
        return BackupRun::query()->select('device_id')->distinct()
            ->where('changed', true)->where('finished_at', '>=', now()->subDay());
    }

    /** @return Builder<CollectionRun> */
    private function queue(): Builder
    {
        return CollectionRun::query()
            ->whereIn('status', [CollectionRunStatus::Queued, CollectionRunStatus::Cooldown, CollectionRunStatus::Dispatched])
            ->where('scheduled_for', '<=', now())
            ->whereIn('trigger', [CollectionTrigger::Scheduled, CollectionTrigger::Retry, CollectionTrigger::Manual]);
    }

    /**
     * @return array{stats:array<string,int>,capacity:array<string,int|float|null>,sites:list<array<string,mixed>>}
     */
    public function report(): array
    {
        $now = now();
        $deadline = CollectionDeadline::dueTimestampSql(DB::getDriverName());
        $query = Device::query();
        $this->filter($query, 'active');
        $groups = $query->leftJoin('sites', 'devices.site_id', '=', 'sites.id')
            ->leftJoinSub($this->changes(), 'changes', 'changes.device_id', '=', 'devices.id')
            ->leftJoinSub($this->queue()->selectRaw('device_id, min(scheduled_for) as oldest')->groupBy('device_id'),
                'waiting', 'waiting.device_id', '=', 'devices.id')
            ->groupBy('devices.site_id', 'sites.name')
            ->select(['devices.site_id', 'sites.name'])
            ->selectRaw('count(*) as total, min(devices.backup_interval) as shortest, max(devices.timeout) as longest')
            ->selectRaw('sum(case when devices.status = ? then 1 else 0 end) as healthy', [DeviceStatus::Healthy->value])
            ->selectRaw('sum(case when devices.status = ? then 1 else 0 end) as failing', [DeviceStatus::Failing->value])
            ->selectRaw("sum(case when $deadline < ? then 1 else 0 end) as overdue", [$now->timestamp])
            ->selectRaw('count(*) - count(devices.last_backup_at) as never')
            ->selectRaw('sum(case when devices.last_backup_at is null or devices.last_backup_at < ? then 1 else 0 end) as stale', [$now->copy()->subDay()])
            ->selectRaw('count(changes.device_id) as changed, count(waiting.device_id) as queued, min(waiting.oldest) as oldest')
            ->orderByDesc('overdue')->orderByDesc('failing')->orderBy('sites.name')->orderBy('devices.site_id')
            ->toBase()->get();

        $observations = $this->observations();
        $stats = ['total' => 0, 'healthy' => 0, 'failing' => 0, 'overdue' => 0];
        $settings = Organization::query()->value('settings') ?? [];
        $configured = (int) ($settings['collection_concurrency'] ?? config('netkeep.collections.concurrency', 5));
        $capacity = [
            'concurrency' => max(1, min((int) config('netkeep.collections.max_concurrency', 20), $configured)),
            'siteLimit' => max(1, min(2, (int) config('netkeep.collections.site_concurrency', 2))),
            'cadence' => CollectionDeadline::SCHEDULER_GRACE_SECONDS,
            'deviceCount' => 0,
            'maxSiteCount' => 0,
            'shortestInterval' => null,
            'maxTimeout' => 0,
            'queued' => 0,
            'oldestWait' => 0,
        ];
        $sites = [];
        foreach ($groups as $group) {
            $oldest = is_string($group->oldest) ? strtotime($group->oldest) : false;
            $site = [
                'siteId' => $group->site_id === null ? null : (int) $group->site_id,
                'siteName' => $group->name,
                'maxTimeout' => (int) $group->longest,
                'shortestInterval' => (int) $group->shortest,
                'oldestWait' => $oldest === false ? 0 : max(0, $now->getTimestamp() - $oldest),
            ];
            foreach (['total', 'healthy', 'failing', 'overdue', 'never', 'stale', 'changed', 'queued'] as $key) {
                $site[$key] = (int) $group->{$key};
                if (isset($stats[$key])) {
                    $stats[$key] += $site[$key];
                }
            }
            $capacity['deviceCount'] += $site['total'];
            $capacity['queued'] += $site['queued'];
            $capacity['oldestWait'] = max($capacity['oldestWait'], $site['oldestWait']);
            $capacity['maxTimeout'] = max($capacity['maxTimeout'], $site['maxTimeout']);
            $capacity['shortestInterval'] = min($capacity['shortestInterval'] ?? PHP_INT_MAX, $site['shortestInterval']);
            if ($site['siteId'] !== null) {
                $capacity['maxSiteCount'] = max($capacity['maxSiteCount'], $site['total']);
            }
            $sites[] = $site + $this->metrics($observations[$site['siteId'] ?? 0] ?? []);
        }
        $capacity += $this->metrics($observations['all'] ?? []);

        return compact('stats', 'capacity', 'sites');
    }

    /** @return array<int|string,list<array{int,int,bool}>> */
    private function observations(): array
    {
        $query = Device::query()->join('collection_runs', 'collection_runs.device_id', '=', 'devices.id');
        $this->filter($query, 'active');
        $runs = $query->where('collection_runs.trigger', CollectionTrigger::Scheduled)
            ->whereIn('collection_runs.status', [CollectionRunStatus::Succeeded, CollectionRunStatus::Failed])
            ->whereBetween('finished_at', [now()->subDay(), now()])
            ->whereNotNull('started_at')
            ->latest('finished_at')->orderByDesc('collection_runs.id')->limit(self::SAMPLE_LIMIT)
            ->toBase()->get(['devices.site_id', 'devices.timeout', 'collection_runs.status', 'scheduled_for', 'started_at', 'finished_at']);

        $samples = [];
        foreach ($runs as $run) {
            $scheduled = strtotime($run->scheduled_for);
            $started = strtotime($run->started_at);
            $finished = strtotime($run->finished_at);
            if (! $scheduled || ! $started || ! $finished || $started < $scheduled || $finished < $started) {
                continue;
            }
            $onTime = $run->status === CollectionRunStatus::Succeeded->value
                && $finished - $scheduled <= $run->timeout + CollectionDeadline::SCHEDULER_GRACE_SECONDS;
            $sample = [$started - $scheduled, $finished - $started, $onTime];
            $samples[$run->site_id ?? 0][] = $sample;
            $samples['all'][] = $sample;
        }

        return $samples;
    }

    /**
     * @param  list<array{int,int,bool}>  $samples
     * @return array{samples:int,waitP95:?int,durationP95:?int,onTimePercent:?float}
     */
    private function metrics(array $samples): array
    {
        $count = count($samples);
        $wait = array_column($samples, 0);
        $duration = array_column($samples, 1);
        sort($wait, SORT_NUMERIC);
        sort($duration, SORT_NUMERIC);
        $index = (int) ceil(0.95 * $count) - 1;

        return [
            'samples' => $count,
            'waitP95' => $wait[$index] ?? null,
            'durationP95' => $duration[$index] ?? null,
            'onTimePercent' => $count ? round(array_sum(array_column($samples, 2)) * 100 / $count, 1) : null,
        ];
    }
}
