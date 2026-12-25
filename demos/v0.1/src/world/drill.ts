import type { Vector3 } from 'three';
import { ROCKS, type Rock } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { FACES } from './neighbors';
import { CELL, cellX, cellY, cellZ, FULL, indexOf, type Planet, toCell, toWorld } from './planet';
import type { Slide } from './slide';

/** Cubic metres of rock by kind. */
export type Haul = Map<Rock, number>;

export const VOLUME = CELL ** 3 / FULL;

/** Calls back for every cell within a radius of a world point, with the distance in cells. */
export function eachCell(planet: Planet, centre: Vector3, radius: number, visit: (i: number, distance: number) => void): void {
  const reach = radius / CELL;
  const [x, y, z] = [toCell(centre.x), toCell(centre.y), toCell(centre.z)];
  for (let k = Math.ceil(z - reach); k <= z + reach; k++) {
    for (let j = Math.ceil(y - reach); j <= y + reach; j++) {
      for (let h = Math.ceil(x - reach); h <= x + reach; h++) {
        const distance = Math.hypot(h - x, j - y, k - z);
        if (distance <= reach && planet.isInside(h, j, k)) visit(indexOf(h, j, k), distance);
      }
    }
  }
}

/**
 * Wears away the exposed ground inside a ball. The surface recedes at the speed of its rock and stops at the ball,
 * so repeated passes leave a smooth wall instead of ruts.
 */
export function drill(planet: Planet, slide: Slide, centre: Vector3, seconds: number, removed: number[]): Haul {
  const haul: Haul = new Map();
  const radius = tuning.drillRadius / CELL;
  const cuts: [cell: number, left: number][] = [];
  eachCell(planet, centre, tuning.drillRadius + CELL, (i, distance) => {
    const keep = Math.max(0, Math.min(1, 0.5 + distance - radius)) * FULL;
    const fill = planet.fill[i];
    if (fill <= keep) return;
    let exposed = FULL - fill;
    for (const { offset } of FACES) exposed = Math.max(exposed, FULL - planet.fill[i + offset]);
    if (exposed === 0) return;
    const rock = (planet.solid[i] >= planet.loose[i] ? planet.rock[i] : planet.grain[i]) as Rock;
    const wear = ((ROCKS[rock].dig * tuning.drillPower * seconds) / CELL) * 0.55 * exposed;
    const left = Math.ceil(Math.max(keep, fill - wear));
    if (left < fill) cuts.push([i, left]);
  });
  for (const [i, left] of cuts) {
    const cut = planet.fill[i] - left;
    const loose = Math.min(cut, planet.loose[i]);
    const solid = cut - loose;
    gain(haul, planet.grain[i] as Rock, loose);
    gain(haul, planet.rock[i] as Rock, solid);
    planet.set(i, planet.solid[i] - solid, planet.loose[i] - loose);
    if (solid > 0) removed.push(i);
    slide.wakeAround(i);
  }
  return haul;
}

function gain(haul: Haul, rock: Rock, amount: number): void {
  if (amount > 0) haul.set(rock, (haul.get(rock) ?? 0) + amount * VOLUME);
}

/** Radius of the ball that poured rock appears in, m. */
export const JET = 1;

/** Pours loose rock into the free space of a ball and returns how much went in, m³. */
export function pour(planet: Planet, slide: Slide, centre: Vector3, rock: Rock, volume: number): number {
  let left = Math.round(volume / VOLUME);
  const asked = left;
  const cells: [cell: number, height: number][] = [];
  eachCell(planet, centre, JET, (i) => cells.push([i, Math.hypot(toWorld(cellX(i)), toWorld(cellY(i)), toWorld(cellZ(i)))]));
  cells.sort((a, b) => a[1] - b[1]);
  for (const [i] of cells) {
    const amount = Math.min(left, FULL - planet.fill[i]);
    if (amount === 0) continue;
    planet.addLoose(i, amount, ROCKS[rock].crumbles);
    slide.wakeAround(i);
    left -= amount;
  }
  return (asked - left) * VOLUME;
}
