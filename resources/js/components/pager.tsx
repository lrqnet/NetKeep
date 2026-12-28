import { Link } from '@inertiajs/react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

export type PageLinks = {
    current_page: number;
    last_page: number;
    prev_page_url: string | null;
    next_page_url: string | null;
};

export function Pager({
    page,
    className,
    labelClassName = 'text-sm',
    preserveScroll = false,
}: {
    page: PageLinks;
    className?: string;
    labelClassName?: string;
    preserveScroll?: boolean;
}) {
    const { t } = useI18n();

    if (page.last_page <= 1) {
        return null;
    }

    const step = (url: string | null, label: string) =>
        url ? (
            <Button asChild size="sm" variant="outline">
                <Link href={url} preserveScroll={preserveScroll}>
                    {label}
                </Link>
            </Button>
        ) : (
            <Button size="sm" variant="outline" disabled>
                {label}
            </Button>
        );

    return (
        <div
            className={cn(
                'flex flex-wrap items-center justify-between gap-3',
                className,
            )}
        >
            <span className={cn('text-muted-foreground', labelClassName)}>
                {t('common.page_of', {
                    current: page.current_page,
                    total: page.last_page,
                })}
            </span>
            <div className="flex gap-2">
                {step(page.prev_page_url, t('common.previous'))}
                {step(page.next_page_url, t('common.next'))}
            </div>
        </div>
    );
}
