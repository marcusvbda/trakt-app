import type { Autonomy } from '@/features/onboarding/schemas';
import type { Usage } from '@/features/usage/usage';
import type { WorkspaceRole } from '@/lib/role';

/** A workspace the signed-in person belongs to. */
export interface WorkspaceAccess {
    id: number;
    name: string;
    role: WorkspaceRole;
    /** Themes the signed-in application. */
    accentColor?: string | null;
    /** Behind the logo's initials. Null follows the accent color. */
    logoColor?: string | null;
    logoUrl?: string | null;
    /** What the person is called in the team. Sent for the one in use. */
    position?: string | null;
}

export interface SharedProps {
    appName: string;
    auth: {
        user: { id: number; name: string; email: string; avatarColor: string | null; avatarUrl: string | null } | null;
    };
    /** The one in use. */
    workspace: WorkspaceAccess | null;
    /** Every one they can enter, the one in use included. */
    workspaces: WorkspaceAccess[];
    /** What the settings' places show of each choice. Sent to who runs the workspace, in the settings alone. */
    summary?: {
        maestroName: string;
        autonomy: Autonomy;
        columns: number;
        people: number;
    };
    /** Of the AI, this month. Sent to who runs the workspace. */
    usage?: Usage;
    canCreateWorkspace: boolean;
}
