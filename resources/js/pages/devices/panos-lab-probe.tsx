import { Link } from '@inertiajs/react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { useI18n } from '@/i18n';

type ProbeResult = { bytes: number; sha256: string };

export function PanosLabProbe({
    deviceId,
    address,
    ready,
}: {
    deviceId: number;
    address: string;
    ready: boolean;
}) {
    const { t, formatNumber } = useI18n();
    const [processing, setProcessing] = useState(false);
    const [locked, setLocked] = useState(false);
    const [failed, setFailed] = useState(false);
    const [result, setResult] = useState<ProbeResult | null>(null);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        form.reset();
        setFailed(false);
        setResult(null);
        setProcessing(true);

        try {
            const token = document.cookie
                .split('; ')
                .find((item) => item.startsWith('XSRF-TOKEN='))
                ?.slice('XSRF-TOKEN='.length);

            if (!token) {
                throw new Error('missing_csrf');
            }

            const response = await fetch(
                `/devices/${deviceId}/panos-lab-probe`,
                {
                    method: 'POST',
                    credentials: 'same-origin',
                    cache: 'no-store',
                    redirect: 'error',
                    headers: {
                        Accept: 'application/json',
                        'Content-Type': 'application/json',
                        'X-XSRF-TOKEN': decodeURIComponent(token),
                    },
                    body: JSON.stringify({
                        password: data.get('api_key'),
                        confirm_address: address,
                        dedicated_read_only_key: data.has('authorize'),
                    }),
                },
            );

            if (response.status === 423) {
                setLocked(true);

                return;
            }

            if (!response.ok) {
                throw new Error('unverified');
            }

            const payload = await response.json();

            if (
                payload.ok !== true ||
                !Number.isInteger(payload.bytes) ||
                !/^[a-f0-9]{64}$/.test(payload.sha256)
            ) {
                throw new Error('invalid_result');
            }

            setResult({ bytes: payload.bytes, sha256: payload.sha256 });
        } catch {
            setFailed(true);
        } finally {
            setProcessing(false);
        }
    };

    return (
        <Card className="mx-auto w-full max-w-4xl">
            <CardHeader>
                <CardTitle>{t('panos_lab.title')}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
                <p>{t('panos_lab.description')}</p>
                <p className="text-muted-foreground">
                    {t('panos_lab.blocked')}
                </p>
                {!ready || locked ? (
                    <Button asChild variant="outline">
                        <Link href={`/devices/${deviceId}/panos-lab-confirm`}>
                            {t('panos_lab.confirm')}
                        </Link>
                    </Button>
                ) : (
                    <form
                        method="post"
                        autoComplete="off"
                        onSubmit={(event) => void submit(event)}
                        className="space-y-3"
                    >
                        <label className="grid gap-2">
                            {t('panos_lab.key')}
                            <Input
                                type="password"
                                name="api_key"
                                autoComplete="new-password"
                                minLength={16}
                                maxLength={4096}
                                required
                                disabled={processing}
                            />
                        </label>
                        <label className="flex items-start gap-2">
                            <input
                                name="authorize"
                                type="checkbox"
                                className="mt-1"
                                required
                                disabled={processing}
                            />
                            {t('panos_lab.agree', { address })}
                        </label>
                        <Button disabled={processing}>
                            {t('panos_lab.start')}
                        </Button>
                    </form>
                )}
                {failed && (
                    <p role="alert" className="text-destructive">
                        {t('panos_lab.failed')}
                    </p>
                )}
                {result && (
                    <div
                        role="status"
                        className="space-y-2 rounded-md border p-3"
                    >
                        <p>
                            {t('panos_lab.result', {
                                bytes: formatNumber(result.bytes),
                            })}
                        </p>
                        <p className="font-mono break-all">
                            SHA-256 · {result.sha256}
                        </p>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}
