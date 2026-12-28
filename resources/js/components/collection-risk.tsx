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
