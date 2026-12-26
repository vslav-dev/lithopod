import { expect, test } from 'vitest';
import { blank, open, play, ready, shot } from './browser';

test('opens the menu, plays, walks, drills, pours and keeps the game', async () => {
  const { page, errors } = await open('4400-1');
  await page.waitForTimeout(2500);
  await shot(page, '01-menu');
  await play(page);
  await page.waitForTimeout(700);
  await shot(page, '02-start');

  const place = () => page.evaluate(() => window.game.robot.position.toArray());
  const way = (one: number[], two: number[]): number => Math.hypot(...one.map((v, i) => v - two[i]));
  const from = await place();
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await shot(page, '03-walk');
  await page.keyboard.up('KeyW');
  expect(way(await place(), from)).toBeGreaterThan(4);

  await page.mouse.move(700, 600, { steps: 5 });
  await page.mouse.down();
  await page.waitForTimeout(2500);
  await shot(page, '04-drill');
  await page.mouse.up();
  const load = () => page.evaluate(() => [...window.game.hopper.values()].reduce((sum, volume) => sum + volume, 0));
  // The robot slides into the hole it has dug, and nothing is poured onto the robot itself: look up and away.
  await page.mouse.move(700, 250, { steps: 5 });
  await page.waitForTimeout(500);
  const full = await load();
  expect(full).toBeGreaterThan(20);
  await page.keyboard.press('Digit2');
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await load()).toBeLessThan(full - 2);
  await shot(page, '05-pour');
  // The rock comes to rest.
  await page.waitForTimeout(6000);

  await page.evaluate(() => document.exitPointerLock());
  await page.waitForSelector('.menu .play', { state: 'visible' });
  const slider = page.locator('.knobs input').first();
  await slider.fill('10');
  expect(await page.locator('.knobs output').first().textContent()).toBe('10');
  await page.click('.menu .reset');
  expect(await page.locator('.knobs output').first().textContent()).toBe('6');

  // The ground around the robot, the robot and its load after a reload are what they were.
  const state = () =>
    page.evaluate(() => {
      const { robot, mirror, hopper } = window.game;
      const at = robot.position.toArray().map(Math.floor);
      const cells: number[] = [];
      for (let z = -12; z <= 12; z++) for (let y = -12; y <= 12; y++) for (let x = -12; x <= 12; x++) cells.push(mirror.fillAt(at[0] + x, at[1] + y, at[2] + z));
      return { at: robot.position.toArray(), at0: at, cells: cells.join(), hopper: [...hopper].map(([rock, volume]) => [rock, Math.round(volume * 100)]) };
    });
  const before = await state();
  await page.evaluate(() => window.game.link.save());
  await page.reload();
  await ready(page);
  await page.waitForTimeout(500);
  const after = await state();
  expect(way(after.at, before.at)).toBeLessThan(0.3);
  expect(after.hopper).toEqual(before.hopper);
  if (after.at0.join() === before.at0.join()) expect(after.cells).toBe(before.cells);
  await shot(page, '06-loaded');

  // Starting anew brings the untouched planet back, after a second question.
  const isDug = () => page.evaluate(() => window.game.hopper.size > 0);
  expect(await isDug()).toBe(true);
  await page.click('.menu .restart');
  await page.waitForTimeout(200);
  expect(await isDug()).toBe(true);
  await page.click('.menu .restart');
  await page.waitForFunction(() => window.game?.isHere && window.game.hopper.size === 0);

  await page.click('.menu .another');
  await page.waitForFunction(() => !location.hash.endsWith('4400-1') && window.game?.isHere);
  await page.click('.menu .sizes button');
  await page.waitForFunction(() => location.hash.startsWith('#440-') && window.game?.isHere);
  expect(errors).toEqual([]);
  await page.close();
});

