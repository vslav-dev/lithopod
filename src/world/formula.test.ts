import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { HULL } from '@/robot/robot';
import { Formula, FORMULA } from './formula';
import { Ground } from './ground';
import { CELLS, CHUNK } from './grid';
import { Planet } from './planet';
import { rest } from './testing';

const scatter = (i: number): Vector3 => new Vector3(Math.sin(i * 1.1), Math.sin(i * 2.7 + 1), Math.sin(i * 3.9 + 2)).normalize();

describe.each([[1, 440], [2, 440], [3, 1500], [1, 4400], [2, 4400], [5, 4400]])('planet %i with a radius of %i m', (seed, radius) => {
  const formula = new Formula(seed, radius);
  const planet = new Planet(formula);
  const { start, entrance } = formula;
  const ground = start.clone().multiplyScalar(formula.topAt(start));

  test('starts on soil with a desert, a mountain and a cave within a walk', () => {
    expect([Rock.Turf, Rock.Soil]).toContain(planet.rockAt(ground.clone().multiplyScalar(1 - 0.3 / radius)));
    expect(entrance!.distanceTo(ground)).toBeLessThan(180);
    const near = new Set<string>();
    for (let i = 0; i < 3000; i++) {
      const { desert, mountain } = formula.column(...start.clone().addScaledVector(scatter(i), Math.min(1, 420 / radius)).normalize().toArray());
      near.add(desert > 0.9 ? 'desert' : mountain > 0.9 ? 'mountain' : 'plain');
    }
    expect([...near].sort()).toEqual(['desert', 'mountain', 'plain']);
  });

  test('all ground ends between the promised heights', () => {
    for (let i = 0; i < 20_000; i++) {
      const { rock, top } = formula.column(...scatter(i).toArray());
      expect(rock).toBeGreaterThan(formula.low + 2);
      expect(top).toBeLessThan(formula.high - 1);
    }
  });

  test('a chunk does not depend on what was computed before it', () => {
    const other = new Formula(seed, radius);
    const places = Array.from({ length: 12 }, (_, i) => ground.clone().addScaledVector(scatter(i), 40).divideScalar(16).floor());
    const last = places.map(({ x, y, z }) => formula.chunk(x, y, z)).reverse();
    places.reverse().forEach(({ x, y, z }, i) => {
      const block = other.chunk(x, y, z);
      for (const layer of ['solid', 'loose', 'rock', 'grain'] as const) expect(block[layer]).toEqual(last[i][layer]);
    });
  });

  test('has caves with crystals, pockets of sand and a core', () => {
    const count = { hollow: 0, crystal: 0, sand: 0, dirt: 0 };
    for (let i = 0; i < 260; i++) {
      const at = start.clone().addScaledVector(scatter(i), 0.25).normalize().multiplyScalar(radius - 30 - 80 * Math.abs(Math.sin(i * 0.77)));
      const block = formula.chunk(...at.divideScalar(16).floor().toArray());
      for (let c = 0; c < CELLS; c += 3) {
        if (block.fill[c] < 128) count.hollow++;
        else if (block.kind[c] === Rock.Crystal) count.crystal++;
        else if (block.kind[c] === Rock.Sand) count.sand++;
      }
    }
    const all = (260 * CELLS) / 3;
    expect(count.hollow / all).toBeGreaterThan(0.015);
    expect(count.hollow / all).toBeLessThan(0.15);
    expect(count.crystal).toBeGreaterThan(100);
    expect(count.sand).toBeGreaterThan(100);
    expect(planet.rockAt(new Vector3(1, 1, 1))).toBe(Rock.Core);
  });

  test('the robot fits all the way from a room to the mouth of the cave', () => {
    const room = formula.caves.near(entrance!, 60).find(({ mouth }) => mouth?.equals(entrance!))!.hollows[0].from;
    const sides = [1, -1].flatMap((s) => [new Vector3(s, 0, 0), new Vector3(0, s, 0), new Vector3(0, 0, s)]);
    const fits = (p: Vector3): boolean => !planet.isGround(p) && sides.every((side) => !planet.isGround(p.clone().addScaledVector(side, HULL)));
    const name = (p: Vector3): string => p.toArray().join();
    const from = room.clone().round();
    const seen = new Set([name(from)]);
    const queue = [from];
    let isFound = false;
    for (const at of queue) {
      isFound ||= at.distanceTo(entrance!) < 4;
      if (isFound || queue.length > 60_000) break;
      for (const side of sides) {
        const next = at.clone().add(side);
        // Only the way inside counts.
        if (seen.has(name(next)) || next.length() > formula.topAt(next.clone().normalize()) || !fits(next)) continue;
        seen.add(name(next));
        queue.push(next);
      }
    }
    expect(isFound).toBe(true);
  });

  test('dunes near the start stay at rest when they are woken', () => {
    const live = new Ground(planet);
    const { radius: r } = formula;
    let woken = 0;
    let longest = 0;
    for (let i = 0; i < 4000 && woken < 200; i++) {
      const d = start.clone().addScaledVector(scatter(i), 420 / r).normalize();
      if (formula.column(d.x, d.y, d.z).desert < 0.95) continue;
      const top = d.multiplyScalar(formula.topAt(d)).floor();
      const before = live.slide.restless;
      live.slide.wakeAround(top.x, top.y, top.z);
      if (live.slide.restless > before) woken++;
      longest = Math.max(longest, rest(live, top, 5));
    }
    expect(woken).toBeGreaterThan(100);
    expect(longest).toBeLessThan(2);
  });
});

/**
 * Saves hold only what differs from the formula, so another formula spoils them. When this test fails, either the change
 * was not meant, or `FORMULA` has to grow by one and this list gets its new fingerprint.
 */
test('the same version of the formula always makes the same ground', () => {
  const FINGERPRINTS: Record<number, string> = { 1: 'b6ed41fa' };
  let hash = 0x811c9dc5;
  const mix = (value: number): void => {
    hash = Math.imul(hash ^ value, 0x01000193) >>> 0;
  };
  const seen = new Set<number>();
  for (const [seed, radius] of [[1, 440], [2, 1500], [1, 4400]]) {
    const formula = new Formula(seed, radius);
    const { start, entrance, bottom } = formula;
    // All over the planet and near the start, from the grass down to the core, and all around the mouth of a cave.
    const places = Array.from({ length: 60 }, (_, i) => {
      const at = i % 2 ? scatter(i) : start.clone().addScaledVector(scatter(i), 300 / radius).normalize();
      return at.multiplyScalar(formula.topAt(at) - [0, 0, 12, 40, 90][i % 5]);
    });
    for (let i = 0; i < 20; i++) places.push(entrance!.clone().addScaledVector(scatter(i), 24));
    places.push(new Vector3(0, bottom, 0));
    for (const place of places) {
      const { solid, loose, rock, grain } = formula.chunk(...place.divideScalar(CHUNK).floor().toArray());
      for (const layer of [solid, loose, rock, grain]) layer.forEach(mix);
      for (const layer of [rock, grain]) for (const value of layer) seen.add(value);
    }
  }
  // Every rock the formula knows took part.
  for (const rock of [Rock.Sand, Rock.Soil, Rock.Turf, Rock.Stone, Rock.Crystal, Rock.Core, Rock.Dirt]) expect(seen).toContain(rock);
  expect(hash.toString(16)).toBe(FINGERPRINTS[FORMULA]);
});
