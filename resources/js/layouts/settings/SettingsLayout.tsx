import { usePage } from '@inertiajs/react';
import { Activity, Bot, Building2, CircleUserRound, Gauge, type LucideIcon, SquareKanban, Users } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Sidebar, type SidebarItem } from '@/components/ui/Sidebar';
import { prepareToasts } from '@/lib/notify';
import { manages } from '@/lib/role';
import type { SharedProps } from '@/types/page';

/** The settings' places beside the section, which stays mounted from one to another. */
export function SettingsLayout({ children }: { children: ReactNode }) {
    const page = usePage<SharedProps & Record<string, unknown>>();
    const { workspace, summary, usage } = page.props;
    const { t } = useTranslation();
    // Fetched while the person edits, so that the toast comes as soon as something is saved.
    useEffect(() => void prepareToasts(), []);

    const item = (name: string, icon: LucideIcon, label: string, value?: string): SidebarItem => ({
        href: `/settings/${name}`,
        label,
        icon,
        value,
        current: page.url.startsWith(`/settings/${name}`),
    });
    const groups = [];
    // The server sends the values to who runs the workspace, and refuses the sections to everyone else.
    if (workspace && manages(workspace.role)) {
        groups.push({
            name: workspace.name,
            items: [
                item('workspace', Building2, t('settings.sections.workspace')),
                item('maestro', Bot, t('settings.sections.maestro'), summary?.maestroName),
                item(
                    'autonomy',
                    Gauge,
                    t('settings.sections.autonomy'),
                    summary && t(`onboarding.autonomy.levels.${summary.autonomy}.label`),
                ),
                item(
                    'usage',
                    Activity,
                    t('settings.sections.usage'),
                    usage && usage.state !== 'uncapped'
                        ? t('settings.usage.percent', { value: usage.percent })
                        : undefined,
                ),
                item('kanban', SquareKanban, t('settings.sections.kanban'), summary && String(summary.columns)),
                item('team', Users, t('settings.sections.team'), summary && String(summary.people)),
            ],
        });
    }
    groups.push({
        name: t('settings.you'),
        items: [item('account', CircleUserRound, t('settings.sections.account'))],
    });

    return (
        <>
            <Sidebar title={t('settings.title')} label={t('settings.nav')} groups={groups} />
            {children}
        </>
    );
}
