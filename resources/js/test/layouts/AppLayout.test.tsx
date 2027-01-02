import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/layouts/app/AppLayout';
import Account from '@/pages/Settings/Account';
import Workspace from '@/pages/Settings/Workspace';
import { dismissToasts, findToast, pendingFetch, renderPage, stubFetch } from '../support/app';
import { stubBrowser } from '../support/dom';
import { renderSettings } from '../support/frame';
import { listeners, shared, signedIn, visit } from '../support/inertia';
import { inOperation } from '../support/operation';
import { monthUsage } from '../support/usage';

vi.mock('@inertiajs/react', async () => (await import('../support/inertia')).inertia);

// The first load of the menu's code takes longer than a search for it does.
beforeAll(() => import('@/features/account/PersonMenu'));

beforeEach(() => {
    stubBrowser();
    shared.auth = { user: signedIn };
    shared.workspace = { id: 7, name: 'Acme', role: 'owner' };
    shared.summary = { maestroName: 'Nina', autonomy: 'medium', columns: 4, people: 2 };
    shared.usage = monthUsage({ percent: 62 });
    window.history.replaceState(null, '', '/settings/account');
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    listeners.clear();
    shared.workspace = null;
    shared.summary = undefined;
    shared.usage = undefined;
});

const pages = () => within(screen.getByRole('navigation', { name: 'Páginas' })).getAllByRole('link');
const sections = () =>
    within(screen.getByRole('navigation', { name: 'Seções das configurações' })).getAllByRole('link');
const current = (links: HTMLElement[]) =>
    links.filter((link) => link.getAttribute('aria-current') === 'page').map((link) => link.textContent);

