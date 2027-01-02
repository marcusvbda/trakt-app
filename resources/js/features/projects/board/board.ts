import type { Day } from '@/lib/day';

/** A project as `projects.Board` sends it, with only what the person may see. */
export interface ProjectBoard {
    id: number;
    name: string;
    endsOn: Day;
    /** What happens on the last day. */
    endLabel: string;
    today: Day;
    columns: BoardColumn[];
    tasks: BoardTask[];
    people: BoardPerson[];
    /** The task to do first, or 0. */
    next: number;
}

type Place = 'todo' | 'ready' | 'doing' | 'review' | 'done';

interface BoardColumn {
    id: number;
    place: Place;
    name: string;
    /** Null follows the workspace's color. */
    color: string | null;
    description: string;
}

export interface BoardTask {
    id: number;
    columnId: number;
    title: string;
    details: string;
    personId: number | null;
    startsOn: Day;
    endsOn: Day;
    critical: boolean;
}

export interface BoardPerson {
    id: number;
    name: string;
    you: boolean;
    avatarColor: string | null;
    avatarUrl: string | null;
}
