<?php

namespace Tests\Unit;

use PHPUnit\Framework\TestCase;

class ContainerRuntimeTest extends TestCase
{
    public function test_disposable_restore_network_allows_only_loopback_and_dormant_kernel_tunnels(): void
    {
        require_once dirname(__DIR__, 2).'/scripts/restore-drill.php';

        $loopback = ['lo' => ['up' => true, 'unicast' => [['address' => '127.0.0.1'], ['address' => '::1']]]];
        $this->assertTrue(netkeepDrillIsIsolated($loopback));
        $this->assertTrue(netkeepDrillIsIsolated($loopback + ['gre0' => ['up' => false, 'unicast' => [['family' => 17]]]]));
        $this->assertFalse(netkeepDrillIsIsolated(false));
        $this->assertFalse(netkeepDrillIsIsolated([]));
        $this->assertFalse(netkeepDrillIsIsolated(['lo' => ['up' => true]]));
        $this->assertFalse(netkeepDrillIsIsolated($loopback + ['eth0' => ['up' => false]]));
        $this->assertFalse(netkeepDrillIsIsolated($loopback + ['eth0' => ['up' => true]]));
        $this->assertFalse(netkeepDrillIsIsolated($loopback + ['tunl0' => ['up' => true]]));
        $this->assertFalse(netkeepDrillIsIsolated($loopback + ['sit0' => ['up' => false, 'unicast' => [['address' => '192.0.2.5']]]]));
        $loopback['lo']['unicast'][] = ['address' => '192.0.2.1'];
        $this->assertFalse(netkeepDrillIsIsolated($loopback));
    }

    public function test_worker_keeps_a_long_lived_queue_process_and_observes_maintenance(): void
    {
        $path = is_file('/usr/local/bin/worker.sh')
            ? '/usr/local/bin/worker.sh'
            : dirname(__DIR__, 2).'/docker/worker.sh';
        $script = file_get_contents($path);

        $this->assertIsString($script);
        $this->assertStringContainsString('queue:work --sleep=3 --tries=3 --max-time=3600', $script);
        $this->assertStringContainsString('trap stop_worker INT TERM', $script);
        $this->assertStringContainsString('kill -TERM "$worker_pid"', $script);
        $this->assertStringNotContainsString('--stop-when-empty', $script);
    }

    public function test_scheduler_forwards_shutdown_to_its_active_child(): void
    {
        $path = is_file('/usr/local/bin/scheduler.sh')
            ? '/usr/local/bin/scheduler.sh'
            : dirname(__DIR__, 2).'/docker/scheduler.sh';
        $script = file_get_contents($path);

        $this->assertIsString($script);
        $this->assertStringContainsString('trap stop_scheduler INT TERM', $script);
        $this->assertStringContainsString('kill -TERM "$child_pid"', $script);
        $this->assertStringContainsString('run_child php artisan schedule:run --no-interaction', $script);
        $this->assertStringContainsString('run_child sleep 10', $script);
        $this->assertStringContainsString('run_child sleep 1', $script);
    }

    public function test_restore_e2e_restarts_services_in_dependency_order(): void
    {
        $script = file_get_contents(dirname(__DIR__, 2).'/scripts/e2e-test.sh');

        $this->assertIsString($script);
        $app = strpos($script, "restart app\n");
        $oxidized = strpos($script, "restart oxidized sandbox\n");
        $workers = strpos($script, "restart worker backup-worker notification-worker scheduler\n");
        $finalize = strpos($script, 'netkeep:restore finalize');

        $this->assertIsInt($app);
        $this->assertIsInt($oxidized);
        $this->assertIsInt($workers);
        $this->assertIsInt($finalize);
        $this->assertLessThan($finalize, $app);
        $this->assertLessThan($oxidized, $finalize);
        $this->assertLessThan($workers, $oxidized);
        $this->assertStringContainsString('wait_for_healthy()', $script);
        $this->assertStringNotContainsString('up --detach --wait app worker scheduler oxidized sandbox', $script);
    }

