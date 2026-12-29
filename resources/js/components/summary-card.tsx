import { Link } from '@inertiajs/react';
import type { ComponentType } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/utils';

type Tone = 'success' | 'neutral' | 'warning' | 'danger';

const toneClasses: Record<Tone, string> = {
    success: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    neutral: 'bg-muted text-muted-foreground',
    warning: 'bg-amber-500/10 text-amber-700 dark:text-amber-400',
    danger: 'bg-red-500/10 text-red-600 dark:text-red-400',
};

// Shared indicator tile. Warning and danger tones apply only to non-zero values.
export function SummaryCard({
    icon: Icon,
    label,
    value,
    tone,
    href,
}: {
    icon: ComponentType<{ className?: string }>;
    label: string;
    value: number;
    tone: Tone;
    href?: string;
}) {
    const { formatNumber } = useI18n();
    const effectiveTone =
        (tone === 'warning' || tone === 'danger') && value === 0
            ? 'neutral'
            : tone;
    const card = (
        <Card
            className={cn(
                'h-full gap-0 py-0',
                href && 'transition-colors hover:border-primary/50',
            )}
        >
            <CardContent className="flex flex-col gap-2 p-4 min-[480px]:flex-row min-[480px]:items-start min-[480px]:justify-between min-[480px]:gap-3 sm:p-5">
                <div className="min-w-0">
                    <p className="text-sm text-muted-foreground">{label}</p>
                    <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl">
                        {formatNumber(value)}
                    </p>
                </div>
                <span
                    className={cn(
                        'order-first grid size-8 shrink-0 place-items-center rounded-lg min-[480px]:order-last min-[480px]:size-10 min-[480px]:rounded-xl',
                        toneClasses[effectiveTone],
                    )}
                >
                    <Icon className="size-5" />
                </span>
            </CardContent>
        </Card>
    );

    return href ? (
        <Link
            href={href}
            className="rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        >
            {card}
        </Link>
    ) : (
        card
    );
}
