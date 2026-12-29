<?php

namespace App\Actions\Admin;

use App\Models\InventorySource;
use App\Services\AuditLogger;
use App\Services\OutboundUrlGuard;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class CreateSource
{
    public function __construct(private readonly AuditLogger $audit, private readonly OutboundUrlGuard $urls) {}

    public function handle(Request $request): InventorySource
    {
        $data = $request->validate([
            'type' => ['required', Rule::in(['librenms', 'netbox'])],
            'name' => ['required', 'string', 'max:120'],
            'base_url' => ['required', 'url:http,https', 'max:1000', function (string $attribute, mixed $value, \Closure $fail): void {
                if (parse_url((string) $value, PHP_URL_USER) || parse_url((string) $value, PHP_URL_PASS)) {
                    $fail(__('netkeep.integrations.url_credentials'));
                }
            }],
            'token' => ['required', 'string', 'max:10000'],
            'sync_interval' => ['required', 'integer', 'between:300,86400'],
            'enabled' => ['boolean'],
            'grace_period' => ['nullable', 'integer', 'between:300,2592000'],
            'filter_site' => ['nullable', 'string', 'max:255'],
            'filter_tag' => ['nullable', 'string', 'max:255'],
            'link_duplicates' => ['nullable', 'boolean'],
        ]);
        $this->urls->assertAllowed($data['base_url']);
        $data['settings'] = ['grace_period' => (int) ($data['grace_period'] ?? 86400), 'filter_site' => trim($data['filter_site'] ?? ''), 'filter_tag' => trim($data['filter_tag'] ?? ''), 'link_duplicates' => (bool) ($data['link_duplicates'] ?? false)];
        unset($data['grace_period'], $data['filter_site'], $data['filter_tag'], $data['link_duplicates']);
        $source = InventorySource::query()->create($data);
        $this->audit->record('integration.inventory_created', $source, ['type' => $source->type, 'base_url' => $source->base_url]);

        return $source;
    }
}
