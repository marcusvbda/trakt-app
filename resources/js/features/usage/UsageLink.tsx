import { Link } from '@inertiajs/react';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { arc } from '@/features/usage/ring';
import type { Usage } from '@/features/usage/usage';

type UsageLinkProps = Omit<ComponentProps<typeof Link>, 'href' | 'className' | 'children'> & { usage: Usage };

/** How much of the month is used, in the bar. It leads to the usage of the workspace. */
export function UsageLink({ usage, ...props }: UsageLinkProps) {
    const { t } = useTranslation();
    const { percent, state } = usage;

    return (
        <Link {...props} href="/settings/usage" className="usage-link" data-usage={state}>
            <svg aria-hidden viewBox="0 0 28 28">
                <circle cx="14" cy="14" r="11" className="usage-ring-track" />
                {percent > 0 && <path d={arc(14, 11, 0, percent)} className="usage-ring-used" />}
                <circle cx="14" cy="14" r="3.2" className="usage-ring-core" />
            </svg>
            <span aria-hidden className="usage-link-percent">
                {t('settings.usage.percent', { value: percent })}
            </span>
            <span className="sr-only">{t('nav.usage', { percent, state: t(`settings.usage.state.${state}`) })}</span>
        </Link>
    );
}
