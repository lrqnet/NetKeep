<?php

namespace Tests\Feature\Api;

use App\Enums\ApprovalStatus;
use App\Enums\UserRole;
use App\Jobs\RunFullBackup;
use App\Models\ApiApprovalRequest;
use App\Models\BackupDestination;
use App\Models\User;
use App\Services\ApprovalService;
use App\Services\GitMirrorService;
use Illuminate\Support\Facades\Queue;

class DataProtectionApiTest extends ApiTestCase
{
    public function test_access_controls(): void
    {
        [, $wrong] = $this->tokenFor(UserRole::Administrator, ['devices:read']);
        $this->api('GET', '/data-protection/destinations', $wrong)->assertForbidden();
        [, $low] = $this->tokenFor(UserRole::Operator, ['data-protection:read', 'data-protection:write']);
        $this->api('GET', '/data-protection/destinations', $low)->assertForbidden();
    }

    public function test_api_contract(): void
    {
        [$actor,$token] = $this->tokenFor(UserRole::Administrator, ['data-protection:read', 'data-protection:write']);
        $path = '/data-protection/destinations';
        $this->api('POST', $path, $token, ['type' => 'local', 'name' => 'Demo', 'enabled' => true, 'config' => ['encryption_mode' => 'password', 'password' => 'hidden-value-long-enough']])->assertAccepted()->assertJsonPath('data.action', 'data_protection.destination_save')->assertDontSee('hidden-value');
        $this->assertDatabaseMissing('backup_destinations', ['name' => 'Demo']);
        $this->approve($actor);
        $destination = BackupDestination::query()->where('name', 'Demo')->firstOrFail();
        $url = $path.'/'.$destination->id;
        $this->api('GET', $url, $token)->assertOk()->assertJsonPath('data.has_password', true)->assertDontSee('hidden-value');
        $this->api('PATCH', $url, $token, ['minimum_copies' => 3])->assertAccepted();
        $this->approve($actor);
        $this->assertSame(3, $destination->refresh()->minimum_copies);
        $this->api('POST', $url.'/backup', $token)->assertAccepted()->assertJsonPath('data.action', 'data_protection.backup_run');
        Queue::fake();
        $this->approve($actor);
        Queue::assertPushed(RunFullBackup::class);
        $this->api('POST', $url.'/backup', $token)->assertAccepted();
        $destination->update(['enabled' => false]);
        $this->approve($actor, ApprovalStatus::Failed);
        $git = BackupDestination::query()->create(['type' => 'git', 'name' => 'Git', 'enabled' => true, 'config' => ['token' => 'hidden-value']]);
        $this->mock(GitMirrorService::class, fn ($mock) => $mock->shouldReceive('mirror')->once());
        $this->api('POST', $path.'/'.$git->id.'/mirror', $token)->assertAccepted()->assertJsonPath('data.action', 'data_protection.mirror_run');
        $this->approve($actor);
        foreach (['/data-protection/restore', '/data-protection/google-drive/authorize', $url.'/restore'] as $route) {
            $this->assertContains($this->api('POST', $route, $token)->status(), [404, 405]);
        }
        $this->api('GET', $path.'?limit=1', $token)->assertOk()->assertJsonStructure(['data', 'meta' => ['next_cursor']])->assertDontSee('hidden-value');
        $this->api('GET', $path.'?limit=101', $token)->assertStatus(422)->assertHeader('Content-Type', 'application/problem+json');
        $this->api('GET', $url, $token)->assertOk()->assertHeader('ETag');
        $this->api('PATCH', $url, $token, [], ['If-Match' => '"old"'])->assertStatus(412);
    }

    private function approve(User $actor, ApprovalStatus $expected = ApprovalStatus::Executed): void
    {
        $approval = ApiApprovalRequest::query()->latest('id')->firstOrFail();
        $result = app(ApprovalService::class)->approve($approval, $actor);
        $this->assertSame($expected, $result->status, json_encode($result->result, JSON_THROW_ON_ERROR));
    }
}
