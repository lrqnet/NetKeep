import { Link, usePage } from '@inertiajs/react';
import { ShieldAlert } from 'lucide-react';
import { BrandMark } from '@/components/brand-header';
import { LanguageSelector } from '@/components/language-selector';
import { useI18n } from '@/i18n';
import type { AuthLayoutProps } from '@/types';

export default function AuthSimpleLayout({
    children,
    title,
    description,
}: AuthLayoutProps) {
    const { unsafeHttpIpLogin } = usePage().props;
    const { t } = useI18n();

    return (
        <div className="flex min-h-svh flex-col bg-background p-6 md:p-10">
            <div className="flex justify-end">
                <LanguageSelector />
            </div>
            <div className="flex flex-1 items-center justify-center py-8">
                <div className="w-full max-w-sm">
                    <div className="flex flex-col gap-8">
                        <div className="flex flex-col items-center gap-4">
                            <Link
                                href="/"
                                className="flex flex-col items-center gap-2 font-medium"
                            >
                                <BrandMark />
                                <span className="text-sm font-semibold">
                                    NetKeep
                                </span>
                            </Link>

                            <div className="space-y-2 text-center">
                                <h1 className="text-xl font-medium">{title}</h1>
                                <p className="text-center text-sm text-muted-foreground">
                                    {description}
                                </p>
                            </div>
                        </div>
                        {unsafeHttpIpLogin && (
                            <div className="flex items-start gap-3 rounded-lg border border-red-500 bg-red-600 p-4 text-sm text-white">
                                <ShieldAlert className="mt-0.5 size-5 shrink-0" />
                                <div>
                                    <p className="font-semibold">
                                        {t('system.unsafe_http_banner_title')}
                                    </p>
                                    <p className="mt-1 text-red-50">
                                        {t(
                                            'system.unsafe_http_banner_description',
                                        )}
                                    </p>
                                </div>
                            </div>
                        )}
                        {children}
                    </div>
                </div>
            </div>
        </div>
    );
}
