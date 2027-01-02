import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserCanvas } from '@/features/onboarding/customShape';
import Onboarding from '@/pages/Onboarding';
import { pendingFetch, renderPage, sentBody, stubFetch } from '../support/app';
import { stubBrowser } from '../support/dom';
import { shared, signedIn, visit } from '../support/inertia';

vi.mock('@inertiajs/react', async () => (await import('../support/inertia')).inertia);

// The first load of a step's code takes longer than a search for it does.
beforeAll(() =>
    Promise.all([import('@/features/onboarding/MaestroStep'), import('@/features/onboarding/StageMaestro')]),
);

beforeEach(() => {
    stubBrowser();
    shared.auth = { user: { ...signedIn, name: 'Ana' } };
    shared.workspace = null;
    // A clean history for each test.
    window.history.replaceState(null, '', '/onboarding');
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

const theme = () => document.documentElement.style.getPropertyValue('--color-brand');
const continueButton = () => screen.getByRole('button', { name: 'Continuar' });
const workspaceName = () => screen.getByRole('textbox', { name: 'Nome do workspace' });
const maestroName = () => screen.getByRole('textbox', { name: 'Nome do maestro' });
const title = (name: string) => screen.findByRole('heading', { level: 1, name });

/** Whether closing or reloading the tab would be questioned. */
function warnsOnUnload() {
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);

    return event.defaultPrevented;
}

async function open() {
    // No pause between keystrokes: with every worker busy, the longer journeys neared the time limit.
    const user = userEvent.setup({ delay: null });
    renderPage(<Onboarding ownerEmail="ana@example.com" creationKey="key-1" />);

    return user;
}

const swatch = (group: string, color: string) =>
    within(screen.getByRole('radiogroup', { name: group })).getByRole('radio', { name: color });

async function toSecondStep(user: ReturnType<typeof userEvent.setup>) {
    await user.type(workspaceName(), 'Agência Exemplo');
    await user.click(continueButton());
    await title('Escolha o nome do seu maestro');
    // Its fields come in a file of their own.
    await screen.findByRole('textbox', { name: 'Nome do maestro' });
}

describe('Onboarding', () => {
    it('shows the six steps with only the first one current', async () => {
        await open();
        const steps = within(screen.getByRole('navigation', { name: 'Etapas da configuração' })).getAllByRole(
            'listitem',
        );

        expect(steps.map((step) => step.dataset.state)).toEqual(['current', 'next', 'next', 'next', 'next', 'next']);
        expect(steps[0]).toHaveAttribute('aria-current', 'step');
    });

    it('lets a guest return to the workspace they work in, asking before the answers are lost', async () => {
        shared.workspace = { id: 8, name: 'Acme', role: 'operator' };
        const user = await open();
        await user.type(workspaceName(), 'Minha');

        await user.click(screen.getByRole('button', { name: 'Voltar ao workspace' }));
        const dialog = await screen.findByRole('dialog', { name: 'Sair sem concluir?' });
        expect(visit).not.toHaveBeenCalled();
        await user.click(within(dialog).getByRole('button', { name: 'Sair mesmo assim' }));

        expect(visit).toHaveBeenCalledWith('/', expect.anything());
        expect(warnsOnUnload()).toBe(false);
    });

    it('offers no way back to someone without a workspace', async () => {
        await open();

        expect(screen.queryByRole('button', { name: 'Voltar ao workspace' })).not.toBeInTheDocument();
    });

    it('names the maestro Tom until told otherwise', async () => {
        const user = await open();
        expect(screen.getByText('Tom')).toBeInTheDocument();
        expect(screen.getByText(/Eu sou o Tom, seu maestro/)).toBeInTheDocument();

        await toSecondStep(user);

        expect(maestroName()).toHaveValue('Tom');
        expect(screen.queryByDisplayValue('Maestro')).not.toBeInTheDocument();
    });

    it('does not advance without a valid name, and says why on the field', async () => {
        const user = await open();

        await user.click(continueButton());
        expect(workspaceName()).toHaveAttribute('aria-invalid', 'true');
        expect(workspaceName()).toHaveAccessibleDescription('Informe o nome do workspace.');
        expect(workspaceName()).toHaveFocus();

        await user.type(workspaceName(), 'a');
        await user.click(continueButton());
        expect(screen.getByRole('alert')).toHaveTextContent('Use pelo menos 2 caracteres.');
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Vamos criar seu workspace');
    });

    it('repaints the theme as soon as the accent changes, but not the logo mark', async () => {
        const user = await open();
        expect(theme()).toBe('');

        await user.click(swatch('Cor do workspace', 'Roxo'));
        expect(theme()).toMatch(/^rgb\(/);
        expect(screen.getByTestId('logo-dot')).toHaveClass('bg-mark');

        fireEvent.change(screen.getByLabelText('Outra cor', { selector: 'input' }), { target: { value: '#12b5b0' } });
        expect(swatch('Cor do workspace', 'Roxo')).not.toBeChecked();

        await user.click(swatch('Cor do workspace', 'Laranja'));
        expect(theme()).toBe('');
    });

    it('keeps every answer in memory when going back and forth', async () => {
        const user = await open();
        await user.click(swatch('Cor do workspace', 'Verde'));
        await user.type(screen.getByRole('textbox', { name: /Sobre o seu negócio/ }), 'Fazemos sites.');
        await toSecondStep(user);

        await user.clear(maestroName());
        await user.type(maestroName(), 'Nina');
        await user.click(screen.getByRole('radio', { name: 'Azulzinho' }));
        expect(screen.queryByRole('radiogroup', { name: 'Cor do maestro' })).not.toBeInTheDocument();
        await user.click(swatch('Cor dos olhos', 'Verde'));
        await user.click(screen.getByRole('radio', { name: 'Brincalhão' }));
        expect(screen.getByText(/Prometo não desafinar/)).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Voltar' }));
        await title('Vamos criar seu workspace');
        expect(workspaceName()).toHaveValue('Agência Exemplo');
        expect(screen.getByRole('textbox', { name: /Sobre o seu negócio/ })).toHaveValue('Fazemos sites.');
        expect(swatch('Cor do workspace', 'Verde')).toBeChecked();

        await user.click(continueButton());
        await title('Escolha o nome do seu maestro');
        expect(maestroName()).toHaveValue('Nina');
        expect(screen.getByRole('radio', { name: 'Azulzinho' })).toBeChecked();
        expect(swatch('Cor dos olhos', 'Verde')).toBeChecked();
        expect(screen.getByRole('radio', { name: 'Brincalhão' })).toBeChecked();
    });

    it('changes only what the maestro says with the tone of voice', async () => {
        const user = await open();
        await toSecondStep(user);
        const character = () => document.querySelector('.maestro-stage-character')!.innerHTML;
        const before = character();

        for (const [tone, line] of [
            ['Mais sério', /Três itens aguardam a sua aprovação/],
            ['Brincalhão', /Prometo não desafinar/],
        ] as const) {
            await user.click(screen.getByRole('radio', { name: tone }));
            expect(screen.getByText(line)).toBeInTheDocument();
            expect(character()).toBe(before);
        }
    });

    it('repaints only the irises of the maestro with the eye color', async () => {
        const user = await open();
        await toSecondStep(user);
        const irises = () =>
            [...document.querySelectorAll('.maestro-stage-character [data-part="pupil"]')].map((pupil) =>
                pupil.getAttribute('data-color'),
            );
        const theme = document.documentElement.getAttribute('style');
        expect(irises()).toEqual(['#17b765', '#17b765']);
        expect(swatch('Cor dos olhos', 'Verde')).toBeChecked();

        await user.click(swatch('Cor dos olhos', 'Azul'));

        expect(irises()).toEqual(['#2380f5', '#2380f5']);
        expect(document.documentElement.getAttribute('style')).toBe(theme);
        expect(document.querySelectorAll('.maestro-stage-character canvas')).toHaveLength(2);
    });

    it('returns through the stepper, and through the browser, without losing anything', async () => {
        const user = await open();
        await toSecondStep(user);

        await user.click(screen.getByRole('button', { name: 'Workspace' }));
        await title('Vamos criar seu workspace');
        expect(workspaceName()).toHaveValue('Agência Exemplo');

        await user.click(continueButton());
        await title('Escolha o nome do seu maestro');
        window.history.back();
        await title('Vamos criar seu workspace');
        expect(workspaceName()).toHaveValue('Agência Exemplo');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the name error when the person leaves it empty', async () => {
        const user = await open();
        await toSecondStep(user);

        await user.clear(maestroName());
        await user.tab();

        expect(maestroName()).toHaveAccessibleDescription('Dê um nome ao seu maestro.');
    });

    it('warns about a reload only once there is something to lose', async () => {
        const user = await open();
        expect(warnsOnUnload()).toBe(false);

        await user.type(workspaceName(), 'A');

        expect(warnsOnUnload()).toBe(true);
    });

    it('asks before the browser goes back past the first step', async () => {
        const user = await open();
        await user.type(workspaceName(), 'Agência');

        window.history.back();
        const dialog = await screen.findByRole('dialog', { name: 'Sair sem concluir?' });
        await user.click(within(dialog).getAllByRole('button', { name: 'Continuar aqui' }).at(-1)!);

        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(workspaceName()).toHaveValue('Agência');
        expect(warnsOnUnload()).toBe(true);
    });

    it('drops the answers and goes back once leaving is confirmed, even with nothing behind', async () => {
        const user = await open();
        await user.type(workspaceName(), 'Agência');
        window.history.back();
        const dialog = await screen.findByRole('dialog', { name: 'Sair sem concluir?' });
        // As in a tab that opened on this page.
        const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});

        await user.click(within(dialog).getByRole('button', { name: 'Sair mesmo assim' }));

        expect(back).toHaveBeenCalledOnce();
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(workspaceName()).toHaveValue('');
        expect(warnsOnUnload()).toBe(false);

        // What is typed next is protected again.
        back.mockRestore();
        await user.type(workspaceName(), 'Outra');
        expect(warnsOnUnload()).toBe(true);
        window.history.back();
        expect(await screen.findByRole('dialog', { name: 'Sair sem concluir?' })).toBeInTheDocument();
    });

    it('asks before signing out, and signs out once confirmed', async () => {
        const request = pendingFetch();
        const user = await open();
        await user.type(workspaceName(), 'Agência');

        await user.click(screen.getByRole('button', { name: 'Sair' }));
        expect(request.fetch).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Sair mesmo assim' }));
        expect(request.fetch).toHaveBeenCalledTimes(1);
        expect(screen.getByRole('button', { name: 'Sair mesmo assim' })).toBeDisabled();
        expect(warnsOnUnload()).toBe(false);

        request.finish();
        await waitFor(() => expect(visit).toHaveBeenCalledWith('/login', expect.anything()));
    });

    it('signs out without asking while nothing was filled in', async () => {
        const request = pendingFetch();
        const user = await open();

        await user.click(screen.getByRole('button', { name: 'Sair' }));

        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(request.fetch).toHaveBeenCalledTimes(1);
    });

    it('goes on without a mascot of its own, and cancelling the upload keeps the shape', async () => {
        const user = await open();
        await toSecondStep(user);

        await user.click(screen.getByRole('button', { name: 'Seu próprio' }));
        const dialog = await screen.findByRole('dialog', { name: 'Seu próprio mascote' });
        expect(within(dialog).getByRole('button', { name: 'Usar este mascote' })).toBeDisabled();
        expect(dialog).toHaveAccessibleDescription('PNG com fundo transparente.');
        expect(within(dialog).getByRole('link', { name: 'Baixar o modelo' })).toHaveAttribute(
            'href',
            '/maestro-template-chameleon.png',
        );
        await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

        expect(screen.getByRole('radio', { name: 'Bolinha' })).toBeChecked();
    });

    it('uses an uploaded PNG, with the eyes placed on it and colored', async () => {
        /** A two by two image with these alphas. */
        const pixels = (...alphas: number[]) =>
            ({
                width: 2,
                height: 2,
                data: new Uint8ClampedArray(alphas.flatMap((alpha) => [0, 160, 64, alpha])),
            }) as ImageData;
        vi.spyOn(browserCanvas, 'read')
            .mockResolvedValueOnce(pixels(255, 255, 255, 255))
            .mockResolvedValue(pixels(0, 255, 255, 255));
        vi.spyOn(browserCanvas, 'write').mockReturnValue('data:image/png;base64,bWluZQ==');
        const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], 'mine.png', {
            type: 'image/png',
        });
        const user = await open();
        await toSecondStep(user);
        await user.click(swatch('Cor dos olhos', 'Verde'));
        await user.click(screen.getByRole('button', { name: 'Seu próprio' }));
        const dialog = await screen.findByRole('dialog');
        const input = dialog.querySelector<HTMLInputElement>('input[type="file"]')!;

        await user.upload(input, png);
        expect(await within(dialog).findByRole('alert')).toHaveTextContent('O fundo precisa ser transparente.');

        // The image opens to be cut, and going back drops it.
        await user.upload(input, png);
        await within(dialog).findByTestId('cropper');
        expect(dialog).toHaveAccessibleName('Recorte a imagem');
        await user.click(within(dialog).getByRole('button', { name: 'Voltar' }));
        expect(within(dialog).queryByTestId('cropper')).not.toBeInTheDocument();

        await user.upload(dialog.querySelector<HTMLInputElement>('input[type="file"]')!, png);
        await within(dialog).findByTestId('cropper');
        const zoom = () => within(dialog).getByRole('slider', { name: 'Zoom' });
        // Nowhere to move while the whole image is in the square.
        expect(within(dialog).getByRole('slider', { name: 'Horizontal' })).toHaveAttribute('data-disabled');
        fireEvent.keyDown(zoom(), { key: 'End' });
        expect(zoom()).toHaveAttribute('aria-valuenow', '400');
        fireEvent.keyDown(zoom(), { key: 'Home' });
        await user.click(within(dialog).getByRole('button', { name: 'Recortar' }));
        await within(dialog).findByTestId('own-preview');
        const size = () => within(dialog).getByRole('slider', { name: 'Tamanho' });
        fireEvent.keyDown(size(), { key: 'ArrowRight' });
        expect(size()).toHaveAttribute('aria-valuenow', '105');

        await user.click(within(dialog).getByRole('button', { name: 'Usar este mascote' }));
        expect(screen.getByRole('radio', { name: 'Seu próprio' })).toBeChecked();
        expect(screen.getByRole('button', { name: 'Ajustar meu maestro' })).toBeInTheDocument();
        // What was set while uploading carries on to the step's own controls.
        expect(screen.getByRole('slider', { name: 'Tamanho' })).toHaveAttribute('aria-valuenow', '105');
        // The eyelids take the drawing's color, and the irises the chosen one.
        const parts = (part: string) =>
            [...document.querySelectorAll(`.maestro-stage-character [data-part="${part}"]`)].map((element) =>
                element.getAttribute('data-color'),
            );
        expect(parts('lid')).toEqual(['#00a040', '#00a040']);
        expect(parts('pupil')).toEqual(['#17b765', '#17b765']);
        expect(swatch('Cor dos olhos', 'Verde')).toBeChecked();
    });

    it('places the eyes of every shape but the ball, and keeps each one', async () => {
        const user = await open();
        await toSecondStep(user);
        const slider = (name: string) => screen.getByRole('slider', { name });

        expect(screen.queryByRole('slider')).not.toBeInTheDocument();

        await user.click(screen.getByRole('radio', { name: 'Azulzinho' }));
        fireEvent.keyDown(slider('Horizontal'), { key: 'ArrowRight' });
        expect(slider('Horizontal')).toHaveAttribute('aria-valuenow', '5');

        await user.click(screen.getByRole('radio', { name: 'Rosinha' }));
        expect(slider('Horizontal')).toHaveAttribute('aria-valuenow', '0');

        await user.click(screen.getByRole('radio', { name: 'Azulzinho' }));
        expect(slider('Horizontal')).toHaveAttribute('aria-valuenow', '5');

        await user.click(screen.getByRole('radio', { name: 'Bolinha' }));
        expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    });

    it('lets a mouse drag the eyes on the preview, and leaves a finger to scroll', async () => {
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(1280);
        // jsdom has no pointer to capture for a made-up event.
        HTMLElement.prototype.setPointerCapture = vi.fn();
        const user = await open();
        await toSecondStep(user);
        await user.click(screen.getByRole('radio', { name: 'Azulzinho' }));
        const character = () => document.querySelector<HTMLElement>('.maestro-stage-character')!;
        const horizontal = () => screen.getByRole('slider', { name: 'Horizontal' });
        const drag = (pointerType: string) => {
            fireEvent.pointerDown(character(), { pointerType, clientX: 10, clientY: 10 });
            fireEvent.pointerMove(character(), { pointerType, clientX: 30, clientY: 10 });
            fireEvent.pointerUp(character(), { pointerType });
        };

        drag('touch');
        expect(horizontal()).toHaveAttribute('aria-valuenow', '0');

        // The canvas is as wide as the character here, so a pixel moved is a canvas pixel.
        drag('mouse');
        expect(horizontal()).toHaveAttribute('aria-valuenow', '20');
    });

    it('lets a phone go straight to the first form', async () => {
        stubBrowser({ phone: true });
        await open();

        expect(screen.queryByText('Pré-visualização')).not.toBeInTheDocument();
    });
});

