<?php

namespace App\Actions\Devices;

use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Models\Device;
use App\Models\Tag;
use App\Services\AuditLogger;
use App\Services\DeviceApprovalService;
use App\Services\OxidizedClient;
use Illuminate\Support\Facades\DB;

class SaveDevice
{
    public function __construct(
        private readonly AuditLogger $audit,
        private readonly DeviceApprovalService $approval,
        private readonly OxidizedClient $oxidized,
    ) {}

    /**
     * @param  array<string, mixed>  $data  validated by DeviceRules and normalized
     */
    public function create(array $data): Device
    {
        $device = DB::transaction(function () use ($data): Device {
            $tags = $data['tags'] ?? [];
            unset($data['tags']);

            $device = Device::query()->create($data + [
                'status' => DeviceStatus::Pending,
                'approval_status' => DeviceApprovalStatus::Pending,
                'enabled' => false,
            ]);
            $device->tags()->sync($this->tagIds($tags));

            return $device;
        });

        $this->audit->record('device.created', $device, ['name' => $device->name, 'ip_address' => $device->ip_address]);

        return $device;
    }

    /**
     * @param  array<string, mixed>  $data  validated by DeviceRules and normalized
     * @param  list<string>  $changedFields  request fields, for the audit trail
     */
    public function update(Device $device, array $data, array $changedFields): Device
    {
        $invalidated = false;
        DB::transaction(function () use ($device, $data, &$invalidated): void {
            $tags = $data['tags'] ?? [];
            unset($data['tags']);

            foreach (['password_override', 'enable_secret_override'] as $secret) {
                if (($data[$secret] ?? '') === '') {
                    unset($data[$secret]);
                }
            }

            $invalidated = $this->approval->hasSensitiveChanges($device, $data);
            unset($data['enabled']);
            $device->update($data);
            $device->tags()->sync($this->tagIds($tags));
            if ($invalidated) {
                $this->approval->invalidate($device);
            }
        });

        $fields = array_values(array_diff($changedFields, ['password_override', 'enable_secret_override']));
        $this->audit->record('device.updated', $device, ['fields' => $fields]);
        if ($invalidated) {
            $this->audit->record('device.approval_invalidated', $device, ['reason' => 'sensitive_fields_changed']);
            $this->oxidized->reload();
        }

        return $device->refresh();
    }

    public function delete(Device $device): void
    {
        $device->update(['enabled' => false, 'status' => DeviceStatus::Disabled]);
        $device->delete();
        $this->audit->record('device.deleted', $device, ['history_preserved' => true]);
        $this->oxidized->reload();
    }

    /**
     * @param  array<int, string>  $tags
     * @return array<int, int>
     */
    private function tagIds(array $tags): array
    {
        return collect($tags)
            ->filter()
            ->map(fn (string $tag): int => Tag::query()->firstOrCreate(['name' => trim($tag)])->id)
            ->unique()
            ->values()
            ->all();
    }
}
