<?php

namespace App\Actions\Admin;

use App\Models\BackupDestination;
use App\Services\AuditLogger;
use App\Services\OutboundUrlGuard;
use App\Services\SafeHttpClient;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class CreateDestination
{
    public function __construct(private readonly AuditLogger $audit, private readonly OutboundUrlGuard $urls, private readonly SafeHttpClient $http) {}

    public function handle(Request $request): BackupDestination
    {
        $data = $this->validate($request);
        if ($data['type'] === 's3' && filled($data['config']['endpoint'] ?? null)) {
            $this->urls->assertAllowed((string) $data['config']['endpoint']);
        }
        if ($data['type'] === 'git') {
            $this->ensurePrivateGitDestination(
                (string) ($data['config']['url'] ?? ''),
                (string) ($data['config']['token'] ?? ''),
                $this->http,
            );
        }
        unset($data['config']['confirm_private']);
        $destination = BackupDestination::query()->create($data);
        $this->audit->record('backup.destination_created', $destination, ['type' => $destination->type]);

        return $destination;
    }

    /** @return array<string, mixed> */
    public function validate(Request $request): array
    {
        $data = $request->validate([
            'type' => ['required', Rule::in(['git', 's3', 'local'])],
            'name' => ['required', 'string', 'max:120'],
            'enabled' => ['boolean'],
            'config' => ['required', 'array'],
            'config.encryption_mode' => ['required_if:type,s3,local', 'nullable', Rule::in(['password', 'keyfile'])],
            'config.password' => ['required_if:config.encryption_mode,password', 'nullable', 'string', 'min:16', 'max:10000'],
            'config.recipient' => ['required_if:config.encryption_mode,keyfile', 'nullable', 'regex:/^age1[0-9a-z]{58}$/'],
            'config.endpoint' => ['nullable', 'url:http,https', 'max:1000'],
            'config.bucket' => ['required_if:type,s3', 'nullable', 'string', 'max:255'],
            'config.region' => ['nullable', 'string', 'max:100'],
            'config.key' => ['required_if:type,s3', 'nullable', 'string', 'max:1000'],
            'config.secret' => ['required_if:type,s3', 'nullable', 'string', 'max:10000'],
            'config.url' => ['required_if:type,git', 'nullable', 'string', 'max:1000'],
            'config.auth_type' => ['required_if:type,git', 'nullable', Rule::in(['token', 'ssh'])],
            'config.token' => ['required_if:config.auth_type,token', 'nullable', 'string', 'max:10000'],
            'config.private_key' => ['required_if:config.auth_type,ssh', 'nullable', 'string', 'max:50000'],
            'config.confirm_private' => ['exclude_unless:type,git', 'required', 'accepted'],
        ]);

        $allowedConfigKeys = match ($data['type']) {
            's3' => ['endpoint', 'bucket', 'region', 'key', 'secret', 'encryption_mode', 'password', 'recipient'],
            'local' => ['encryption_mode', 'password', 'recipient'],
            'git' => ['url', 'auth_type', 'token', 'private_key', 'confirm_private'],
            default => throw new \LogicException('Unsupported data protection destination type.'),
        };
        $data['config'] = array_intersect_key($data['config'], array_flip($allowedConfigKeys));

        return $data;
    }

    private function ensurePrivateGitDestination(string $url, string $token, SafeHttpClient $http): void
    {
        if (! preg_match('~github\.com[/:]([^/]+)/([^/.]+)(?:\.git)?$~i', $url, $matches)) {
            return;
        }

        $response = $http->pending('https://api.github.com', 1048576)
            ->acceptJson()
            ->withToken($token)
            ->get("https://api.github.com/repos/{$matches[1]}/{$matches[2]}");
        $http->assertResponseSize($response, 1048576);
        if ($response->successful() && $response->json('private') === false) {
            abort(422, __('netkeep.data_protection.public_git'));
        }
    }
}
