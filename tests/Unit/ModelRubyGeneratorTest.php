<?php

namespace Tests\Unit;

use App\Services\ModelRubyGenerator;
use PHPUnit\Framework\TestCase;

class ModelRubyGeneratorTest extends TestCase
{
    public function test_it_generates_a_model_without_interpolating_raw_ruby(): void
    {
        $ruby = (new ModelRubyGenerator)->generate('vendor_edge', [
            'prompt' => "[>#]'; system('touch /tmp/prompt-pwned'); '",
            'commands' => ["show running-config'; system('touch /tmp/pwned'); '"],
            'filters' => ["^secret/'; system('touch /tmp/filter-pwned'); '"],
            'enable' => true,
            'logout' => 'exit',
        ]);

        $this->assertStringContainsString('class VendorEdge < Oxidized::Model', $ruby);
        $this->assertStringContainsString("prompt Regexp.new('^.*[>#]\\'; system(\\'touch /tmp/prompt-pwned\\'); \\'", $ruby);
        $this->assertStringContainsString("\\'; system(\\'touch /tmp/pwned\\'); \\'", $ruby);
        $this->assertStringContainsString('if vars :enable', $ruby);
        $this->assertStringContainsString("pre_logout 'exit'", $ruby);
    }

    public function test_it_keeps_ascii_models_unchanged_and_makes_non_ascii_literals_binary(): void
    {
        $generator = new ModelRubyGenerator;
        $ascii = $generator->generate('vendor_ascii', ['prompt' => '[>#]', 'comment' => '! ', 'filters' => ['^ntp key .*$']]);

        $this->assertStringContainsString("prompt Regexp.new('^.*[>#]\\s?$')\n", $ascii);
        $this->assertStringContainsString("comment '! '\n", $ascii);
        $this->assertStringContainsString("cfg.gsub! Regexp.new('^ntp key .*$'), ''", $ascii);
        $this->assertStringNotContainsString('.b', $ascii);

        $binary = $generator->generate('vendor_accent', ['prompt' => 'equipé[>#]', 'comment' => '« ', 'filters' => ['^descrição .*$', '^plain$']]);

        $this->assertStringContainsString("prompt Regexp.new('^.*equipé[>#]\\s?$'.b)\n", $binary);
        $this->assertStringContainsString("comment '« '.b\n", $binary);
        $this->assertStringContainsString("cfg.gsub! Regexp.new('^descrição .*$'.b), ''", $binary);
        $this->assertStringContainsString("cfg.gsub! Regexp.new('^plain$'), ''", $binary);
    }
}
