'use strict';

/* global process */
// Use a disposable lab with synthetic credentials and an isolated release feed, worker and updater.
// LAB_MODE=blocked checks discovery. After host preparation use LAB_SKIP_CHECK=1 and dialog, submit or wait.
// Only submit and wait start an update. Both require NETKEEP_DISPOSABLE_REHEARSAL=yes.
const {
    LAB_URL,
    LAB_EMAIL,
    LAB_PASSWORD,
    LAB_MODE = 'dialog',
    LAB_SKIP_CHECK = '0',
    NETKEEP_DISPOSABLE_REHEARSAL,
} = process.env;
const target = (process.env.LAB_TARGET || '').replace(/^v/, '');
const source = (process.env.LAB_SOURCE || '1.0.13').replace(/^v/, '');
const submit = ['submit', 'wait'].includes(LAB_MODE);
const blocked = LAB_MODE === 'blocked';
let stage = 'configuration';
const report = (data) => console.log(JSON.stringify({ stage, ...data }));

function check(ok, label) {
    if (!ok) {
        throw Object.assign(new Error(label), { safeLabel: label });
    }
}

function configuration() {
    check(
        /^https?:\/\/(?:127\.0\.0\.1|\[::1\])(?::[1-9]\d{0,4})?\/?$/.test(LAB_URL),
        'literal_loopback_url_required',
    );
    check(
        /^[^@\s]+@(?:[a-z0-9.-]+\.(?:test|invalid)|example\.(?:com|org|net))$/i.test(LAB_EMAIL) && LAB_PASSWORD,
        'fictional_LAB_EMAIL_and_LAB_PASSWORD_required',
    );
    check(/^\d+\.\d+\.\d+$/.test(target), 'LAB_TARGET_required');
    check(/^\d+\.\d+\.\d+$/.test(source) && source !== target, 'invalid_source');
    check(['dialog', 'blocked', 'submit', 'wait'].includes(LAB_MODE) &&
        ['0', '1'].includes(LAB_SKIP_CHECK), 'invalid_mode');
    check(!submit || NETKEEP_DISPOSABLE_REHEARSAL === 'yes', 'disposable_rehearsal_authorization_required');

    return new URL(LAB_URL).origin;
}

// Read the HTML bootstrap across restarts. An old Inertia asset version would trigger a 409.
async function readState(context) {
    const response = await context.request.get('/updates', {
        headers: { Accept: 'text/html' },
        maxRedirects: 0,
        timeout: 8000,
    });

    try {
        const location = response.headers().location;

        if (location && [302, 303].includes(response.status()) &&
            new URL(location, LAB_URL).href === new URL('/login', LAB_URL).href) {
            return { login: true };
        }

        if (response.status() >= 500) {
            return null;
        }

        check(response.ok(), 'updates_page_unavailable');
        const match = (await response.text()).match(/<script\b[^>]*\bdata-page="app"[^>]*>([^<]+)<\/script>/);
        check(match, 'missing_inertia_payload');
        const { component, props } = JSON.parse(match[1]);
        check(component === 'updates/index' && props.auth?.user?.role === 'owner', 'owner_required');
        const { current, candidate, status, manual_eligible, requires_host_steps } = props.release;
        const { uuid, from_version, to_version, trigger, status: progress, safe_error_code } = props.operation || {};

        return {
            current, candidate, status, manual_eligible, requires_host_steps,
            online: props.updater.online, uuid, from_version, to_version, trigger,
            progress, safe_error_code,
        };
    } finally {
        await response.dispose();
    }
}

