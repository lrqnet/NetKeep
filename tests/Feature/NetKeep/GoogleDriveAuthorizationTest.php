<?php

namespace Tests\Feature\NetKeep;

use App\Enums\UserRole;
use App\Models\BackupDestination;
use App\Models\User;
use App\Services\GoogleDriveClient;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class GoogleDriveAuthorizationTest extends TestCase
{
    use RefreshDatabase;

    public function test_owner_can_authorize_a_drive_destination_without_exposing_secrets(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $response = $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()])
            ->post('/data-protection/google-drive/authorize', [
                'name' => 'Drive fixture', 'client_id' => 'fixture-client', 'client_secret' => 'fixture-client-secret',
                'encryption_mode' => 'password', 'password' => 'fixture-recovery-password',
            ]);
        $response->assertRedirect();
        $url = (string) $response->headers->get('Location');
        $this->assertStringStartsWith('https://accounts.google.com/o/oauth2/v2/auth?', $url);
        parse_str((string) parse_url($url, PHP_URL_QUERY), $query);
        $this->assertSame('offline', $query['access_type']);
        $this->assertSame('S256', $query['code_challenge_method']);
        $this->assertStringNotContainsString('fixture-client-secret', $url);

        $drive = $this->mock(GoogleDriveClient::class);
        $drive->shouldReceive('exchange')->once()->withArgs(fn ($id, $secret, $code, $redirect, $verifier) => $id === 'fixture-client' && $secret === 'fixture-client-secret' && $code === 'fixture-code'
            && $redirect === route('data-protection.google.callback') && strlen($verifier) >= 43,
        )->andReturn('fixture-refresh-token');
        $this->actingAs($owner)->get('/data-protection/google-drive/callback?'.http_build_query([
            'state' => $query['state'], 'code' => 'fixture-code',
        ]))->assertRedirect(route('data-protection.index'));

        $destination = BackupDestination::query()->where('type', 'google_drive')->sole();
        $this->assertSame('fixture-refresh-token', $destination->config['refresh_token']);
        $stored = (string) DB::table('backup_destinations')->where('id', $destination->id)->value('config');
        $this->assertStringNotContainsString('fixture-refresh-token', $stored);
        $this->assertStringNotContainsString('fixture-client-secret', $stored);
    }

    public function test_callback_rejects_an_incorrect_state_and_cannot_be_replayed(): void
    {
        $owner = User::factory()->create(['role' => UserRole::Owner]);
        $response = $this->actingAs($owner)->withSession(['auth.password_confirmed_at' => time()])
            ->post('/data-protection/google-drive/authorize', [
                'name' => 'Drive fixture', 'client_id' => 'fixture-client', 'client_secret' => 'fixture-secret',
                'encryption_mode' => 'password', 'password' => 'fixture-recovery-password',
            ]);
        parse_str((string) parse_url((string) $response->headers->get('Location'), PHP_URL_QUERY), $query);
        $this->actingAs($owner)->get('/data-protection/google-drive/callback?state=invalid&code=fixture-code')
            ->assertRedirect(route('data-protection.index'));
        $this->actingAs($owner)->get('/data-protection/google-drive/callback?'.http_build_query([
            'state' => $query['state'], 'code' => 'fixture-code',
        ]))->assertRedirect(route('data-protection.index'));
        $this->assertDatabaseCount('backup_destinations', 0);
    }

    public function test_operator_cannot_start_a_drive_authorization(): void
    {
        $operator = User::factory()->create(['role' => UserRole::Operator]);
        $this->actingAs($operator)->withSession(['auth.password_confirmed_at' => time()])
            ->post('/data-protection/google-drive/authorize', [
                'name' => 'Drive fixture', 'client_id' => 'fixture-client', 'client_secret' => 'fixture-secret',
                'encryption_mode' => 'password', 'password' => 'fixture-recovery-password',
            ])->assertForbidden();
        $this->assertDatabaseCount('backup_destinations', 0);
    }
}