    public function test_worker_and_scheduler_wait_for_the_oxidized_healthcheck(): void
    {
        $compose = file_get_contents(dirname(__DIR__, 2).'/compose.yaml');

        $this->assertIsString($compose);
        $this->assertMatchesRegularExpression(
            '/^    worker: &netkeep-worker\n(?:(?!^    \S).)*?^        depends_on:\n(?:(?!^        \S).)*?^            oxidized:\n^                condition: service_healthy$/ms',
            $compose,
        );
        $this->assertMatchesRegularExpression(
            '/^    scheduler:\n(?:(?!^    \S).)*?^        depends_on:\n(?:(?!^        \S).)*?^            oxidized:\n^                condition: service_healthy$/ms',
            $compose,
        );
    }

    public function test_updater_is_the_only_socket_consumer_and_remains_isolated(): void
    {
        $compose = file_get_contents(dirname(__DIR__, 2).'/compose.yaml');

        $this->assertIsString($compose);
        $this->assertSame(1, substr_count($compose, '/var/run/docker.sock:/var/run/docker.sock'));
        $this->assertMatchesRegularExpression(
            '/^    updater:\n(?:(?!^    \S).)*?^        read_only: true\n(?:(?!^    \S).)*?^        cap_drop:\n^            - ALL\n(?:(?!^    \S).)*?^        security_opt:\n^            - no-new-privileges:true\n(?:(?!^    \S).)*?^        network_mode: none$/ms',
            $compose,
        );
        $this->assertDoesNotMatchRegularExpression(
            '/^    updater:\n(?:(?!^    \S).)*?^        ports:/ms',
            $compose,
        );
    }

    public function test_container_images_define_healthchecks(): void
    {
        $root = dirname(__DIR__, 2);

        foreach (['Dockerfile', 'Dockerfile.oxidized', 'Dockerfile.updater'] as $dockerfile) {
            $contents = file_get_contents($root.'/'.$dockerfile);

            $this->assertIsString($contents);
            $this->assertStringContainsString('HEALTHCHECK', $contents, $dockerfile);
        }
    }

    public function test_postgres_healthcheck_does_not_expose_its_pipe_to_the_runtime(): void
    {
        $compose = file_get_contents(dirname(__DIR__, 2).'/compose.yaml');

        $this->assertIsString($compose);
        $this->assertStringContainsString(
            'pg_isready -U netkeep_admin -d postgres >/dev/null 2>&1',
            $compose,
        );
    }

    public function test_updater_root_exception_is_scoped_and_expires(): void
    {
        $root = dirname(__DIR__, 2);
        $ignore = file_get_contents($root.'/.trivyignore.yaml');
        $workflow = file_get_contents($root.'/.github/workflows/security.yml');

        $this->assertIsString($ignore);
        $this->assertIsString($workflow);
        $this->assertSame(1, substr_count($ignore, 'AVD-DS-0002'));
        $this->assertStringContainsString('- Dockerfile.updater', $ignore);
        $this->assertMatchesRegularExpression('/expired_at: 20[0-9]{2}-[0-9]{2}-[0-9]{2}/', $ignore);
        $this->assertStringContainsString('trivyignores: .trivyignore.yaml', $workflow);
        $this->assertStringContainsString("exit-code: '1'", $workflow);
    }

    public function test_security_sensitive_builders_and_fixture_are_current_and_pinned(): void
    {
        $root = dirname(__DIR__, 2);
        $updater = file_get_contents($root.'/Dockerfile.updater');
        $oxidized = file_get_contents($root.'/Dockerfile.oxidized');
        $simulator = file_get_contents($root.'/tests/Fixtures/device-simulator/Dockerfile');

        $this->assertIsString($updater);
        $this->assertIsString($oxidized);
        $this->assertIsString($simulator);
        $this->assertStringContainsString('golang:1.27.5-alpine@sha256:', $updater);
        $this->assertStringContainsString('docker:29.10.2-cli@sha256:', $updater);
        $this->assertStringContainsString('rm -f /usr/local/libexec/docker/cli-plugins/docker-buildx', $updater);
        $this->assertStringContainsString('golang:1.27.5-alpine@sha256:', $oxidized);
        $this->assertStringContainsString('COPY --from=tools-build /netkeep-oxidized-reporter', $oxidized);
        $this->assertStringContainsString('COPY --from=tools-build /netkeep-sandbox-controller', $oxidized);
        $this->assertStringContainsString('USER 30000:30000', $oxidized);
        $this->assertStringContainsString('golang:1.27.5-alpine@sha256:', $simulator);
        $this->assertStringContainsString("\nFROM scratch\n", $simulator);
        $this->assertStringContainsString('USER 30001:30001', $simulator);
    }

