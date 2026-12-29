<?php

namespace Tests\Unit;

use App\Enums\ApprovalAction;
use PHPUnit\Framework\TestCase;

class ApprovalActionLabelsTest extends TestCase
{
    public function test_every_approval_action_has_a_panel_label(): void
    {
        $root = dirname(__DIR__, 2);
        $page = (string) file_get_contents($root.'/resources/js/pages/approvals/index.tsx');
        $catalog = (string) file_get_contents($root.'/resources/js/i18n/catalogs/api.ts');

        foreach (ApprovalAction::cases() as $action) {
            $key = 'api.action.'.str_replace('.', '_', $action->value);
            $this->assertMatchesRegularExpression('/'.preg_quote("'{$action->value}':", '/').'\\s*'.preg_quote("'{$key}'", '/').'/', $page, $action->value);
            $this->assertStringContainsString("'{$key}': {", $catalog, $key);
        }
    }
}
