import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { RequestError } from '@/components/form/RequestError';
import { AskField } from '@/features/conversation/AskField';
import { useDictation } from '@/features/dictation/useDictation';
import type { Briefing, HomeRole } from '@/features/home/briefing';
import { DayLine } from '@/features/home/DayLine';
import { greetingAt } from '@/features/home/greeting';
import { PendingList } from '@/features/home/PendingList';
import { UsageNotice } from '@/features/home/UsageNotice';
import { useUsageNotice } from '@/features/home/useUsageNotice';
import type { MaestroAppearance } from '@/features/maestro/savedMaestro';
import { useTellMaestro } from '@/features/meeting/requests';
import type { Usage } from '@/features/usage/usage';
import { capitalized } from '@/lib/day';
import { firstName } from '@/lib/personName';
import { useNumberWord } from '@/lib/useNumberWord';
import { useUnfinished } from '@/lib/useUnfinished';

const StandingMaestro = lazy(() =>
    import('@/features/maestro/StandingMaestro').then((loaded) => ({ default: loaded.StandingMaestro })),
);

/** How much waits for the person, in one sentence. */
function useSummary(role: HomeRole, count: number) {
    const { t, i18n } = useTranslation();
    const numberWord = useNumberWord();

    if (count === 0) {
        return t('home.summary.clear');
    }
    const sentence = t(`home.summary.${role}`, { count, number: numberWord(count) });

    // The number may open the sentence.
    return capitalized(sentence, i18n.language);
}

interface HomeScreenProps {
    role: HomeRole;
    /** The full name of who is signed in. */
    person: string;
    maestro: MaestroAppearance;
    /** The workspace's color. */
    accent: string;
    briefing: Briefing;
    /** The device's clock, in milliseconds. */
    now: number;
    /** Whether the server can turn speech into text. */
    dictation: boolean;
    /** Of the workspace, this month. Only who runs it has it. */
    usage?: Usage;
    workspaceId?: number;
}

/** The home, the same for both roles but for its words: what waits for the person, their day, and the maestro. */
export function HomeScreen({
    role,
    person,
    maestro,
    accent,
    briefing,
    now,
    dictation,
    usage,
    workspaceId,
}: HomeScreenProps) {
    const { t } = useTranslation();
    const unfinished = useUnfinished();
    const voice = useDictation(dictation);
    const tell = useTellMaestro();
    const { pending, day } = briefing;
    const summary = useSummary(role, pending.length);
    const notice = useUsageNotice(workspaceId, usage);

    return (
        <main className="home">
            <div className="maestro-stage home-stage">
                {/* Its place is kept while it is on its way. */}
                <div aria-hidden className="home-stage-maestro">
                    <Suspense>
                        <StandingMaestro
                            maestro={maestro}
                            accent={accent}
                            mood={usage?.state === 'reached' ? 'downcast' : undefined}
                        />
                    </Suspense>
                </div>
                {notice && <UsageNotice notice={notice} name={maestro.name} />}
            </div>
            <div className="home-talk">
                <h1>
                    {t(`home.greeting.${greetingAt(new Date(now).getHours())}`, { name: firstName(person) })}{' '}
                    <span>{summary}</span>
                </h1>
                {pending.length > 0 ? (
                    <PendingList items={pending} role={role} />
                ) : (
                    <p className="home-clear">{t('home.clearHint')}</p>
                )}
            </div>
            <DayLine day={day} now={now} maestroName={maestro.name} />
            <AskField
                label={t(`home.ask.${role}.label`, { maestro: maestro.name })}
                placeholder={t(`home.ask.${role}.label`, { maestro: maestro.name })}
                shortPlaceholder={t(`home.ask.${role}.short`)}
                // What they typed stays, unless it opens a meeting.
                onSend={(message) => {
                    // Only who runs the workspace starts a project.
                    if (role === 'operator') {
                        unfinished('home-send-message');

                        return;
                    }
                    tell.mutate(message, {
                        onSuccess: ({ meeting }) => {
                            if (!meeting) {
                                unfinished('home-send-message');
                            }
                        },
                    });
                }}
                sending={tell.isPending}
                dictation={voice}
                error={<RequestError error={tell.error} />}
            />
        </main>
    );
}
