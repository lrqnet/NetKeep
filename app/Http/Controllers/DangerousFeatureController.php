<?php

namespace App\Http\Controllers;

use App\Enums\DangerousFeature;
use App\Services\AuditLogger;
use App\Services\DangerousFeatureService;
use App\Support\RecentPassword;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class DangerousFeatureController extends Controller
{
    public function update(
        Request $request,
        DangerousFeature $feature,
        DangerousFeatureService $dangerous,
        AuditLogger $audit,
    ): RedirectResponse {
        abort_unless($request->user()->role->canManageOwnership(), 403);
        $data = $request->validate([
            'enabled' => ['required', 'boolean'],
            'source_cidrs' => [Rule::excludeIf($feature !== DangerousFeature::HttpIpApi || ! $request->boolean('enabled')), 'required', 'array', 'list', 'min:1', 'max:16'],
            'source_cidrs.*' => ['bail', 'required', 'string', 'distinct', function (string $attribute, mixed $value, \Closure $fail): void {
                [$ip, $prefix] = array_pad(explode('/', (string) $value, 2), 2, '');
                if (! filter_var($ip, FILTER_VALIDATE_IP) || ! preg_match('/^(0|[1-9][0-9]{0,2})$/D', $prefix)
                    || (int) $prefix > (str_contains($ip, ':') ? 128 : 32)) {
                    $fail(__('netkeep.system.invalid_cidr'));
                }
            }],
            'confirmation' => [
                Rule::requiredIf($request->boolean('enabled')),
                'nullable',
                Rule::in(["ENABLE {$feature->value}"]),
            ],
        ]);
        if ($data['enabled']) {
            RecentPassword::require($request);
        }

        $organization = $dangerous->set($feature, (bool) $data['enabled'], $request->user(), $data['source_cidrs'] ?? []);
        $audit->record('security.dangerous_feature_changed', $organization, [
            'feature' => $feature->value,
            'enabled' => (bool) $data['enabled'],
        ]);

        return back()->with(
            $data['enabled'] ? 'warning' : 'success',
            $data['enabled']
                ? __('netkeep.security.dangerous_feature_enabled')
                : __('netkeep.security.dangerous_feature_disabled'),
        );
    }
}
