import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { HULL } from '@/robot/robot';
import { REACH, type Region, REGION } from './caves';
import { Formula } from './formula';
import { FULL, HALF, indexAt, keyAt } from './grid';
import { Ground, TICK } from './ground';
import { type Hall, HallKind } from './halls';
import { Planet } from './planet';
import { freeSpot, isWay, rest } from './testing';

/** Regions along one side of the cube that is looked through. */
const SPAN = 14;
const KINDS = Object.values(HallKind);

interface Found {
  hall: Hall;
  region: Region;
  /** A hall that a passage of this region leads to. */
  next: Hall | null;
}

/** All halls in a cube under the start. */
function explore(formula: Formula): Found[] {
  const deep = formula.start.clone().multiplyScalar(formula.radius - 0.45 * SPAN * REGION);
  const [ci, cj, ck] = deep.divideScalar(REGION).floor().subScalar(SPAN / 2).toArray();
  const found: Found[] = [];
  for (let n = 0; n < SPAN ** 3; n++) {
    const [i, j, k] = [ci + (n % SPAN), cj + (Math.floor(n / SPAN) % SPAN), ck + Math.floor(n / SPAN ** 2)];
    const region = formula.caves.region(i, j, k);
    const { hall, hollows } = region;
    if (!hall) continue;
    const next = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
      .flatMap(([di, dj, dk]) => formula.caves.region(i + di, j + dj, k + dk).hall ?? [])
      .find((one) => [false, true].some((isUpper) => hollows.some(({ to }) => to.distanceTo(one.door(one.up, isUpper)[0]) < 0.01)));
    found.push({ hall, region, next: next ?? null });
  }
  return found;
}

describe.each([[1, 440], [2, 4400]])('caves of planet %i with a radius of %i m', (seed, radius) => {
  const formula = new Formula(seed, radius);
  const planet = new Planet(formula);
  const found = explore(formula);
  const of = (kind: HallKind): Found[] => found.filter(({ hall }) => hall.kind === kind);

  test('nothing reaches farther than the neighbours look', () => {
    for (const { region } of found) expect(region.reach).toBeLessThan(REACH);
  });

  test('halls are of all kinds and sizes, the strange ones mostly deep', () => {
    const depthOf = ({ hall }: Found): number => formula.topAt(hall.up) - hall.at.length();
    const share = (kind: HallKind, isDeep: boolean): number => {
      const level = found.filter((one) => depthOf(one) > 120 === isDeep);
      return level.filter(({ hall }) => hall.kind === kind).length / level.length;
    };
    for (const kind of KINDS) expect(of(kind).length).toBeGreaterThan(20);
    for (const kind of [HallKind.Geode, HallKind.Needles]) expect(share(kind, true)).toBeGreaterThan(share(kind, false));
    expect(share(HallKind.Grotto, false)).toBeGreaterThan(share(HallKind.Grotto, true));
    const sizes = found.map(({ hall }) => hall.size);
    expect(Math.min(...sizes)).toBeLessThan(7);
    expect(Math.max(...sizes)).toBeGreaterThan(22);
  });

  test.each(KINDS)('the robot fits through the passages of a %s', (kind) => {
    for (const { hall, next } of of(kind).filter((one) => one.next).slice(0, 4)) {
      const isNear = (at: Vector3): boolean => at.distanceTo(hall.at) < 110;
      const goal = freeSpot(planet, next!, HULL);
      expect(isWay(planet, HULL, freeSpot(planet, hall, HULL), (at) => at.distanceTo(goal) < 2, isNear)).toBe(true);
      planet.evict(hall.at, 0);
    }
  });

  test.each(KINDS)('nothing big hangs in the air of a %s', (kind) => {
    for (const { hall } of of(kind).slice(0, 3)) {
      const loose = adrift(planet, hall);
      expect(Math.max(0, ...loose)).toBeLessThan(12);
      planet.evict(hall.at, 0);
    }
  });

  test('the sand of an hourglass rests until its floor is drilled through', () => {
    const { hall } = of(HallKind.Hourglass)[0];
    const { size } = hall;
    const ground = new Ground(new Planet(formula));
    const sand = (from: number, to: number): number => {
      let sum = 0;
      for (let height = Math.ceil(from); height < to; height++) {
        for (let i = 0; i < 2000; i++) {
          const { x, y, z } = hall.spot(i * 2.4, size * Math.sqrt(i / 2000), height).floor();
          const { loose, grain } = ground.planet.chunk(keyAt(x, y, z)).block;
          const c = indexAt(x, y, z);
          if (grain[c] === Rock.Sand) sum += (loose[c] / FULL) * ((Math.PI * size ** 2) / 2000);
        }
      }
      return sum;
    };
    const full = sand(-size, 0);
    expect(full).toBeGreaterThan(size ** 3 * 0.8);
    // A pocket near by may spill a little.
    expect(sand(-3 * size, -size - 2)).toBeLessThan(5);

    for (let i = 0; i < 1500; i++) {
      const { x, y, z } = hall.spot(i * 2.4, size * Math.sqrt(i / 1500), -0.3 * size - 0.5).floor();
      ground.slide.wakeAround(x, y, z);
    }
    ground.tick(hall.at);
    expect(ground.slide.moved).toBe(0);
    expect(rest(ground, hall.at)).toBeLessThan(1);

    const [from, to] = [hall.spot(0, 0, 0), hall.spot(0, 0, -size - 8)];
    for (let t = 0; t < 8; t += TICK) {
      const hit = ground.planet.cast(from, to);
      if (hit !== null) ground.drill(from.clone().lerp(to, hit), TICK);
      ground.tick(hall.at);
    }
    expect(rest(ground, hall.at)).toBeLessThan(30);
    expect(sand(-3 * size, -size - 2)).toBeGreaterThan(full * 0.2);
    expect(sand(-size, 0)).toBeLessThan(full * 0.4);
  });
});

/** Volumes of the pieces of solid rock in a hall that touch nothing else, m³. */
function adrift(planet: Planet, hall: Hall): number[] {
  const half = Math.ceil(hall.size * 1.35 + 5);
  const side = 2 * half;
  const corner = hall.at.clone().floor().subScalar(half);
  const isRock = new Uint8Array(side ** 3);
  for (let i = 0; i < side ** 3; i++) {
    const [x, y, z] = [corner.x + (i % side), corner.y + (Math.floor(i / side) % side), corner.z + Math.floor(i / side ** 2)];
    isRock[i] = planet.chunk(keyAt(x, y, z)).block.solid[indexAt(x, y, z)] >= HALF ? 1 : 0;
  }
  const pieces: number[] = [];
  for (let start = 0; start < side ** 3; start++) {
    if (!isRock[start]) continue;
    const stack = [start];
    isRock[start] = 0;
    let volume = 0;
    let isHeld = false;
    while (stack.length > 0) {
      const i = stack.pop()!;
      volume++;
      const place = [i % side, Math.floor(i / side) % side, Math.floor(i / side ** 2)];
      place.forEach((c, axis) => {
        const step = side ** axis;
        isHeld ||= c === 0 || c === side - 1;
        for (const next of [c > 0 ? i - step : i, c < side - 1 ? i + step : i]) {
          if (!isRock[next]) continue;
          isRock[next] = 0;
          stack.push(next);
        }
      });
    }
    if (!isHeld) pieces.push(volume);
  }
  return pieces;
}
