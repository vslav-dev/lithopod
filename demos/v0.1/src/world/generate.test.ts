import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { Rock } from '@/config/rocks';
import { Daylight } from './daylight';
import { generate, RADIUS } from './generate';
import { Ground, TICK } from './ground';
import { HULL } from '@/robot/robot';
import { CHUNKS } from './planet';
import { buildSurface } from './surface';

describe.each([1, 2, 3, 4])('planet %i', (seed) => {
  const world = generate(seed);
  const { planet, start, entrance } = world;

  test('starts on soil with a desert, a mountain and a cave near by', () => {
    const top = start.clone().multiplyScalar(world.topAt(start));
    expect(planet.cast(start.clone().multiplyScalar(RADIUS + 11), top.clone().multiplyScalar(0.9))).not.toBeNull();
    expect([Rock.Turf, Rock.Soil]).toContain(planet.rockAt(top.clone().multiplyScalar(0.99)));
    expect(entrance.distanceTo(top)).toBeLessThan(45);
    const near = new Set<Rock>();
    for (let i = 0; i < 4000; i++) {
      const direction = start.clone().add(new Vector3(Math.sin(i), Math.sin(i * 1.7), Math.sin(i * 2.3)).multiplyScalar(0.7)).normalize();
      near.add(planet.rockAt(direction.multiplyScalar(world.topAt(direction) - 0.3)));
    }
    expect([...near]).toEqual(expect.arrayContaining([Rock.Sand, Rock.Turf, Rock.Stone]));
  });

  test('has caves with crystals and closed pockets of sand', () => {
    let hollow = 0;
    let crystal = 0;
    let pocket = 0;
    for (let i = 0; i < 60_000; i++) {
      const direction = new Vector3(Math.sin(i * 1.1), Math.sin(i * 2.7 + 1), Math.sin(i * 3.9 + 2)).normalize();
      const at = direction.multiplyScalar(14 + 20 * Math.abs(Math.sin(i * 0.77)));
      if (!planet.isGround(at)) hollow++;
      else if (planet.rockAt(at) === Rock.Crystal) crystal++;
      else if (planet.rockAt(at) === Rock.Sand) pocket++;
    }
    expect(hollow).toBeGreaterThan(300);
    expect(crystal).toBeGreaterThan(30);
    expect(pocket).toBeGreaterThan(60);
  });

  test('the robot fits all the way from the cave mouth to every room', () => {
    const step = 1;
    const key = (p: Vector3): string => `${Math.round(p.x)},${Math.round(p.y)},${Math.round(p.z)}`;
    const sides = [1, -1].flatMap((s) => [new Vector3(s, 0, 0), new Vector3(0, s, 0), new Vector3(0, 0, s)]);
    const fits = (p: Vector3): boolean => !planet.isGround(p) && sides.every((side) => !planet.isGround(p.clone().addScaledVector(side, HULL)));
    const from = entrance.clone().round();
    const seen = new Set([key(from)]);
    const queue = [from];
    for (const at of queue) {
      for (const side of sides) {
        const next = at.clone().addScaledVector(side, step);
        // Only the way inside counts: over the ground everything is reachable anyway.
        if (next.length() > entrance.length() + 2 || seen.has(key(next)) || !fits(next)) continue;
        seen.add(key(next));
        queue.push(next);
      }
    }
    expect(world.rooms.length).toBeGreaterThan(4);
    for (const room of world.rooms) {
      expect(queue.some((at) => at.distanceTo(room) < 5)).toBe(true);
    }
  });

  test('surface is closed: every edge belongs to triangles on both of its sides', () => {
    const balance = new Map<string, number>();
    let triangles = 0;
    for (let chunk = 0; chunk < CHUNKS ** 3; chunk++) {
      const surface = buildSurface(planet, chunk);
      if (!surface) continue;
      const { positions, indices } = surface;
      const key = (i: number): string => `${positions[i * 3]},${positions[i * 3 + 1]},${positions[i * 3 + 2]}`;
      triangles += indices.length / 3;
      for (let i = 0; i < indices.length; i += 3) {
        for (let side = 0; side < 3; side++) {
          const a = key(indices[i + side]);
          const b = key(indices[i + ((side + 1) % 3)]);
          const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
          balance.set(edge, (balance.get(edge) ?? 0) + (a < b ? 1 : -1));
        }
      }
    }
    expect(triangles).toBeGreaterThan(150_000);
    expect(triangles).toBeLessThan(700_000);
    expect([...balance.values()].filter((sum) => sum !== 0)).toHaveLength(0);
  });

  test('untouched ground stays at rest when it is woken', () => {
    const ground = new Ground(planet);
    const at = start.clone().multiplyScalar(world.topAt(start));
    ground.pour(at.clone().multiplyScalar(1 + 3 / RADIUS), Rock.Sand, 0.01);
    for (let t = 0; t < 8; t += TICK) ground.tick();
    expect(ground.slide.restless).toBe(0);
  });

  test('sky lights the surface and not the rooms below', () => {
    const light = new Daylight(planet, (x, y, z) => world.topAt(new Vector3(x, y, z)));
    const top = start.clone().multiplyScalar(world.topAt(start) + 1);
    expect(light.skyAt(top.x, top.y, top.z)).toBeGreaterThan(0.9);
    const rooms = world.rooms.map(({ x, y, z }) => light.skyAt(x, y, z));
    expect(Math.max(...rooms)).toBeLessThan(0.6);
    expect(Math.min(...rooms)).toBeLessThan(0.1);
  });
});