type User = ReturnType<typeof userEvent.setup>;

async function toAutonomy(user: User) {
    await toSecondStep(user);
    await user.click(continueButton());
    await title('Quanta autonomia o Tom tem?');
    await screen.findByRole('slider', { name: 'Nível de autonomia' });
}

async function toYou(user: User) {
    await toAutonomy(user);
    await user.click(continueButton());
    await title('E você, o que faz na operação?');
    await screen.findByRole('switch', { name: 'Participar da operação' });
}

async function toTeam(user: User) {
    await toYou(user);
    await user.click(continueButton());
    await title('Quem trabalha com você?');
    await screen.findByRole('textbox', { name: 'Convidar por e-mail' });
}

const emailField = () => screen.getByRole('textbox', { name: 'Convidar por e-mail' });

async function add(user: User, email: string, name: string, position: string) {
    await user.type(emailField(), `${email}{Enter}`);
    const dialog = await screen.findByRole('dialog', { name: 'Quem é essa pessoa?' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Nome' }), name);
    await user.type(within(dialog).getByRole('textbox', { name: 'Posição no time' }), position);
    await user.click(within(dialog).getByRole('button', { name: 'Adicionar pessoa' }));
}

describe('Onboarding, autonomy and team', () => {
    it('says what each level of autonomy lets the maestro do', async () => {
        const user = await open();
        await toAutonomy(user);
        const slider = screen.getByRole('slider', { name: 'Nível de autonomia' });
        expect(slider).toHaveAttribute('aria-valuenow', '2');

        fireEvent.keyDown(slider, { key: 'End' });

        expect(slider).toHaveAttribute('aria-valuenow', '4');
        expect(slider).toHaveAttribute('aria-valuetext', expect.any(String));
    });

    it('adds, edits, and removes people, refusing addresses that cannot be invited', async () => {
        const user = await open();
        await toTeam(user);

        await user.type(emailField(), 'ANA@example.com{Enter}');
        expect(emailField()).toHaveAccessibleDescription(/seu e-mail/);
        await user.clear(emailField());

        await user.type(emailField(), 'bia@example.com{Enter}');
        const dialog = await screen.findByRole('dialog', { name: 'Quem é essa pessoa?' });
        await user.click(within(dialog).getByRole('button', { name: 'Adicionar pessoa' }));
        expect(within(dialog).getByRole('textbox', { name: 'Nome' })).toHaveAttribute('aria-invalid', 'true');
        await user.type(within(dialog).getByRole('textbox', { name: 'Nome' }), 'Bia Souza');
        await user.type(within(dialog).getByRole('textbox', { name: 'Posição no time' }), 'Designer');
        await user.click(within(dialog).getByRole('button', { name: 'Adicionar pessoa' }));
        expect(within(screen.getByRole('list', { name: 'Pessoas para convidar' })).getByText('Designer')).toBeVisible();
        expect(emailField()).toHaveValue('');

        await user.type(emailField(), 'bia@example.com{Enter}');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        await user.clear(emailField());

        await user.click(screen.getByRole('button', { name: 'Editar Bia Souza' }));
        const edit = await screen.findByRole('dialog', { name: 'Editar pessoa' });
        await user.clear(within(edit).getByRole('textbox', { name: 'Posição no time' }));
        await user.type(within(edit).getByRole('textbox', { name: 'Posição no time' }), 'Líder');
        await user.click(within(edit).getByRole('button', { name: 'Salvar' }));
        expect(screen.getByText('Líder')).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: 'Remover Bia Souza' }));
        expect(screen.queryByText('Bia Souza')).not.toBeInTheDocument();
        expect(emailField()).toHaveFocus();
    });

    it('asks what the owner does, which skipping the team keeps', async () => {
        const fetch = stubFetch({ status: 204 });
        const user = await open();
        await toYou(user);
        const position = screen.getByRole('textbox', { name: 'Posição no time' });
        expect(position).toHaveValue('Administrador');
        expect(position).toHaveAttribute('readonly');

        await user.type(screen.getByRole('textbox', { name: /O que você faz na operação/ }), 'Fecho as vendas.');
        expect(await screen.findByText(/eu já sei que é com você/)).toBeInTheDocument();
        await user.click(screen.getByRole('switch', { name: 'Participar da operação' }));
        expect(await screen.findByText(/eu não te passo tarefa/)).toBeInTheDocument();
        await user.click(continueButton());
        await title('Quem trabalha com você?');
        await user.click(await screen.findByRole('button', { name: 'Pular' }));

        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        expect(sentBody(fetch)).toMatchObject({
            responsibilities: 'Fecho as vendas.',
            participates_in_operation: false,
            invitations: [],
        });
    });

    it('invites an administrator, whose position is not asked', async () => {
        const fetch = stubFetch({ status: 204 });
        const user = await open();
        await toTeam(user);
        await user.type(emailField(), 'bia@example.com{Enter}');
        const dialog = await screen.findByRole('dialog', { name: 'Quem é essa pessoa?' });
        await user.type(within(dialog).getByRole('textbox', { name: 'Nome' }), 'Bia Souza');
        await user.click(within(dialog).getByRole('radio', { name: 'Administrador' }));
        await user.click(within(dialog).getByRole('button', { name: 'Adicionar pessoa' }));
        expect(await screen.findByText(/Bia administra junto com você/)).toBeInTheDocument();

        await user.click(continueButton());

        await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
        expect(sentBody(fetch)).toMatchObject({ invitations: [{ name: 'Bia Souza', role: 'admin', position: '' }] });
    });

    it('asks to invite someone or to skip, and does not lose an address typed', async () => {
        const fetch = stubFetch();
        const user = await open();
        await toTeam(user);

        await user.click(continueButton());
        expect(screen.getByRole('alert')).toBeInTheDocument();

        await user.type(emailField(), 'bia@example.com');
        await user.click(continueButton());
        expect(emailField()).toHaveAttribute('aria-invalid', 'true');
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        ['after the error of continuing without anyone', ''],
        ['with an address typed and not added', 'bia@example.com'],
    ])('skips at the first press %s', async (_, address) => {
        const fetch = stubFetch({ status: 204 });
        const user = await open();
        await toTeam(user);
        await user.click(continueButton());
        expect(screen.getByRole('alert')).toHaveTextContent('Adicione alguém');
        if (address) {
            await user.type(emailField(), address);
        }

        await user.click(screen.getByRole('button', { name: 'Pular' }));

        await waitFor(() => expect(visit).toHaveBeenCalledWith('/onboarding/ready', expect.anything()));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(sentBody(fetch)).toMatchObject({ invitations: [] });
    });

    it('keeps a refusal that no step can show on the screen', async () => {
        stubFetch({ status: 422, body: { errors: { creation_key: ['Recusado.'] } } });
        const user = await open();
        await toTeam(user);

        await user.click(screen.getByRole('button', { name: 'Pular' }));

        expect(await title('Não deu para criar o workspace')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
    });

    it('sends every answer at once and opens the success page', async () => {
        const fetch = stubFetch({ status: 204 });
        const user = await open();
        await toTeam(user);
        await add(user, 'bia@example.com', 'Bia Souza', 'Designer');

        await user.click(continueButton());

        await waitFor(() => expect(visit).toHaveBeenCalledWith('/onboarding/ready', expect.anything()));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(sentBody(fetch)).toMatchObject({
            creation_key: 'key-1',
            workspace_name: 'Agência Exemplo',
            maestro_name: 'Tom',
            shape: 'ball',
            eyes: null,
            drawing: null,
            autonomy: 'medium',
            responsibilities: '',
            participates_in_operation: true,
            visibility: 'own',
            invitations: [{ email: 'bia@example.com', name: 'Bia Souza', role: 'operator', position: 'Designer' }],
        });
    });

    it('shows the creation while it happens, and retries what failed', async () => {
        const fetch = stubFetch({ status: 500 }, { status: 204 });
        const user = await open();
        await toTeam(user);
        await user.click(screen.getByRole('button', { name: 'Pular' }));

        expect(await screen.findByRole('button', { name: 'Tentar de novo' })).toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Tentar de novo' }));

        await waitFor(() => expect(visit).toHaveBeenCalledWith('/onboarding/ready', expect.anything()));
        expect(fetch).toHaveBeenCalledTimes(2);
        // The same creation, however many times it is sent.
        expect(sentBody(fetch, 1)).toMatchObject({ creation_key: 'key-1' });
    });

    it.each([
        ['workspace_name', 'Vamos criar seu workspace'],
        ['maestro_name', 'Escolha o nome do seu maestro'],
        ['autonomy', 'Quanta autonomia o Tom tem?'],
        ['responsibilities', 'E você, o que faz na operação?'],
    ])('returns to the step the server refused: %s', async (field, step) => {
        stubFetch({ status: 422, body: { errors: { [field]: ['Recusado.'] } } });
        const user = await open();
        await toTeam(user);

        await user.click(screen.getByRole('button', { name: 'Pular' }));

        expect(await title(step)).toBeInTheDocument();
    });

    it('shows on the person the address the server refused', async () => {
        stubFetch({ status: 422, body: { errors: { 'invitations.0.email': ['Endereço recusado.'] } } });
        const user = await open();
        await toTeam(user);
        await add(user, 'bia@example.com', 'Bia Souza', 'Designer');

        await user.click(continueButton());

        expect(await screen.findByText('Endereço recusado.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Quem trabalha com você?');
    });
});
