<?php

namespace App\Http\Controllers;

use App\Actions\Inventory\CreateCustomModel;
use App\Actions\Inventory\DeleteCustomModel;
use App\Actions\Inventory\ModelSource;
use App\Actions\Inventory\PublishCustomModel;
use App\Actions\Inventory\QueueModelTest;
use App\Actions\Inventory\UpdateCustomModel;
use App\Enums\DangerousFeature;
use App\Enums\DeviceApprovalStatus;
use App\Exceptions\ActionFailed;
use App\Models\CustomModel;
use App\Models\Device;
use App\Services\DangerousFeatureService;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Inertia\Response;

class CustomModelController extends Controller
{
    public function index(Request $request, DangerousFeatureService $dangerous): Response
    {
        $rawEnabled = $dangerous->enabled(DangerousFeature::RawRuby);

        return Inertia::render('models/index', [
            'models' => CustomModel::query()->with('author:id,name')->latest()->get(),
            'catalog' => [
                'version' => config('oxidized-models.version'),
                'models' => config('oxidized-models.models'),
            ],
            'testDevices' => Device::query()
                ->where('enabled', true)
                ->where('approval_status', DeviceApprovalStatus::Approved)
                ->whereIn('oxidized_model', CustomModel::query()->pluck('slug'))
                ->orderBy('name')
                ->get(['id', 'name', 'oxidized_model']),
            'warning' => __('netkeep.models.warning'),
            'rawEnabled' => $rawEnabled,
            'canManageRaw' => $rawEnabled && $request->user()->role->canManageOwnership(),
            'reviewedDrivers' => config('oxidized-security.reviewed_drivers'),
            'safeCommands' => config('oxidized-security.safe_commands'),
            'sessionCommands' => config('oxidized-security.session_commands'),
            'logoutCommands' => config('oxidized-security.logout_commands'),
        ]);
    }

    public function store(Request $request, CreateCustomModel $action): RedirectResponse
    {
        $action->handle($request);

        return back()->with('success', __('netkeep.models.draft_created'));
    }

    public function update(Request $request, CustomModel $model, UpdateCustomModel $action): RedirectResponse
    {
        $action->handle($request, $model);

        return back()->with('success', __('netkeep.models.draft_updated'));
    }

    public function publish(Request $request, CustomModel $model, PublishCustomModel $action): RedirectResponse
    {
        ModelSource::authorize($request, $model->source, app(DangerousFeatureService::class));
        try {
            $action->handle($model);
        } catch (ActionFailed $failure) {
            return $this->refuse($failure);
        }

        return back()->with('success', __('netkeep.models.published'));
    }

    public function test(Request $request, CustomModel $model, QueueModelTest $action): RedirectResponse
    {
        ModelSource::authorize($request, $model->source, app(DangerousFeatureService::class));
        try {
            $action->handle($model, (int) $request->validate(['device_id' => ['required', 'exists:devices,id']])['device_id']);
        } catch (ActionFailed $failure) {
            return $this->refuse($failure);
        }

        return back()->with('success', __('netkeep.models.test_queued'));
    }

    public function destroy(CustomModel $model, DeleteCustomModel $action): RedirectResponse
    {
        $action->handle($model);

        return back()->with('success', __('netkeep.models.deleted'));
    }
}
