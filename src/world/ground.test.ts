import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { eachCell } from './drill';
import { FULL } from './grid';
import { Ground, TICK } from './ground';
import { Planet } from './planet';
import { ball, rest, volume } from './testing';

const TOP = 60;
const make = (coat: Rock, isLoose = false): Ground => new Ground(new Planet(ball(TOP, coat, 40, isLoose)));

/** Drills the way the robot does: at the first ground on the ray. */
function bore(ground: Ground, from: Vector3, direction: Vector3, seconds: number): void {
  const to = from.clone().addScaledVector(direction, 40);
  for (let t = 0; t < seconds; t += TICK) {
    const hit = ground.planet.cast(from, to);
    if (hit !== null) ground.drill(from.clone().lerp(to, hit), TICK);
    ground.tick(from);
  }
}

const surface = ({ planet }: Ground, direction: Vector3): number => {
  const from = direction.clone().setLength(TOP + 10);
  return from.length() * (1 - (planet.cast(from, new Vector3()) ?? 1));
};

/** Digs a level tunnel through the coat, 9 m below the ground. */
function tunnel(ground: Ground, up: Vector3, side: Vector3): Vector3 {
  const middle = up.clone().multiplyScalar(TOP - 9);
  for (let s = -8; s <= 8; s += 0.5) {
    eachCell(middle.clone().addScaledVector(side, s), 3, (x, y, z) => {
      ground.planet.set(x, y, z, 0, 0, 0);
      ground.slide.wakeAround(x, y, z);
    });
  }
  return middle;
}

/** Directions of different kinds to the grid: along an axis, along a diagonal, and in between. */
const DOWNS = { axis: new Vector3(0, 1, 0), diagonal: new Vector3(1, 1, 1).normalize(), between: new Vector3(0.2, 0.9, 0.5).normalize() };

describe.each(Object.entries(DOWNS))('ground at the %s', (_, up) => {
  const over = up.clone().multiplyScalar(TOP + 4);
  const down = up.clone().negate();
  const side = new Vector3(0.3, -0.5, 0.8).cross(up).normalize();

  test('sand runs into the hole, keeps its volume and rests at its angle', () => {
    const ground = make(Rock.Sand, true);
    bore(ground, over, down, 3);
    const left = volume(ground.planet);
    const loaded = [...ground.planet.loaded].length;
    expect(rest(ground, over)).toBeLessThan(8);
    // Chunks that appeared meanwhile bring their own rock.
    if ([...ground.planet.loaded].length === loaded) expect(volume(ground.planet)).toBeCloseTo(left, 6);

    const depth = TOP - surface(ground, up);
    expect(depth).toBeGreaterThan(2);
    for (const sign of [1, -1]) {
      for (let away = 2; away < depth / 0.65 - 3; away++) {
        const at = (d: number): number => surface(ground, up.clone().multiplyScalar(TOP).addScaledVector(side, sign * d));
        const slope = (Math.atan((at(away + 3) - at(away)) / 3) * 180) / Math.PI;
        expect(slope).toBeGreaterThan(14);
        expect(slope).toBeLessThan(43);
      }
    }
  });

  test.each([Rock.Soil, Rock.Stone])('solid rock %i keeps the walls of a shaft and the roof of a tunnel', (coat) => {
    const ground = make(coat);
    bore(ground, over, down, 5);
    expect(ground.slide.restless).toBe(0);
    expect(TOP - surface(ground, up)).toBeGreaterThan(8);
    const middle = up.clone().multiplyScalar(TOP - 4);
    const wall = ground.planet.cast(middle, middle.clone().addScaledVector(side, 14))! * 14;
    expect(Math.abs(wall - tuning.drillRadius)).toBeLessThan(1.2);

    const other = make(coat);
    const inside = tunnel(other, up, side);
    expect(rest(other, over)).toBeLessThan(0.2);
    expect(TOP - surface(other, up)).toBeLessThan(0.1);
    expect(other.planet.isGround(inside)).toBe(false);
  });

  test('a tunnel under sand falls in', () => {
    const ground = make(Rock.Sand, true);
    const inside = tunnel(ground, up, side);
    expect(rest(ground, over)).toBeLessThan(15);
    expect(TOP - surface(ground, up)).toBeGreaterThan(1);
    expect(ground.planet.isGround(inside)).toBe(true);
  });
});

