import type { ComponentProps } from 'react';
import { vi } from 'vitest';
import type { Usage } from '@/features/usage/usage';

export const replace = vi.fn();

export const visit = vi.fn((_url: string, options?: { onSuccess: () => void; onFinish: () => void }) => {
    options?.onSuccess();
    options?.onFinish();
});

export const setLayoutProps = vi.fn();

export const reload = vi.fn((options?: Asked) => options?.onFinish?.({ cancelled: false, interrupted: false }));

/** What a page asks of its own address, and how it is told of the end. */
export interface Asked {
    only?: string[];
    reset?: string[];
    data?: Record<string, unknown>;
    replace?: boolean;
    onStart?: () => void;
    onSuccess?: () => void;
    onCancel?: () => void;
    onHttpException?: () => boolean;
    onNetworkError?: () => boolean;
    onFinish?: (visit: { cancelled: boolean; interrupted: boolean }) => void;
}

export const get = vi.fn((_url: string, _query: Record<string, unknown>, _options: Asked) => undefined);

export const cancelAll = vi.fn();

/** What a visit is about to do, as the `before` listeners receive it. */
type Before = (event: { detail: { visit: { url: URL; method: string } } }) => boolean | undefined;

export const listeners = new Set<Before>();

export const on = vi.fn((_event: string, listener: Before) => {
    listeners.add(listener);

    return () => void listeners.delete(listener);
});

/** The title a page asked for. */
export function Head(_props: { title?: string }) {
    return null;
}

interface Workspace {
    id: number;
    name: string;
    role: string;
    accentColor?: string;
    logoColor?: string | null;
    logoUrl?: string | null;
    position?: string | null;
}

interface User {
    id: number;
    name: string;
    email: string;
    avatarColor: string | null;
    avatarUrl: string | null;
}

export const shared: {
    appName: string;
    auth: { user: User | null };
    workspace: Workspace | null;
    workspaces: Workspace[];
    canCreateWorkspace: boolean;
    summary?: {
        maestroName: string;
        autonomy: string;
        columns: number;
        people: number;
    };
    usage?: Usage;
} = {
    appName: 'Sample',
    auth: { user: null },
    workspace: null,
    workspaces: [],
    canCreateWorkspace: false,
};

export const signedIn: User = {
    id: 1,
    name: 'Ana Prado',
    email: 'ana@example.com',
    avatarColor: null,
    avatarUrl: null,
};

/** Stands in for `@inertiajs/react`, which needs a running app. */
export const inertia = {
    router: { visit, get, replace, reload, cancelAll, on },
    setLayoutProps,
    Head,
    usePage: () => ({ props: shared, url: window.location.pathname + window.location.search }),
    Link: (props: ComponentProps<'a'>) => <a {...props} />,
};
