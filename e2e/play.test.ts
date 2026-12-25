import { expect, test } from 'vitest';
import { open, play, shot } from './browser';

test('opens the menu, plays, walks, drills and pours', async () => {
  const { page, errors } = await open();
  await page.waitForTimeout(800);
  await shot(page, '01-menu');
  await play(page);
  await page.waitForTimeout(700);
  await shot(page, '02-start');

  const place = () => page.evaluate(() => window.game.robot.position.toArray());
  const from = await place();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await shot(page, '03-walk');
  await page.keyboard.up('KeyW');
  const to = await place();
  expect(Math.hypot(...to.map((v, i) => v - from[i]))).toBeGreaterThan(4);

  await page.mouse.move(700, 600, { steps: 5 });
  await page.mouse.down();
  await page.waitForTimeout(2500);
  await shot(page, '04-drill');
  await page.mouse.up();
  const load = () => page.evaluate(() => [...window.game.hopper.values()].reduce((sum, volume) => sum + volume, 0));
  const full = await load();
  expect(full).toBeGreaterThan(3);
  await page.mouse.down({ button: 'right' });
  await page.waitForTimeout(800);
  await page.mouse.up({ button: 'right' });
  expect(await load()).toBeLessThan(full);
  await shot(page, '05-pour');

  await page.evaluate(() => document.exitPointerLock());
  await page.waitForSelector('.menu .play', { state: 'visible' });
  const slider = page.locator('.knobs input').first();
  await slider.fill('10');
  expect(await page.locator('.knobs output').first().textContent()).toBe('10');
  await page.click('.menu .reset');
  expect(await page.locator('.knobs output').first().textContent()).toBe('6');
  const address = page.url();
  await page.click('.menu .another');
  await page.waitForFunction((old) => location.href !== old && document.querySelector('.menu .play') !== null, address);
  expect(errors).toEqual([]);
  await page.close();
});
