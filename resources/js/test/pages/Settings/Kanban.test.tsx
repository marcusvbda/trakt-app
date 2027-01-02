import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedColumn } from '@/features/kanban/schemas';
import type { SavedMaestro } from '@/features/maestro/savedMaestro';
import Kanban from '@/pages/Settings/Kanban';
import { dismissToasts, findToast, pendingFetch, sentBody, stubFetch } from '../../support/app';
import { stubBrowser } from '../../support/dom';
import { renderSettings } from '../../support/frame';
import { listeners, reload, shared, signedIn } from '../../support/inertia';

vi.mock('@inertiajs/react', async () => (await import('../../support/inertia')).inertia);

const maestro: SavedMaestro = {
    name: 'Nina',
    shape: 'ball',
    eyeColor: '#17b765',
    tone: 'light',
    autonomy: 'medium',
    eyes: null,
    skin: null,
    hasDrawing: false,
};

const column = (place: SavedColumn['place'], name: string, color: string | null = null): SavedColumn => ({
    place,
    name,
    color,
    description: '',
});

const originals = [
    column('todo', 'A fazer', '#7d8894'),
    column('ready', 'A seguir', '#2380f5'),
    column('doing', 'Fazendo'),
    column('review', 'Em revisão', '#8a3df0'),
    column('done', 'Feito', '#17b765'),
];
const start = [originals[0]!, originals[2]!, originals[4]!];

beforeEach(() => {
    stubBrowser();
    shared.auth = { user: signedIn };
    shared.workspace = { id: 7, name: 'Acme', role: 'owner' };
    shared.summary = { maestroName: 'Nina', autonomy: 'medium', columns: 3, people: 0 };
    window.history.replaceState(null, '', '/settings/kanban');
});

afterEach(async () => {
    await dismissToasts();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    listeners.clear();
    shared.workspace = null;
    shared.summary = undefined;
});

const show = (columns = start) => renderSettings(<Kanban columns={columns} originals={originals} maestro={maestro} />);

const save = () => screen.getByRole('button', { name: 'Salvar alterações' });
const board = () => screen.getByRole('list', { name: 'Colunas do quadro' });
const columns = () => Array.from(board().querySelectorAll('.kanban-title b')).map((title) => title.textContent);
const choose = (name: RegExp) => within(board()).getByRole('button', { name });
const name = () => screen.getByRole('textbox', { name: 'Nome da coluna' });

