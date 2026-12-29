<?php

namespace App\Http\Controllers;

use App\Actions\Devices\ApproveDevice;
use App\Actions\Devices\DeviceRules;
use App\Actions\Devices\RequestCollection;
use App\Actions\Devices\RevokeDeviceApproval;
use App\Actions\Devices\SaveDevice;
use App\Enums\DangerousFeature;
use App\Enums\DeviceApprovalStatus;
use App\Enums\DeviceStatus;
use App\Enums\SupportedLocale;
use App\Exceptions\ActionFailed;
use App\Models\CredentialProfile;
use App\Models\CustomModel;
use App\Models\Device;
use App\Models\DeviceGroup;
use App\Models\HardwareModel;
use App\Models\Manufacturer;
use App\Models\Organization;
use App\Models\Site;
use App\Models\Tag;
use App\Services\AuditLogger;
use App\Services\CollectionCoverage;
use App\Services\DangerousFeatureService;
use App\Services\DeviceSafetyPolicy;
use App\Services\PanosLabProbe;
use App\Support\RecentPassword;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Lang;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Inertia\Inertia;
use Inertia\Response;
use Symfony\Component\HttpFoundation\StreamedResponse;

class DeviceController extends Controller
{
    private const CSV_HEADERS = [
        'name',
        'hostname',
        'ip_address',
        'port',
        'transport',
        'manufacturer',
        'hardware_model',
        'oxidized_model',
        'group',
        'site',
        'enabled',
    ];

    public function index(Request $request, CollectionCoverage $coverage): Response
    {
        $filters = $request->validate([
            'search' => ['nullable', 'string', 'max:255'],
            'coverage' => ['nullable', Rule::in(CollectionCoverage::FILTERS)],
            'site' => ['nullable', 'string', 'regex:/^(?:none|[1-9][0-9]{0,17})$/D'],
        ]);
        $search = trim($filters['search'] ?? '');
        $site = $filters['site'] ?? '';
        $filter = $filters['coverage'] ?? '';
        $canManage = $request->user()->role->canManageInventory();
        $fields = ['id', 'name', 'oxidized_model', 'status', 'enabled', 'approval_status',
            'last_backup_at', 'next_collection_at', 'manual_cooldown_until', 'device_group_id', 'site_id'];
        if ($canManage) {
            array_push($fields, 'ip_address', 'port', 'transport');
        }
        $query = Device::query()->select($fields)
            ->with(['group:id,name', 'site:id,name', 'tags:id,name,color']);
        if ($filter !== '') {
            $coverage->filter($query, $filter);
        }
        if ($site === 'none') {
            $query->whereNull('site_id');
        } elseif ($site !== '') {
            $query->where('site_id', $site);
        }
        $devices = $query
            ->when($search !== '', fn ($query) => $query->where(function ($query) use ($search, $canManage): void {
                $query->whereLike('name', "%{$search}%");
                if ($canManage) {
                    $query->orWhereLike('ip_address', "%{$search}%")
                        ->orWhereLike('hostname', "%{$search}%");
                }
            }))
            ->latest()->orderByDesc('id')
            ->paginate(25)
            ->withQueryString();

        return Inertia::render('devices/index', [
            'devices' => $devices,
            'filters' => ['search' => $search, 'coverage' => $filter, 'site' => $site],
            'options' => $canManage ? $this->options() : ['sites' => Site::query()->orderBy('name')->get(['id', 'name'])],
            'canManage' => $canManage,
            'canApprove' => $request->user()->role->canManageSystem(),
        ]);
    }

    public function edit(Device $device, Request $request): Response
    {
        $labAvailable = app(PanosLabProbe::class)->available($request, $device);

        return Inertia::render('devices/edit', [
            'panosLabAvailable' => $labAvailable,
            'panosLabReady' => $labAvailable && RecentPassword::confirmed($request),
            'device' => [
                ...$device->only([
                    'id', 'name', 'hostname', 'ip_address', 'port', 'transport',
                    'manufacturer', 'hardware_model', 'oxidized_model', 'site_id',
                    'device_group_id', 'credential_profile_id', 'username_override',
                    'backup_interval', 'timeout', 'enabled', 'remove_secrets',
                    'approval_status', 'approved_at', 'ssh_host_key_fingerprint',
                    'last_backup_at', 'next_collection_at', 'manual_cooldown_until',
                ]),
                'tags' => $device->tags()->orderBy('name')->pluck('name'),
                'has_password_override' => filled($device->password_override),
                'has_enable_secret_override' => filled($device->enable_secret_override),
            ],
            'options' => $this->options(),
            'canManage' => $request->user()->role->canManageInventory(),
            'canApprove' => $request->user()->role->canManageSystem(),
            'initialTab' => $request->query('tab') === 'collections'
                ? 'collections'
                : 'configuration',
        ]);
    }

