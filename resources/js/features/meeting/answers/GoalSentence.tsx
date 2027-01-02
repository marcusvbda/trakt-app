import type { Meeting } from '@/features/meeting/meeting';

/** Splits the text around the excerpts, each found once and none inside another. */
function around(text: string, excerpts: readonly string[]) {
    const found = excerpts
        .map((excerpt) => ({ at: excerpt ? text.indexOf(excerpt) : -1, length: excerpt.length }))
        .filter(({ at }) => at >= 0)
        .sort((a, b) => a.at - b.at);
    const parts: { text: string; marked: boolean }[] = [];
    let end = 0;
    for (const { at, length } of found) {
        if (at < end) {
            continue;
        }
        parts.push({ text: text.slice(end, at), marked: false }, { text: text.slice(at, at + length), marked: true });
        end = at + length;
    }
    parts.push({ text: text.slice(end), marked: false });

    return parts.filter((part) => part.text !== '');
}

/** What the person asked for, with what was understood of it. */
export function GoalSentence({ goal }: { goal: Meeting['goal'] }) {
    return (
        <p className="goal">
            {around(goal.text, goal.understood).map((part, index) =>
                part.marked ? <mark key={index}>{part.text}</mark> : part.text,
            )}
        </p>
    );
}

interface RewrittenGoalProps {
    goal: Meeting['goal'];
    /** The sentence as the choice makes it, with `{from}` and `{to}` in it. */
    rewritten?: string;
    from?: number;
    to?: number;
}

/** A vague goal, and the same one as it reads with the person's choice. */
export function RewrittenGoal({ goal, rewritten, from, to }: RewrittenGoalProps) {
    const numbers: Record<string, number | undefined> = { '{from}': from, '{to}': to };

    return (
        <div className="goal-rewritten">
            <p>
                {around(goal.text, [goal.unclear]).map((part, index) =>
                    part.marked ? (
                        <mark key={index} data-unclear>
                            {part.text}
                        </mark>
                    ) : (
                        part.text
                    ),
                )}
            </p>
            {/* Its place is kept, so that the options do not move under the finger. */}
            <p className="goal" aria-live="polite">
                {rewritten
                    ?.split(/(\{from\}|\{to\})/)
                    .map((part, index) => (part in numbers ? <mark key={index}>{numbers[part] ?? '…'}</mark> : part))}
            </p>
        </div>
    );
}
