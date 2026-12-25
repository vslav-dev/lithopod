import { Vector3 } from 'three';
import { beforeEach, describe, expect, test } from 'vitest';
import { Rock, ROCKS } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { eachCell } from './drill';
import { Ground, TICK } from './ground';
import { CELL, FULL, indexOf, Planet, SIZE, toCell, toWorld } from './planet';

/** A ball of rock with a thick coat, small enough to build in a moment. */
const TOP = 34;
const BED = 18;

function ball(coat: Rock, loose = false): Ground {
  const planet = new Planet();
  const reach = Math.ceil(TOP / CELL) + 2;
  const middle = Math.round(toCell(0));
  for (let z = middle - reach; z <= middle + reach; z++) {
    for (let y = middle - reach; y <= middle + reach; y++) {
      for (let x = middle - reach; x <= middle + reach; x++) {
        const r = Math.hypot(toWorld(x), toWorld(y), toWorld(z));
        const fill = Math.round(Math.max(0, Math.min(1, 0.5 + (TOP - r) / CELL)) * FULL);
        const i = indexOf(x, y, z);
        const bed = r < BED;
        planet.solid[i] = bed || !loose ? fill : 0;
        planet.loose[i] = fill - planet.solid[i];
        planet.fill[i] = fill;
        planet.rock[i] = bed ? Rock.Stone : coat;
        planet.grain[i] = coat;
      }
    }
  }
  return new Ground(planet);
}

const volume = ({ planet }: Ground): number => planet.fill.reduce((sum, fill) => sum + fill, 0);

function run(ground: Ground, seconds: number, each?: () => void): void {
  for (let t = 0; t < seconds; t += TICK) {
    each?.();
    ground.tick();
  }
}

/** Runs until nothing moves and returns the time it took. */
function rest(ground: Ground, limit = 60): number {
  let seconds = 0;
  while (ground.slide.restless > 0 && seconds < limit) {
    ground.tick();
    seconds += TICK;
  }
  return seconds;
}

/** Drills the way the robot does: at the first ground on the ray. */
function bore(ground: Ground, from: Vector3, direction: Vector3, seconds: number, range = 30): void {
  const to = from.clone().addScaledVector(direction, range);
  run(ground, seconds, () => {
    const hit = ground.planet.cast(from, to);
    if (hit !== null) ground.drill(from.clone().lerp(to, hit), TICK);
  });
}

/** Hollows out a buried ball: the drill only wears away what touches air. */
function hollow({ planet }: Ground, centre: Vector3): void {
  eachCell(planet, centre, 1, (i) => planet.set(i, 0, 0));
}

const surface = (ground: Ground, direction: Vector3): number => {
  const from = direction.clone().setLength(TOP + 10);
  const hit = ground.planet.cast(from, new Vector3());
  return from.length() * (1 - (hit ?? 1));
};

/** Directions of different kinds to the grid: along an axis, along a diagonal, and in between. */
const DOWNS = { axis: new Vector3(0, 1, 0), diagonal: new Vector3(1, 1, 1).normalize(), between: new Vector3(0.2, 0.9, 0.5).normalize() };

beforeEach(() => {
  tuning.sandHolds = ROCKS[Rock.Sand].holds;
  tuning.soilHolds = ROCKS[Rock.Soil].holds;
});

