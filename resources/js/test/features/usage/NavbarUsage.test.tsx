import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { NavbarUsage } from '@/features/usage/NavbarUsage';
import { renderPage } from '../../support/app';
import { stubBrowser } from '../../support/dom';
import { shared } from '../../support/inertia';
import { monthUsage } from '../../support/usage';

vi.mock('@inertiajs/react', async () => (await import('../../support/inertia')).inertia);

// The first load of the card's code takes longer than a search for it does.
beforeAll(() => import('@/features/usage/UsageCard'));

beforeEach(() => {
    stubBrowser();
    // What places the card measures the link.
    vi.stubGlobal(
        'ResizeObserver',
        class {
            observe() {}
            unobserve() {}
            disconnect() {}
        },
    );
});

afterEach(() => {
    vi.unstubAllGlobals();
    shared.usage = undefined;
});

/** Once the code of the card has arrived, which the link does not wait for. */
async function link() {
    await waitFor(() => expect(screen.getByRole('link')).toHaveAttribute('data-state', 'closed'));

    return screen.getByRole('link');
}

describe('the usage in the bar', () => {
    it.each([
        ['within', 42, 'Dentro do limite'],
        ['near', 86, 'Perto do limite'],
        ['reached', 100, 'Limite atingido'],
    ] as const)('says how much is used and leads to it when it is %s', (state, percent, words) => {
        shared.usage = monthUsage({ state, percent });
        renderPage(<NavbarUsage />);

        expect(screen.getByRole('link')).toHaveAccessibleName(`${percent}% do limite de IA do mês. ${words}.`);
        expect(screen.getByRole('link')).toHaveAttribute('href', '/settings/usage');
        expect(screen.getByRole('link')).toHaveAttribute('data-usage', state);
    });

    it('is not there without a limit, or for who does not run the workspace', () => {
        shared.usage = monthUsage({ state: 'uncapped', percent: 0 });
        const { unmount } = renderPage(<NavbarUsage />);
        expect(screen.queryByRole('link')).toBeNull();
        unmount();

        shared.usage = undefined;
        renderPage(<NavbarUsage />);
        expect(screen.queryByRole('link')).toBeNull();
    });

    it('shows what it was for under the pointer, and goes away with it', async () => {
        const user = userEvent.setup();
        shared.usage = monthUsage();
        renderPage(<NavbarUsage />);

        await user.hover(await link());
        const card = (await screen.findByText('Consumo de IA')).closest('.usage-card') as HTMLElement;
        expect(within(card).getByText('Dentro do limite')).toBeVisible();
        expect(
            within(card)
                .getAllByRole('listitem')
                .map((item) => item.textContent),
        ).toEqual(['Reuniões23%', 'Planos14%', 'Ditado5%']);
        expect(card).toHaveTextContent('Renova em 1 de fevereiro');
        expect(card).not.toHaveTextContent(/\$|dólar|custo/i);

        await user.unhover(screen.getByText('42%', { selector: '.usage-link-percent' }));
        await waitFor(() => expect(screen.queryByText('Consumo de IA')).toBeNull());
    });

    it('shows the same when the keyboard reaches it', async () => {
        const user = userEvent.setup();
        shared.usage = monthUsage();
        renderPage(<NavbarUsage />);
        await link();

        await user.tab();

        expect(await screen.findByText('Consumo de IA')).toBeVisible();
    });
});
