<?php

namespace App\Http\Middleware;

use App\Enums\ApprovalStatus;
use App\Enums\SupportedLocale;
use App\Enums\UserRole;
use App\Models\ApiApprovalRequest;
use App\Models\Organization;
use App\Models\UpdateOperation;
use App\Models\UpdateReleaseState;
use App\Services\ReleaseVersion;
use App\Services\UpdateOperationPresenter;
use Illuminate\Http\Request;
use Inertia\Middleware;

class HandleInertiaRequests extends Middleware
{
    /**
     * The root template that's loaded on the first page visit.
     *
     * @see https://inertiajs.com/server-side-setup#root-template
     *
     * @var string
     */
    protected $rootView = 'app';

    /**
     * Determines the current asset version.
     *
     * @see https://inertiajs.com/asset-versioning
     */
    public function version(Request $request): ?string
    {
        return parent::version($request);
    }

    /**
     * Define the props that are shared by default.
     *
     * @see https://inertiajs.com/shared-data
     *
     * @return array<string, mixed>
     */
    public function share(Request $request): array
    {
        $version = (string) config('netkeep.version');
        $sourceUrl = rtrim((string) config('netkeep.source_url'), '/');
        $sourceRef = $version === 'dev'
            ? 'main'
            : (str_starts_with($version, 'v') ? $version : "v{$version}");

        return [
            ...parent::share($request),
            'name' => config('app.name'),
            'locale' => app()->getLocale(),
            'availableLocales' => SupportedLocale::options(),
            'auth' => [
                'user' => $request->user(),
            ],
            'organization' => fn () => Organization::query()->first(['name', 'logo_path', 'locale', 'timezone', 'domain']),
            'flash' => [
                'success' => fn () => $request->session()->get('success'),
                'warning' => fn () => $request->session()->get('warning'),
                'error' => fn () => $request->session()->get('error'),
            ],
            'netkeep' => [
                ...($request->user()?->role->canManageSystem() ? [
                    'pendingApprovals' => fn (): int => ApiApprovalRequest::query()
                        ->where('status', ApprovalStatus::Pending)
                        ->where('expires_at', '>', now())
                        ->count(),
                ] : []),
                'version' => $version,
                'source_url' => $sourceUrl,
                'source_version_url' => "{$sourceUrl}/tree/{$sourceRef}",
                'docs_url' => $this->docsUrl(),
                // Resolved only when the response includes it, not for partial reloads that omit it.
                'update' => fn (): ?array => $request->user()?->role === UserRole::Owner
                    ? $this->updateSummary()
                    : null,
            ],
            'unsafeHttpIpLogin' => (bool) $request->attributes->get('netkeep_unsafe_http_ip', false),
            'sidebarOpen' => ! $request->hasCookie('sidebar_state') || $request->cookie('sidebar_state') === 'true',
        ];
    }

    private function docsUrl(): string
    {
        $locale = SupportedLocale::tryFrom(app()->getLocale()) ?? SupportedLocale::English;

        return rtrim((string) config('netkeep.website_url'), '/').$locale->websitePath().'/docs/';
    }

    /** @return array{available:bool,version:?string,operation:?array<string,mixed>} */
    private function updateSummary(): array
    {
        $state = UpdateReleaseState::query()->first();
        $operation = UpdateOperation::query()
            ->whereNull('acknowledged_at')
            ->latest('requested_at')
            ->first();

        return [
            'available' => filled($state?->available_version)
                && ReleaseVersion::compare(
                    (string) $state->available_version,
                    (string) config('netkeep.version'),
                ) > 0,
            'version' => $state?->available_version,
            'operation' => $operation
                ? app(UpdateOperationPresenter::class)->payload($operation)
                : null,
        ];
    }
}
