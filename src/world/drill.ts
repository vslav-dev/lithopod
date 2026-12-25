import type { Vector3 } from 'three';
import { ROCKS, type Rock } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { type Cell, FACES, FULL, heightOf, indexAt, keyAt } from './grid';
import type { Planet } from './planet';
import type { Slide } from './slide';

/** Cubic metres of rock by kind. */
export type Haul = Map<Rock, number>;

/** Calls back for every cell whose centre is within a radius of a point, with the distance to it. */
export function eachCell({ x, y, z }: Vector3, radius: number, visit: (x: number, y: number, z: number, distance: number) => void): void {
  for (let k = Math.ceil(z - radius - 0.5); k + 0.5 <= z + radius; k++) {
    for (let j = Math.ceil(y - radius - 0.5); j + 0.5 <= y + radius; j++) {
      for (let h = Math.ceil(x - radius - 0.5); h + 0.5 <= x + radius; h++) {
        const distance = Math.hypot(h + 0.5 - x, j + 0.5 - y, k + 0.5 - z);
        if (distance <= radius) visit(h, j, k, distance);
      }
    }
  }
}

/**
 * Wears away the exposed ground inside a ball. The surface recedes at the speed of its rock and stops at the ball,
 * so repeated passes leave a smooth wall instead of ruts. Cells that lost solid rock are added to `removed`.
 */
export function drill(planet: Planet, slide: Slide, centre: Vector3, seconds: number, removed: Cell[]): Haul {
  const haul: Haul = new Map();
  const cuts: [cell: Cell, left: number][] = [];
  eachCell(centre, tuning.drillRadius + 1, (x, y, z, distance) => {
    const keep = Math.max(0, Math.min(1, 0.5 + distance - tuning.drillRadius)) * FULL;
    const fill = planet.fillAt(x, y, z);
    if (fill <= keep) return;
    let exposed = FULL - fill;
    for (const n of FACES) exposed = Math.max(exposed, FULL - planet.fillAt(x + n.x, y + n.y, z + n.z));
    if (exposed === 0) return;
    const rock = planet.cellsAt(x, y, z)!.kind[indexAt(x, y, z)] as Rock;
    const wear = ROCKS[rock].dig * tuning.drillPower * seconds * 0.55 * exposed;
    const left = Math.ceil(Math.max(keep, fill - wear));
    if (left < fill) cuts.push([[x, y, z], left]);
  });
  for (const [cell, left] of cuts) {
    const { solid, rock, loose, grain, fill } = planet.chunk(keyAt(...cell)).block;
    const i = indexAt(...cell);
    const [ofLoose, ofRock, ofGrain] = [Math.min(fill[i] - left, loose[i]), rock[i] as Rock, grain[i] as Rock];
    const ofSolid = fill[i] - left - ofLoose;
    gain(haul, ofGrain, ofLoose);
    gain(haul, ofRock, ofSolid);
    planet.set(...cell, solid[i] - ofSolid, loose[i] - ofLoose, ofGrain);
    if (ofSolid > 0) removed.push(cell);
    slide.wakeAround(...cell);
  }
  return haul;
}

function gain(haul: Haul, rock: Rock, amount: number): void {
  if (amount > 0) haul.set(rock, (haul.get(rock) ?? 0) + amount / FULL);
}

/** Radius of the ball that poured rock appears in, m. */
export const JET = 1.5;

/** Pours loose rock into the free space of a ball and returns how much went in, m³. */
export function pour(planet: Planet, slide: Slide, centre: Vector3, rock: Rock, volume: number): number {
  let left = Math.round(volume * FULL);
  const asked = left;
  const cells: Cell[] = [];
  eachCell(centre, JET, (...[x, y, z]) => cells.push([x, y, z]));
  cells.sort((a, b) => heightOf(...a) - heightOf(...b));
  for (const cell of cells) {
    const amount = Math.min(left, FULL - planet.fillAt(...cell));
    if (amount === 0) continue;
    planet.addLoose(...cell, amount, ROCKS[rock].crumbles);
    slide.wakeAround(...cell);
    left -= amount;
  }
  return (asked - left) / FULL;
}
