import { Link } from '@inertiajs/react';
import { ChevronRight, X } from 'lucide-react';
import { Trans, useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import type { UsageNoticeContent } from '@/features/home/useUsageNotice';
import { dayText } from '@/lib/day';

/** The maestro says that it is about to stop, or that it did. */
export function UsageNotice({ notice, name }: { notice: UsageNoticeContent; name: string }) {
    const { t, i18n } = useTranslation();
    const { state, percent, renews, close } = notice;
    // The day stays on one line.
    const day = dayText(renews, i18n.language).replaceAll(' ', '\u00a0');

    return (
        <section aria-label={t('home.usage.label', { name })} className="home-notice" data-state={state}>
            <p className="home-notice-name">{name}</p>
            <Button variant="ghost" size="icon" aria-label={t('home.usage.close')} onClick={close}>
                <X aria-hidden className="size-4" />
            </Button>
            <p>
                <Trans i18nKey={`home.usage.${state}`} values={{ percent, day }} components={[<b key="share" />]} />
            </p>
            <Link href="/settings/usage">
                {t('settings.usage.see')}
                <ChevronRight aria-hidden />
            </Link>
        </section>
    );
}