    public function test_release_uses_the_current_pinned_cosign_installer(): void
    {
        $workflow = file_get_contents(dirname(__DIR__, 2).'/.github/workflows/release.yml');
        $installer = 'sigstore/cosign-installer@756fe2d284c7292c4e9b62c8a28f1e5629c59532';

        $this->assertIsString($workflow);
        $this->assertSame(4, substr_count($workflow, $installer));
        $this->assertSame(4, substr_count($workflow, 'cosign-release: v3.1.6'));
        $this->assertStringNotContainsString(
            'sigstore/cosign-installer@f713795cb21599bc4e5c4b58cbad1da852d7eeb9',
            $workflow,
        );
    }

    public function test_release_versions_match_the_compose_and_oxidized_revision(): void
    {
        $root = dirname(__DIR__, 2);
        $compose = file_get_contents($root.'/compose.yaml');
        $preflight = file_get_contents($root.'/scripts/release-preflight.sh');
        $workflow = file_get_contents($root.'/.github/workflows/release.yml');

        $this->assertIsString($compose);
        $this->assertIsString($preflight);
        $this->assertIsString($workflow);
        $this->assertStringContainsString('docker.io/lrqnet/netkeep:1.2.0', $compose);
        $this->assertStringContainsString('docker.io/lrqnet/netkeep-updater:1.2.0', $compose);
        $revision = trim((string) file_get_contents($root.'/docker/oxidized/version.txt'));
        $manifest = json_decode((string) file_get_contents($root.'/docker/oxidized/upstream.json'), true, flags: JSON_THROW_ON_ERROR);
        $this->assertMatchesRegularExpression('/^'.preg_quote($manifest['base'], '/').'-r[1-9][0-9]*$/', $revision);
        $this->assertSame(2, substr_count($compose, 'docker.io/lrqnet/netkeep-oxidized:'.$revision.'}'));
        $this->assertStringContainsString('FROM oxidized/oxidized:'.$manifest['base'].'@sha256:', (string) file_get_contents($root.'/Dockerfile.oxidized'));
        $this->assertStringContainsString('cat docker/oxidized/version.txt', $preflight);
        $this->assertStringContainsString('tags: type=raw,value=${{ needs.preflight.outputs.oxidized_version }}', $workflow);
        $this->assertStringContainsString('docker.io/lrqnet/netkeep-oxidized:${OXIDIZED_VERSION}', $preflight);
        $this->assertSame(3, substr_count($workflow, 'needs: preflight'));
        $this->assertStringContainsString('sh scripts/release-preflight.sh', $workflow);
        $this->assertStringContainsString('Reject previously published immutable tags', $workflow);
        $this->assertStringContainsString('gh release view "${GITHUB_REF_NAME}"', $workflow);
        $this->assertStringContainsString(
            'refs/tags/${GITHUB_REF_NAME}^{}',
            $workflow,
        );
        $this->assertStringNotContainsString(
            'git cat-file -t "${GITHUB_REF}"',
            $workflow,
        );
        $this->assertStringContainsString('test "${RELEASE_SHA}" = "${MAIN_SHA}"', $preflight);
        $this->assertStringContainsString('test "${TAG_TYPE}" = \'tag\'', $preflight);
        $this->assertStringContainsString(
            "grep -Eq '^v[0-9]+\\.[0-9]+\\.[0-9]+$'",
            $preflight,
        );
        $this->assertStringContainsString(
            's#docker.io/lrqnet/netkeep-oxidized:${OXIDIZED_VERSION}#docker.io/lrqnet/netkeep-oxidized@${OXIDIZED_DIGEST}#g',
            $workflow,
        );
    }
}
