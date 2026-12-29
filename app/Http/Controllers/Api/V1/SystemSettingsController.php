<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Admin;
use App\Enums\ApprovalAction;
use App\Enums\DangerousFeature;
use App\Http\Controllers\Api\V1\Concerns\RequestsApproval;
use App\Http\Controllers\Controller;
use App\Models;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class SystemSettingsController extends Controller
{
    use RequestsApproval;

    /** @return array<string, mixed> */
    private function settings(Models\Organization $organization): array
    {
        $defaults = ['default_backup_interval' => 3600, 'default_timeout' => 20, 'collection_concurrency' => 5, 'full_backup_retention_days' => 0];

        return [...$organization->only(['name', 'locale', 'timezone', 'domain', 'canonical_url', 'api_addresses']), ...array_replace($defaults, array_intersect_key($organization->settings ?? [], $defaults))];
    }

    public function index(): JsonResponse
    {
        $organization = Models\Organization::query()->firstOrFail();
        $features = [];
        foreach (DangerousFeature::cases() as $feature) {
            $features[$feature->value] = (bool) data_get($organization->settings, "dangerous_features.{$feature->value}.enabled", false);
        }

        return response()->json(['data' => [...$this->settings($organization), 'dangerous_features' => $features]])->header('ETag', ETag::for($organization));
    }

    public function update(Request $request, Admin\UpdateSystem $action): JsonResponse
    {
        $organization = Models\Organization::query()->firstOrFail();
        ETag::assertCurrent($request, $organization);
        $request->validate(['dangerous_features' => 'missing', 'logo' => 'missing']);
        $request->mergeIfMissing($this->settings($organization));

        return $this->requestApproval($request, ApprovalAction::UpdateSystem, $organization, Admin\ApprovalInput::snapshot($organization, $action->validate($request)));
    }
}
