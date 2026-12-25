'use strict';
const { defineConfig } = require('@playwright/test');

const PORT = 41873;

module.exports = defineConfig({
  testDir: 'e2e',
  timeout: 60000,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}/`,
    locale: 'ru-RU',
    timezoneId: 'Europe/Minsk',
    // Свой Chromium вместо того, что ставит Playwright.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 720 }, hasTouch: true, isMobile: true } },
  ],
  webServer: { command: `python3 -m http.server ${PORT}`, port: PORT, stderr: 'ignore' },
});
