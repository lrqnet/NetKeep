<?php

namespace Tests\Feature\NetKeep;

use App\Enums\CollectionRunStatus;
use App\Enums\CollectionTrigger;
use App\Enums\UserRole;
use App\Jobs\SendAlert;
use App\Models\AuditEvent;
use App\Models\ConfigurationReview;
use App\Models\ConfigurationWindow;
use App\Models\Device;
use App\Models\User;
use App\Services\BackupReconciler;
use App\Services\GitHistory;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Inertia\Testing\AssertableInertia;
use Mockery;
use Tests\TestCase;

class ConfigurationReviewTest extends TestCase
{
    use RefreshDatabase;

    public function test_only_administrators_and_owners_can_schedule_or_acknowledge_changes(): void
    {
        $device = $this->device();
        foreach ([UserRole::Viewer, UserRole::Operator] as $role) {
            $this->actingAs(User::factory()->create(['role' => $role]))
                ->post(route('configurations.windows.store', $device))->assertForbidden();
            $this->delete(route('configurations.windows.destroy', [$device, 1]))->assertForbidden();
            $this->post(route('configurations.acknowledge', $device))->assertForbidden();
        }
        $this->assertDatabaseCount('configuration_windows', 0);
        $this->assertDatabaseCount('configuration_reviews', 0);
    }

    public function test_window_boundaries_apply_only_to_new_changes_and_do_not_leak_sensitive_data(): void
    {
        $this->freezeTime();
        Queue::fake();
        $device = $this->device();
        $admin = User::factory()->create(['role' => UserRole::Administrator]);
        $this->actingAs($admin);
        $this->collectVersion($device, 'a');
        $this->collectVersion($device, 'b');
        $this->assertDatabaseCount('configuration_reviews', 0);
        $this->assertCount(1, Queue::pushed(SendAlert::class));
        $schedule = [
            'starts_at' => now()->addMinutes(5)->toIso8601String(),
            'ends_at' => now()->addMinutes(20)->toIso8601String(),
            'ticket' => 'CHG-2048',
        ];
        $this->post(route('configurations.windows.store', $device), $schedule)
            ->assertRedirect()->assertSessionHasNoErrors();
        $this->post(route('configurations.windows.store', $device), $schedule)
            ->assertSessionHasErrors(['starts_at']);
        $window = ConfigurationWindow::query()->sole();
        $this->assertDatabaseHas('audit_events', ['action' => 'configuration.window_scheduled', 'user_id' => $admin->id]);

        $this->travel(5)->minutes();
        $this->collectVersion($device, 'c');
        $this->assertDatabaseHas('configuration_reviews', [
            'device_id' => $device->id, 'git_commit' => str_repeat('c', 40),
            'configuration_window_id' => $window->id, 'outside_window' => false,
        ]);

        $this->travel(15)->minutes();
        $this->collectVersion($device, 'd');
        $this->collectVersion($device, 'd');
        $this->assertDatabaseHas('configuration_reviews', [
            'device_id' => $device->id, 'git_commit' => str_repeat('d', 40),
            'configuration_window_id' => null, 'outside_window' => true,
        ]);

        $other = Device::query()->create(['name' => 'Other', 'ip_address' => '192.0.2.6', 'oxidized_model' => 'ios']);
        $this->delete(route('configurations.windows.destroy', [$other, $window->id]))->assertNotFound();
        $this->delete(route('configurations.windows.destroy', [$device, $window->id]))->assertRedirect();
        $this->assertDatabaseHas('audit_events', ['action' => 'configuration.window_cancelled', 'user_id' => $admin->id]);
        $this->travel(1)->seconds();
        $this->collectVersion($device, 'e');
        $this->assertDatabaseCount('configuration_reviews', 2);

        $outside = Queue::pushed(SendAlert::class, fn (SendAlert $job): bool => $job->event === 'change_outside_window');
        $this->assertCount(1, $outside);
        $job = $outside->first();
        $this->assertSame('netkeep.alerts.change_outside_window', $job->messageKey);
        $this->assertTrue($job->afterCommit);
        $this->assertSame(['device_id', 'device', 'git_commit', 'occurred_at'], array_keys($job->context));
        $this->assertSame(str_repeat('d', 40), $job->context['git_commit']);
    }

    public function test_review_requires_a_real_adjacent_pair_and_is_audited_once_without_diff_content(): void
    {
        $device = $this->device();
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $this->actingAs($owner);
        $history = $this->mock(GitHistory::class);
        $history->shouldReceive('versions')->andReturn(array_map(fn (string $letter): array => [
            'hash' => str_repeat($letter, 40), 'author' => 'Example',
            'subject' => 'revision', 'date' => now()->toIso8601String(),
        ], ['c', 'b', 'a']));
        $history->shouldReceive('content')->andReturn('configuration');
        $history->shouldReceive('diff')->andReturn('+fictional-private-value');
        $url = route('configurations.acknowledge', $device);
        $change = ['from' => str_repeat('b', 40), 'to' => str_repeat('c', 40), 'ticket' => 'CHG-2049'];
        $this->post($url, ['from' => str_repeat('a', 40)] + $change)->assertSessionHasErrors(['to']);
        $this->post($url, ['to' => str_repeat('e', 40)] + $change)->assertSessionHasErrors(['to']);
        $this->post($url, ['ticket' => ''] + $change)->assertSessionHasErrors(['ticket']);
        $this->post($url, $change)->assertRedirect()->assertSessionHasNoErrors();
        $this->post($url, ['ticket' => 'CHG-0050'] + $change)->assertRedirect();
        $review = ConfigurationReview::query()->sole();
        $this->assertSame('CHG-2049', $review->ticket);
        $this->assertSame($owner->id, $review->acknowledged_by);
        $this->assertNotNull($review->acknowledged_at);
        $audit = AuditEvent::query()->where('action', 'configuration.change_acknowledged')->sole();
        $this->assertSame($owner->id, $audit->user_id);
        $this->assertStringNotContainsString('fictional-private-value', $audit->toJson());
        $this->get(route('configurations.show', $device))->assertInertia(fn (AssertableInertia $page) => $page
            ->where('changes.canManage', true)
            ->where('changes.reviews.'.$change['to'].'.ticket', 'CHG-2049')
            ->where('changes.reviews.'.$change['to'].'.reviewer', $owner->name));
    }

    private function device(): Device
    {
        return Device::query()->create([
            'name' => 'Router', 'ip_address' => '192.0.2.5',
            'oxidized_model' => 'ios', 'enabled' => true,
        ]);
    }

    private function collectVersion(Device $device, string $letter): void
    {
        $run = $device->collectionRuns()->create([
            'trigger' => CollectionTrigger::Scheduled, 'status' => CollectionRunStatus::Running,
            'scheduled_for' => now()->subSeconds(10), 'started_at' => now()->subSeconds(5),
        ]);
        $history = Mockery::mock(GitHistory::class);
        $history->shouldReceive('versions')->once()->andReturn([[
            'hash' => str_repeat($letter, 40), 'date' => now()->toIso8601String(),
            'subject' => 'fictional-private-value', 'author' => 'Example',
        ]]);
        app(BackupReconciler::class)->reconcileRun($run, $history, now());
    }
}
