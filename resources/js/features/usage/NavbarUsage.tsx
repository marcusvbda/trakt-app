import { usePage } from '@inertiajs/react';
import { lazy, Suspense } from 'react';
import { UsageLink } from '@/features/usage/UsageLink';
import type { SharedProps } from '@/types/page';

// What floats is heavy, so it comes after the page. The link works meanwhile.
const UsageCard = lazy(() => import('@/features/usage/UsageCard').then((loaded) => ({ default: loaded.UsageCard })));

/** The month's usage in the bar, for who the server sends it to. Without a limit there is nothing to follow. */
export function NavbarUsage() {
    const { usage } = usePage<SharedProps & Record<string, unknown>>().props;

    return usage && usage.state !== 'uncapped' ? (
        <Suspense fallback={<UsageLink usage={usage} />}>
            <UsageCard usage={usage} />
        </Suspense>
    ) : null;
}
