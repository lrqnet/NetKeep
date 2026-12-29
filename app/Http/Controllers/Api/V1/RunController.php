<?php

namespace App\Http\Controllers\Api\V1;

use App\Actions\Devices\DeviceApprovalSnapshot;
use App\Actions\Inventory\DownloadTrace;
use App\Actions\Inventory\ReadRunEvents;
use App\Enums\ApprovalAction;
use App\Http\Controllers\Api\V1\Concerns\RequestsApproval;
use App\Http\Controllers\Controller;
use App\Models\ApiApprovalRequest;
use App\Models\CollectionRun;
use App\Models\Device;
use App\Services\CollectionRunSerializer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

class RunController extends Controller
{
    use RequestsApproval;

    public function show(Request $request, CollectionRun $run, CollectionRunSerializer $serializer): JsonResponse
    {
        return response()->json(['data' => $serializer->run($run->loadMissing(['requester:id,name', 'parent:id,uuid', 'artifacts']), $request->user())]);
    }

    public function events(Request $request, CollectionRun $run, CollectionRunSerializer $serializer, ReadRunEvents $reader): JsonResponse
    {
        $limit = $request->validate(['limit' => ['nullable', 'integer', 'between:1,100']])['limit'] ?? 25;
        $page = $reader->query($run)->cursorPaginate((int) $limit)->withQueryString();

        return response()->json(['data' => array_map(fn ($event) => $serializer->event($event, $request->user()), $page->items()), 'meta' => ['per_page' => $page->perPage(), 'next_cursor' => $page->nextCursor()?->encode(), 'prev_cursor' => $page->previousCursor()?->encode()]]);
    }

    public function diagnostics(Request $request, Device $device): JsonResponse
    {
        return $this->requestApproval($request, ApprovalAction::DeviceDiagnostics, $device, DeviceApprovalSnapshot::capture($device));
    }

    public function export(Request $request, CollectionRun $run): JsonResponse
    {
        $artifact = $run->artifacts()->where('type', 'raw_trace')->whereNull('purged_at')->where('expires_at', '>', now())->firstOrFail();

        return $this->requestApproval($request, ApprovalAction::CollectionRunTraceExport, $run, ['artifact_uuid' => $artifact->uuid]);
    }

    public function download(Request $request, CollectionRun $run, ApiApprovalRequest $approval, DownloadTrace $action): HttpResponse
    {
        abort_unless($request->hasValidRelativeSignature(), 403);

        return $action->consume($run, $approval, $request->user());
    }
}
