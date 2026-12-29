<?php

namespace App\Actions\Inventory;

use App\Models\CredentialProfile;
use App\Services\AuditLogger;
use App\Services\DeviceApprovalService;
use App\Services\KnownHostsWriter;
use App\Services\OxidizedClient;
use App\Services\OxidizedCredentialMaterializer;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class UpdateCredential
{
    public function __construct(
        private readonly AuditLogger $audit,
        private readonly DeviceApprovalService $approval,
        private readonly KnownHostsWriter $knownHosts,
        private readonly OxidizedCredentialMaterializer $materializer,
        private readonly OxidizedClient $oxidized,
    ) {}

    public function handle(Request $request, CredentialProfile $credential): CredentialProfile
    {
        $data = CredentialRules::validated($request, $credential);
        foreach (['password', 'enable_secret', 'private_key', 'private_key_passphrase'] as $secret) {
            if (($data[$secret] ?? '') === '') {
                unset($data[$secret]);
            }
        }
        $sensitiveFields = [
            'username',
            'password',
            'enable_secret',
            'private_key',
            'private_key_passphrase',
        ];
        $sensitiveChanged = collect($sensitiveFields)->contains(
            fn (string $field): bool => array_key_exists($field, $data)
                && $credential->getAttribute($field) !== $data[$field],
        );
        $invalidatedDevices = 0;

        DB::transaction(function () use (
            $credential,
            $data,
            $sensitiveChanged,
            &$invalidatedDevices,
        ): void {
            $credential->update($data);
            if (! $sensitiveChanged) {
                return;
            }

            $devices = $credential->devices()->lockForUpdate()->get();
            foreach ($devices as $device) {
                $this->approval->invalidate($device);
                $invalidatedDevices++;
            }
        });

        if ($invalidatedDevices > 0) {
            $this->knownHosts->write();
        }
        $this->materializer->sync($credential->refresh());
        $this->oxidized->reload();
        $this->audit->record('credential.updated', $credential, [
            'fields' => array_keys($data),
            'invalidated_devices' => $invalidatedDevices,
        ]);

        return $credential;
    }
}
