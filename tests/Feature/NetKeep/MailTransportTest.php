<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Jobs\SendAlert;
use App\Jobs\SendChannelAlert;
use App\Models\NotificationChannel;
use App\Models\User;
use App\Services\MailDelivery;
use App\Services\NotificationSender;
use App\Services\OutboundUrlGuard;
use App\Services\ProviderMail;
use Illuminate\Contracts\Bus\Dispatcher;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Client\Factory;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Notification;
use Tests\TestCase;

class MailTransportTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Http::swap(new Factory);
        Http::preventStrayRequests();
        $this->mock(OutboundUrlGuard::class)->shouldReceive('resolveUrl')
            ->andReturnUsing(static fn (string $url): array => [
                'host' => parse_url($url, PHP_URL_HOST), 'scheme' => 'https',
                'addresses' => ['192.0.2.10'], 'port' => 443,
            ]);
    }

    public function test_url_and_provider_settings_cannot_redirect_recovery_to_a_non_delivery_transport(): void
    {
        $guard = app(MailDelivery::class);
        config(['mail.default' => 'smtp']);
        foreach (['log://example.test', 'smtp://example.test?driver=log', 'smtp://example.test?transport=array', 'smtp://example.test?verify_peer=false', ':::'] as $url) {
            config(['mail.mailers.smtp.url' => $url]);
            $this->assertFalse($guard->available());
        }
        config(['mail.mailers.smtp.url' => 'smtp://example.test:587']);
        $this->assertTrue($guard->available());
        config(['mail.driver' => 'log']);
        $this->assertFalse($guard->available());
        config(['mail.driver' => null, 'mail.default' => 'resend', 'services.resend.key' => null]);
        $this->assertFalse($guard->available());
    }

    public function test_public_reset_uses_the_same_response_for_unavailable_unknown_and_rejected_addresses(): void
    {
        $user = User::factory()->create();
        Http::fake(['*' => Http::response('private provider detail', 401)]);
        config(['mail.default' => 'log']);
        $this->post(route('password.email'), ['email' => $user->email])
            ->assertSessionHas('status', __('netkeep.users.reset_requested'));
        config(['mail.default' => 'resend', 'services.resend.key' => 'fictional-key']);
        foreach (['missing@example.test', $user->email] as $address) {
            $this->postJson(route('password.email'), ['email' => $address])->assertOk()
                ->assertExactJson(['message' => __('netkeep.users.reset_requested')]);
        }
        Http::assertSentCount(1);
    }

    public function test_account_recovery_is_rendered_by_each_provider_and_secrets_never_reach_an_audit_record(): void
    {
        Http::fake([
            ProviderMail::ENDPOINTS['resend'] => Http::response(['id' => 'fixture']),
            ProviderMail::ENDPOINTS['sendgrid'] => Http::response('', 202),
            ProviderMail::ENDPOINTS['mandrill'] => Http::response([['status' => 'queued', '_id' => 'fixture']]),
        ]);
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()]);
        foreach (ProviderMail::ENDPOINTS as $provider => $url) {
            config(['mail.default' => $provider, "services.{$provider}.key" => 'fixture-api-key']);
            $user = User::factory()->create(['role' => UserRole::Viewer, 'last_login_at' => null]);
            $this->post("/users/{$user->id}/resend-invitation")
                ->assertSessionHas('success', __('netkeep.users.invite_sent'));
            Http::assertSent(static function (Request $request) use ($provider, $url, $user): bool {
                if ($request->url() !== $url) {
                    return false;
                }

                $authenticated = $provider === 'mandrill'
                    ? $request['key'] === 'fixture-api-key'
                    : $request->hasHeader('Authorization', 'Bearer fixture-api-key');

                return $authenticated
                    && str_contains($request->body(), $user->email) && str_contains($request->body(), 'reset-password');
            });
        }
        Http::assertSentCount(3);
        $this->assertStringNotContainsString('fixture-api-key', (string) DB::table('audit_events')->get()->toJson());
    }

    public function test_reinvitation_is_denied_after_first_login_or_deactivation_and_for_owners(): void
    {
        Notification::fake();
        config(['mail.default' => 'smtp']);
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()]);
        $this->post("/users/{$owner->id}/resend-invitation")->assertForbidden();
        foreach ([['last_login_at' => now()], ['is_active' => false]] as $attributes) {
            $user = User::factory()->create($attributes + ['role' => UserRole::Viewer]);
            $this->post("/users/{$user->id}/resend-invitation")->assertStatus(422);
        }
        Notification::assertNothingSent();
    }

    public function test_provider_failures_use_safe_reason_codes(): void
    {
        Http::fakeSequence()->push('secret', 401)->push('secret', 403)->push('secret', 429)
            ->push('secret', 500)->push([['status' => 'rejected', '_id' => 'secret']])->push('secret', 302)
            ->push(str_repeat('x', 65537))->pushFailedConnection();
        $client = app(ProviderMail::class);
        foreach (['authentication', 'authentication', 'rate_limited', 'unavailable', 'rejected', 'rejected', 'unavailable', 'unavailable'] as $reason) {
            try {
                $client->send('mandrill', 'secret', 'from@example.test', 'to@example.test', 'subject', 'message');
                $this->fail('Provider response must not be accepted.');
            } catch (\RuntimeException $error) {
                $this->assertSame('mail_'.$reason, $error->getMessage());
                $this->assertNull($error->getPrevious());
            }
        }
    }

    public function test_rotating_a_key_retains_the_destination_and_requires_recent_confirmation(): void
    {
        $this->actingAs(User::factory()->create(['role' => UserRole::Owner]));
        $config = ['api_key' => 'old-fixture', 'from' => 'from@example.test', 'to' => 'to@example.test'];
        $this->post('/notifications/channels', [
            'type' => 'resend', 'name' => 'Mail', 'events' => ['failure'], 'config' => $config,
        ])->assertSessionHasNoErrors();
        $channel = NotificationChannel::query()->sole();
        $url = "/notifications/channels/{$channel->id}";
        $changes = ['events' => ['ssh_host_key_changed', 'change_outside_window'], 'replacement' => 'new-fixture'];
        $this->patchJson($url, $changes)->assertStatus(423);
        $this->patch($url, $changes)->assertRedirect(route('password.confirm'))
            ->assertSessionHas('url.intended', route('notifications.index'));
        $this->assertSame('old-fixture', $channel->refresh()->config['api_key']);
        $this->withSession(['auth.password_confirmed_at' => time()])->patch($url, $changes)->assertSessionHasNoErrors();
        $this->assertSame(array_replace($config, ['api_key' => 'new-fixture']), $channel->refresh()->config);
        $this->assertSame($changes['events'], $channel->events);
        $this->assertStringNotContainsString('new-fixture', (string) DB::table('notification_channels')->value('config'));
        $this->assertStringNotContainsString('new-fixture', DB::table('audit_events')->get()->toJson());
        $this->get('/notifications')->assertDontSee('new-fixture');
    }

    public function test_redelivery_after_partial_publication_only_requeues_the_missing_channel(): void
    {
        foreach (['One', 'Two'] as $name) {
            NotificationChannel::query()->create([
                'type' => 'resend', 'enabled' => true, 'name' => $name, 'events' => ['failure'],
                'config' => ['api_key' => 'fixture', 'from' => 'from@example.test', 'to' => 'to@example.test'],
            ]);
        }
        $jobs = [];
        $count = 0;
        $dispatcher = $this->mock(Dispatcher::class);
        Bus::swap($dispatcher);
        $dispatcher->shouldReceive('dispatch')->times(3)->andReturnUsing(
            static function (SendChannelAlert $job) use (&$jobs, &$count): void {
                if (++$count === 2) {
                    throw new \RuntimeException('queue_unavailable');
                }
                $jobs[] = $job;
            },
        );
        $alert = new SendAlert('failure', 'netkeep.alerts.device_failed', ['device' => 'fixture']);
        try {
            $alert->handle();
            $this->fail('The parent should retry.');
        } catch (\RuntimeException $error) {
            $this->assertSame('notification_dispatch_failed', $error->getMessage());
        }
        $alert->handle();
        $this->assertCount(2, $jobs);
        $this->assertNotSame($jobs[0]->channelId, $jobs[1]->channelId);
        Http::fake(['*' => Http::response(['id' => 'accepted'])]);
        foreach ($jobs as $job) {
            $job->handle(app(NotificationSender::class));
            $job->handle(app(NotificationSender::class));
        }
        Http::assertSentCount(2);
        Http::assertSent(static fn (Request $request): bool => $request->hasHeader('Idempotency-Key'));
        $this->assertSame(2, DB::table('notification_deliveries')->where('status', 'accepted')->where('attempts', 1)->count());
    }
}
