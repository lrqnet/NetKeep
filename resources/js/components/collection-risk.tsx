import { useI18n } from '@/i18n';

export type RiskLevel = 'normal' | 'warning' | 'critical';

// Collections more often than every 15 minutes or timeouts over 3 minutes can overload devices.
export function intervalRisk(seconds: number): RiskLevel {
    return seconds < 900 ? 'critical' : seconds < 3600 ? 'warning' : 'normal';
}

export function timeoutRisk(seconds: number): RiskLevel {
    return seconds > 180 ? 'critical' : seconds > 60 ? 'warning' : 'normal';
}

export function concurrencyRisk(threads: number): RiskLevel {
    return threads > 10 ? 'critical' : threads > 5 ? 'warning' : 'normal';
}

const riskStyles: Record<RiskLevel, string> = {
    normal: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    warning:
        'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
    critical: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
};

export function RiskCard({
    label,
    level,
}: {
    label: string;
    level: RiskLevel;
}) {
    const { t } = useI18n();

    return (
        <div className={`rounded-lg border p-3 ${riskStyles[level]}`}>
            <p className="text-xs">{label}</p>
            <p className="mt-1 font-semibold">{t(`risk.${level}`)}</p>
        </div>
    );
}

const riskOrder: RiskLevel[] = ['normal', 'warning', 'critical'];

export function highestRisk(levels: RiskLevel[]): RiskLevel {
    return levels.reduce<RiskLevel>(
        (highest, level) =>
            riskOrder.indexOf(level) > riskOrder.indexOf(highest)
                ? level
                : highest,
        'normal',
    );
}

// Panels stay neutral while every value is normal, so red is reserved for real risk.
export const riskPanelStyles: Record<
    RiskLevel,
    { container: string; title: string }
> = {
    normal: {
        container: 'border-border bg-muted/30',
        title: 'text-foreground',
    },
    warning: {
        container: 'border-amber-500/40 bg-amber-500/5',
        title: 'text-amber-800 dark:text-amber-300',
    },
    critical: {
        container: 'border-red-500/50 bg-red-500/5',
        title: 'text-red-700 dark:text-red-300',
    },
};
