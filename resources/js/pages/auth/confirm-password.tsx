import { Form, Head } from '@inertiajs/react';
import InputError from '@/components/input-error';
import PasswordInput from '@/components/password-input';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import PasskeyVerify from '@/components/passkey-verify';
import { useI18n } from '@/i18n';

export default function ConfirmPassword() {
    const { t } = useI18n();

    return (
        <>
            <Head title={t('auth.confirm_head')} />

            <PasskeyVerify
                routes={{
                    options: {
                        url: '/passkeys/confirm/options',
                        method: 'get',
                    },
                    submit: { url: '/passkeys/confirm', method: 'post' },
                }}
                label={t('auth.confirm_with_passkey')}
                loadingLabel={t('auth.confirming')}
                separator={t('auth.or_confirm_password')}
            />

            <Form
                action="/user/confirm-password"
                method="post"
                resetOnSuccess={['password']}
            >
                {({ processing, errors }) => (
                    <div className="space-y-6">
                        <div className="grid gap-2">
                            <Label htmlFor="password">
                                {t('auth.password')}
                            </Label>
                            <PasswordInput
                                id="password"
                                name="password"
                                placeholder={t('auth.password')}
                                autoComplete="current-password"
                                autoFocus
                            />

                            <InputError message={errors.password} />
                        </div>

                        <div className="flex items-center">
                            <Button
                                className="w-full"
                                disabled={processing}
                                data-test="confirm-password-button"
                            >
                                {processing && <Spinner />}
                                {t('auth.confirm_password')}
                            </Button>
                        </div>
                    </div>
                )}
            </Form>
        </>
    );
}

ConfirmPassword.layout = {
    title: 'auth.confirm_title',
    description: 'auth.confirm_description',
};
