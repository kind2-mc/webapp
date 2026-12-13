import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests. They need Kind 2 in WebAssembly in public/kind2/
 * (scripts/build-kind2-wasm.sh).
 *
 *   npx playwright install chromium   # once
 *   npm run e2e
 *
 * To use the Chrome installed on the machine instead: `PW_CHANNEL=chrome npm run e2e`.
 * To test a deployed copy: `BASE_URL=https://example.org/kind2/ npm run e2e`.
 */
const deployed = process.env['BASE_URL'];

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  reporter: 'list',
  use: {
    baseURL: deployed ?? 'http://localhost:4200/',
    channel: process.env['PW_CHANNEL'],
    colorScheme: 'light',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1360, height: 820 } },
    },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: deployed
    ? undefined
    : {
        command: 'npm start',
        url: 'http://localhost:4200/',
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