test('number keys take tools and put them away, the dot stays in the middle', async () => {
  const { page, errors } = await open('440-1');
  await play(page);
  const load = () => page.evaluate(() => [...window.game.hopper.values()].reduce((sum, volume) => sum + volume, 0));
  const ring = () => page.evaluate(() => window.game['terrain'].brush.radius.value);
  const taken = () => page.locator('.tools .lit span').allTextContents();
  /** Presses a key and waits until its frame is drawn. */
  const press = async (key: string) => {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const work = async (button: 'left' | 'right') => {
    await page.mouse.down({ button });
    await page.waitForTimeout(700);
    await page.mouse.up({ button });
    await page.waitForTimeout(300);
  };
  const isDotInTheMiddle = async () => {
    const { x, y, width, height } = (await page.locator('.aim').boundingBox())!;
    return x + width / 2 === 720 && y + height / 2 === 450;
  };

  // Down at the ground, within reach of the drill.
  await page.evaluate(() => window.game.camera.turn(0, 160));
  await page.waitForFunction(() => window.game['terrain'].brush.radius.value > 0);
  expect(await taken()).toEqual(['Бур']);
  expect(await isDotInTheMiddle()).toBe(true);
  await shot(page, '02-tool-drill');

  await press('Digit1');
  expect(await taken()).toEqual([]);
  expect(await ring()).toBe(-1);
  expect(await isDotInTheMiddle()).toBe(true);
  await shot(page, '02-tool-none');
  await work('left');
  expect(await load()).toBe(0);

  // There is nothing to pour yet.
  await press('Digit2');
  expect(await taken()).toEqual(['Сброс']);
  expect(await ring()).toBe(-1);
  await press('Digit1');
  expect(await taken()).toEqual(['Бур']);
  await work('right');
  expect(await load()).toBe(0);
  await work('left');
  expect(await load()).toBeGreaterThan(0);

  // Into the sky, out of reach.
  await page.evaluate(() => window.game.camera.turn(0, -900));
  await page.waitForFunction(() => window.game['terrain'].brush.radius.value < 0);
  expect(await isDotInTheMiddle()).toBe(true);
  expect(errors).toEqual([]);
  await page.close();
});

test('Esc closes and opens the menu, the robot obeys at once', async () => {
  const { page, errors } = await open('440-1');
  const isMenu = () => page.isVisible('.menu');
  const isCaptured = () => page.evaluate(() => document.pointerLockElement !== null);
  /** How far the robot walks in a moment. */
  const walk = () =>
    page.evaluate(async () => {
      const { robot } = window.game;
      const from = robot.position.clone();
      await new Promise((resolve) => setTimeout(resolve, 700));
      return robot.position.distanceTo(from);
    });
  // On a fresh page, before any click.
  await page.keyboard.press('Escape');
  expect(await isMenu()).toBe(false);
  await page.keyboard.down('KeyW');
  expect(await walk()).toBeGreaterThan(1);
  await page.keyboard.up('KeyW');
  await page.waitForFunction(() => document.pointerLockElement !== null);

  // With a window, Chrome keeps this Esc to itself: it frees the mouse and gives it back only after a second.
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('#stage')!.requestPointerLock = () => Promise.reject(new Error('Too early'));
    document.exitPointerLock();
  });
  await page.waitForSelector('.menu', { state: 'visible' });
  await page.keyboard.press('Escape');
  expect(await isMenu()).toBe(false);
  await page.keyboard.down('KeyW');
  expect(await walk()).toBeGreaterThan(1);
  await page.keyboard.up('KeyW');
  expect(await isMenu()).toBe(false);
  expect(await isCaptured()).toBe(false);
  await page.evaluate(() => Reflect.deleteProperty(document.querySelector('#stage')!, 'requestPointerLock'));
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => document.pointerLockElement !== null);

  // A key held down opens the menu and leaves it open.
  await page.keyboard.down('Escape');
  await page.waitForSelector('.menu', { state: 'visible' });
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  expect(await isMenu()).toBe(true);
  expect(errors).toEqual([]);
  await page.close();
});

