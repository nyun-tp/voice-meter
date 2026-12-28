import { defineConfig, devices } from '@playwright/test';
import { fakeMic } from './e2e/voices';

const URL = 'http://localhost:4173/voice-meter/';

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/setup.ts',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  use: { ...devices['Desktop Chrome'], baseURL: URL, launchOptions: { args: fakeMic('high') } },
  // The production build, so the content security policy is tested too.
  webServer: {
    command: 'npm run build && npx vite preview --port 4173 --strictPort',
    url: URL,
    reuseExistingServer: false,
  },
});
