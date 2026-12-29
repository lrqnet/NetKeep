<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Services\OxidizedClient;
use App\Services\OxidizedCredentialMaterializer;

class CredentialApiTest extends ApiTestCase
{
    use CreatesInventoryDevice;

    public function test_access_requires_role_and_scope(): void
    {
        [, $viewer] = $this->tokenFor(UserRole::Viewer, ['credentials:read']);
        [, $admin] = $this->tokenFor(UserRole::Administrator, ['status:read']);
        foreach ([$viewer, $admin] as $token) {
            $this->api('GET', '/credentials', $token)->assertForbidden();
        }
    }

    public function test_secrets_are_write_only_and_in_use_profiles_are_protected(): void
    {
        $this->mock(OxidizedClient::class)->shouldReceive('reload')->andReturnTrue();
        $this->mock(OxidizedCredentialMaterializer::class)->shouldReceive('sync', 'delete');
        [, $token] = $this->tokenFor(UserRole::Administrator, ['credentials:read', 'credentials:write']);
        $this->api('POST', '/credentials', $token, ['name' => 'Empty'])->assertUnprocessable();
        $secrets = array_fill_keys(['password', 'enable_secret', 'private_key', 'private_key_passphrase'], 'fictional-secret');
        $created = $this->api('POST', '/credentials', $token, ['name' => 'Lab'] + $secrets)->assertCreated();
        $id = $created->json('data.id');
        $path = '/credentials/'.$id;
        foreach (array_keys($secrets) as $field) {
            $created->assertJsonMissingPath('data.'.$field)->assertJsonPath('data.has_'.$field, true);
        }
        $this->api('GET', '/credentials?limit=1', $token)->assertOk()->assertDontSee('fictional-secret');
        $this->api('GET', $path, $token)->assertOk()->assertDontSee('fictional-secret');
        $this->api('PATCH', $path, $token, ['notes' => 'note'], ['If-Match' => 'wrong'])->assertStatus(412);
        $this->api('PATCH', $path, $token, ['notes' => 'note'], ['If-Match' => $created->headers->get('ETag')])->assertOk()->assertJsonPath('data.has_password', true);
        $device = $this->approvedDevice();
        $device->update(['credential_profile_id' => $id]);
        $this->api('DELETE', $path, $token, [], ['If-Match' => '*'])->assertUnprocessable();
        $device->update(['credential_profile_id' => null]);
        $this->api('DELETE', $path, $token)->assertNoContent();
    }
}
