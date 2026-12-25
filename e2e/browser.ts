import { type Browser, chromium, type Page } from 'playwright-core';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll } from 'vitest';
import type { Game } from '@/app/game';

declare global {
  interface Window {
    game: Game;
  }
}

/** Headless Chrome. `SHOTS=<existing dir>` saves pictures of the scenes. */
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

/** Keep pointer lock inside the page. Even headless Chrome can affect the macOS cursor. */
function simulatePointerLock(): void {
  let captured: Element | null = null;
  Object.defineProperty(document, 'pointerLockElement', { get: () => captured });
  function change(element: Element | null): void {
    if (captured === element) return;
    captured = element;
    setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')));
  }
  Element.prototype.requestPointerLock = function () {
    change(this);
    return Promise.resolve();
  };
  document.exitPointerLock = () => change(null);
}

/** Opens a planet and waits until the robot stands on it. Any error on the page fails the test. */
export async function open(place = '440-1', page?: Page): Promise<{ page: Page; errors: string[] }> {
  if (!page) {
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    // REAL_POINTER_LOCK=1 npx vitest run e2e/play.test.ts -t 'Esc closes'
    if (process.env.REAL_POINTER_LOCK !== '1') await page.addInitScript(simulatePointerLock);
  }
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (['error', 'warning'].includes(message.type())) errors.push(message.text());
  });
  await page.goto(`${server.resolvedUrls!.local[0]}#${place}`);
  await ready(page);
  return { page, errors };
}

/** Waits until the robot has ground around it. */
export async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.game?.isHere);
}

export async function play(page: Page): Promise<void> {
  await page.click('.menu .play');
  await page.waitForFunction(() => document.pointerLockElement !== null);
}

export const shot = async (page: Page, name: string): Promise<void> => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

/** Share of pixels in the middle of the picture that are plain black or plain white: broken shaders leave nothing else. */
export async function blank(page: Page): Promise<number> {
  const picture = (await page.screenshot({ clip: { x: 200, y: 200, width: 800, height: 500 } })).toString('base64');
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const pen = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
    pen.drawImage(image, 0, 0);
    const pixels = pen.getImageData(0, 0, image.width, image.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const sum = pixels[i] + pixels[i + 1] + pixels[i + 2];
      if (sum < 6 || sum > 759) count++;
    }
    return (count * 4) / pixels.length;
  }, picture);
}
