<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Admin;
use App\Enums\ApprovalAction;
use App\Http\Controllers\Api\V1\Concerns\RequestsApproval;
use App\Http\Controllers\Controller;
use App\Http\Resources\V1;
use App\Models;
use App\Support\Api\ETag;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\AnonymousResourceCollection;

class DataProtectionController extends Controller
{
    use RequestsApproval;

    public function index(Request $request): AnonymousResourceCollection
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;

        return V1\BackupDestinationResource::collection(Models\BackupDestination::query()
            ->where('is_system', false)
            ->with(['latestArchive', 'latestSuccessfulArchive'])
            ->orderBy('id')
            ->cursorPaginate((int) $limit)
            ->withQueryString());
    }

    public function show(Models\BackupDestination $destination): JsonResponse
    {
        abort_if($destination->is_system, 404);
        $destination->load(['latestArchive', 'latestSuccessfulArchive']);

        return (new V1\BackupDestinationResource($destination))->response()->header('ETag', ETag::for($destination));
    }

    public function store(Request $request, Admin\CreateDestination $action): JsonResponse
    {
        return $this->requestApproval($request, ApprovalAction::DataProtectionDestinationSave, null, ['input' => $action->validate($request)]);
    }

    public function update(Request $request, Models\BackupDestination $destination, Admin\UpdateDestination $action): JsonResponse
    {
        abort_if($destination->is_system, 404);
        ETag::assertCurrent($request, $destination);

        return $this->requestApproval($request, ApprovalAction::DataProtectionDestinationSave, $destination, Admin\ApprovalInput::snapshot($destination, $action->validate($request, $destination)));
    }

    public function backup(Request $request, Models\BackupDestination $destination, Admin\QueueBackup $action): JsonResponse
    {
        abort_if($destination->is_system, 404);
        $action->validate($destination);

        return $this->requestApproval($request, ApprovalAction::DataProtectionBackupRun, $destination, Admin\ApprovalInput::snapshot($destination));
    }

    public function mirror(Request $request, Models\BackupDestination $destination, Admin\MirrorGit $action): JsonResponse
    {
        abort_if($destination->is_system, 404);
        $action->validate($destination);

        return $this->requestApproval($request, ApprovalAction::DataProtectionMirrorRun, $destination, Admin\ApprovalInput::snapshot($destination));
    }
}
