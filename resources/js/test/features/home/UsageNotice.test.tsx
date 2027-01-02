import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MaestroAppearance } from '@/features/maestro/savedMaestro';
import type { Usage } from '@/features/usage/usage';
import Home from '@/pages/Home';
import { renderPage } from '../../support/app';
import { stubBrowser } from '../../support/dom';
import { shared, signedIn } from '../../support/inertia';
import { monthUsage } from '../../support/usage';

vi.mock('@inertiajs/react', async () => (await import('../../support/inertia')).inertia);

const maestro: MaestroAppearance = {
    name: 'Nina',
    shape: 'ball',
    eyeColor: '#17b765',
    eyes: null,
    skin: null,
    hasDrawing: false,
};

const near = monthUsage({ state: 'near', percent: 86 });
const reached = monthUsage({ state: 'reached', percent: 100 });

function open(usage: Usage | undefined, workspace = 7) {
    shared.usage = usage;
    shared.workspace = { id: workspace, name: 'Acme', role: 'owner' };

    return renderPage(<Home maestro={maestro} dictation={false} />);
}

const notice = () => screen.queryByRole('region', { name: 'Aviso do Nina' });

beforeEach(() => {
    stubBrowser();
    localStorage.clear();
    shared.auth = { user: signedIn };
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    shared.auth = { user: null };
    shared.workspace = null;
    shared.usage = undefined;
});

describe('what the maestro says of its limit', () => {
    it('is nothing while there is room, without a limit, or to who does not run the workspace', () => {
        for (const usage of [monthUsage(), monthUsage({ state: 'uncapped', percent: 0 }), undefined]) {
            const { unmount } = open(usage);
            expect(notice()).toBeNull();
            unmount();
        }
    });

    it('comes near the limit, with what happens there and the way to the usage', () => {
        open(near);

        expect(notice()).toHaveTextContent(
            /Já usei 86% do limite deste mês\. Se chegar a 100%, paro até 1 de fevereiro\./,
        );
        expect(screen.getByRole('link', { name: 'Ver consumo' })).toHaveAttribute('href', '/settings/usage');
    });

    it('stays closed on the next visit, and comes back when it stops or another month is near its end', async () => {
        const user = userEvent.setup();
        const first = open(near);
        await user.click(screen.getByRole('button', { name: 'Fechar o aviso' }));
        expect(notice()).toBeNull();
        first.unmount();

        const second = open(near);
        expect(notice()).toBeNull();
        second.unmount();

        const third = open(reached);
        expect(notice()).toHaveTextContent(/Usei todo o limite deste mês e parei\. Volto em 1 de fevereiro\./);
        third.unmount();

        open({ ...near, start: '2027-02-01', renews: '2027-03-01' });
        expect(notice()).toHaveTextContent(/1 de março/);
    });

    it('is closed in one workspace alone', async () => {
        const user = userEvent.setup();
        const first = open(near);
        await user.click(screen.getByRole('button', { name: 'Fechar o aviso' }));
        first.unmount();

        open(near, 8);
        expect(notice()).toBeVisible();
    });

    it('closes even where the browser refuses its storage', async () => {
        const user = userEvent.setup();
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('refused');
        });
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('refused');
        });
        open(near);

        await user.click(screen.getByRole('button', { name: 'Fechar o aviso' }));

        expect(notice()).toBeNull();
    });
});
