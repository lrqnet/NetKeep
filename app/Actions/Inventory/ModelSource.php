<?php

namespace App\Actions\Inventory;

use App\Enums\DangerousFeature;
use App\Exceptions\ActionFailed;
use App\Models\ApiApprovalRequest;
use App\Models\CustomModel;
use App\Models\User;
use App\Services\DangerousFeatureService;
use App\Support\RecentPassword;
use Illuminate\Http\Request;

final class ModelSource
{
    public static function authorize(
        Request $request,
        string $source,
        DangerousFeatureService $dangerous,
    ): void {
        if ($source !== 'raw') {
            return;
        }

        abort_unless($request->user()->role->canManageOwnership(), 403);
        abort_unless($dangerous->enabled(DangerousFeature::RawRuby), 422, __('netkeep.models.raw_disabled'));
        abort_unless($request->hasSession(), 423, __('auth.password'));
        RecentPassword::require($request);
    }

    public static function check(User $actor, CustomModel $model): void
    {
        if ($model->source === 'raw' && (! $actor->role->canManageOwnership() || ! app(DangerousFeatureService::class)->enabled(DangerousFeature::RawRuby))) {
            throw new ActionFailed(__('netkeep.models.raw_disabled'), 403, 'raw_disabled');
        }
    }

    public static function requestedVersion(ApiApprovalRequest $approval, User $requester): CustomModel
    {
        $model = $approval->subject()->first();
        if (! $model instanceof CustomModel) {
            throw new ActionFailed(__('netkeep.api.not_found'), 404, 'not_found');
        }
        if ($model->version !== ($approval->payload['version'] ?? null)) {
            throw new ActionFailed(__('netkeep.api.precondition_failed'), 409, 'model_version_changed');
        }

        self::check($requester, $model);

        return $model;
    }
}
