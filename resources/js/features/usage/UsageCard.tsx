import { Link } from '@inertiajs/react';
import { ChevronRight } from 'lucide-react';
import { HoverCard } from 'radix-ui';
import { Trans, useTranslation } from 'react-i18next';
import { arc } from '@/features/usage/ring';
import { nearPercent, type Usage } from '@/features/usage/usage';
import { UsageLink } from '@/features/usage/UsageLink';
import { dayText } from '@/lib/day';

const center = 74;
const radius = 58;
/** Between two parts of the ring, as a share of the turn. */
const gap = 0.45;
const dots = Array.from({ length: 90 }, (_, index) => (index / 90) * 100);

/** The month as a ring, with a part for each kind of work. The list beside it has the same numbers. */
function Ring({ percent, kinds }: Usage) {
    const starts = kinds.map((_, index) => kinds.slice(0, index).reduce((sum, kind) => sum + kind.percent, 0));

    return (
        <svg aria-hidden viewBox="0 0 148 148">
            {dots.map((at) => (
                <path
                    key={at}
                    d={arc(center, radius + 14, at, at + 0.02)}
                    className="usage-ring-dot"
                    data-used={at < percent || undefined}
                />
            ))}
            <circle cx={center} cy={center} r={radius} className="usage-ring-track" />
            {kinds.map(
                ({ kind, percent: share }, index) =>
                    share > 0 && (
                        <path
                            key={kind}
                            d={arc(
                                center,
                                radius,
                                (starts[index] ?? 0) + gap / 2,
                                (starts[index] ?? 0) + share - gap / 2,
                            )}
                            className="usage-ring-part"
                            data-kind={kind}
                        />
                    ),
            )}
            <path d={arc(center, radius + 1.5, nearPercent, nearPercent + 0.35)} className="usage-ring-mark" />
        </svg>
    );
}

/**
 * `UsageLink`, and its details while the pointer or the focus is on it. A finger has no such moment: it
 * follows the link, whose page says the same.
 */
export function UsageCard({ usage }: { usage: Usage }) {
    const { t, i18n } = useTranslation();
    const day = dayText(usage.renews, i18n.language);

    return (
        <HoverCard.Root openDelay={120} closeDelay={180}>
            <HoverCard.Trigger asChild>
                <UsageLink usage={usage} />
            </HoverCard.Trigger>
            <HoverCard.Portal>
                <HoverCard.Content
                    align="end"
                    alignOffset={-52}
                    sideOffset={20}
                    collisionPadding={16}
                    className="usage-card"
                    data-usage={usage.state}
                >
                    <p className="usage-card-head">
                        <b>{t('settings.usage.title')}</b>
                        <span>{t(`settings.usage.state.${usage.state}`)}</span>
                    </p>
                    <div className="usage-card-body">
                        <div className="usage-card-ring">
                            <Ring {...usage} />
                            <p>
                                <b>{t('settings.usage.percent', { value: usage.percent })}</b>
                                <span>{t('settings.usage.ofLimitShort')}</span>
                            </p>
                        </div>
                        <ul>
                            {usage.kinds.map(({ kind, percent }) => (
                                <li key={kind} data-kind={kind}>
                                    <span>{t(`settings.usage.kinds.${kind}`)}</span>
                                    <b>{t('settings.usage.percent', { value: percent })}</b>
                                </li>
                            ))}
                        </ul>
                    </div>
                    <p className="usage-card-foot">
                        <span>
                            <Trans i18nKey="settings.usage.renewsOn" values={{ day }} components={[<b key="day" />]} />
                        </span>
                        <Link href="/settings/usage">
                            {t('settings.usage.see')}
                            <ChevronRight aria-hidden />
                        </Link>
                    </p>
                </HoverCard.Content>
            </HoverCard.Portal>
        </HoverCard.Root>
    );
}