describe('Settings, Kanban', () => {
    it('shows the board, and edits the column chosen in it', async () => {
        const user = userEvent.setup();
        show();
        expect(columns()).toEqual(['A fazer', 'Fazendo', 'Feito']);
        expect(choose(/^A fazer/)).toHaveAttribute('aria-pressed', 'true');
        expect(name()).toHaveValue('A fazer');
        expect(save()).toBeDisabled();

        await user.click(choose(/^Fazendo/));
        expect(name()).toHaveValue('Fazendo');
        expect(screen.getByRole('radio', { name: 'Cor do workspace' })).toBeChecked();
        // A fixed place does not explain itself, and stays.
        expect(screen.queryByRole('textbox', { name: /O que acontece aqui/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Remover/ })).not.toBeInTheDocument();

        await user.clear(name());
        await user.type(name(), 'Rodando');
        expect(columns()).toEqual(['A fazer', 'Rodando', 'Feito']);
        expect(screen.getByText('Há alterações por salvar.')).toBeInTheDocument();
    });

    it('saves every column at once, and a chosen workspace color as following it', async () => {
        const fetch = stubFetch({ status: 204 });
        const user = userEvent.setup();
        show();

        await user.click(screen.getByRole('radio', { name: 'Roxo' }));
        await user.click(choose(/^Feito/));
        await user.click(screen.getByRole('radio', { name: 'Cor do workspace' }));
        await user.click(save());

        expect(await findToast('Alterações salvas.')).toBeInTheDocument();
        expect(fetch.mock.calls[0]?.[0]).toBe('/settings/kanban');
        expect(fetch.mock.calls[0]?.[1]?.method).toBe('PUT');
        expect(sentBody(fetch)).toEqual({
            columns: [column('todo', 'A fazer', '#8a3df0'), column('doing', 'Fazendo'), column('done', 'Feito')],
        });
        expect(reload).toHaveBeenCalled();
        expect(screen.getByText('Tudo salvo.')).toBeInTheDocument();
    });

    it('adds an optional stage between the columns, with what happens there', async () => {
        const fetch = stubFetch({ status: 204 });
        const user = userEvent.setup();
        show();

        await user.click(screen.getByRole('button', { name: 'Adicionar etapa antes de concluir' }));
        expect(columns()).toEqual(['A fazer', 'Fazendo', 'Em revisão', 'Feito']);
        await waitFor(() => expect(name()).toHaveFocus());
        await user.type(screen.getByRole('textbox', { name: /O que acontece aqui/ }), 'O cliente avalia.');
        await user.click(save());

        await findToast('Alterações salvas.');
        expect(sentBody(fetch)).toMatchObject({
            columns: [{}, {}, { place: 'review', name: 'Em revisão', description: 'O cliente avalia.' }, {}],
        });
    });

    it('removes a stage without asking, and brings it back as it was', async () => {
        const user = userEvent.setup();
        show();
        await user.click(screen.getByRole('button', { name: 'Adicionar etapa antes de começar' }));
        await user.clear(name());
        await user.type(name(), 'Briefing');
        await user.type(screen.getByRole('textbox', { name: /O que acontece aqui/ }), 'Falta o briefing.');

        await user.click(screen.getByRole('button', { name: 'Remover a etapa Briefing' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(columns()).toEqual(['A fazer', 'Fazendo', 'Feito']);
        expect(name()).toHaveValue('A fazer');
        // Back to what is saved: nothing to save.
        expect(save()).toBeDisabled();

        await user.click(screen.getByRole('button', { name: 'Adicionar etapa antes de começar' }));
        expect(name()).toHaveValue('Briefing');
        expect(screen.getByRole('textbox', { name: /O que acontece aqui/ })).toHaveValue('Falta o briefing.');
        // The editor's own button does the same.
        await user.click(screen.getByRole('button', { name: 'Remover etapa' }));
        expect(columns()).toEqual(['A fazer', 'Fazendo', 'Feito']);
    });

    it('leads to the column with an empty or repeated name, and sends nothing', async () => {
        const fetch = stubFetch();
        const user = userEvent.setup();
        show();
        await user.click(choose(/^Feito/));
        await user.clear(name());
        await user.type(name(), 'fazendo');
        expect(name()).toHaveAccessibleDescription('Já existe uma coluna com esse nome.');
        expect(choose(/^fazendo.*Concluído/)).toHaveAttribute('data-invalid');

        await user.clear(name());
        expect(name()).toHaveAccessibleDescription('Dê um nome à coluna.');
        await user.click(choose(/^A fazer/));
        await user.click(save());

        await waitFor(() => expect(name()).toHaveFocus());
        expect(choose(/^Sem nome/)).toHaveAttribute('aria-pressed', 'true');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('shows what the server refused on the column it is about', async () => {
        stubFetch({ status: 422, body: { errors: { 'columns.2.name': ['Recusado.'] } } });
        const user = userEvent.setup();
        show();
        await user.type(name(), '!');

        await user.click(save());

        await waitFor(() => expect(choose(/^Feito/)).toHaveAttribute('data-invalid'));
        await user.click(choose(/^Feito/));
        expect(name()).toHaveAccessibleDescription('Recusado.');
    });

    it('offers the original only when the board differs from it', async () => {
        const user = userEvent.setup();
        show([...start.slice(0, 2), column('done', 'Entregue', '#17b765')]);

        await user.click(screen.getByRole('button', { name: 'Voltar ao original' }));

        expect(columns()).toEqual(['A fazer', 'Fazendo', 'Feito']);
        expect(screen.queryByRole('button', { name: 'Voltar ao original' })).not.toBeInTheDocument();
        expect(save()).toBeEnabled();
    });

    it('is blocked while it saves', async () => {
        const request = pendingFetch();
        const user = userEvent.setup();
        show();
        await user.type(name(), '!');

        await user.click(save());

        expect(save()).toHaveAttribute('aria-busy', 'true');
        expect(save()).toBeDisabled();
        act(() => request.finish());
        await findToast('Alterações salvas.');
    });
});
