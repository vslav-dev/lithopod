import type { Page } from 'playwright-core';
import { expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { open, play, shot } from './browser';

/** Puts the robot on the nearest place where the ground is made of the given rock for some metres around. */
function goTo(page: Page, rock: Rock): Promise<boolean> {
  return page.evaluate((wanted) => {
    const { robot, ground } = window.game;
    const { planet } = ground;
    const Vector = robot.position.constructor as new (x?: number, y?: number, z?: number) => typeof robot.position;
    const start = robot.position.clone().normalize();
    const onTop = (d: typeof start) => {
      const from = d.clone().multiplyScalar(55.9);
      return from.multiplyScalar(1 - (planet.cast(from, new Vector()) ?? 0));
    };
    let best: typeof start | null = null;
    for (let i = 0; i < 3000; i++) {
      const y = 1 - (2 * i + 1) / 3000;
      const ring = Math.sqrt(1 - y * y);
      const d = new Vector(Math.cos(i * 2.39996) * ring, y, Math.sin(i * 2.39996) * ring);
      if (best && d.angleTo(start) >= best.angleTo(start)) continue;
      const around = [d, ...[0, 1, 2, 3].map((k) => d.clone().add(new Vector(Math.sin(k * 1.6), Math.cos(k * 1.6), Math.sin(k * 2.9)).multiplyScalar(0.12)).normalize())];
      if (around.every((spot) => planet.rockAt(onTop(spot).multiplyScalar(0.995)) === wanted)) best = d;
    }
    if (!best) return false;
    robot.place(best, onTop(best).length() + 1.8, robot.forward.clone());
    return true;
  }, rock);
}

const look = (page: Page, right: number, down: number): Promise<void> =>
  page.evaluate(([dx, dy]) => window.game.camera.turn(dx, dy), [right, down]);

const place = (page: Page): Promise<number[]> => page.evaluate(() => window.game.robot.position.toArray());

const depth = (page: Page): Promise<number> => page.evaluate(() => window.game.robot.position.length());

test.concurrent('sand: a pit fills up again', async () => {
  const { page, errors } = await open();
  await play(page);
  expect(await goTo(page, Rock.Sand)).toBe(true);
  await page.waitForTimeout(1200);
  await shot(page, '10-sand');
  await look(page, 1300, 220);
  await page.mouse.down();
  await page.waitForTimeout(3000);
  await shot(page, '11-sand-drilling');
  await page.mouse.up();
  await page.waitForTimeout(3000);
  await look(page, 0, -50);
  await page.waitForTimeout(400);
  await shot(page, '12-sand-after');
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('stone: a shaft down, a way down on its walls', async () => {
  const { page, errors } = await open();
  await play(page);
  expect(await goTo(page, Rock.Stone)).toBe(true);
  await page.waitForTimeout(1000);
  await shot(page, '20-stone');
  const top = await depth(page);
  await look(page, 0, 900);
  await page.mouse.down();
  await page.waitForTimeout(6000);
  await shot(page, '21-shaft-from-above');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3000);
  await shot(page, '22-in-the-shaft');
  await page.waitForTimeout(2500);
  await page.mouse.up();
  await page.keyboard.up('KeyW');
  expect(top - (await depth(page))).toBeGreaterThan(4);
  // Then a level tunnel from the bottom.
  await look(page, 0, -585);
  const from = await place(page);
  await page.mouse.down();
  await page.keyboard.down('KeyW');
  // A busy graphics card slows the game down, so the test waits for the way and not for the time.
  await page.waitForFunction((start) => Math.hypot(...window.game.robot.position.toArray().map((v, i) => v - start[i])) > 5, from, { timeout: 15_000 });
  await shot(page, '23-tunnel');
  expect(top - (await depth(page))).toBeGreaterThan(4);
  await page.keyboard.up('KeyW');
  await page.mouse.up();
  await look(page, 1428, 0);
  await page.waitForTimeout(900);
  await shot(page, '24-tunnel-back');
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('soil: a tunnel close to the surface falls in', async () => {
  const { page, errors } = await open();
  await play(page);
  await look(page, 700, 120);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(2500);
  await shot(page, '30-soil-drilling');
  await page.keyboard.up('KeyW');
  await page.mouse.up();
  await page.waitForTimeout(1500);
  await shot(page, '31-soil-after');
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('night side: starlight and the lamp', async () => {
  const { page, errors } = await open();
  await play(page);
  await page.evaluate(() => {
    const { robot, camera } = window.game;
    const dark = robot.position.clone().negate();
    robot.place(dark, 58, robot.forward.clone());
    camera.zoom(600);
  });
  await page.waitForTimeout(3000);
  await shot(page, '50-night');
  await page.keyboard.press('KeyR');
  await page.evaluate(() => window.game.camera.turn(0, 120));
  await page.waitForTimeout(1500);
  await shot(page, '51-far');
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('cave: dark, with crystals', async () => {
  const { page, errors } = await open();
  await play(page);
  // The brightest open place below the ground.
  await page.evaluate(() => {
    const { robot, ground } = window.game;
    const { planet } = ground;
    let best = 0;
    const at = robot.position.clone();
    for (let i = 0; i < 400_000; i++) {
      const spot = at.clone().randomDirection().multiplyScalar(18 + Math.random() * 14);
      if (planet.sample(spot.x, spot.y, spot.z) > 0.01) continue;
      const wall = planet.cast(spot, spot.clone().addScaledVector(spot.clone().randomDirection(), 7));
      if (wall === null) continue;
      best++;
      robot.place(spot, spot.length(), robot.forward);
      if (best > 3) break;
    }
  });
  await page.waitForTimeout(1800);
  await shot(page, '40-cave');
  await look(page, 700, 0);
  await page.waitForTimeout(500);
  await shot(page, '41-cave-back');
  expect(errors).toEqual([]);
  await page.close();
});
