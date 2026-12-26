import type { Page } from 'playwright-core';
import { expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { HallKind } from '@/world/halls';
import { blank, open, play, ready, shot } from './browser';

/** Puts the robot on the nearest place where the ground is made of the given rock. */
async function goTo(page: Page, rock: Rock): Promise<void> {
  await page.evaluate(([wanted, sand]) => {
    const { formula, robot } = window.game;
    const { start, radius } = formula;
    const spot = start.clone();
    for (let i = 1; ; i++) {
      const away = Math.sqrt(i) * 3;
      spot.set(Math.sin(i * 1.1), Math.sin(i * 2.7 + 1), Math.sin(i * 3.9 + 2)).normalize().multiplyScalar(away / radius).add(start).normalize();
      const { desert, mountain, rock: stone, top } = formula.column(spot.x, spot.y, spot.z);
      if (wanted === sand ? desert === 1 : mountain > 0.9 && stone >= top) break;
    }
    window.game.goTo(spot.multiplyScalar(formula.topAt(spot)), robot.forward.clone());
  }, [rock, Rock.Sand]);
  await ready(page);
}

const look = (page: Page, right: number, down: number): Promise<void> =>
  page.evaluate(([dx, dy]) => window.game.camera.turn(dx, dy), [right, down]);

const place = (page: Page): Promise<number[]> => page.evaluate(() => window.game.robot.position.toArray());

const depth = (page: Page): Promise<number> => page.evaluate(() => window.game.robot.position.length());

test.concurrent('sand: a pit fills up again', async () => {
  const { page, errors } = await open('4400-1');
  await play(page);
  await goTo(page, Rock.Sand);
  await page.waitForTimeout(2500);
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
  const { page, errors } = await open('4400-1');
  await play(page);
  await goTo(page, Rock.Stone);
  await page.waitForTimeout(2500);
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
  await page.waitForFunction((start) => Math.hypot(...window.game.robot.position.toArray().map((v, i) => v - start[i])) > 12, from, { timeout: 25_000 });
  // Checked before the picture: taking it may last seconds, and the robot goes on.
  expect(top - (await depth(page))).toBeGreaterThan(4);
  await shot(page, '23-tunnel');
  await page.keyboard.up('KeyW');
  await page.mouse.up();
  await look(page, 1428, 0);
  await page.waitForTimeout(900);
  await shot(page, '24-tunnel-back');
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('soil: a tunnel holds', async () => {
  const { page, errors } = await open('440-1');
  await play(page);
  await look(page, 700, 160);
  await page.mouse.down();
  await page.waitForTimeout(1500);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(3500);
  await shot(page, '30-soil-drilling');
  await page.keyboard.up('KeyW');
  await page.mouse.up();
  await look(page, 1428, -160);
  await page.waitForTimeout(1500);
  await shot(page, '31-soil-after');
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('the air: side thrusters', async () => {
  const { page, errors } = await open('440-1');
  await play(page);
  await look(page, 900, 60);
  await page.keyboard.press('Space');
  await page.keyboard.down('KeyD');
  await page.waitForFunction(() => window.game.robot.thrust.length() > 0);
  await shot(page, '60-thrusters');
  await page.keyboard.up('KeyD');
  await page.waitForFunction(() => window.game.robot.support > 0.9);
  expect(await page.evaluate(() => window.game.robot.thrust.length())).toBe(0);
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('night side: starlight and the lamp', async () => {
  const { page, errors } = await open('4400-1');
  await play(page);
  await page.evaluate(() => {
    const { formula, robot, camera } = window.game;
    const dark = formula.start.clone().negate();
    window.game.goTo(dark.multiplyScalar(formula.topAt(dark)), robot.forward.clone());
    camera.zoom(600);
  });
  await ready(page);
  await page.waitForTimeout(3000);
  await shot(page, '50-night');
  await page.keyboard.press('KeyR');
  await ready(page);
  await page.evaluate(() => window.game.camera.turn(0, -100));
  await page.waitForTimeout(3500);
  await shot(page, '51-far');
  expect(errors).toEqual([]);
  await page.close();
});

/** Puts the robot on the floor of the nearest hall of a kind. */
async function goToHall(page: Page, kind: HallKind): Promise<void> {
  await page.evaluate((wanted) => {
    const { formula } = window.game;
    const { start, radius, caves } = formula;
    const from = start.clone().multiplyScalar(radius - 60);
    const halls = caves.near(from, 250).flatMap(({ hall }) => (hall?.kind === wanted ? hall : []));
    const [hall] = halls.sort((a, b) => a.at.distanceTo(from) - b.at.distanceTo(from));
    window.game.goTo(hall.spot(0, 0, hall.size * hall.info.doors[0]), hall.side(0));
  }, kind);
  await ready(page);
}

const { Grotto, Dome, Gallery, Rift, Well, Geode, Needles, Hourglass } = HallKind;

// Two pages at once share the halls.
test.concurrent.each([[[Grotto, Dome, Gallery, Rift]], [[Well, Geode, Needles, Hourglass]]])('caves: %s', async (kinds) => {
  const { page, errors } = await open('4400-1');
  await play(page);
  await page.evaluate(() => window.game.camera.zoom(500));
  for (const kind of kinds) {
    await goToHall(page, kind);
    await page.waitForFunction(() => window.game.robot.support > 0.9);
    await page.waitForTimeout(1500);
    await shot(page, `40-${kind}`);
    await look(page, 900, -320);
    await page.waitForTimeout(700);
    await shot(page, `41-${kind}-aside`);
    const under = await page.evaluate(() => window.game.formula.topAt(window.game.robot.position.clone().normalize()) - window.game.robot.position.length());
    expect(under).toBeGreaterThan(10);
  }
  expect(errors).toEqual([]);
  await page.close();
});

test.concurrent('an echo shows caves through the rock, then has to charge', async () => {
  const { page, errors } = await open('4400-1');
  await play(page);
  const charge = (): Promise<number> => page.evaluate(() => window.game.echo.charge);
  const { width, height } = page.viewportSize()!;
  const middle = { x: width * 0.2, y: height * 0.2, width: width * 0.5, height: height * 0.6 };
  for (const [name, down] of [['surface', 260], [Dome, -60]] as const) {
    if (name === Dome) await goToHall(page, name);
    await look(page, 0, down);
    await page.waitForTimeout(2500);
    // The frames stop and time goes by hand, otherwise the wave would be gone before the picture is taken.
    await page.evaluate(() => window.game.stage.renderer.setAnimationLoop(null));
    const wait = (seconds: number): Promise<void> =>
      page.evaluate((dt) => {
        window.game.echo.update(dt);
        window.game.refresh();
      }, seconds);
    await wait(60);
    const before = await page.screenshot({ clip: middle });
    await shot(page, `70-echo-${name}-before`);
    await page.keyboard.press('KeyV');
    expect(await charge()).toBe(0);
    for (const [i, seconds] of [0.35, 0.5, 0.8, 1.6, 2].entries()) {
      await wait(seconds);
      await shot(page, `7${i + 1}-echo-${name}`);
      if (name === 'surface') expect(await blank(page)).toBeLessThan(0.02);
      if (i === 2) expect((await page.screenshot({ clip: middle })).equals(before)).toBe(false);
    }
    // Too early.
    await page.keyboard.press('KeyV');
    expect(await charge()).toBeGreaterThan(0.3);
    await wait(12);
    expect(await charge()).toBe(1);
    expect((await page.screenshot({ clip: middle })).equals(before)).toBe(true);
    await page.evaluate(() => window.game.run());
  }
  expect(errors).toEqual([]);
  await page.close();
});

test('walker: hull, drill and leg assemblies from both sides', async () => {
  const { page, errors } = await open();
  try {
    await play(page);
    await page.waitForFunction(() => window.game.robot.legs.every((leg) => leg.planted));
    await page.evaluate(() => {
      const { stage } = window.game;
      stage.renderer.setAnimationLoop(null);
      for (const child of document.body.children) {
        if (child instanceof HTMLElement && !child.contains(stage.renderer.domElement)) child.hidden = true;
      }
    });
    for (const side of [1, -1]) {
      await page.evaluate((sign) => {
        const { camera, robot, stage } = window.game;
        const { position, up, forward, right } = robot.body;
        camera.camera.position.copy(position).addScaledVector(forward, 5.5 * sign).addScaledVector(right, sign > 0 ? 3.8 : 1.6).addScaledVector(up, sign > 0 ? 2.1 : 3.5);
        camera.camera.up.copy(up);
        camera.camera.lookAt(position.clone().addScaledVector(up, -0.13));
        stage.render();
      }, side);
      expect(await blank(page)).toBeLessThan(90);
      await shot(page, side > 0 ? '80-walker-front' : '81-walker-rear');
    }
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
