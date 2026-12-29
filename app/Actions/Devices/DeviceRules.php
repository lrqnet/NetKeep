<?php

namespace App\Actions\Devices;

use App\Models\CustomModel;
use App\Models\Device;
use App\Services\DeviceSafetyPolicy;
use Closure;
use Illuminate\Validation\Rule;

final class DeviceRules
{
    /**
     * @return array<string, mixed>
     */
    public static function rules(?Device $device = null): array
    {
        return [
            'name' => ['required', 'string', 'max:255', Rule::unique('devices')->ignore($device?->id)->whereNull('deleted_at')],
            'hostname' => ['nullable', 'string', 'max:255'],
            'ip_address' => ['required', 'ip'],
            'port' => ['required', 'integer', 'between:1,65535'],
            'transport' => ['required', Rule::in(['ssh', 'telnet'])],
            'manufacturer' => ['nullable', 'string', 'max:120'],
            'hardware_model' => ['nullable', 'string', 'max:120'],
            'oxidized_model' => ['required', 'alpha_dash:ascii', 'max:120', self::allowedModel()],
            'site_id' => ['nullable', 'exists:sites,id'],
            'device_group_id' => ['nullable', 'exists:device_groups,id'],
            'credential_profile_id' => ['nullable', 'exists:credential_profiles,id'],
            'username_override' => ['nullable', 'string', 'max:255'],
            'password_override' => ['nullable', 'string', 'max:10000'],
            'enable_secret_override' => ['nullable', 'string', 'max:10000'],
            'backup_interval' => ['required', 'integer', 'between:300,604800'],
            'timeout' => ['required', 'integer', 'between:5,300'],
            'enabled' => ['boolean'],
            'remove_secrets' => ['nullable', 'boolean'],
            'tags' => ['array', 'max:30'],
            'tags.*' => ['nullable', 'string', 'max:64'],
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public static function normalize(array $data): array
    {
        $data['tags'] = collect((array) ($data['tags'] ?? []))
            ->map(fn (mixed $tag): string => trim((string) $tag))
            ->filter()
            ->unique()
            ->take(30)
            ->values()
            ->all();
        $data['custom_model_id'] = CustomModel::query()
            ->where('slug', $data['oxidized_model'])
            ->value('id');

        return $data;
    }

    public static function allowedModel(): Closure
    {
        return static function (string $attribute, mixed $value, Closure $fail): void {
            if (is_string($value) && DeviceSafetyPolicy::blockedApiModel($value)) {
                $fail(__('netkeep.devices.api_model_blocked'));
            }
        };
    }
}
