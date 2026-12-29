<?php

namespace App\Actions\Inventory;

use App\Models\CredentialProfile;
use App\Services\AuditLogger;
use App\Services\OxidizedClient;
use App\Services\OxidizedCredentialMaterializer;

final class DeleteCredential
{
    public function __construct(
        private readonly AuditLogger $audit,
        private readonly OxidizedCredentialMaterializer $materializer,
        private readonly OxidizedClient $oxidized,
    ) {}

    public function handle(CredentialProfile $credential): void
    {
        abort_if($credential->devices()->exists(), 422, __('netkeep.credentials.in_use'));
        $this->audit->record('credential.deleted', $credential, ['name' => $credential->name]);
        $this->materializer->delete($credential);
        $credential->delete();
        $this->oxidized->reload();
    }
}
