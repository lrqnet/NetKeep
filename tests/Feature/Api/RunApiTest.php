<?php

namespace Tests\Feature\Api;

use App\Enums\UserRole;
use App\Jobs\RunDeviceDiagnostic;
use App\Models\ApiApprovalRequest;
use App\Services\ApprovalService;
use App\Services\CollectionTraceCrypto;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Queue;

class RunApiTest extends ApiTestCase
{
    use CreatesInventoryDevice;

    public function test_access_requires_role_and_scope(): void
    {
        [, $viewer] = $this->tokenFor(UserRole::Viewer, ['devices:approve']);
        [, $admin] = $this->tokenFor(UserRole::Administrator, ['status:read']);
        $device = $this->approvedDevice();
        foreach ([$viewer, $admin] as $token) {
            $this->api('POST', '/devices/'.$device->id.'/diagnostics', $token)->assertForbidden();
        }
    }

    public function test_diagnostics_events_and_single_use_trace(): void
    {
        Queue::fake();
        [$admin, $token] = $this->tokenFor(UserRole::Administrator, ['devices:read', 'devices:approve']);
        $other = $admin->createToken('second', ['devices:approve'], now()->addDay())->plainTextToken;
        [, $viewer] = $this->tokenFor(UserRole::Viewer, ['devices:read']);
        $device = $this->approvedDevice();
        $this->api('POST', '/devices/'.$device->id.'/diagnostics', $token)->assertAccepted();
        Queue::assertNotPushed(RunDeviceDiagnostic::class);
        $service = app(ApprovalService::class);
        $approved = $service->approve(ApiApprovalRequest::firstOrFail(), $admin);
        Queue::assertPushed(RunDeviceDiagnostic::class);
        $run = $device->collectionRuns()->firstOrFail();
        $path = '/collection-runs/'.$approved->result['collection_run_uuid'];
        $this->api('GET', $path, $viewer)->assertOk()->assertJsonMissingPath('data.engine_reference');
        $this->api('GET', $path.'/events?limit=0', $viewer)->assertUnprocessable();
        $this->api('GET', $path.'/events?limit=1', $viewer)->assertOk()->assertJsonMissingPath('data.0.context')->assertJsonMissingPath('data.0.technical_message')->assertJsonPath('meta.per_page', 1);
        $this->api('GET', $path.'/events', $token)->assertOk()->assertJsonStructure(['data' => [['context', 'technical_message']]]);
        $dir = storage_path('framework/testing-api-trace');
        config(['netkeep.diagnostics.trace_path' => $dir]);
        try {
            $stream = fopen('php://temp', 'w+');
            fwrite($stream, 'fictional-trace');
            rewind($stream);
            app(CollectionTraceCrypto::class)->store($run, $stream);
            fclose($stream);
            foreach ([false, true] as $expire) {
                $this->api('POST', $path.'/trace-export', $token)->assertAccepted();
                $export = $service->approve(ApiApprovalRequest::latest('id')->firstOrFail(), $admin);
                $this->assertStringNotContainsString('fictional-trace', json_encode($export->result));
                $url = str_replace('/api/v1', '', $export->result['download_url']);
                $this->api('GET', $url, $other)->assertForbidden();
                if ($expire) {
                    $this->travel(16)->minutes();
                    $this->api('GET', $url, $token)->assertForbidden();
                } else {
                    $this->api('GET', $url, $token)->assertOk()->assertContent('fictional-trace');
                    $this->api('GET', $url, $token)->assertStatus(410);
                }
            }
        } finally {
            File::deleteDirectory($dir);
        }
    }
}