test('the menu stops everything: no frames, no world, and what was dug is saved', async () => {
  const { page, errors } = await open('440-1');
  const frames = () => page.evaluate(() => window.game.stage.renderer.info.render.frame);
  /** Waits until not a single frame is drawn for a while. */
  const stops = async () => {
    for (let last = -1, now = await frames(); now !== last; now = await frames()) {
      last = now;
      await page.waitForTimeout(400);
    }
  };
  const volume = () => page.evaluate(() => [...window.game.hopper.values()].reduce((sum, one) => sum + one, 0));
  const place = () => page.evaluate(() => window.game.robot.position.toArray());

  // A new planet is built behind the menu and then stands still.
  await stops();
  await play(page);
  const from = await frames();
  await page.waitForTimeout(500);
  expect(await frames()).toBeGreaterThan(from + 5);

  // Stopped in the middle of a jump and of drilling, the game goes on from the same moment.
  await page.mouse.down();
  await page.waitForTimeout(800);
  await page.keyboard.press('Space');
  await page.waitForTimeout(250);
  await page.evaluate(() => document.exitPointerLock());
  await page.waitForSelector('.menu', { state: 'visible' });
  const stopped = await frames();
  const at = await place();
  await page.waitForTimeout(700);
  expect(await frames()).toBe(stopped);
  expect(await place()).toEqual(at);
  await page.mouse.up();

  // A slider and a new window size show up at once, by a single drawing.
  await page.locator('.knobs label', { hasText: 'Охват карты' }).locator('input').fill('60');
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForFunction((old) => window.game.stage.renderer.info.render.frame > old, stopped);
  await stops();
  await shot(page, '08-pause');

  // Another window comes to the front.
  await play(page);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  expect(await page.isVisible('.menu')).toBe(true);
  await stops();

  const dug = await volume();
  expect(dug).toBeGreaterThan(5);
  await page.reload();
  await ready(page);
  await page.waitForFunction(() => window.game.hopper.size > 0);
  expect(await volume()).toBeCloseTo(dug, 1);
  expect(errors).toEqual([]);
  await page.close();
});

test('shows coordinates and keeps the sliders', async () => {
  const { page, errors } = await open('4400-1');
  expect(await page.textContent('.place p')).toMatch(/^0,00° [сю]\. ш\. · 0,00° [вз]\. д\.$/);
  const speed = page.locator('.knobs label').first();
  await speed.locator('input').fill('10');
  await page.reload();
  await ready(page);
  expect(await speed.locator('output').textContent()).toBe('10');
  await page.click('.menu .reset');
  await page.reload();
  await ready(page);
  expect(await speed.locator('output').textContent()).toBe('6');
  // The cave is north of the start.
  await play(page);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1500);
  await page.keyboard.up('KeyW');
  await shot(page, '07-coordinates');
  expect(await page.textContent('.place p')).toMatch(/^0,[01]\d° с\. ш\./);
  expect(errors).toEqual([]);
  await page.close();
});

test('the menu can be read to the end in a low window', async () => {
  const { page, errors } = await open('440-1');
  await page.setViewportSize({ width: 1000, height: 500 });
  expect((await page.locator('.menu h1').boundingBox())!.y).toBeGreaterThan(0);
  const last = page.locator('.menu button').last();
  await last.scrollIntoViewIfNeeded();
  const { y, height } = (await last.boundingBox())!;
  expect(y + height).toBeLessThanOrEqual(500);
  // The map keeps to its corner.
  const map = (await page.locator('.map').boundingBox())!;
  expect(map.x + map.width).toBeGreaterThan(960);
  expect(errors).toEqual([]);
  await page.close();
});

