import type { Proposal, ProposalPerson, ProposalTask } from '@/features/meeting/proposal/proposal';
import type { Day, Stretch } from '@/lib/day';

/*
 * Where everything of the plan goes, in pixels. Weekends take no room: a week is
 * its five days.
 */

/** Less than this and a day cannot be told from the next: the drawing scrolls instead. */
const narrowestDay = 12;
/** What is left after the last day, for its light and its label. */
const margin = 52;
const bar = 10;
/** A name and its dates, one over the other. */
const lane = 44;
/** From a bar to its words. */
const near = 10;
/** From the top of a row to its bar: the person's name is beside it. */
const headroom = 26;
const between = 12;
/** Below the bars of a row whose words are above them. */
const under = 34;
/** Above the first row: the days. */
const header = 56;
/** Below the last one: the names of the holidays. */
const footer = 32;
/** Roughly what a letter takes, in a title and in its dates. */
const titleLetter = 7.8;
const noteLetter = 7;
const room = 14;
/** The closest that two dates at the top can be. */
const tickRoom = 52;

/** Days since a Monday long ago. */
const numberOf = (day: Day) => Date.parse(`${day}T00:00:00Z`) / 86_400_000 + 3;
const dayOf = (number: number): Day => new Date((number - 3) * 86_400_000).toISOString().slice(0, 10);

/** How many weekdays come before a day. A weekend counts as the Monday after it. */
const weekdaysBefore = (number: number) => Math.floor(number / 7) * 5 + Math.min(number % 7, 5);

export interface Drawn {
    key: string;
    kind: 'task' | 'dropped' | 'absence';
    title: string;
    stretch: Stretch;
    task?: ProposalTask;
    /** The bar. */
    x: number;
    width: number;
    y: number;
    /** Where the words go, and from which of their edges. */
    words: { x: number; y: number; from: 'start' | 'end' };
    /** From the bar to words that had to go further. */
    leader: number;
    /** Where the bar was. */
    before?: { x: number; width: number };
}

interface Row {
    person: ProposalPerson;
    top: number;
    height: number;
    /** The middle of the first bar. */
    y: number;
    items: Drawn[];
}

export interface Timeline {
    width: number;
    height: number;
    deadline: number;
    /** Where the lit path reaches the deadline. */
    arrival: number;
    ticks: { day: Day; x: number; month: boolean; shown: boolean }[];
    closed: { name: string; x: number; width: number }[];
    rows: Row[];
    /** The lit path between one bar and the next. */
    path: string[];
}

interface Span {
    from: number;
    to: number;
}

const overlaps = (a: Span, b: Span) => a.from < b.to && b.from < a.to;

/** The first line in which nothing is in the way. It keeps the place. */
function settle(lines: Span[][], span: Span) {
    const free = lines.findIndex((line) => !line.some((other) => overlaps(other, span)));
    const index = free < 0 ? lines.length : free;
    (lines[index] ??= []).push(span);

    return index;
}

/** From the end of a bar to the start of the next one. */
function link(from: { x: number; y: number }, to: { x: number; y: number }) {
    if (from.y === to.y) {
        return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
    }
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const bend = Math.min(14, Math.abs(to.y - from.y) / 3);

    return [
        `M ${from.x} ${from.y}`,
        `C ${from.x + bend} ${from.y} ${from.x + bend * 0.6} ${middle.y - (middle.y - from.y) / 2} ${middle.x} ${middle.y}`,
        `S ${to.x - bend} ${to.y} ${to.x} ${to.y}`,
    ].join(' ');
}

