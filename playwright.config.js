import { randomBytes } from 'node:crypto';
import { defineConfig } from '@playwright/test';

process.env.POC_BROWSER_PASSWORD ??= randomBytes(20).toString('hex');
const baseURL = 'http://127.0.0.1:4177/Academic-Score-System-GAS/';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '*.spec.js',
  // One in-memory synthetic store per run: specs share it, so they run one at a time.
  workers: 1,
  fullyParallel: false,
  timeout: 120000,
  use: {
    baseURL,
    channel: 'msedge',
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
  webServer: {
    command: 'npm run dev -- --port 4177 --strictPort',
    url: baseURL,
    env: { POC_PASSWORD: process.env.POC_BROWSER_PASSWORD },
    reuseExistingServer: false,
  },
});
