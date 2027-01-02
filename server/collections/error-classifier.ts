export type CollectionErrorCode =
    | 'authentication_failed'
    | 'connection_refused'
    | 'collection_timelimit'
    | 'connection_timeout'
    | 'prompt_not_detected'
    | 'ssh_host_key_changed'
    | 'driver_error'
    | 'engine_failure';

export function classifyCollectionError(
    type: string | null,
    reason: string | null,
): CollectionErrorCode {
    const error = `${type ?? ''} ${reason ?? ''}`.trim().toLowerCase();

    if (
        /auth|permission denied|login failed|invalid (?:user|credential)/u.test(
            error,
        )
    ) {
        return 'authentication_failed';
    }

    if (error.includes('connection refused')) {
        return 'connection_refused';
    }

    if (
        ['timelimit', 'time limit', 'collection_timeout'].some((value) =>
            error.includes(value),
        )
    ) {
        return 'collection_timelimit';
    }

    if (error.includes('timeout') || error.includes('timed out')) {
        return 'connection_timeout';
    }

    if (error.includes('prompt')) {
        return 'prompt_not_detected';
    }

    if (error.includes('host key') || error.includes('hostkey')) {
        return 'ssh_host_key_changed';
    }

    if (/driver|model|command|syntax|not implemented/u.test(error)) {
        return 'driver_error';
    }

    return 'engine_failure';
}
