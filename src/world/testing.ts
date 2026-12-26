// Small planets for tests.

import { Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import { Block } from './block';
import { CELLS, CHUNK, FULL } from './grid';
import { Ground, TICK } from './ground';
import type { Hall } from './halls';
import { Planet, type Source } from './planet';
import type { Piece } from './rings';
import { SHAPE, STEPS } from './surface';

/** A smooth ball of stone, with a coat of another rock when its depth is given. */
export function ball(radius: number, coat: Rock = Rock.Stone, depth = 0, isLoose = false): Source {
  return {
    chunk(cx, cy, cz) {
      const block = new Block(CELLS);
      for (let i = 0; i < CELLS; i++) {
        const r = Math.hypot(cx * CHUNK + (i & 15) + 0.5, cy * CHUNK + ((i >> 4) & 15) + 0.5, cz * CHUNK + (i >> 8) + 0.5);
        const fill = Math.round(Math.max(0, Math.min(1, 0.5 + radius - r)) * FULL);
        if (fill === 0) continue;
        if (r < radius - depth) block.put(i, fill, Rock.Stone, 0, 0);
        else if (isLoose) block.put(i, 0, 0, fill, coat);
        else block.put(i, fill, coat, 0, 0);
      }
      return block;
    },
  };
}

/** All rock in the loaded chunks, m³. */
export function volume(planet: Planet): number {
  let sum = 0;
  for (const { block } of planet.loaded) sum += block.fill.reduce((all, fill) => all + fill, 0);
  return sum / FULL;
}

/** Runs until nothing moves and returns the time it took, s. */
export function rest(ground: Ground, near: Vector3, limit = 60): number {
  let seconds = 0;
  while (ground.slide.restless > 0 && seconds < limit) {
    ground.tick(near);
    seconds += TICK;
  }
  return seconds;
}

const SIDES = [1, -1].flatMap((s) => [new Vector3(s, 0, 0), new Vector3(0, s, 0), new Vector3(0, 0, s)]);

/** True where a ball of this radius does not touch the ground. */
const fits = (planet: Planet, at: Vector3, radius: number): boolean =>
  !planet.isGround(at) && SIDES.every((side) => !planet.isGround(at.clone().addScaledVector(side, radius)));

/** A free place in the middle of a hall, level with its lower door. */
export function freeSpot(planet: Planet, hall: Hall, radius: number): Vector3 {
  const { size, info: { doors } } = hall;
  for (let i = 0; ; i++) {
    const at = hall.spot(i * 2.4, 0.3 * Math.sqrt(i), size * doors[0]).round();
    if (fits(planet, at, radius)) return at;
  }
}

/** Looks for a way for a ball through the caves, in steps of one metre. */
export function isWay(planet: Planet, radius: number, from: Vector3, isThere: (at: Vector3) => boolean, isAllowed: (at: Vector3) => boolean): boolean {
  const nameOf = ({ x, y, z }: Vector3): number => x + 2 ** 15 + 2 ** 16 * (y + 2 ** 15 + 2 ** 16 * (z + 2 ** 15));
  const queue = [from];
  const seen = new Set([nameOf(from)]);
  for (const at of queue) {
    if (isThere(at)) return true;
    for (const side of SIDES) {
      const next = at.clone().add(side);
      if (seen.has(nameOf(next)) || !isAllowed(next) || !fits(planet, next, radius)) continue;
      seen.add(nameOf(next));
      queue.push(next);
    }
  }
  return false;
}

/** Places of all vertices of a piece, m. */
export function vertices({ corner, level, surface }: Piece): Vector3[] {
  const { shape } = surface!;
  const cell = 2 ** level / STEPS;
  return Array.from({ length: shape.length / SHAPE }, (_, i) => new Vector3().fromArray(shape, i * SHAPE).multiplyScalar(cell).add(corner));
}
