import { CircleCheck, Infinity as NoCap, OctagonX, TriangleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '@/components/ui/Badge';
import { nearPercent, type Usage } from '@/features/usage/usage';
import { dayText } from '@/lib/day';

const states = {
    within: { icon: CircleCheck, tone: 'success' },
    near: { icon: TriangleAlert, tone: 'warning' },
    reached: { icon: OctagonX, tone: 'stopped' },
    uncapped: { icon: NoCap, tone: 'neutral' },
} as const satisfies Record<Usage['state'], { icon: typeof CircleCheck; tone: BadgeTone }>;

interface UsageSummaryProps {
    usage: Usage;
    /** The maestro's. */
    name: string;
}

/** What was used, how far it can go, and what happens there. */
export function UsageSummary({ usage, name }: UsageSummaryProps) {
    const { t, i18n } = useTranslation();
    const { state, percent } = usage;
    const { icon: Icon, tone } = states[state];
    const day = dayText(usage.renews, i18n.language);
    const month = new Intl.DateTimeFormat(i18n.language, { month: 'long' }).format(new Date(`${usage.start}T12:00:00`));
    const capped = state !== 'uncapped';

    return (
        <section className="usage" data-state={state}>
            <header className="usage-head">
                <h2>{t('settings.usage.month', { month })}</h2>
                <Badge icon={<Icon aria-hidden />} tone={tone}>
                    {t(`settings.usage.state.${state}`)}
                </Badge>
            </header>
            <p className="usage-spent">
                <b>{capped ? t('settings.usage.percent', { value: percent }) : t('settings.usage.noLimit')}</b>
                {capped && <span>{t('settings.usage.ofLimit')}</span>}
            </p>
            {capped && (
                <div
                    role="meter"
                    aria-label={t('settings.usage.meter')}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={percent}
                    aria-valuetext={t('settings.usage.meterText', { percent })}
                    className="usage-meter"
                >
                    <i style={{ width: `${percent}%` }} />
                    <i aria-hidden className="usage-mark" style={{ left: `${nearPercent}%` }} />
                </div>
            )}
            {capped && (
                <ul aria-label={t('settings.usage.for')} className="usage-kinds">
                    {usage.kinds.map((part) => (
                        <li key={part.kind}>
                            {t(`settings.usage.kinds.${part.kind}`)}
                            <b>{t('settings.usage.percent', { value: part.percent })}</b>
                        </li>
                    ))}
                </ul>
            )}
            {(state === 'near' || state === 'reached') && (
                <div role="status" className="usage-notice">
                    <Icon aria-hidden />
                    <div>
                        <p>{t(`settings.usage.${state}.title`, { name, percent })}</p>
                        <p>{t(`settings.usage.${state}.description`, { name, day })}</p>
                    </div>
                </div>
            )}
            <dl className="usage-facts">
                {capped && (
                    <div>
                        <dt>{t('settings.usage.left')}</dt>
                        <dd>{t('settings.usage.percent', { value: 100 - percent })}</dd>
                    </div>
                )}
                <div>
                    <dt>{t('settings.usage.renews')}</dt>
                    <dd>{day}</dd>
                </div>
            </dl>
        </section>
    );
}
