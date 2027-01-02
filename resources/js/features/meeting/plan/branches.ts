import type { Milestone } from '@/features/meeting/meeting';

/** One of the ways the line splits in. Places go from 0 to 1. */
interface Branch {
    name: string;
    /** How far from the line it runs, in halves of the height: -1 is above and 1 below. */
    offset: number;
    milestones: Milestone[];
}

export interface Fork {
    from: number;
    to: number;
    branches: Branch[];
}

/** Where the line divides and comes together, or null when it is a single one. */
export function forkOf(milestones: readonly Milestone[]): Fork | null {
    const names = [...new Set(milestones.map(({ path }) => path).filter(Boolean))];
    if (names.length < 2) {
        return null;
    }
    const divided = milestones.filter(({ path }) => path);
    const first = Math.min(...divided.map(({ at }) => at));
    const last = Math.max(...divided.map(({ at }) => at));
    const shared = milestones.filter(({ path }) => !path);

    return {
        from: Math.max(0, ...shared.map(({ at }) => at).filter((at) => at < first)),
        to: Math.min(1, ...shared.map(({ at }) => at).filter((at) => at > last)),
        branches: names.map((name, index) => ({
            name,
            offset: (index / (names.length - 1)) * 2 - 1,
            milestones: divided.filter(({ path }) => path === name),
        })),
    };
}

/** How much of each end of a branch is its curve. */
function bendOf(from: number, to: number) {
    return Math.min(160, (to - from) / 3);
}

/** Where a mark goes on its branch: never on the curves. All in pixels. */
export function onBranch(place: number, from: number, to: number) {
    const bend = bendOf(from, to);

    return Math.min(to - bend, Math.max(from + bend, place));
}

/** The drawing of a branch that leaves the line and returns to it, in pixels. */
export function branchPath(from: number, to: number, y: number, height: number) {
    const bend = bendOf(from, to);

    return [
        `M ${from} ${height}`,
        `C ${from + bend / 2} ${height} ${from + bend / 2} ${y} ${from + bend} ${y}`,
        `L ${to - bend} ${y}`,
        `C ${to - bend / 2} ${y} ${to - bend / 2} ${height} ${to} ${height}`,
    ].join(' ');
}