/** The menu comes in a file of its own. */
async function openPersonMenu(user: ReturnType<typeof userEvent.setup>) {
    const person = screen.getByRole('button', { name: 'Menu de Ana Prado' });
    await waitFor(() => expect(person).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Menu de Ana Prado' }));
}

const workspace = () => (
    <Workspace
        settings={{ name: 'Acme', color: '#ff7a1a', about: '', logoColor: null, logoUrl: null }}
        maestro={{
            name: 'Nina',
            shape: 'ball',
            eyeColor: '#17b765',
            tone: 'light',
            autonomy: 'medium',
            eyes: null,
            skin: null,
            hasDrawing: false,
        }}
    />
);

describe('the frame', () => {
    it('has no column beside a page without places of its own', () => {
        window.history.replaceState(null, '', '/');
        renderPage(
            <AppLayout>
                <main>Início</main>
            </AppLayout>,
        );

        expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
        expect(current(pages())).toEqual(['Início']);
        expect(pages().map((link) => link.getAttribute('href'))).toEqual(['/', '/projects', '/settings']);
    });

    it.each([
        ['/', ['Início']],
        ['/?from=email', ['Início']],
        ['/projects', ['Projetos']],
        ['/settings/account', ['Configurações']],
        ['/onboarding/ready', []],
    ])('lights only the page of %s', (url, lit) => {
        window.history.replaceState(null, '', url);
        renderPage(
            <AppLayout>
                <main>Conteúdo</main>
            </AppLayout>,
        );

        expect(current(pages())).toEqual(lit);
    });

    it('says that Rotinas is not there yet, and stays where it is', async () => {
        const user = userEvent.setup();
        renderSettings(<Account account={signedIn} {...inOperation} />);
        const toggle = screen.getByRole('button', { name: 'Abrir as páginas' });
        await user.click(toggle);

        await user.click(screen.getByRole('button', { name: 'Rotinas' }));

        expect(await findToast('Ainda não implementado')).toBeVisible();
        expect(visit).not.toHaveBeenCalled();
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await dismissToasts();
    });

    it('keeps the pages in order', () => {
        renderSettings(<Account account={signedIn} {...inOperation} />);
        const items = within(screen.getByRole('navigation', { name: 'Páginas' })).getAllByRole('listitem');

        expect(items.map((item) => item.textContent)).toEqual(['Início', 'Projetos', 'Rotinas', 'Configurações']);
    });

    it('leads home from the logo', () => {
        renderSettings(<Account account={signedIn} {...inOperation} />);

        expect(screen.getByRole('link', { name: 'Sample' })).toHaveAttribute('href', '/');
    });

    it('marks where the person is, and shows an owner what is chosen in each place', () => {
        renderSettings(<Account account={signedIn} {...inOperation} />);

        expect(current(pages())).toEqual(['Configurações']);
        expect(sections().map((link) => link.textContent)).toEqual([
            'Workspace',
            'MaestroNina',
            'AutonomiaMédia',
            'Consumo62%',
            'Kanban4',
            'Equipe2',
            'Conta',
        ]);
        expect(current(sections())).toEqual(['Conta']);
        expect(screen.getByRole('heading', { name: 'Acme' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Você' })).toBeInTheDocument();
    });

    it('gives an operator only the account', () => {
        shared.workspace = { id: 7, name: 'Acme', role: 'operator' };
        shared.summary = undefined;
        renderSettings(<Account account={signedIn} {...inOperation} />);

        expect(sections().map((link) => link.textContent)).toEqual(['Conta']);
    });

    it('opens the pages from a button on a phone, and closes them with Escape or a choice', async () => {
        const user = userEvent.setup();
        renderSettings(<Account account={signedIn} {...inOperation} />);
        const toggle = screen.getByRole('button', { name: 'Abrir as páginas' });

        await user.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await user.keyboard('{Escape}');
        expect(toggle).toHaveAttribute('aria-expanded', 'false');

        await user.click(toggle);
        await user.click(pages()[0]!);
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });

    it("says who is signed in, and leads to their account, in the person's menu", async () => {
        const user = userEvent.setup();
        renderSettings(<Account account={signedIn} {...inOperation} />);

        await openPersonMenu(user);

        const menu = screen.getByRole('menu');
        expect(menu).toHaveAccessibleDescription('ana@example.com');
        expect(within(menu).getByRole('menuitem', { name: 'Sua conta' })).toHaveAttribute('href', '/settings/account');
        await user.keyboard('{Escape}');
        await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
        expect(screen.getByRole('button', { name: 'Menu de Ana Prado' })).toHaveFocus();
    });

    it('signs out from the menu, once', async () => {
        const request = pendingFetch();
        const user = userEvent.setup();
        renderSettings(<Account account={signedIn} {...inOperation} />);

        await openPersonMenu(user);
        await user.click(screen.getByRole('menuitem', { name: 'Sair' }));

        expect(request.fetch.mock.calls[0]?.[0]).toBe('/logout');
        expect(screen.getByRole('button', { name: 'Menu de Ana Prado' })).toBeDisabled();
        request.finish();
        await waitFor(() => expect(visit).toHaveBeenCalledWith('/login', expect.anything()));
    });

    it('asks before signing out with something not saved', async () => {
        const fetch = stubFetch({ status: 204 });
        const user = userEvent.setup();
        renderSettings(workspace());
        await user.type(screen.getByRole('textbox', { name: 'Nome do workspace' }), '!');

        await openPersonMenu(user);
        await user.click(screen.getByRole('menuitem', { name: 'Sair' }));
        const dialog = await screen.findByRole('dialog', { name: 'Descartar alterações?' });
        expect(fetch).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole('button', { name: 'Continuar editando' }));
        expect(fetch).not.toHaveBeenCalled();

        await openPersonMenu(user);
        await user.click(screen.getByRole('menuitem', { name: 'Sair' }));
        await user.click(
            within(await screen.findByRole('dialog', { name: 'Descartar alterações?' })).getByRole('button', {
                name: 'Descartar',
            }),
        );
        await waitFor(() => expect(fetch.mock.calls[0]?.[0]).toBe('/logout'));
    });

    it('sends the browser back to the form on the back button, and asks', async () => {
        const go = vi.spyOn(window.history, 'go').mockImplementation(() => {});
        const user = userEvent.setup();
        window.history.pushState(null, '', '/settings/workspace');
        renderSettings(workspace());
        await user.type(screen.getByRole('textbox', { name: 'Nome do workspace' }), '!');
        const before = window.history.state as { position: number };

        // As the browser does on the back button.
        act(
            () =>
                void window.dispatchEvent(new PopStateEvent('popstate', { state: { position: before.position - 1 } })),
        );

        expect(go).toHaveBeenLastCalledWith(1);
        expect(await screen.findByRole('dialog', { name: 'Descartar alterações?' })).toBeInTheDocument();
        // The browser arrives where it was sent, and then the person leaves.
        act(() => void window.dispatchEvent(new PopStateEvent('popstate', { state: before })));
        await user.click(screen.getByRole('button', { name: 'Descartar' }));
        expect(go).toHaveBeenLastCalledWith(-1);
        go.mockRestore();
    });
});
