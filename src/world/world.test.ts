import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { LIGHT_SPAN, skyAt } from './daylight';
import { chunkKey } from './grid';
import { TICK } from './ground';
import { Mirror } from './mirror';
import { type Growth, Thing } from './scatter';
import { chunkOf, type News, World } from './world';

const SEED = 1;
const RADIUS = 440;

/** The other side of the thread: keeps what the news brought. */
class Reader {
  readonly mirror: Mirror;
  readonly growths = new Map<number, Growth[]>();
  light: News['light'] = null;

  constructor(readonly world: World) {
    this.mirror = new Mirror(world.formula.high);
  }

  read({ shown, hidden, light }: News): void {
    for (const key of hidden) {
      // Keys of the finest pieces are the keys of their chunks.
      this.mirror.drop(key);
      this.growths.delete(key);
    }
    for (const piece of shown) {
      if (!piece.cells) continue;
      this.mirror.put(chunkOf(piece), piece.cells);
      this.growths.set(chunkOf(piece), piece.growths);
    }
    this.light = light ?? this.light;
  }

  settle(robot: Vector3): this {
    while (this.world.improve(robot, 100));
    for (let i = 0; i < 4; i++) this.read(this.world.tick({ robot, drill: null, pour: null }));
    return this;
  }
}

const makeHome = (world: World): Vector3 => world.formula.start.clone().multiplyScalar(world.formula.topAt(world.formula.start) + 1.5);
const down = (at: Vector3, depth: number): Vector3 => at.clone().setLength(at.length() - depth);

describe('the news of the world', () => {
  const world = new World(SEED, RADIUS);
  const home = makeHome(world);
  const reader = new Reader(world).settle(home);
  const { mirror } = reader;

  test('the copy near the robot is the same as the planet', () => {
    expect(mirror.isReady(home, 3)).toBe(true);
    for (let i = 0; i < 2000; i++) {
      const at = home.clone().add(new Vector3(Math.sin(i * 1.1), Math.sin(i * 2.7), Math.sin(i * 3.9)).multiplyScalar(45));
      expect(mirror.sample(at.x, at.y, at.z)).toBe(world.planet.sample(at.x, at.y, at.z));
      expect(mirror.rockAt(at)).toBe(world.planet.rockAt(at));
    }
  });

  test('above the highest mountain there is known sky, far away nothing is known', () => {
    expect(mirror.isKnown(home.clone().setLength(world.formula.high + 40))).toBe(true);
    expect(mirror.isKnown(home.clone().negate())).toBe(false);
  });

  test('a quiet world has no news', () => {
    const news = world.tick({ robot: home, drill: null, pour: null });
    expect(news.shown).toHaveLength(0);
    expect(news.hidden).toHaveLength(0);
    expect(news.light).toBeNull();
    expect(news.isWhole).toBe(true);
  });

  test('the news say when the picture is whole', () => {
    const fresh = new World(SEED, RADIUS);
    const tick = (): boolean => fresh.tick({ robot: home, drill: null, pour: null }).isWhole;
    expect(tick()).toBe(false);
    fresh.improve(home, 1);
    expect(tick()).toBe(false);
    while (fresh.improve(home, 100));
    expect(tick()).toBe(true);
  });

  test('stones, tufts and crystals stand on their rocks and do not depend on the way there', () => {
    const all = [...reader.growths.values()].flat();
    const count = (thing: number): number => all.filter((growth) => growth.thing === thing).length;
    expect(count(0)).toBeGreaterThan(100);
    expect(count(1)).toBeGreaterThan(200);
    expect(count(2)).toBeGreaterThan(20);
    for (const { at, normal } of all) {
      expect(world.planet.isGround(at.clone().addScaledVector(normal, -0.3))).toBe(true);
      expect(world.planet.isGround(at.clone().addScaledVector(normal, 0.3))).toBe(false);
    }
    const other = new World(SEED, RADIUS);
    const aside = new Vector3(1, 2, 3).cross(home).setLength(60).add(home);
    const again = new Reader(other).settle(aside).settle(home);
    for (const [key, growths] of reader.growths) expect(again.growths.get(key)).toEqual(growths);
  });

  test('it is light outside and dark deep in the rock', () => {
    expect(skyAt(reader.light!, home)).toBeGreaterThan(0.9);
    expect(skyAt(reader.light!, down(home, 40))).toBe(0);
    expect(skyAt(reader.light!, down(home, -LIGHT_SPAN))).toBe(1);
  });

  test('a shaft lets light in and what stood there is gone', () => {
    // Grass with solid ground below, not over a cave.
    const [key, growth] = [...reader.growths]
      .flatMap(([chunk, growths]) => growths.map((one) => [chunk, one] as const))
      .find(([, { thing, at }]) => thing === Thing.Tuft && at.distanceTo(home) < 40 && [4, 7, 10].every((depth) => skyAt(reader.light!, down(at, depth)) === 0))!;
    const spot = growth.at.clone();
    const deep = down(spot, 7);
    for (let i = 0; i < 100; i++) {
      const from = down(spot, -5);
      const hit = mirror.cast(from, down(spot, 16));
      if (hit !== null) reader.read(world.tick({ robot: home, drill: from.lerp(down(spot, 16), hit), pour: null }));
    }
    expect(mirror.isGround(deep)).toBe(false);
    expect(skyAt(reader.light!, deep)).toBeGreaterThan(0.4);
    expect(reader.growths.get(key)!.some(({ at }) => at.equals(spot))).toBe(false);
    expect([...world.hopper.values()].reduce((sum, volume) => sum + volume)).toBeGreaterThan(300);
    expect(world.hopper.get(Rock.Dirt)).toBeGreaterThan(100);
  });

  test('the hopper pours out what is on board and not more', () => {
    const { hopper } = world;
    hopper.clear();
    hopper.set(Rock.Dirt, 3);
    hopper.set(Rock.Crystal, 5);
    let poured = 0;
    for (let i = 0; i < 20; i++) poured += world.tick({ robot: home, drill: null, pour: down(home, -6) }).poured;
    expect(poured).toBeCloseTo(3, 1);
    expect(hopper.get(Rock.Crystal)).toBe(5);
  });
});

test('a saved world is the same after loading: ground, picture and light', () => {
  const world = new World(SEED, RADIUS);
  const home = makeHome(world);
  const reader = new Reader(world).settle(home);
  for (let i = 0; i < 60; i++) reader.read(world.tick({ robot: home, drill: down(home, i / 10), pour: null }));
  // The copy would go on from where the rock still moves.
  for (let t = 0; t < 30 && (t < 1 || world.ground.slide.restless > 0); t += TICK) reader.read(world.tick({ robot: home, drill: null, pour: null }));
  expect(world.ground.slide.restless).toBe(0);
  const saved = world.planet.takeUnsaved();
  expect(saved.size).toBeGreaterThan(0);

  const copy = new Reader(new World(SEED, RADIUS, new Map(saved))).settle(home);
  expect(copy.world.planet.touched).toEqual(world.planet.touched);
  for (const key of saved.keys()) {
    const [one, two] = [world, copy.world].map(({ planet }) => planet.chunk(key).block);
    for (const layer of ['solid', 'rock', 'loose', 'grain'] as const) expect(two[layer]).toEqual(one[layer]);
  }
  expect(copy.light).toEqual(reader.light);
  expect(chunkKey(0, 0, 0)).toBe(chunkOf({ corner: new Vector3() }));
});
