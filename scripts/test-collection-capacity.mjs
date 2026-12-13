import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cycleSeconds } from '../resources/js/lib/collection-capacity.ts';

const fleet = {
    deviceCount: 500,
    concurrency: 5,
    siteLimit: 2,
    maxSiteCount: 0,
    cadence: 60,
    maxTimeout: 20,
    durationP95: null,
    waitP95: null,
    oldestWait: 0,
};

test('the last batch of a 500-device sweep starts after 99 scheduler ticks', () => {
    assert.equal(cycleSeconds(fleet, 5, 20), 99 * 60 + 20);
});

test('assigned sites enforce their own cap, bounded by global concurrency', () => {
    const singleSite = { ...fleet, maxSiteCount: 500 };
    assert.equal(cycleSeconds(singleSite, 5, 20), 249 * 60 + 20);
    assert.equal(cycleSeconds(singleSite, 1, 20), 499 * 60 + 20);
    assert.equal(cycleSeconds(fleet, 30, 20), 24 * 60 + 20);
});

test('slow runs miss the next tick and queue age bounds the observed wait', () => {
    const measured = {
        ...fleet,
        deviceCount: 3,
        durationP95: 90,
        waitP95: 12,
        oldestWait: 30,
    };
    assert.equal(cycleSeconds(measured, 2, 20), 30 + 120 + 90);
    assert.equal(
        cycleSeconds({ ...measured, oldestWait: 0 }, 2, 20),
        12 + 120 + 90,
    );
});

test('empty fleets require no cycle and missing input cannot produce NaN', () => {
    assert.equal(cycleSeconds({ ...fleet, deviceCount: 0 }, 5, 20), 0);
    assert.equal(cycleSeconds(fleet, Number.NaN, Number.NaN), 499 * 60 + 20);
});
