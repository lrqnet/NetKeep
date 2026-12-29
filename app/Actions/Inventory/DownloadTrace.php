<?php

namespace App\Actions\Inventory;

use App\Enums\ApprovalAction;
use App\Enums\ApprovalStatus;
use App\Models\ApiApprovalRequest;
use App\Models\ApiToken;
use App\Models\CollectionRun;
use App\Models\User;
use App\Services\AuditLogger;
use App\Services\CollectionTraceCrypto;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpFoundation\Response as HttpResponse;

final class DownloadTrace
{
    public function __construct(private readonly CollectionTraceCrypto $crypto, private readonly AuditLogger $audit) {}

    public function handle(CollectionRun $run, ?string $artifactUuid = null): HttpResponse
    {
        $artifact = $run->artifacts()->where('type', 'raw_trace')->when($artifactUuid, fn ($q) => $q->where('uuid', $artifactUuid)->whereNull('purged_at')->where('expires_at', '>', now()))->firstOrFail();
        $trace = $this->crypto->decrypt($artifact);
        $this->audit->record('collection.trace_downloaded', $run, [
            'collection_run_uuid' => $run->uuid,
            'artifact_uuid' => $artifact->uuid,
        ]);

        return response($trace, 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="netkeep-diagnostic-'.$run->uuid.'.txt"',
            'Cache-Control' => 'no-store, private',
            'Pragma' => 'no-cache',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function consume(CollectionRun $run, ApiApprovalRequest $approval, User $requester): HttpResponse
    {
        $token = $requester->currentAccessToken();
        abort_unless(
            $token instanceof ApiToken
            && $approval->api_token_id === $token->getKey()
            && $approval->requested_by_id === $requester->id
            && $approval->action === ApprovalAction::CollectionRunTraceExport
            && $approval->subject_id === $run->id
            && $approval->subject_type === $run->getMorphClass(),
            403,
        );

        return DB::transaction(function () use ($approval, $run): HttpResponse {
            $locked = ApiApprovalRequest::query()->lockForUpdate()->findOrFail($approval->id);
            abort_unless($locked->status === ApprovalStatus::Executed && isset($locked->result['download_url']), 410);
            $locked->update(['result' => ['downloaded_at' => now()->toIso8601String()]]);

            return $this->handle($run, $locked->payload['artifact_uuid']);
        });
    }
}
