import { usePage } from '@inertiajs/react';
import { useEffect } from 'react';
import { exampleBriefing } from '@/features/home/exampleBriefing';
import { HomeScreen } from '@/features/home/HomeScreen';
import type { MaestroAppearance } from '@/features/maestro/savedMaestro';
import { AppLayout } from '@/layouts/app/AppLayout';
import { defaultAccent } from '@/lib/accent';
import { prepareToasts } from '@/lib/notify';
import { manages } from '@/lib/role';
import { useMinute } from '@/lib/useMinute';
import type { SharedProps } from '@/types/page';

interface HomeProps {
    maestro: MaestroAppearance;
    /** Whether the server can turn speech into text. */
    dictation: boolean;
}

export default function Home({ maestro, dictation }: HomeProps) {
    const { auth, workspace, usage } = usePage<SharedProps & Record<string, unknown>>().props;
    const now = useMinute();
    // An administrator decides what the owner does, so they read the same words.
    const role = manages(workspace?.role) ? 'owner' : 'operator';
    // Fetched after the screen, so that the first toast is not late.
    useEffect(() => void prepareToasts(), []);

    return (
        <HomeScreen
            // Another workspace starts with its own first item open.
            key={workspace?.id}
            role={role}
            person={auth.user?.name ?? ''}
            maestro={maestro}
            accent={workspace?.accentColor || defaultAccent}
            briefing={exampleBriefing(role, now)}
            now={now}
            dictation={dictation}
            usage={usage}
            workspaceId={workspace?.id}
        />
    );
}

Home.layout = [AppLayout];
