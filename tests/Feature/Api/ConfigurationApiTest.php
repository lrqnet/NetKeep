<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Exceptions\GitRepositoryUnavailable;
use App\Models\AuditEvent;
use App\Models\Device;
use App\Services\GitHistory;

class ConfigurationApiTest extends ApiTestCase
{
    private function device(): Device
    {
        return Device::query()->create(['name' => 'core-01', 'ip_address' => '192.0.2.5', 'oxidized_model' => 'ios']);
    }

    private function fakeHistory(): void
    {
        $this->mock(GitHistory::class, function ($mock): void {
            $mock->shouldReceive('versions')->andReturn([
                ['hash' => str_repeat('b', 40), 'date' => '2026-12-28T10:00:00+00:00', 'author' => 'oxidized', 'subject' => 'update'],
                ['hash' => str_repeat('a', 40), 'date' => '2026-12-27T10:00:00+00:00', 'author' => 'oxidized', 'subject' => 'update'],
            ]);
            $mock->shouldReceive('content')->andReturn("hostname core-01\n");
            $mock->shouldReceive('diff')->andReturn("-hostname old\n+hostname core-01\n");
        });
    }

    public function test_viewers_read_versions_content_and_diffs(): void
    {
        $this->fakeHistory();
        $device = $this->device();
        [, $token] = $this->tokenFor(UserRole::Viewer, ['configurations:read']);

        $this->api('GET', "/devices/{$device->id}/configuration/versions", $token)
            ->assertOk()
            ->assertJsonPath('data.0.hash', str_repeat('b', 40))
            ->assertJsonPath('data.0.review', null);
        $this->api('GET', "/devices/{$device->id}/configuration", $token)
            ->assertOk()
            ->assertJsonPath('data.content', "hostname core-01\n");
        $this->api('GET', "/devices/{$device->id}/configuration/diff?from=".str_repeat('a', 40).'&to=HEAD', $token)
            ->assertOk()
            ->assertHeader('Content-Type', 'text/x-diff; charset=UTF-8');

        $this->assertSame('api', AuditEvent::query()->where('action', 'configuration.exported')->value('origin'));
    }

    public function test_revisions_are_validated(): void
    {
        $device = $this->device();
        [, $token] = $this->tokenFor(UserRole::Viewer, ['configurations:read']);

        $this->api('GET', "/devices/{$device->id}/configuration?revision=--output=x", $token)
            ->assertUnprocessable()
            ->assertJsonPath('code', 'validation_failed');
    }

    public function test_unavailable_history_answers_503(): void
    {
        $this->mock(GitHistory::class, fn ($mock) => $mock->shouldReceive('content')->andThrow(new GitRepositoryUnavailable));
        $device = $this->device();
        [, $token] = $this->tokenFor(UserRole::Viewer, ['configurations:read']);

        $this->api('GET', "/devices/{$device->id}/configuration", $token)
            ->assertStatus(503)
            ->assertJsonPath('code', 'history_unavailable');
    }

    public function test_administrators_schedule_and_cancel_windows_and_acknowledge_changes(): void
    {
        $this->fakeHistory();
        $device = $this->device();
        [, $operator] = $this->tokenFor(UserRole::Operator, ['configurations:review']);
        $this->api('POST', "/devices/{$device->id}/configuration/windows", $operator, [])
            ->assertForbidden()
            ->assertJsonPath('code', 'insufficient_role');

        [, $token] = $this->tokenFor(UserRole::Administrator, ['configurations:review', 'configurations:read']);
        $window = $this->api('POST', "/devices/{$device->id}/configuration/windows", $token, [
            'ticket' => 'CHG-2048',
            'starts_at' => now()->addHour()->toIso8601String(),
            'ends_at' => now()->addHours(2)->toIso8601String(),
        ])->assertCreated()->json('data.id');
        $this->api('GET', "/devices/{$device->id}/configuration/windows", $token)->assertJsonPath('data.0.ticket', 'CHG-2048');
        $this->api('DELETE', "/devices/{$device->id}/configuration/windows/{$window}", $token)->assertNoContent();

        $this->api('POST', "/devices/{$device->id}/configuration/acknowledgements", $token, [
            'from' => str_repeat('a', 40),
            'to' => str_repeat('b', 40),
            'ticket' => 'CHG-2049',
        ])->assertOk()->assertJsonPath('data.ticket', 'CHG-2049');
        $this->api('POST', "/devices/{$device->id}/configuration/acknowledgements", $token, [
            'from' => str_repeat('b', 40),
            'to' => str_repeat('a', 40),
        ])->assertUnprocessable();
    }
}
