import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isAuthorized } from './authorization.js';
import type { Principal } from './authorization.js';

const policy = JSON.parse(
    readFileSync(resolve('config/oxidized-security.json'), 'utf8'),
) as { reviewed_drivers: string[] };

export type DeviceSafetyInput = {
    transport: string;
    oxidized_model: string;
};

export type CustomDriver = {
    status: string;
    source: string;
};

export type DeviceSafetyFailure =
    | 'forbidden'
    | 'transport_invalid'
    | 'telnet_disabled'
    | 'publish_before_assignment'
    | 'raw_disabled'
    | 'driver_not_reviewed'
    | 'model_source_invalid';

function record(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};
}

export class DeviceSafetyPolicy {
    constructor(private readonly settings: unknown) {}

    private enabled(feature: string): boolean {
        const features = record(record(this.settings).dangerous_features);

        return record(features[feature]).enabled === true;
    }

    approvalFailure(
        actor: Principal,
        device: DeviceSafetyInput,
        custom: CustomDriver | null,
    ): DeviceSafetyFailure | null {
        if (!isAuthorized(actor, 'system')) {
            return 'forbidden';
        }

        return this.failure(device, custom, actor);
    }

    allowsCollection(
        device: DeviceSafetyInput,
        custom: CustomDriver | null,
    ): boolean {
        return this.failure(device, custom) === null;
    }

    private failure(
        device: DeviceSafetyInput,
        custom: CustomDriver | null,
        actor?: Principal,
    ): DeviceSafetyFailure | null {
        if (!['ssh', 'telnet'].includes(device.transport)) {
            return 'transport_invalid';
        }

        if (device.transport === 'telnet' && !this.enabled('telnet')) {
            return 'telnet_disabled';
        }

        if (custom) {
            if (custom.status !== 'published') {
                return 'publish_before_assignment';
            }

            if (!['guided', 'raw'].includes(custom.source)) {
                return 'model_source_invalid';
            }

            if (custom.source === 'raw') {
                if (actor && !isAuthorized(actor, 'ownership')) {
                    return 'forbidden';
                }

                if (!this.enabled('raw_ruby')) {
                    return 'raw_disabled';
                }
            }

            return null;
        }

        if (!policy.reviewed_drivers.includes(device.oxidized_model)) {
            if (actor && !isAuthorized(actor, 'ownership')) {
                return 'forbidden';
            }

            if (!this.enabled('unreviewed_drivers')) {
                return 'driver_not_reviewed';
            }
        }

        return null;
    }
}
