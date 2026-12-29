<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Inventory\CreateCredential;
use App\Actions\Inventory\DeleteCredential;
use App\Actions\Inventory\UpdateCredential;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1\CredentialResource;
use App\Models\CredentialProfile;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;
use Illuminate\Http\Response;

class CredentialController extends Controller
{
    public function index(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return CredentialResource::collection(CredentialProfile::query()->orderBy('id')->cursorPaginate((int) $limit)->withQueryString());
    }

    public function show(CredentialProfile $credential): JsonResponse
    {
        return (new CredentialResource($credential))->response()->header('ETag', ETag::for($credential));
    }

    public function store(Request $request, CreateCredential $action): JsonResponse
    {
        $credential = $action->handle($request)->refresh();

        return $this->show($credential)->setStatusCode(201)->header('Location', route('api.credentials.show', $credential));
    }

    public function update(Request $request, CredentialProfile $credential, UpdateCredential $action): JsonResponse
    {
        ETag::assertCurrent($request, $credential);
        $request->mergeIfMissing($credential->only(['name', 'username', 'notes']));

        return $this->show($action->handle($request, $credential)->refresh());
    }

    public function destroy(Request $request, CredentialProfile $credential, DeleteCredential $action): Response
    {
        ETag::assertCurrent($request, $credential);
        $action->handle($credential);

        return response()->noContent();
    }
}
