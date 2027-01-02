import { defineConfig, devices } from '@playwright/test';
import { baseURL, serverEnv } from './environment';

export default defineConfig({
    testDir: '.',
    outputDir: '../../test-results/e2e',
    // The journeys share one server, its rate limits and its log.
    workers: 1,
    // A retry would sign up again and run into the limits it is testing under.
    retries: 0,
    forbidOnly: Boolean(process.env.CI),
    reporter: process.env.CI
        ? [['list'], ['html', { open: 'never', outputFolder: '../../playwright-report' }]]
        : 'list',
    use: { baseURL, locale: 'pt-BR', trace: 'retain-on-failure' },
    projects: [
        { name: 'chromium', use: devices['Desktop Chrome'] },
        { name: 'firefox', use: devices['Desktop Firefox'], grep: /@cross-browser/ },
        { name: 'webkit', use: devices['Desktop Safari'], grep: /@cross-browser/ },
    ],
    webServer: {
        command: './tests/e2e/serve.sh',
        cwd: '../..',
        env: serverEnv,
        url: `${baseURL}/ready`,
        reuseExistingServer: false,
        timeout: 180_000,
        gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
});
