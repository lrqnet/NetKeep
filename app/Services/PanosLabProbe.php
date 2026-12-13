<?php

namespace App\Services;

use App\Enums\DeviceApprovalStatus;
use App\Models\Device;
use DOMDocument;
use DOMElement;
use DOMXPath;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use SensitiveParameter;

class PanosLabProbe
{
    private const MAX_BYTES = 4 * 1024 * 1024;

    public function __construct(
        private readonly DeviceApprovalService $approval,
        private readonly NetworkTargetGuard $targets,
    ) {}

    public function available(Request $request, Device $device): bool
    {
        return config('netkeep.panos_lab.enabled') === true
            && app()->environment(['lab', 'local', 'testing'])
            && ! config('app.debug')
            && $request->isSecure()
            && $request->user()?->role->canManageSystem()
            && $device->enabled
            && ! $device->trashed()
            && $device->transport === 'ssh'
            && $device->oxidized_model === 'panos'
            && $device->custom_model_id === null
            && blank($device->hostname)
            && filter_var($device->ip_address, FILTER_VALIDATE_IP) !== false
            && in_array($device->ip_address, config('netkeep.panos_lab.ips', []), true)
            && $device->approved_resolved_addresses === [$device->ip_address]
            && $device->approval_status === DeviceApprovalStatus::Approved
            && $this->approval->isCurrent($device);
    }

    /** @return array{bytes:int,sha256:string} */
    public function run(Request $request, Device $device, #[SensitiveParameter] string $key): array
    {
        $device->refresh();
        if (! $this->available($request, $device) || $request->json('confirm_address') !== $device->ip_address) {
            throw new RuntimeException('panos_probe_not_authorized');
        }
        $this->targets->assertApprovedResolution($device->ip_address, $device->approved_resolved_addresses ?? []);
        $address = str_contains($device->ip_address, ':') ? '['.$device->ip_address.']' : $device->ip_address;
        $buffer = fopen('php://memory', 'w+b');
        if (! $buffer) {
            throw new RuntimeException('panos_probe_buffer_failed');
        }

        try {
            $response = Http::asForm()->withHeaders([
                'X-PAN-KEY' => $key,
                'Accept' => 'application/xml',
                'Accept-Encoding' => 'identity',
            ])->withOptions([
                'verify' => true,
                'allow_redirects' => false,
                'proxy' => '',
                'decode_content' => false,
                'sink' => $buffer,
                'progress' => static function (float $total, float $received): void {
                    if ($total > self::MAX_BYTES || $received > self::MAX_BYTES) {
                        throw new RuntimeException('panos_probe_oversized');
                    }
                },
            ])->connectTimeout(5)->timeout(20)->post('https://'.$address.'/api/', [
                'type' => 'config', 'action' => 'show', 'xpath' => '/config',
            ]);
            if (! $response->ok() || ! rewind($buffer)) {
                throw new RuntimeException('panos_probe_failed');
            }
            $xml = stream_get_contents($buffer, self::MAX_BYTES + 1);
        } finally {
            if (is_resource($buffer)) {
                fclose($buffer);
            }
        }

        if (! is_string($xml) || $xml === '' || strlen($xml) > self::MAX_BYTES
            || str_contains($xml, "\0") || stripos($xml, '<!DOCTYPE') !== false) {
            throw new RuntimeException('panos_probe_invalid');
        }

        $document = new DOMDocument;
        $flags = LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING;
        if (! $document->loadXML($xml, $flags) || $document->doctype !== null) {
            throw new RuntimeException('panos_probe_invalid');
        }
        $matches = (new DOMXPath($document))->query('/response[@status="success"]/result/config[*]');
        $config = $matches && $matches->length === 1 ? $matches->item(0) : null;
        $serialized = $config instanceof DOMElement ? $document->saveXML($config) : false;
        if (! $serialized) {
            throw new RuntimeException('panos_probe_invalid');
        }

        return ['bytes' => strlen($serialized), 'sha256' => hash('sha256', $serialized)];
    }
}