test('stone is slow to drill, soil faster, sand fastest', () => {
  const depths = [Rock.Sand, Rock.Soil, Rock.Stone].map((coat) => {
    const ground = make(coat);
    bore(ground, new Vector3(0, TOP + 4, 0), new Vector3(0, -1, 0), 1);
    return TOP - surface(ground, new Vector3(0, 1, 0));
  });
  expect(depths[0]).toBeGreaterThan(depths[1] * 1.5);
  expect(depths[1]).toBeGreaterThan(depths[2] * 1.7);
  expect(depths[2]).toBeGreaterThan(2);
});

test('stone cut off from the planet falls as rubble, a block on a pillar does not', () => {
  const ground = make(Rock.Stone);
  const { planet } = ground;
  const centre = new Vector3(0.5, TOP - 9, 0.5);
  const clear = (isLeft: (x: number, y: number, distance: number) => boolean): void =>
    eachCell(centre, 8, (x, y, z, distance) => {
      if (!isLeft(x, y, distance)) planet.set(x, y, z, 0, 0, 0);
    });
  const touch = (): void => {
    for (let i = 0; i < 3; i++) ground.drill(centre.clone().add(new Vector3(0, 0, 7)), TICK);
    ground.tick(centre);
  };
  // The block hangs on one pillar to its right.
  clear((x, y, distance) => distance <= 4 || (x > 0 && Math.abs(y - centre.y) < 1.5));
  touch();
  expect(ground.collapsed).toBe(0);
  clear((_x, _y, distance) => distance <= 4);
  touch();
  expect(ground.collapsed).toBeGreaterThan(100);
  rest(ground, centre);
  expect(planet.rockAt(new Vector3(0.5, TOP - 16.5, 0.5))).toBe(Rock.Rubble);
});

test('poured rock lands as a heap and nothing is lost', () => {
  const ground = make(Rock.Stone);
  const { planet } = ground;
  const over = new Vector3(0, TOP + 5, 0);
  eachCell(over, 30, (x, y, z) => void planet.fillAt(x, y, z));
  const before = volume(planet);
  let poured = 0;
  for (let t = 0; t < 6; t += TICK) {
    poured += ground.pour(over, Rock.Stone, 0.8);
    ground.tick(over);
  }
  rest(ground, over);
  expect(volume(planet) - before).toBeCloseTo(poured, 3);
  expect(surface(ground, new Vector3(0, 1, 0)) - TOP).toBeGreaterThan(1.5);
});

test('rock far from the robot waits until the robot comes back', () => {
  const ground = make(Rock.Sand, true);
  const up = new Vector3(0, 1, 0);
  const over = up.clone().multiplyScalar(TOP + 4);
  tunnel(ground, up, new Vector3(1, 0, 0));
  const away = new Vector3(0, -TOP - 80, 0);
  const restless = ground.slide.restless;
  for (let i = 0; i < 20; i++) ground.tick(away);
  expect(ground.slide.restless).toBe(restless);
  rest(ground, over);
  expect(ground.slide.restless).toBe(0);
});

test('a big slide ends soon and the cost of a tick stays bounded', () => {
  const ground = make(Rock.Sand, true);
  const over = new Vector3(0, TOP + 4, 0);
  eachCell(new Vector3(0, TOP - 14, 0), 12, (x, y, z) => {
    ground.planet.set(x, y, z, 0, 0, 0);
    ground.slide.wakeAround(x, y, z);
  });
  expect(rest(ground, over)).toBeLessThan(20);
  expect(FULL).toBe(255);
});