test('the map turns in three ways', async () => {
  const { page, errors } = await open('440-1');
  const { x, y, width, height } = (await page.locator('.map').boundingBox())!;
  expect(x + width).toBeGreaterThan(1400);
  expect(y).toBeLessThan(40);
  expect(width).toBe(height);
  await page.evaluate(() => window.game.camera.turn(900, 0));
  const pictures: string[] = [];
  for (const name of ['За камерой, верх вверху', 'Неподвижно, север впереди', 'Полностью за камерой']) {
    await page.click(`.switches button:text("${name}")`);
    pictures.push((await page.screenshot({ clip: { x, y, width, height } })).toString('base64'));
  }
  expect(new Set(pictures).size).toBe(3);
  expect(errors).toEqual([]);
  await page.close();
});

test('with the mouse at its lowest the camera and the map look exactly at the centre of the planet', async () => {
  const { page, errors } = await open('4400-1');
  await play(page);
  // Degrees between the look and the way to the centre, and how long up on the screen is: at the pole of the look it used to vanish.
  const miss = () =>
    page.evaluate(() => {
      const { camera, robot } = window.game;
      return { angle: (camera.look.angleTo(robot.position.clone().negate()) * 180) / Math.PI, top: camera.top.length() };
    });
  await page.evaluate(() => window.game.camera.turn(0, 5000));
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => window.game.camera.turn(700, 0));
    await page.waitForTimeout(1200);
    const { angle, top } = await miss();
    expect(angle).toBeLessThan(0.3);
    expect(top).toBeCloseTo(1);
  }
  await shot(page, '09-straight-down');
  // Sunlit ground from edge to edge.
  expect(await blank(page)).toBeLessThan(0.02);
  expect(errors).toEqual([]);
  await page.close();
});

test('the switches of the menu show up at once and are remembered', async () => {
  const { page, errors } = await open('440-1');
  const chosen = () => page.locator('.switches .now').allTextContents();
  expect(await chosen()).toEqual(['Полностью за камерой', 'Дальнее']);
  await page.waitForTimeout(1500);
  const frame = () => page.evaluate(() => window.game.stage.renderer.info.render.frame);
  const before = await frame();
  await page.click('.switches button:text("Ближнее")');
  await page.click('.switches button:text("Неподвижно")');
  expect(await frame()).toBeGreaterThan(before);
  await page.reload();
  await ready(page);
  expect(await chosen()).toEqual(['Неподвижно, север впереди', 'Ближнее']);
  expect(errors).toEqual([]);
  await page.close();
});

test('says so when the world breaks', async () => {
  const { page } = await open('440-1');
  expect(await page.isVisible('.trouble')).toBe(false);
  await page.evaluate(() => window.game.link.send({ robot: null!, drill: null, pour: null }, window.game.robot.pose));
  await page.waitForSelector('.trouble', { state: 'visible' });
  expect(await page.textContent('.trouble')).toContain('Планета остановилась');
  await page.close();
});

test('all feet resume stepping after sprinting through a camera turn', async () => {
  const { page, errors } = await open();
  try {
    await play(page);
    await page.keyboard.down('ShiftLeft');
    await page.keyboard.down('w');
    await page.waitForFunction(() => window.game.robot.velocity.length() > 4);
    const peak = await page.evaluate(async () => {
      const { robot } = window.game;
      let fastest = 0;
      const start = performance.now();
      let last = start;
      while (last - start < 1600) {
        const now = await new Promise<number>((resolve) => requestAnimationFrame(resolve));
        const movementX = Math.round(Math.min(50, now - last));
        window.dispatchEvent(new MouseEvent('mousemove', { movementX }));
        fastest = Math.max(fastest, Math.abs(robot.turning));
        last = now;
      }
      return fastest;
    });
    expect(peak).toBeGreaterThan(1);
    await shot(page, '70-running-turn');
    const counts = await page.evaluate(() => window.game.robot.legs.map((leg) => leg.contacts));
    await page.waitForFunction((before) => window.game.robot.legs.every((leg, i) => leg.contacts >= before[i] + 2), counts);
    await shot(page, '71-running-straight');
    await page.keyboard.up('w');
    await page.keyboard.up('ShiftLeft');
    await page.waitForFunction(() => window.game.robot.velocity.length() < 0.3);
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
});
