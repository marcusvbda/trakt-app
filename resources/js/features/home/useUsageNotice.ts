import { useState } from 'react';
import type { Usage } from '@/features/usage/usage';

const keyOf = (workspaceId: number) => `usage-notice:${workspaceId}`;

// A browser may refuse its storage. The notice then comes back on the next visit.
function read(workspaceId: number) {
    try {
        return localStorage.getItem(keyOf(workspaceId));
    } catch {
        return null;
    }
}

function write(workspaceId: number, value: string) {
    try {
        localStorage.setItem(keyOf(workspaceId), value);
    } catch {
        // See above.
    }
}

/**
 * Whether the maestro has something to say of the month. Closing it lasts for the state it was about, so
 * it speaks again when it stops, and in another month.
 */
export function useUsageNotice(workspaceId: number | undefined, usage: Usage | undefined) {
    const [closed, setClosed] = useState(() => (workspaceId === undefined ? null : read(workspaceId)));
    if (workspaceId === undefined || !usage || (usage.state !== 'near' && usage.state !== 'reached')) {
        return null;
    }
    const about = `${usage.start}:${usage.state}`;
    if (closed === about) {
        return null;
    }

    return {
        state: usage.state,
        percent: usage.percent,
        renews: usage.renews,
        close: () => {
            write(workspaceId, about);
            setClosed(about);
        },
    };
}

export type UsageNoticeContent = NonNullable<ReturnType<typeof useUsageNotice>>;
