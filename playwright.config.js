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
    // Свой Chromium вместо того, что ставит Playwright.
    launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined },
  },
  projects: [
    { name: 'desktop', testIgnore: 'sync.spec.js', use: { viewport: { width: 1280, height: 800 } } },
    // Компьютер и телефон со своим сервером: размеры экранов заданы в самих тестах.
    { name: 'sync', testMatch: 'sync.spec.js' },
    { name: 'phone', testIgnore: 'sync.spec.js', use: { viewport: { width: 375, height: 720 }, hasTouch: true, isMobile: true } },
  ],
  webServer: { command: `python3 -m http.server ${PORT}`, port: PORT, stderr: 'ignore' },
});
