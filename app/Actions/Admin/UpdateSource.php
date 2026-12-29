<?php

namespace App\Actions\Admin;

use App\Models\InventorySource;
use App\Services\AuditLogger;
use App\Services\OutboundUrlGuard;
use Illuminate\Http\Request;

class UpdateSource
{
    public function __construct(private readonly AuditLogger $audit, private readonly OutboundUrlGuard $urls) {}

    public function handle(Request $request, InventorySource $source): void
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'base_url' => ['required', 'url:http,https', 'max:1000', function (string $attribute, mixed $value, \Closure $fail): void {
                if (parse_url((string) $value, PHP_URL_USER) || parse_url((string) $value, PHP_URL_PASS)) {
                    $fail(__('netkeep.integrations.url_credentials'));
                }
            }],
            'token' => ['nullable', 'string', 'max:10000'],
            'sync_interval' => ['required', 'integer', 'between:300,86400'],
            'enabled' => ['required', 'boolean'],
            'filter_site' => ['nullable', 'string', 'max:255'],
            'filter_tag' => ['nullable', 'string', 'max:255'],
            'link_duplicates' => ['nullable', 'boolean'],
        ]);
        $this->urls->assertAllowed($data['base_url']);
        if (blank($data['token'] ?? null)) {
            unset($data['token']);
        }
        $settings = $source->settings ?? [];
        foreach (['filter_site', 'filter_tag'] as $key) {
            if (array_key_exists($key, $data)) {
                $settings[$key] = trim($data[$key] ?? '');
            }
            unset($data[$key]);
        }
        if (array_key_exists('link_duplicates', $data)) {
            $settings['link_duplicates'] = (bool) $data['link_duplicates'];
        }
        unset($data['link_duplicates']);
        $data['settings'] = $settings;
        $source->update($data);
        $this->audit->record('integration.inventory_updated', $source, ['type' => $source->type, 'base_url' => $source->base_url]);
    }
}
