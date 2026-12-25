import { ROCKS, type Rock } from '@/config/rocks';
import { AROUND, FACES } from './neighbors';
import { cellX, cellY, cellZ, HALF, type Planet, toWorld } from './planet';
import type { Slide } from './slide';

/** Rock this deep is part of the planet, m from the centre. */
const DEEP = 18;
/** A piece bigger than this is not searched to the end and counts as attached. */
const LIMIT = 60_000;

const depth = (i: number): number => Math.hypot(toWorld(cellX(i)), toWorld(cellY(i)), toWorld(cellZ(i)));

/**
 * Finds rock that was cut off from the planet near the removed cells and turns it into rubble.
 * The search goes downwards first, so attached rock is recognised after a few dozen cells.
 */
export function dropIslands(planet: Planet, slide: Slide, removed: Iterable<number>): number {
  const attached = new Set<number>();
  let dropped = 0;
  for (const cell of removed) {
    for (const { offset } of AROUND) {
      const start = cell + offset;
      if (planet.solid[start] < HALF || attached.has(start)) continue;
      const piece = new Set([start]);
      if (reachesDeep(planet, piece, start, attached)) {
        for (const i of piece) attached.add(i);
        continue;
      }
      for (const i of piece) {
        planet.grain[i] = ROCKS[planet.rock[i] as Rock].crumbles;
        planet.set(i, 0, planet.fill[i]);
        slide.wakeAround(i);
      }
      dropped += piece.size;
    }
  }
  return dropped;
}

function reachesDeep(planet: Planet, piece: Set<number>, start: number, attached: Set<number>): boolean {
  const stack = [start];
  while (stack.length > 0) {
    const i = stack.pop()!;
    const r = depth(i);
    if (r < DEEP || attached.has(i) || piece.size > LIMIT) return true;
    const lower: number[] = [];
    for (const { offset } of FACES) {
      const j = i + offset;
      if (planet.solid[j] < HALF || piece.has(j)) continue;
      piece.add(j);
      if (depth(j) < r) lower.push(j);
      else stack.push(j);
    }
    stack.push(...lower);
  }
  return false;
}
