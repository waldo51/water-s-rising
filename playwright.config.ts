import { defineConfig, devices } from '@playwright/test';

const rawBasePath = process.env.VITE_BASE_PATH || '/';
const normalizedBasePath = rawBasePath.startsWith('/')
  ? rawBasePath.endsWith('/')
    ? rawBasePath
    : `${rawBasePath}/`
  : '/';
const baseURL = `http://127.0.0.1:4173${normalizedBasePath}`;

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'mobile-webkit',
      use: {
        ...devices['iPhone 14'],
        browserName: 'webkit',
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4173 --strictPort',
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
});