    public function store(Request $request, SaveDevice $devices): RedirectResponse
    {
        $devices->create($this->validated($request));

        return back()->with('success', __('netkeep.devices.created'));
    }

    public function update(Request $request, Device $device, SaveDevice $devices): RedirectResponse
    {
        $devices->update(
            $device,
            $this->validated($request, $device),
            array_keys($request->except(['password_override', 'enable_secret_override'])),
        );

        return back()->with('success', __('netkeep.devices.updated'));
    }

    public function destroy(Device $device, SaveDevice $devices): RedirectResponse
    {
        $devices->delete($device);

        return back()->with('success', __('netkeep.devices.deleted'));
    }

    public function collect(Request $request, Device $device, RequestCollection $collection): RedirectResponse
    {
        // Forced collections go through forceCollect(), which enforces the stricter checks.
        $collection->handle($device, $request->user());

        return back()->with('success', __('netkeep.devices.collection_queued'));
    }

    public function forceCollect(Request $request, Device $device, RequestCollection $collection): RedirectResponse
    {
        RecentPassword::require($request);
        $request->validate(['risk_confirmation' => ['required', Rule::in(['FORCE'])]]);
        $collection->handle($device, $request->user(), true);

        return back()->with('warning', __('netkeep.devices.collection_force_queued'));
    }

    public function approve(Device $device, Request $request, ApproveDevice $approval): RedirectResponse
    {
        try {
            $approval->handle($device, $request->user());
        } catch (ActionFailed $failure) {
            return $this->refuse($failure);
        }

        return back()->with('success', __('netkeep.devices.approved'));
    }

    public function revoke(Device $device, RevokeDeviceApproval $revocation): RedirectResponse
    {
        $revocation->handle($device);

        return back()->with('success', __('netkeep.devices.approval_revoked'));
    }

