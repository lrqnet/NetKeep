import { router } from '@inertiajs/react';
import { useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { useI18n } from '@/i18n';

export function NavigationContent({ children }: { children: React.ReactNode }) {
    const [destination, setDestination] = useState<string | null>(null);
    const activeVisit = useRef<string | null>(null);
    const { t } = useI18n();

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const stopStart = router.on('start', ({ detail: { visit } }) => {
            if (
                visit.prefetch ||
                visit.method !== 'get' ||
                visit.url.pathname === window.location.pathname
            ) {
                return;
            }

            activeVisit.current = visit.id;
            clearTimeout(timer);
            timer = setTimeout(() => setDestination(visit.url.pathname), 200);
        });
        const stopFinish = router.on('finish', ({ detail: { visit } }) => {
            if (activeVisit.current !== visit.id) {
                return;
            }

            activeVisit.current = null;
            clearTimeout(timer);
            setDestination(null);
        });

        return () => {
            clearTimeout(timer);
            stopStart();
            stopFinish();
        };
    }, []);

    if (!destination) {
        return children;
    }

    const list = /^\/(devices|users|audit|catalog)(\/|$)/.test(destination);

    return (
        <div
            className="flex flex-col gap-6 p-4 md:p-6"
            role="status"
            aria-live="polite"
        >
            <span className="sr-only">{t('common.loading')}</span>
            <div className="space-y-3" aria-hidden="true">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-8 w-56 max-w-full" />
                <Skeleton className="h-4 w-96 max-w-full" />
            </div>
            <div
                className={
                    list ? 'space-y-3' : 'grid grid-cols-1 gap-4 lg:grid-cols-2'
                }
                aria-hidden="true"
            >
                {Array.from({ length: list ? 5 : 4 }, (_, index) => (
                    <div
                        className="space-y-4 rounded-xl border p-5"
                        key={index}
                    >
                        <Skeleton className="h-5 w-2/5" />
                        <Skeleton className="h-4 w-4/5" />
                        {!list && <Skeleton className="h-12 w-full" />}
                    </div>
                ))}
            </div>
        </div>
    );
}
