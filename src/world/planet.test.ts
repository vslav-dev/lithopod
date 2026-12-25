import { Vector3 } from 'three';
import { expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { eachCell } from './drill';
import { Formula } from './formula';
import { chunkKey, chunkPlace, indexAt, keyAt } from './grid';
import { Ground } from './ground';
import { Planet } from './planet';
import { ball, rest } from './testing';

const HERE = new Vector3(0, 60, 0);
const AWAY = new Vector3(0, 5000, 0);

test('a chunk is found by its key', () => {
  for (const place of [[0, 0, 0], [-512, 511, -1], [275, -275, 3]]) expect(chunkPlace(chunkKey(place[0], place[1], place[2]))).toEqual(place);
  expect(chunkPlace(keyAt(-1, 16, 4400))).toEqual([-1, 1, 275]);
});

/** Every cell around a place, as text. */
function print(planet: Planet, at: Vector3, radius: number): string {
  const cells: number[] = [];
  eachCell(at, radius, (x, y, z) => {
    const { solid, loose, rock, grain } = planet.chunk(keyAt(x, y, z)).block;
    const i = (x & 15) | ((y & 15) << 4) | ((z & 15) << 8);
    cells.push(solid[i], loose[i], rock[i], grain[i]);
  });
  return cells.join();
}

test('only changed chunks are saved, and the loaded planet is the same to the last cell', () => {
  const planet = new Planet(ball(60, Rock.Sand, 20, true));
  const ground = new Ground(planet);
  for (let i = 0; i < 40; i++) {
    ground.drill(HERE, 1 / 20);
    ground.tick(HERE);
  }
  // Saved in the middle of a slide.
  expect(ground.slide.restless).toBeGreaterThan(0);
  const saved = planet.takeUnsaved();
  expect(new Set(saved.keys())).toEqual(new Set(planet.touched));
  expect(planet.takeUnsaved().size).toBe(0);

  const copy = new Planet(ball(60, Rock.Sand, 20, true), new Map(saved));
  expect(print(copy, HERE, 24)).toBe(print(planet, HERE, 24));
  // The slide goes on after loading.
  const again = new Ground(copy);
  expect(again.slide.restless).toBeGreaterThan(0);
  expect(rest(again, HERE)).toBeLessThan(20);
});

test('far chunks are forgotten, their changes are not', () => {
  const planet = new Planet(ball(60));
  const ground = new Ground(planet);
  for (let i = 0; i < 40; i++) ground.drill(HERE, 1 / 20);
  const before = print(planet, HERE, 20);
  expect(planet.evict(AWAY, 100)).toBe(0);
  expect(print(planet, HERE, 20)).toBe(before);
  expect(planet.touched.size).toBeGreaterThan(0);
});

test('looking does not change anything', () => {
  const planet = new Planet(new Formula(1, 440));
  const at = new Vector3(0, 440, 0);
  planet.cast(at.clone().setLength(520), at.clone().setLength(400));
  expect(planet.touched.size).toBe(0);
  expect(planet.dirty.size).toBe(0);
});

test('changed chunks are found by their place', () => {
  const planet = new Planet(ball(60));
  const cells = [[0, 50, 0], [-1, 50, 0], [40, 0, -40], [-60, 0, 0]];
  for (const [x, y, z] of cells) planet.set(x, y, z, 0, 0, 0);
  const saved = new Planet(ball(60), planet.takeUnsaved());
  for (const one of [planet, saved]) {
    const near = (corner: number[], side: number): Set<number> => new Set(one.changedIn(corner, side));
    expect(near([-512, -512, -512], 1024)).toEqual(new Set(planet.touched));
    expect(near([0, 48, 0], 16)).toEqual(new Set([keyAt(0, 50, 0)]));
    // A box that only touches a chunk does not reach into it.
    expect(near([0, 32, 0], 16)).toEqual(new Set());
    expect(near([-0.5, 47.5, 0], 1)).toEqual(new Set([keyAt(0, 50, 0), keyAt(-1, 50, 0)]));
  }
});

test('solid rock keeps its kind when it wears away', () => {
  const planet = new Planet(ball(60, Rock.Soil, 20));
  planet.set(0, 50, 0, 100, 0, 0);
  planet.set(0, 50, 0, 40, 60, Rock.Sand);
  const { rock, kind } = planet.chunk(keyAt(0, 50, 0)).block;
  expect([rock[indexAt(0, 50, 0)], kind[indexAt(0, 50, 0)]]).toEqual([Rock.Soil, Rock.Sand]);
});
