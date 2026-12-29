<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;

class CatalogApiTest extends ApiTestCase
{
    use CreatesInventoryDevice;

    public function test_access_requires_role_and_scope(): void
    {
        [, $viewer] = $this->tokenFor(UserRole::Viewer, ['catalog:read']);
        [, $admin] = $this->tokenFor(UserRole::Administrator, ['status:read']);
        foreach ([$viewer, $admin] as $token) {
            $this->api('GET', '/sites', $token)->assertForbidden();
        }
    }

    public function test_catalog_crud_and_site_deletion(): void
    {
        [, $token] = $this->tokenFor(UserRole::Administrator, ['catalog:read', 'catalog:write']);
        foreach (['sites', 'device-groups', 'tags'] as $kind) {
            $path = '/'.$kind;
            $this->api('POST', $path, $token)->assertUnprocessable();
            $created = $this->api('POST', $path, $token, ['name' => 'Branch', 'color' => '#445566'])->assertCreated();
            $id = $created->json('data.id');
            $this->api('GET', $path.'?limit=1', $token)->assertOk()->assertJsonPath('meta.per_page', 1);
            $item = $path.'/'.$id;
            $this->api('GET', $item, $token)->assertOk()->assertHeader('ETag');
            $this->api('PATCH', $item, $token, ['name' => 'Main'], ['If-Match' => '"wrong"'])->assertStatus(412);
            $this->api('PATCH', $item, $token, ['name' => 'Main'], ['If-Match' => $created->headers->get('ETag')])->assertOk()->assertJsonPath('data.name', 'Main');
            if ($kind === 'sites') {
                $device = $this->approvedDevice();
                $device->update(['site_id' => $id]);
            }
            $this->api('DELETE', $item, $token, [], ['If-Match' => '*'])->assertNoContent();
            if ($kind === 'sites') {
                $this->assertNull($device->refresh()->site_id);
            }
        }
    }
}
