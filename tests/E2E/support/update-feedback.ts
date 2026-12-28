import AxeBuilder from '@axe-core/playwright';
import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { gotoWithTlsRetry, reloadWithNetworkRetry } from './navigation';

export async function exerciseUpdateFeedback(
    page: Page,
    scenario: {
        expectedStatuses: number[];
        restart?: () => Promise<void>;
        complete: () => void;
    },
) {
    await gotoWithTlsRetry(page, '/updates');
    await expect(
        page.getByRole('button', { name: 'Update now' }),
    ).toBeEnabled();
    await page.getByRole('button', { name: 'Update now' }).click();
    await page.getByRole('dialog').getByRole('checkbox').check();
    await page.getByLabel('Confirm your password').fill('NetKeep-E2E-2026!');
    // Axe measures contrast against the rendered colors, so wait until the dialog fade-in ends.
    // Infinite animations, such as spinners, never finish and are skipped.
    await page.evaluate(() =>
        Promise.all(
            document
                .getAnimations()
                .filter(
                    (animation) =>
                        animation.effect?.getComputedTiming().endTime !==
                        Infinity,
                )
                .map((animation) => animation.finished),
        ),
    );

    const accessibility = await new AxeBuilder({ page })
        .include('[role="dialog"]')
        .analyze();
    expect(
        accessibility.violations.filter((violation) =>
            ['critical', 'serious'].includes(violation.impact ?? ''),
        ),
    ).toEqual([]);

    const reauthentication = page.waitForResponse(
        (response) =>
            response.url().endsWith('/updates/reauthenticate') &&
            response.request().method() === 'POST',
    );
    const operation = page.waitForResponse(
        (response) =>
            response.url().endsWith('/updates/run') &&
            response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Start update' }).click();
    expect(scenario.expectedStatuses).toContain(
        (await reauthentication).status(),
    );
    expect(scenario.expectedStatuses).toContain((await operation).status());

    await expect(
        page.getByText('Update request received', { exact: true }),
    ).toBeVisible();
    await reloadWithNetworkRetry(page);
    await expect(
        page.getByText('Update request received', { exact: true }),
    ).toBeVisible();

    await gotoWithTlsRetry(page, '/dashboard');
    await expect(
        page.getByText('Updating v1.0.3 to v1.0.6', { exact: true }),
    ).toBeVisible();

    await scenario.restart?.();
    await reloadWithNetworkRetry(page);
    await expect(
        page.getByText('Updating v1.0.3 to v1.0.6', { exact: true }),
    ).toBeVisible();

    scenario.complete();
    await reloadWithNetworkRetry(page);
    await expect(
        page.getByText('NetKeep v1.0.6 was installed successfully.', {
            exact: true,
        }),
    ).toBeVisible();
    await reloadWithNetworkRetry(page);
    await expect(
        page.getByText('NetKeep v1.0.6 was installed successfully.', {
            exact: true,
        }),
    ).toBeVisible();

    await page.getByRole('link', { name: 'View progress' }).click();
    await expect(
        page.getByText('Update completed', { exact: true }),
    ).toBeVisible();
    const acknowledgement = page.waitForResponse(
        (response) =>
            response.url().includes('/updates/operations/') &&
            response.url().endsWith('/acknowledge') &&
            response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Dismiss status' }).click();
    expect(scenario.expectedStatuses).toContain(
        (await acknowledgement).status(),
    );
    await expect(
        page.getByText('Update completed', { exact: true }),
    ).not.toBeVisible();
}
