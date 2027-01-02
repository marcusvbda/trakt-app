import { Link, usePage } from '@inertiajs/react';
import { LazyMotion, MotionConfig } from 'motion/react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RequestError } from '@/components/form/RequestError';
import { AppLogo } from '@/components/brand/AppLogo';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Navbar } from '@/components/ui/Navbar';
import { PersonButton } from '@/features/account/PersonButton';
import { useLogout } from '@/features/auth/useLogout';
import { NavbarUsage } from '@/features/usage/NavbarUsage';
import { useWorkspaceAccess } from '@/features/workspace/useWorkspaceAccess';
import { WorkspaceSwitcher } from '@/features/workspace/WorkspaceSwitcher';
import { useAccent } from '@/lib/accent';
import { LeaveGuardContext, useLeaveGuard } from '@/lib/useLeaveGuard';
import { useUnfinished } from '@/lib/useUnfinished';
import type { SharedProps } from '@/types/page';

// The menu's glass is heavy, so it comes after the page.
const PersonMenu = lazy(() =>
    import('@/features/account/PersonMenu').then((loaded) => ({ default: loaded.PersonMenu })),
);

const motionFeatures = () => import('@/features/onboarding/motionFeatures').then((loaded) => loaded.default);

/**
 * The frame of the signed-in application: the bar above, themed with the current
 * workspace's accent, and the warning before something not saved is lost. It
 * stays mounted from page to page.
 */
export function AppLayout({ children }: { children: ReactNode }) {
    const page = usePage<SharedProps & Record<string, unknown>>();
    const { appName, auth, workspace } = page.props;
    const { t } = useTranslation();
    const logout = useLogout();
    const guard = useLeaveGuard();
    const unfinished = useUnfinished();
    useAccent(workspace?.accentColor, 'frame');
    useWorkspaceAccess();
    // A press on the avatar that comes before its menu is kept, and opens it once it arrives.
    const [askedForMenu, setAskedForMenu] = useState(false);

    const user = auth.user;
    const path = page.url.split(/[?#]/)[0];
    const inSettings = path.startsWith('/settings');
    const signOut = () => guard.confirm(() => logout.mutate(undefined, { onError: guard.rearm }));

    return (
        <LeaveGuardContext.Provider value={guard}>
            <LazyMotion features={motionFeatures} strict>
                <MotionConfig reducedMotion="user">
                    <div className="shell">
                        <Navbar
                            brand={
                                <Link href="/" className="navbar-brand">
                                    <AppLogo name={appName} />
                                </Link>
                            }
                            context={<WorkspaceSwitcher confirm={guard.confirm} onFailure={guard.rearm} />}
                            label={t('nav.pages')}
                            toggleLabel={t('nav.toggle')}
                            pages={[
                                { href: '/', label: t('nav.home'), current: path === '/' },
                                { href: '/projects', label: t('nav.projects'), current: path.startsWith('/projects') },
                                { label: t('nav.routines'), onSelect: () => unfinished('routines-page') },
                                { href: '/settings', label: t('settings.title'), current: inSettings },
                            ]}
                            end={
                                user && (
                                    <>
                                        <NavbarUsage />
                                        <Suspense
                                            fallback={
                                                <PersonButton account={user} onClick={() => setAskedForMenu(true)} />
                                            }
                                        >
                                            <PersonMenu
                                                account={user}
                                                signingOut={logout.isPending}
                                                onSignOut={signOut}
                                                defaultOpen={askedForMenu}
                                            />
                                        </Suspense>
                                    </>
                                )
                            }
                        />
                        {logout.isError && (
                            <div className="navbar-failure">
                                <RequestError error={logout.error} />
                            </div>
                        )}
                        {children}
                    </div>
                </MotionConfig>
            </LazyMotion>

            <Dialog
                open={guard.leaving}
                onClose={guard.stay}
                title={t('settings.leave.title')}
                description={t('settings.leave.description')}
                closeLabel={t('settings.close')}
                footer={
                    <>
                        <Button variant="secondary" onClick={guard.stay}>
                            {t('settings.leave.stay')}
                        </Button>
                        <Button onClick={guard.leave}>{t('settings.leave.confirm')}</Button>
                    </>
                }
            />
        </LeaveGuardContext.Provider>
    );
}
