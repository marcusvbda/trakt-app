import { expect, type Page, type TestInfo } from '@playwright/test';
import {
    addAccount,
    addToTeam,
    atHome,
    checkAccessibility,
    giveWorkspace,
    heading,
    openSettings,
    section,
    sections,
    signIn,
    sql,
    test,
} from './support';

/** Without AI_WORKSPACE_MONTHLY_USD, a workspace may use this much a month. */
const cap = 20;

/** A call of the workspace's owner, this month. */
function spend(workspace: string, dollars: number) {
    sql(
        `insert into ai_usage (workspace_id, user_id, work, provider, model, effort, prompt_version, input_tokens, ` +
            `output_tokens, cache_read_tokens, cache_write_tokens, reasoning_tokens, cost_micros, duration_ms, result, created_at) ` +
            `select workspace_id, user_id, 'plan', 'script', 'script-1', 'low', 'e2e', 10, 10, 0, 0, 0, ` +
            `${Math.round(dollars * 1_000_000)}, 10, 'succeeded', now() from workspace_members ` +
            `join workspaces on workspaces.id = workspace_id where workspaces.name = '${workspace}' and role = 'owner'`,
    );
}

async function open(page: Page, account: { email: string; password: string }) {
    await page.goto('/login');
    await signIn(page, account);
    await atHome(page);
}

const meter = (page: Page) => page.getByRole('meter', { name: 'Consumo do mês' });

for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
]) {
    test(`an owner follows the usage up to the cap at ${size.width}x${size.height}`, async ({
        page,
    }, info: TestInfo) => {
        sql('delete from cache');
        const studio = `Consumo ${size.width} ${Date.now()}`;
        const ana = addAccount('Ana Dona', `usage-${size.width}`);
        giveWorkspace(ana.email, studio);
        await page.setViewportSize(size);
        await open(page, ana);
        await openSettings(page);

        const sees = async (state: string, percent: number) => {
            await page.goto('/settings/usage');
            await heading(page, 'Consumo de IA');
            await expect(page.locator('main').getByText(state, { exact: true })).toBeVisible();
            await expect(meter(page)).toHaveAttribute('aria-valuenow', String(percent));
            await checkAccessibility(page);
            expect(
                await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
            ).toBeLessThanOrEqual(0);
            const path = info.outputPath(`${percent}.png`);
            await page.screenshot({ path, fullPage: true });
            await info.attach(state, { path, contentType: 'image/png' });
        };

        spend(studio, cap * 0.31);
        await sees('Dentro do limite', 31);
        spend(studio, cap * 0.55);
        await sees('Perto do limite', 86);
        spend(studio, cap * 0.2);
        await sees('Limite atingido', 100);

        // The bar says it on every page, and its details come under the pointer.
        await page.goto('/');
        const used = page.getByRole('link', { name: /^100% do limite de IA/ });
        await expect(used).toBeVisible();
        await used.hover();
        const details = page.locator('.usage-card');
        await expect(details.getByText('Limite atingido')).toBeVisible();
        await expect(details.getByRole('listitem')).toHaveText(['Reuniões0%', 'Planos100%', 'Ditado0%']);
        await checkAccessibility(page);
        await page.mouse.move(size.width / 2, size.height - 1);
        await expect(details).toHaveCount(0);

        // In the home it is the maestro who says it, until the person closes it.
        const notice = page.getByRole('region', { name: 'Aviso do Tom' });
        await expect(notice).toContainText('Usei todo o limite deste mês e parei.');
        const [bar, said] = [await page.locator('.navbar').boundingBox(), await notice.boundingBox()];
        expect(said?.y).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0));
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(
            0,
        );
        await notice.getByRole('button', { name: 'Fechar o aviso' }).click();
        await expect(notice).toHaveCount(0);
        await page.reload();
        await expect(used).toBeVisible();
        await expect(notice).toHaveCount(0);

        // The maestro says why it stopped, keeps what was written, and leads to the usage.
        await page.goto('/projects');
        const goal = page.getByRole('textbox', { name: /objetivo/i });
        await goal.fill('Quero abrir uma segunda loja até março.');
        await goal.press('Enter');
        await expect(page.getByText(/O workspace atingiu o limite de consumo de IA deste mês/)).toBeVisible();
        await checkAccessibility(page);
        await page.getByRole('link', { name: 'Ver o consumo do workspace' }).click();
        await expect(page).toHaveURL('/settings/usage');
    });
}

test('an operator has no usage to see @cross-browser', async ({ page, browserName }) => {
    sql('delete from cache');
    const studio = `Consumo ${browserName} ${Date.now()}`;
    giveWorkspace(addAccount('Ana Dona', `usage-owner-${browserName}`).email, studio);
    const bia = addAccount('Bia Souza', `usage-operator-${browserName}`);
    addToTeam(bia.email, studio);
    await open(page, bia);
    await openSettings(page);
    await heading(page, 'Sua conta');

    await expect(sections(page).getByRole('link')).toHaveCount(1);
    await expect(section(page, 'Consumo')).toHaveCount(0);
    await expect(page.getByRole('link', { name: /do limite de IA/ })).toHaveCount(0);
    expect((await page.goto('/settings/usage'))?.status()).toBe(403);
});
