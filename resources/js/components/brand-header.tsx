import type { ReactNode } from 'react';
import AppLogoIcon from '@/components/app-logo-icon';
import { LanguageSelector } from '@/components/language-selector';
import { cn } from '@/lib/utils';

export function BrandMark({ className }: { className?: string }) {
    return (
        <span
            className={cn(
                'grid size-11 shrink-0 place-items-center rounded-xl bg-emerald-500 text-slate-950',
                className,
            )}
        >
            <AppLogoIcon className="size-8" />
        </span>
    );
}

// Shared header for screens rendered outside the application shell.
export function BrandHeader({
    subtitle,
    actions,
    className,
}: {
    subtitle?: string;
    actions?: ReactNode;
    className?: string;
}) {
    return (
        <div
            className={cn(
                'flex flex-wrap items-center justify-between gap-3',
                className,
            )}
        >
            <div className="flex min-w-0 items-center gap-3 text-left">
                <BrandMark />
                <div className="min-w-0">
                    <p className="font-semibold">NetKeep</p>
                    {subtitle && (
                        <p className="text-sm text-muted-foreground">
                            {subtitle}
                        </p>
                    )}
                </div>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
                {actions}
                <LanguageSelector />
            </div>
        </div>
    );
}
