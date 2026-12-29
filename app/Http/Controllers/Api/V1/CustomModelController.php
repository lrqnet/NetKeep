<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Inventory\CreateCustomModel;
use App\Actions\Inventory\DeleteCustomModel;
use App\Actions\Inventory\ModelSource;
use App\Actions\Inventory\UpdateCustomModel;
use App\Enums\ApprovalAction;
use App\Http\Controllers\Api\V1\Concerns\RequestsApproval;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1\CustomModelResource;
use App\Models\CustomModel;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;

class CustomModelController extends Controller
{
    use RequestsApproval;

    public function index(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return CustomModelResource::collection(CustomModel::query()->orderBy('id')->cursorPaginate((int) $limit)->withQueryString());
    }

    public function show(CustomModel $model): JsonResponse
    {
        return (new CustomModelResource($model))->response()->header('ETag', ETag::for($model));
    }

    public function store(Request $request, CreateCustomModel $action): JsonResponse
    {
        $model = $action->handle($request)->refresh();

        return $this->show($model)->setStatusCode(201)->header('Location', route('api.models.show', $model));
    }

    public function update(Request $request, CustomModel $model, UpdateCustomModel $action): JsonResponse
    {
        ETag::assertCurrent($request, $model);
        $request->mergeIfMissing($model->only(['name', 'source', 'base_model', 'definition', 'ruby_source']));

        return $this->show($action->handle($request, $model)->refresh());
    }

    public function destroy(Request $request, CustomModel $model, DeleteCustomModel $action): Response
    {
        ETag::assertCurrent($request, $model);
        $action->handle($model);

        return response()->noContent();
    }

    public function publish(Request $request, CustomModel $model): JsonResponse
    {
        ModelSource::check($request->user(), $model);

        return $this->requestApproval($request, ApprovalAction::ModelPublish, $model, ['version' => $model->version]);
    }

    public function test(Request $request, CustomModel $model): JsonResponse
    {
        ModelSource::check($request->user(), $model);
        $data = $request->validate(['device_id' => ['required', 'integer', 'exists:devices,id']]);

        return $this->requestApproval($request, ApprovalAction::ModelTest, $model, ['version' => $model->version, 'device_id' => (int) $data['device_id']]);
    }
}
