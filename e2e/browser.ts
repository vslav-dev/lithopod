import { type Browser, chromium, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll } from 'vitest';
import type { Game } from '@/app/game';

declare global {
  interface Window {
    game: Game;
  }
}

/** Real mouse and keyboard in a headless Chrome. `SHOTS=<existing dir>` saves pictures of the scenes. */
const { SHOTS } = process.env;

let server: ViteDevServer;
let browser: Browser;

beforeAll(async () => {
  server = await createServer({ server: { port: 0, strictPort: false }, logLevel: 'error' });
  await server.listen();
  browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--mute-audio'] });
});

afterAll(async () => {
  await browser.close();
  await server.close();
});

/** Opens a planet and starts playing. Any error on the page fails the test. */
export async function open(seed = 1): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) errors.push(message.text());
  });
  await page.goto(`${server.resolvedUrls!.local[0]}#${seed}`);
  await page.waitForSelector('.menu .play');
  return { page, errors };
}

export async function play(page: Page): Promise<void> {
  await page.click('.menu .play');
  await page.waitForFunction(() => document.pointerLockElement !== null);
}

export const shot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};
