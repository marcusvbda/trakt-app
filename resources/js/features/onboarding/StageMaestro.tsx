import * as m from 'motion/react-m';
import { MaestroCharacter } from '@/components/maestro/MaestroCharacter';
import type { Mood } from '@/components/maestro/maestroMotion';
import { MaestroThreads } from '@/components/maestro/MaestroThreads';
import { drawing } from '@/features/maestro/eyePlacement';
import type { MaestroValues } from '@/features/onboarding/schemas';
import { useEyeDrag } from '@/features/onboarding/useEyeDrag';

interface StageMaestroProps {
    accent: string;
    maestro: MaestroValues;
    mood: Mood;
    /** It conducts while the workspace is made, and stands still as a preview. */
    conducts?: boolean;
    /** The eyes can be dragged, and were. */
    onEyes?: (eyes: MaestroValues['eyes']) => void;
}

/**
 * The maestro as configured, in its rings. Its code comes after the form beside it. It goes inside a
 * `maestro-stage`, which keeps its place meanwhile.
 */
export function StageMaestro({ accent, maestro, mood, conducts = false, onEyes }: StageMaestroProps) {
    // Never the default ball's.
    const adjustable = onEyes && maestro.shape !== 'ball' ? maestro.shape : null;

    // A finger here scrolls the page.
    const drag = useEyeDrag(adjustable && maestro.eyes[adjustable], (eyes) => {
        if (adjustable) {
            onEyes?.({ ...maestro.eyes, [adjustable]: eyes });
        }
    });

    return (
        <>
            <MaestroThreads accent={accent} />
            {/* A new shape arrives with a small bounce. */}
            <m.div
                key={maestro.shape}
                aria-hidden
                className="maestro-stage-character"
                data-adjustable={adjustable ? true : undefined}
                {...drag}
                initial={conducts ? false : { scale: 0.88 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 320, damping: 14 }}
            >
                <MaestroCharacter
                    conducts={conducts}
                    mood={mood}
                    eyeColor={maestro.eyeColor}
                    {...drawing(maestro, maestro.shape)}
                />
            </m.div>
        </>
    );
}