    public function export(AuditLogger $audit): StreamedResponse
    {
        $audit->record('devices.exported', metadata: ['format' => 'csv']);
        $headers = $this->localizedCsvHeaders();

        return response()->streamDownload(function () use ($headers): void {
            $stream = fopen('php://output', 'w');
            if ($stream === false) {
                throw new \RuntimeException(__('netkeep.csv.open_export_failed'));
            }
            fwrite($stream, "\xEF\xBB\xBF");
            fputcsv($stream, $headers);
            Device::query()->with(['group', 'site'])->orderBy('id')->chunk(500, function ($devices) use ($stream): void {
                foreach ($devices as $device) {
                    fputcsv($stream, [
                        $device->name, $device->hostname, $device->ip_address, $device->port,
                        $device->transport, $device->manufacturer, $device->hardware_model,
                        $device->oxidized_model, $device->group?->name, $device->site?->name,
                        $device->enabled ? '1' : '0',
                    ]);
                }
            });
            fclose($stream);
        }, 'netkeep-devices.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    public function import(Request $request, AuditLogger $audit): RedirectResponse
    {
        $validated = $request->validate(['file' => ['required', 'file', 'mimes:csv,txt', 'max:5120']]);
        $handle = fopen($validated['file']->getRealPath(), 'r');
        if ($handle === false) {
            throw new \RuntimeException(__('netkeep.csv.read_failed'));
        }
        $headers = array_map(
            fn (?string $header): string => $this->canonicalCsvHeader((string) $header),
            fgetcsv($handle) ?: [],
        );
        if (count($headers) !== count(array_unique($headers))) {
            abort(422, __('netkeep.csv.duplicate_columns'));
        }
        $required = ['name', 'ip_address', 'oxidized_model'];
        abort_unless(
            count(array_intersect($required, $headers)) === count($required),
            422,
            __('netkeep.csv.missing_columns'),
        );

        $count = 0;
        $errors = [];
        $records = [];
        while (($row = fgetcsv($handle)) !== false) {
            if ($count >= 10000) {
                fclose($handle);
                abort(422, __('netkeep.csv.record_limit'));
            }
            if (count($row) > count($headers)) {
                $errors[] = ['row' => $count + 2, 'error' => 'column_count'];
                $count++;

                continue;
            }
            $record = array_combine($headers, array_pad($row, count($headers), null));
            if (! $record || empty($record['name']) || empty($record['ip_address'])) {
                $errors[] = ['row' => $count + 2, 'error' => 'required_fields'];
                $count++;

                continue;
            }

            $rowValidator = Validator::make($record, [
                'name' => ['required', 'string', 'max:255'],
                'hostname' => ['nullable', 'string', 'max:255'],
                'ip_address' => ['required', 'ip'],
                'port' => ['nullable', 'integer', 'between:1,65535'],
                'transport' => ['nullable', Rule::in(['ssh', 'telnet'])],
                'oxidized_model' => ['required', 'alpha_dash:ascii', 'max:120', DeviceRules::allowedModel()],
                'enabled' => ['nullable', Rule::in(['0', '1'])],
            ]);
            if ($rowValidator->fails()) {
                $errors[] = ['row' => $count + 2, 'error' => $rowValidator->errors()->keys()[0] ?? 'invalid'];
                $count++;

                continue;
            }

            $records[] = $record;
            $count++;
        }
        fclose($handle);
        if ($errors !== []) {
            return back()->withErrors(['file' => __('netkeep.csv.invalid_rows', ['count' => count($errors)])])
                ->with('csv_preview', ['rows' => $count, 'errors' => array_slice($errors, 0, 100)]);
        }
        DB::transaction(function () use ($records): void {
            foreach ($records as $record) {
                $group = empty($record['group']) ? null : DeviceGroup::query()->firstOrCreate(['name' => $record['group']]);
                $site = empty($record['site']) ? null : Site::query()->firstOrCreate(['name' => $record['site']]);
                Device::query()->updateOrCreate(
                    ['name' => $record['name']],
                    [
                        'hostname' => ($record['hostname'] ?? null) ?: null,
                        'ip_address' => $record['ip_address'],
                        'port' => (int) (($record['port'] ?? null) ?: 22),
                        'transport' => ($record['transport'] ?? null) ?: 'ssh',
                        'manufacturer' => ($record['manufacturer'] ?? null) ?: null,
                        'hardware_model' => ($record['hardware_model'] ?? null) ?: null,
                        'oxidized_model' => $record['oxidized_model'],
                        'device_group_id' => $group?->id,
                        'site_id' => $site?->id,
                        'enabled' => false,
                        'approval_status' => DeviceApprovalStatus::Pending,
                        'status' => DeviceStatus::Pending,
                    ],
                );
            }
        });
        $audit->record('devices.imported', metadata: ['format' => 'csv', 'count' => $count, 'enabled' => false]);

        return back()->with('success', __('netkeep.devices.imported', ['count' => $count]));
    }

    /**
     * @return array<string, mixed>
     */
    private function validated(Request $request, ?Device $device = null): array
    {
        $data = $request->validate([
            ...DeviceRules::rules($device),
            'tag_list' => ['nullable', 'string', 'max:2000'],
        ]);
        if ($request->has('tag_list')) {
            $data['tags'] = explode(',', (string) ($data['tag_list'] ?? ''));
        }
        unset($data['tag_list']);

        return DeviceRules::normalize($data);
    }

    /** @return list<string> */
    private function localizedCsvHeaders(): array
    {
        return array_map(
            fn (string $header): string => (string) __("netkeep.csv.headers.{$header}"),
            self::CSV_HEADERS,
        );
    }

    private function canonicalCsvHeader(string $header): string
    {
        $normalized = $this->normalizeCsvHeader($header);

        foreach (SupportedLocale::cases() as $locale) {
            foreach (self::CSV_HEADERS as $canonical) {
                $translated = (string) Lang::get("netkeep.csv.headers.{$canonical}", [], $locale->value);
                if ($normalized === $this->normalizeCsvHeader($translated)) {
                    return $canonical;
                }
            }
        }

        return $normalized;
    }

    private function normalizeCsvHeader(string $header): string
    {
        $header = preg_replace('/^\xEF\xBB\xBF/', '', trim($header)) ?? '';
        $header = mb_strtolower($header, 'UTF-8');

        return preg_replace('/[\s-]+/u', '_', $header) ?? $header;
    }

    /**
     * @return array<string, mixed>
     */
    private function options(): array
    {
        $organization = Organization::query()->first();
        $settings = $organization ? ($organization->settings ?? []) : [];
        /** @var list<string> $nativeModels */
        $nativeModels = config('oxidized-models.models', []);

        return [
            'groups' => DeviceGroup::query()->orderBy('name')->get(['id', 'name']),
            'sites' => Site::query()->orderBy('name')->get(['id', 'name']),
            'credentials' => CredentialProfile::query()->orderBy('name')->get(['id', 'name']),
            'tags' => Tag::query()->orderBy('name')->get(['id', 'name', 'color']),
            'manufacturers' => Manufacturer::query()->orderBy('name')->get(['id', 'name']),
            'hardwareModels' => HardwareModel::query()
                ->with('manufacturer:id,name')
                ->orderBy('name')
                ->get(['id', 'manufacturer_id', 'name', 'oxidized_model']),
            'defaults' => [
                'backup_interval' => (int) ($settings['default_backup_interval'] ?? 3600),
                'timeout' => (int) ($settings['default_timeout'] ?? 20),
            ],
            'oxidizedModels' => collect($nativeModels)
                ->merge(CustomModel::query()->where('status', 'published')->pluck('slug'))
                ->reject(static fn (string $model): bool => DeviceSafetyPolicy::blockedApiModel($model))
                ->unique()
                ->sort()
                ->values()
                ->all(),
            'oxidizedVersion' => config('oxidized-models.version'),
            'telnetEnabled' => app(DangerousFeatureService::class)->enabled(DangerousFeature::Telnet),
        ];
    }
}
