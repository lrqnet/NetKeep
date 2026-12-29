<?php

namespace App\Actions\Admin;

use App\Actions\Approvals\ApprovableAction;
use App\Enums\SupportedLocale;
use App\Models\ApiApprovalRequest;
use App\Models\Organization;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\CaddyTlsConfigService;
use App\Services\CanonicalUrlService;
use App\Services\OxidizedEngineConfigService;
use App\Services\SessionRevoker;
use App\Support\RecentPassword;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Laravel\Passkeys\Passkeys;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class UpdateSystem implements ApprovableAction
{
    public function __construct(private readonly AuditLogger $audit, private readonly SessionRevoker $sessions, private readonly CanonicalUrlService $canonicalUrls, private readonly CaddyTlsConfigService $caddy, private readonly OxidizedEngineConfigService $engine) {}

    public function handle(Request $request): ?string
    {
        $data = $this->validate($request);
        $organization = Organization::query()->firstOrFail();
        $addresses = $organization->api_addresses ?? [];
        if ($request->exists('api_addresses')) {
            $addresses = array_values(array_unique(array_map(fn (string $ip): string => (string) CanonicalUrlService::ipLiteral($ip), $data['api_addresses'] ?? [])));
        }
        $addressesChanged = $addresses !== ($organization->api_addresses ?? []);
        $settings = array_merge($organization->settings ?? [], [
            'default_backup_interval' => (int) $data['default_backup_interval'],
            'default_timeout' => (int) $data['default_timeout'],
            'full_backup_retention_days' => (int) $data['full_backup_retention_days'],
            'collection_concurrency' => (int) $data['collection_concurrency'],
        ]);
        try {
            $canonicalUrl = filled($data['canonical_url'] ?? null)
                ? $this->canonicalUrls->normalize((string) $data['canonical_url'])
                : (filled($data['domain'] ?? null) ? 'https://'.strtolower((string) $data['domain']) : null);
        } catch (\InvalidArgumentException) {
            throw ValidationException::withMessages(['canonical_url' => __('netkeep.system.canonical_url_origin_only')]);
        }
        try {
            $tlsReloadScheduled = $this->caddy->configure($canonicalUrl, true, $addresses);
        } catch (\Throwable) {
            throw ValidationException::withMessages(['canonical_url' => __('netkeep.system.canonical_tls_failed')]);
        }
        try {
            $this->engine->configure((int) $data['collection_concurrency']);
        } catch (\Throwable) {
            try {
                $this->caddy->configure($organization->canonical_url);
            } catch (\Throwable) {
            }

            throw ValidationException::withMessages(['collection_concurrency' => __('netkeep.system.engine_security_failed')]);
        }
        $canonicalChanged = $organization->canonical_url !== $canonicalUrl;
        $logoPath = $organization->logo_path;
        if ((bool) ($data['remove_logo'] ?? false)) {
            Storage::disk('public')->delete((string) $logoPath);
            $logoPath = null;
        }
        if ($request->hasFile('logo')) {
            Storage::disk('public')->delete((string) $logoPath);
            $logoPath = $request->file('logo')?->store('branding', 'public');
        }

        $organization->update([
            'api_addresses' => $addresses,
            'name' => $data['name'],
            'locale' => $data['locale'],
            'timezone' => $data['timezone'],
            'domain' => $data['domain'] ?: null,
            'canonical_url' => $canonicalUrl,
            'logo_path' => $logoPath,
            'settings' => $settings,
        ]);
        if ($addressesChanged) {
            $this->audit->record('system.api_addresses.updated', $organization, ['addresses' => $addresses]);
        }
        $this->audit->record('system.settings_updated', $organization, [
            'domain' => $organization->domain,
            'locale' => $organization->locale,
            'retention_days' => $settings['full_backup_retention_days'],
            'collection_concurrency' => $settings['collection_concurrency'],
            'canonical_url_changed' => $canonicalChanged,
        ]);
        if ($canonicalChanged && $organization->setup_completed_at) {
            Passkeys::passkeyModel()::query()->delete();
            $this->sessions->everyone();

            if ($tlsReloadScheduled) {
                return route('tls.activation');
            }

            return rtrim((string) $canonicalUrl, '/').'/login';
        }

        return null;
    }

    /** @return array<string, mixed> */
    public function validate(Request $request): array
    {
        if (is_string($request->input('api_addresses'))) {
            $request->merge(['api_addresses' => preg_split('/[\s,]+/', $request->input('api_addresses'), -1, PREG_SPLIT_NO_EMPTY)]);
        }
        $data = $request->validate([
            'api_addresses' => ['nullable', 'array', 'list', 'max:8'],
            'api_addresses.*' => ['required', 'string', 'ip', 'distinct'],
            'name' => ['required', 'string', 'max:120'],
            'locale' => ['required', Rule::in(SupportedLocale::values())],
            'timezone' => ['required', 'timezone'],
            'domain' => ['nullable', 'string', 'max:253', 'regex:/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i'],
            'canonical_url' => ['nullable', 'url:https', 'max:2048'],
            'logo' => ['nullable', 'image', 'max:2048'],
            'remove_logo' => ['boolean'],
            'default_backup_interval' => ['required', 'integer', 'between:300,604800'],
            'default_timeout' => ['required', 'integer', 'between:5,300'],
            'full_backup_retention_days' => ['required', 'integer', 'between:0,3650'],
            'collection_concurrency' => ['required', 'integer', 'between:1,20'],
            'high_concurrency_confirmation' => [
                Rule::requiredIf((int) $request->input('collection_concurrency') > 10),
                'nullable',
                Rule::in(['HIGH CONCURRENCY']),
            ],
        ]);
        if ($request->hasSession() && (int) $data['collection_concurrency'] > 10) {
            RecentPassword::require($request);
        }

        return $data;
    }

    public function runApproved(ApiApprovalRequest $approval, User $requester): array
    {
        ApprovalInput::subject($approval, Organization::class);
        $request = ApprovalInput::request($approval, $requester);
        try {
            $this->handle($request);
        } catch (HttpExceptionInterface $error) {
            throw ApprovalInput::failure($error);
        }

        return [];
    }
}
