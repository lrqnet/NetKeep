import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { UpdateOperation } from '../../resources/js/types/updates';
import { fulfillInertiaPage } from './support/navigation';
import type { InertiaPayload } from './support/navigation';
import { exerciseUpdateFeedback } from './support/update-feedback';

test('shows update progress and dismissal with isolated responses', async ({
    page,
}) => {
    const requestedAt = new Date().toISOString();
    const uuid = randomUUID();
    let operation: UpdateOperation | null = null;
    let updatesPage: InertiaPayload | undefined;
    const actions: string[] = [];

    function customize(payload: InertiaPayload) {
        const shared = payload.props.netkeep as { update: unknown };
        shared.update = { available: true, version: '1.0.6', operation };

        if (payload.component !== 'updates/index') {
            return;
        }

        updatesPage = payload;
        payload.props.operation = operation;
        payload.props.updater = { online: true, checked_at: requestedAt };
        payload.props.release = {
            ...(payload.props.release as object),
            status: 'available',
            current: '1.0.3',
            candidate: '1.0.6',
            compatibility: 'same_major',
            manual_eligible: true,
            automatic_eligible: false,
            rollback_safe: true,
            requires_host_steps: false,
            estimated_downtime_seconds: 300,
            last_error_code: null,
        };
    }

    await page.route('**/dashboard', (route) => {
        const partial = route.request().headers()['x-inertia-partial-data'];

        if (partial && !partial.split(',').includes('netkeep')) {
            return route.continue();
        }

        return fulfillInertiaPage(route, customize);
    });
    await page.route('**/updates', (route) =>
        fulfillInertiaPage(route, customize),
    );
    await page.route('**/updates/**', async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname;

        if (
            request.method() === 'GET' &&
            path === `/updates/operations/${uuid}`
        ) {
            await route.fulfill({ json: operation });

            return;
        }

        if (request.method() !== 'POST' || !updatesPage) {
            throw new Error('Unexpected update request');
        }

        actions.push(path);

        switch (path) {
            case '/updates/reauthenticate':
                expect(request.postDataJSON().password).toBeTruthy();
                break;
            case '/updates/run':
                expect(request.postDataJSON().to_version).toBe('1.0.6');
                operation = {
                    uuid,
                    trigger: 'manual',
                    status: 'queued',
                    from_version: '1.0.3',
                    to_version: '1.0.6',
                    compatibility: 'same_major',
                    safe_error_code: null,
                    requested_at: requestedAt,
                    started_at: null,
                    completed_at: null,
                    last_progress_at: requestedAt,
                    acknowledged_at: null,
                    elapsed_seconds: 0,
                    stalled: false,
                    stalled_after_seconds: 120,
                };
                break;
            case `/updates/operations/${uuid}/acknowledge`:
                operation = null;
                break;
            default:
                throw new Error('Unexpected update action');
        }

        customize(updatesPage);
        await route.fulfill({
            headers: { 'X-Inertia': 'true' },
            json: updatesPage,
        });
    });

    await exerciseUpdateFeedback(page, {
        expectedStatuses: [200],
        complete: () => {
            if (!operation) {
                throw new Error('No queued operation');
            }

            operation.status = 'succeeded';
            operation.completed_at = new Date().toISOString();
        },
    });
    expect(actions).toEqual([
        '/updates/reauthenticate',
        '/updates/run',
        `/updates/operations/${uuid}/acknowledge`,
    ]);
});