async function exercise(browser, origin) {
    const context = await browser.newContext({
        baseURL: origin, ignoreHTTPSErrors: true, serviceWorkers: 'block', locale: 'en-US',
    });
    const allowed = new Set();
    let denied = false;
    let runRequests = 0;
    await context.routeWebSocket('**/*', socket => socket.close());
    await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        const deny = () => {
            denied = true;

            return route.abort();
        };

        if (url.origin !== origin) {
            return deny();
        }

        if (request.method() !== 'GET') {
            if (request.method() !== 'POST' || url.search || !allowed.delete(url.pathname)) {
                return deny();
            }

            if (url.pathname === '/updates/run') {
                const data = request.postDataJSON();

                if (data.to_version !== target || !data.accepted || data.destination_id ||
                    !/^[a-f0-9-]{36}$/i.test(data.request_id)) {
                    return deny();
                }

                runRequests++;
            }
        }

        // Never follow an application redirect to another origin.
        try {
            const response = await route.fetch({ maxRedirects: 0, timeout: 15000 });
            const location = response.headers().location;

            if (location && new URL(location, url).origin !== origin) {
                return deny();
            }

            await route.fulfill({ response });
        } catch {
            await route.abort().catch(() => {});
        }
    });

    const page = await context.newPage();
    page.setDefaultTimeout(25000);

    async function post(pathname) {
        allowed.add(pathname);
        const response = await page.waitForResponse(r => r.url() === origin + pathname && r.request().method() === 'POST');
        const status = response.status();
        report({ post: pathname, status });
        check([302, 303].includes(status), 'unexpected_post_status');
    }

    async function login() {
        await page.goto('/login');
        await page.locator('#email').fill(LAB_EMAIL);
        await page.locator('#password').fill(LAB_PASSWORD);
        await Promise.all([post('/login'), page.locator('[data-test="login-button"]').click()]);
        await page.waitForURL(url => url.origin === origin && ['/dashboard', '/updates'].includes(url.pathname));
    }

    stage = 'login';
    await login();
    stage = 'updates';
    await page.goto('/updates');
    let result = await readState(context);
    check(result?.current === source && !result.uuid, 'expected_source_without_pending_operation');
    stage = 'discovery';

    if (LAB_SKIP_CHECK === '0') {
        const checkButton = page.getByRole('button', { name: /^(Check now|Verificar agora|Verificar ahora)$/ });
        await Promise.all([post('/updates/check'), checkButton.click()]);
        const deadline = Date.now() + 120000;

        do {
            result = await readState(context);

            if (result && result.status !== 'checking') {
                break;
            }

            await page.waitForTimeout(1500);
        } while (Date.now() < deadline);

        await page.goto('/updates');
    }

    report({ ...result, checkRequested: LAB_SKIP_CHECK === '0' });
    check(result?.current === source && result.status === 'available' && result.candidate === target &&
        !result.uuid && !denied, 'expected_release_not_available');
    const button = page.getByRole('button', { name: /^(Update now|Atualizar agora|Actualizar ahora)$/ });
    await button.waitFor();
    await page.getByText('v' + target, { exact: true }).first().waitFor();

    if (blocked) {
        stage = 'blocked';
        check(result.requires_host_steps === true && result.manual_eligible === false, 'host_steps_required_expected');
        await page.getByText(/requires external host steps|exige etapas externas no host|requiere pasos externos en el host/i).waitFor();
        check(await button.isDisabled(), 'update_button_not_disabled');
        const after = await readState(context);
        check(after?.current === source && !after.uuid && !denied && runRequests === 0, 'unexpected_operation');
        report({ source, target, enabled: false, hostWarning: true, runRequests });

        return;
    }

    stage = 'dialog';
    check(result.manual_eligible && !result.requires_host_steps && result.online, 'target_not_ready');
    await button.click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('v' + source, { exact: true }).waitFor();
    await dialog.getByText('v' + target, { exact: true }).waitFor();
    const start = dialog.locator('button[type=submit]');
    check(await start.isEnabled() && !denied, 'start_disabled');
    report({ source, target, enabled: true });

    if (!submit) {
        return;
    }

    stage = 'submit';
    await dialog.locator('select[name=destination_id]').selectOption('');
    const confirm = dialog.locator('#update-confirmation');

    if (await confirm.count()) {
        await confirm.fill(target);
    }

    await dialog.getByRole('checkbox').check();
    await dialog.locator('#update-password').fill(LAB_PASSWORD);
    await Promise.all([post('/updates/reauthenticate'), post('/updates/run'), start.click()]);
    check(runRequests === 1 && !denied, 'unexpected_update_request');
    stage = 'progress';
    const deadline = Date.now() + (LAB_MODE === 'wait' ? 1800000 : 30000);
    let previous;
    let operation;
    let logins = 0;

    // Retry only reads or login after an outage. Never replay the update request.
    while (Date.now() < deadline) {
        check(!denied, 'unexpected_request');
        const current = await readState(context).catch(error => {
            if (error.safeLabel) {
                throw error;
            }

            return null;
        });

        if (current?.login) {
            check(++logins <= 3, 'session_unavailable');
            report({ reconnecting: true });
            await login();
        } else if (current?.uuid) {
            operation ??= current.uuid;
            check(current.uuid === operation && current.from_version === source &&
                current.to_version === target && current.trigger === 'manual', 'unexpected_operation');

            if (current.progress !== previous) {
                report(current);
                previous = current.progress;
            }

            check(!['failed', 'recovery_required'].includes(current.progress), 'operation_failed');

            if (LAB_MODE === 'submit') {
                return;
            }

            if (current.progress === 'succeeded' && current.current === target) {
                const rendered = await page.goto('/updates').then(async response => {
                    if (!response?.ok()) {
                        return false;
                    }

                    await page.getByText('v' + target, { exact: true }).first().waitFor({ timeout: 8000 });

                    return true;
                }).catch(() => false);

                if (rendered) {
                    check(current.status === 'up_to_date' && !current.candidate && !current.manual_eligible,
                        'installed_version_still_offered');
                    check(!denied && runRequests === 1, 'unexpected_request');
                    report({ installed: target, runRequests });

                    return;
                }
            }
        }

        await page.waitForTimeout(4000);
    }

    check(false, operation ? 'operation_timeout' : 'operation_not_created');
}

async function run() {
    const origin = configuration();
    const { chromium } = await import('playwright');
    stage = 'browser';
    const browser = await chromium.launch({
        args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE [::1]'],
    });

    try {
        await exercise(browser, origin);
    } finally {
        await browser.close();
    }
}

run().catch(error => {
    report({ error: error.safeLabel || error.code || error.name });
    process.exitCode = 1;
});