describe.each(Object.entries(DOWNS))('ground at the %s', (_, up) => {
  const over = up.clone().multiplyScalar(TOP + 4);
  const down = up.clone().negate();
  const side = new Vector3(0.3, -0.5, 0.8).cross(up).normalize();

  test('sand runs into the hole, keeps its volume and rests at its angle', () => {
    const ground = ball(Rock.Sand, true);
    bore(ground, over, down, 4);
    const left = volume(ground);
    expect(rest(ground)).toBeLessThan(20);
    expect(volume(ground)).toBe(left);

    const depth = TOP - surface(ground, up);
    expect(depth).toBeGreaterThan(1);
    expect(depth).toBeLessThan(8);
    for (const sign of [1, -1]) {
      for (let away = 1; away < depth / 0.65 - 1.5; away++) {
        const at = (d: number): number => surface(ground, up.clone().multiplyScalar(TOP).addScaledVector(side, sign * d));
        const slope = (Math.atan((at(away + 1.5) - at(away)) / 1.5) * 180) / Math.PI;
        expect(slope).toBeGreaterThan(15);
        expect(slope).toBeLessThan(43);
      }
    }
  });

  test('a shaft in soil keeps its walls', () => {
    const ground = ball(Rock.Soil);
    bore(ground, over, down, 4);
    rest(ground);
    expect(TOP - surface(ground, up)).toBeGreaterThan(8);
    const middle = up.clone().multiplyScalar(TOP - 4);
    const wall = ground.planet.cast(middle, middle.clone().addScaledVector(side, 10))! * 10;
    expect(wall).toBeGreaterThan(tuning.drillRadius - 0.5);
    expect(wall).toBeLessThan(tuning.drillRadius + 1.5);
  });

  test('a tunnel under soil falls in, the same tunnel in stone stays', () => {
    const middle = up.clone().multiplyScalar(TOP - 5);
    const [soil, stone] = [Rock.Soil, Rock.Stone].map((coat) => {
      const ground = ball(coat);
      hollow(ground, middle.clone().addScaledVector(side, -4));
      for (let s = -4; s <= 4; s += 0.5) {
        for (let i = 0; i < 80; i++) ground.drill(middle.clone().addScaledVector(side, s), TICK);
      }
      ground.tick();
      return ground;
    });
    const before = volume(stone);
    rest(soil);
    rest(stone);
    expect(TOP - surface(soil, up)).toBeGreaterThan(1);
    expect(soil.planet.isGround(middle)).toBe(true);
    expect(volume(stone)).toBe(before);
    expect(stone.slide.moved).toBe(0);
    expect(TOP - surface(stone, up)).toBeLessThan(0.1);
    expect(stone.planet.isGround(middle)).toBe(false);
  });
});

test('stone is slow to drill, soil faster, sand fastest', () => {
  const depths = [Rock.Sand, Rock.Soil, Rock.Stone].map((coat) => {
    const ground = ball(coat);
    bore(ground, new Vector3(0, TOP + 4, 0), new Vector3(0, -1, 0), 1);
    return TOP - surface(ground, new Vector3(0, 1, 0));
  });
  expect(depths[0]).toBeGreaterThan(depths[1] * 1.5);
  expect(depths[1]).toBeGreaterThan(depths[2] * 2);
  expect(depths[2]).toBeGreaterThan(1);
  expect(depths[2]).toBeLessThan(2.5);
});

test('stone cut off from the planet falls as rubble, a bridge does not', () => {
  const ground = ball(Rock.Stone);
  const { planet } = ground;
  const centre = new Vector3(0, TOP - 4, 0);
  // A hollow shell around a block that hangs on one pillar.
  eachCell(planet, centre, 5, (i, distance) => {
    const x = toWorld(i % SIZE);
    if (distance * CELL > 2 && Math.abs(x) > 0.8) planet.set(i, 0, 0);
  });
  ground.drill(centre.clone().add(new Vector3(6.5, 0, 0)), TICK);
  ground.tick();
  expect(ground.collapsed).toBe(0);
  const before = volume(ground);
  const removed: number[] = [];
  eachCell(planet, centre, 5, (i, distance) => {
    if (distance * CELL <= 2.6 || planet.fill[i] === 0) return;
    planet.set(i, 0, 0);
    removed.push(i);
  });
  const cut = before - volume(ground);
  expect(cut).toBeGreaterThan(0);
  // Touch the block with the drill: from now on the ground knows about it.
  for (let i = 0; i < 3; i++) ground.drill(centre.clone().add(new Vector3(0, 0, 3.6)), TICK);
  ground.tick();
  expect(ground.collapsed).toBeGreaterThan(50);
  rest(ground);
  expect(planet.isGround(centre)).toBe(false);
});

test('poured rock lands as a heap and nothing is lost', () => {
  const ground = ball(Rock.Stone);
  const before = volume(ground);
  let poured = 0;
  run(ground, 3, () => (poured += ground.pour(new Vector3(0, TOP + 3, 0), Rock.Stone, 0.6)));
  rest(ground);
  expect(volume(ground) - before).toBeCloseTo((poured / CELL ** 3) * FULL, -1);
  expect(surface(ground, new Vector3(0, 1, 0)) - TOP).toBeGreaterThan(1.2);
});