/** `say` is what the label of some days reads, whose size decides where it fits. */
export function drawTimeline(plan: Proposal, available: number, say: (days: Stretch) => string): Timeline {
    const first = Math.floor(numberOf(plan.start) / 7) * 7;
    const origin = weekdaysBefore(first);
    const last = numberOf(plan.deadline);
    const count = weekdaysBefore(last) - origin + 1;
    const day = Math.max(narrowestDay, (available - margin) / count);
    const startOf = (date: Day) => (weekdaysBefore(numberOf(date)) - origin) * day;
    const endOf = (date: Day) => {
        const number = numberOf(date);

        return (weekdaysBefore(number) - origin + (number % 7 < 5 ? 1 : 0)) * day;
    };
    const place = ({ start, end }: Stretch) => {
        const x = startOf(start);

        // A little is left between one bar and the next.
        return { x, width: Math.max(endOf(end) - x - Math.min(4, day / 4), 6) };
    };
    const deadline = count * day;
    const width = count * day + margin;

    let top = header;
    const rows = plan.people.map((person, index): Row => {
        // The path leaves the first row downwards, so its words go above it.
        const above = index === 0;
        const things = [
            ...plan.tasks
                .filter((task) => task.person === person.id)
                .map((task) => ({ kind: 'task' as const, task, ...task })),
            ...plan.dropped
                .filter((task) => task.person === person.id)
                .map((task) => ({ kind: 'dropped' as const, ...task })),
            ...plan.absences
                .filter((absence) => absence.person === person.id)
                .map((absence) => ({
                    kind: 'absence' as const,
                    key: `away-${absence.start}`,
                    title: absence.reason,
                    ...absence,
                })),
        ].sort((a, b) => a.start.localeCompare(b.start));

        const tracks: Span[][] = [[]];
        const lanes: Span[][][] = [];
        const placed = things.map((thing) => {
            const box = place(thing);
            // Nobody works while away, so an absence is never in the way of a bar.
            const track =
                thing.kind === 'absence' ? 0 : settle(tracks, { from: box.x, to: box.x + Math.max(box.width, 1) });
            const size =
                Math.max(
                    thing.title.length * titleLetter,
                    thing.kind === 'absence'
                        ? 0
                        : say(thing).length * noteLetter * (thing.kind === 'task' && thing.before ? 2.1 : 1),
                ) + room;
            const fits = box.x + size <= deadline;
            const from = fits ? box.x : Math.max(0, box.x + box.width - size);

            return {
                thing,
                box,
                track,
                lane: settle((lanes[track] ??= []), { from, to: from + size }),
                words:
                    fits || from === 0
                        ? { x: from, from: 'start' as const }
                        : { x: box.x + box.width, from: 'end' as const },
            };
        });

        // Each track has its bar, and its words on one side.
        const offsets: number[] = [];
        let bottom = top;
        for (const [track] of tracks.entries()) {
            const words = Math.max(lanes[track]?.length ?? 0, 1) * lane + near;
            const before = above ? words : track === 0 ? headroom : near;
            offsets.push(bottom + before + bar / 2);
            bottom += before + bar + (above ? under : words);
        }
        const height = Math.max(bottom - top, offsets[0] - top + headroom);
        const row = {
            person,
            top,
            height,
            y: offsets[0],
            items: placed.map(({ thing, box, track, words, ...rest }): Drawn => {
                const y = offsets[track];
                const away = rest.lane * lane;

                return {
                    key: thing.key,
                    kind: thing.kind,
                    title: thing.title,
                    stretch: { start: thing.start, end: thing.end },
                    task: thing.kind === 'task' ? thing.task : undefined,
                    ...box,
                    y,
                    words: { ...words, y: above ? y - bar / 2 - near - away - lane + 6 : y + bar / 2 + near + away },
                    leader: away,
                    before: thing.kind === 'task' && thing.before ? place(thing.before) : undefined,
                };
            }),
        };
        top += height + between;

        return row;
    });

    const bars = new Map(rows.flatMap((row) => row.items).map((item) => [item.key, item]));
    const lit = plan.path.flatMap((key) => bars.get(key) ?? []);
    const arrival = lit.at(-1)?.y ?? header;
    const step = Math.ceil(tickRoom / (day * 5));
    let month = '';
    const ticks = Array.from({ length: Math.ceil(count / 5) }, (_, week) => {
        const date = dayOf(first + week * 7);
        const x = week * 5 * day;
        const shown = week % step === 0 && deadline - x > 84;
        const changes = shown && date.slice(0, 7) !== month;
        month = changes ? date.slice(0, 7) : month;

        return { day: date, x, month: changes, shown };
    });

    return {
        width,
        height: top - between + footer,
        deadline,
        arrival,
        ticks,
        closed: plan.closed.map(({ name, ...days }) => ({
            name,
            x: startOf(days.start),
            width: endOf(days.end) - startOf(days.start),
        })),
        rows,
        path: lit.map((item, index) => {
            const next = lit[index + 1];

            return link(
                { x: item.x + item.width, y: item.y },
                next ? { x: next.x, y: next.y } : { x: deadline, y: item.y },
            );
        }),
    };
}
