import type { Day } from '@/lib/day';

/** From which share of the limit the server calls it near. The meters mark it. */
export const nearPercent = 80;

export type UsageState = 'within' | 'near' | 'reached' | 'uncapped';

/** What the workspace used this month. It never has an amount of money: what the AI costs is internal. */
export interface Usage {
    state: UsageState;
    start: Day;
    renews: Day;
    /** Of the month's limit. 0 when there is none. */
    percent: number;
    /** What it was for. They add up to `percent`. */
    kinds: { kind: 'meetings' | 'plans' | 'dictations' | 'others'; percent: number }[];
}
