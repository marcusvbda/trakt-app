import type { SentAnswer } from '@/features/conversation/turn';
import type { Proposal } from '@/features/meeting/proposal/proposal';
import type { Day } from '@/lib/day';

/** The meeting as `meetings.View` sends it. Every count of days comes from the server. */
export interface Meeting {
    id: number;
    status: 'thinking' | 'asking' | 'failed' | 'planned' | 'approved' | 'rejected';
    failure?: string;
    round: number;
    title: string;
    goal: { text: string; understood: string[]; unclear: string };
    turn: Turn | null;
    sent: SentAnswer | null;
    topics: Topic[];
    facts: Fact[];
    line: Line;
    stages: Stage[];
    revision: Revision | null;
    /** The questions are over. `plan` is null while the maestro works it out. */
    planning: boolean;
    plan: Proposal | null;
}

export type TurnKind =
    | 'number'
    | 'options'
    | 'date'
    | 'person'
    | 'split'
    | 'yes_no'
    | 'text'
    /** The decision over a day that does not fit. */
    | 'deadline'
    | 'close';

interface Amount {
    label?: string;
    unit: string;
    min: number;
    max: number;
    suggested: number;
}

export interface TurnOption {
    label: string;
    consequence: string;
    amount?: Amount;
    /** What should change, from one number to another. */
    measure?: string;
    /** The person's sentence rewritten, with `{from}` and `{to}` in it. */
    goal?: string;
    goalUnknown?: string;
    routine?: boolean;
}

export interface Halves {
    total: number;
    unit: string;
    left: string;
    right: string;
    suggested: number;
    alternatives: string[];
}

type DayState = 'fits' | 'cut' | 'no' | 'off';

export interface CalendarDay {
    date: Day;
    state: DayState;
    workdays: number;
    /** Null while nothing was estimated. */
    slack: number | null;
}

export interface MeetingPerson {
    id: number;
    name: string;
    you: boolean;
    position: string;
    responsibilities: string;
    avatarColor: string | null;
    avatarUrl: string | null;
    openTasks: number;
    /** The day the first of them ends. */
    nextDue: Day | null;
}

export interface Way {
    way: 'cut' | 'move';
    title: string;
    consequence: string;
    submit: string;
    day: Day;
    needed: number;
    slack: number;
}

export interface Shortage {
    day: Day;
    available: number;
    needed: number;
    missing: number;
    /** A wait is days in which nothing can be done, such as someone's absence. */
    queue: { key: string; name: string; days: number; wait?: boolean }[];
    parallel: string[];
    ways: Way[];
}

/** `turnId` is where it is changed, or 0 for the goal. */
export interface SummaryLine {
    label: string;
    text: string;
    date?: Day;
    turnId: number;
}

export interface Turn {
    id: number;
    kind: TurnKind;
    topic: string;
    speech: string;
    question: string;
    openQuestion: string;
    submit: string;
    number?: Amount;
    options?: TurnOption[];
    split?: Halves;
    calendar?: { days: CalendarDay[]; suggested: Day; tight: string };
    people?: MeetingPerson[];
    suggested?: number;
    shortage?: Shortage;
    summary?: SummaryLine[];
}

/** An answer in the shape its turn asked for. Empty when it was in the person's own words. */
export interface AnswerValue {
    /** The amount, inside an option or on its own, and the left half. */
    number?: number;
    option?: number;
    from?: number;
    to?: number;
    date?: Day;
    person?: number;
    yes?: boolean;
    way?: Way['way'];
}

export interface Topic {
    label: string;
    current: boolean;
    turn?: Turn;
    answer?: SentAnswer;
    value: AnswerValue;
}

export interface Fact {
    key: string;
    text: string;
    state: 'confirmed' | 'open' | 'discarded';
    new: boolean;
    turnId: number;
    deciding: boolean;
}

export interface Milestone {
    key: string;
    label: string;
    /** From 0, today, to 1. */
    at: number;
    date: Day;
    path: string;
    settled: boolean;
    late: number;
    heaviest: boolean;
}

export interface Line {
    today: Day;
    milestones: Milestone[];
    end: { at: number; date?: Day; said: string; label: string; firm: boolean } | null;
    lit: number;
    slack: number | null;
}

export interface Stage {
    key: string;
    name: string;
    days: number;
    corrected: boolean;
}

export interface Revision {
    id: number;
    status: 'thinking' | 'ready' | 'failed';
    failure?: string;
    turnId: number;
    answer: SentAnswer;
    value: AnswerValue;
    speech: string;
    question: string;
    later: { turnId: number; topic: string; kind: TurnKind; text: string; keeps: boolean; note: string }[];
    currentHolds: boolean;
    facts: Fact[];
    line: Line | null;
    short: boolean;
}
