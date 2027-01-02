import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import type { Mood } from '@/components/maestro/maestroMotion';
import type { MaestroValues } from '@/features/onboarding/schemas';
import { useSpokenLine } from '@/features/onboarding/useSpokenLine';

const StageMaestro = lazy(() =>
    import('@/features/onboarding/StageMaestro').then((loaded) => ({ default: loaded.StageMaestro })),
);

/** What the panel is about, which decides how the maestro listens. */
type StageStep = 'workspace' | 'maestro' | 'autonomy' | 'you' | 'team' | 'account' | 'usage';

const moods = {
    workspace: 'attentive',
    maestro: 'relaxed',
    autonomy: 'relaxed',
    you: 'attentive',
    team: 'cheerful',
    account: 'attentive',
    usage: 'relaxed',
} as const;

interface OnboardingStageProps {
    step: StageStep;
    /** In place of the step's own. */
    mood?: Mood;
    accent: string;
    maestro: MaestroValues;
    /** The eyes were dragged on the preview. */
    onEyes: (eyes: MaestroValues['eyes']) => void;
    name: string;
    line: string;
}

/** The preview: the maestro as configured, and an example of how it speaks. */
export function OnboardingStage({
    step,
    mood = moods[step],
    accent,
    maestro,
    onEyes,
    name,
    line,
}: OnboardingStageProps) {
    const { t } = useTranslation();
    const spoken = useSpokenLine(line);

    return (
        <div className="maestro-stage" data-step={step}>
            <Suspense>
                <StageMaestro
                    accent={accent}
                    maestro={maestro}
                    mood={mood}
                    onEyes={step === 'maestro' ? onEyes : undefined}
                />
            </Suspense>
            <div className="onboarding-bubble">
                <p className="flex items-baseline justify-between gap-3 text-xs text-subtle">
                    <b className="truncate text-[0.8125rem] font-semibold text-brand">{name}</b>
                    <span className="max-[389px]:hidden">{t('onboarding.preview.label')}</span>
                </p>
                <div className="mt-1.5 grid text-sm leading-normal">
                    <p aria-live="polite" className={spoken.typing ? 'invisible' : undefined}>
                        {spoken.text}
                    </p>
                    {spoken.typing && (
                        <span aria-hidden className="onboarding-dots">
                            <i />
                            <i />
                            <i />
                        </span>
                    )}
                </div>
            </div>
        </div>
    );
}
