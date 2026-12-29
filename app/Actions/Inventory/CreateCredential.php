<?php

namespace App\Actions\Inventory;

use App\Models\CredentialProfile;
use App\Services\AuditLogger;
use App\Services\OxidizedClient;
use App\Services\OxidizedCredentialMaterializer;
use Illuminate\Http\Request;

final class CreateCredential
{
    public function __construct(
        private readonly AuditLogger $audit,
        private readonly OxidizedCredentialMaterializer $materializer,
        private readonly OxidizedClient $oxidized,
    ) {}

    public function handle(Request $request): CredentialProfile
    {
        $data = CredentialRules::validated($request);
        $profile = CredentialProfile::query()->create($data + ['created_by' => $request->user()->id]);
        $this->materializer->sync($profile);
        $this->oxidized->reload();
        $this->audit->record('credential.created', $profile, ['fields' => array_keys(array_filter($data))]);

        return $profile;
    }
}
