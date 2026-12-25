import { ROCKS, type Rock } from '@/config/rocks';
import { AROUND, type Cell, FACES, HALF, heightOf, indexAt, keyAt } from './grid';
import type { Planet } from './planet';
import type { Slide } from './slide';

/** A piece bigger than this is not searched to the end and counts as attached, m³. */
const LIMIT = 20_000;

/** One number for a cell, so that sets can hold it. */
const SPAN = 2 ** 15;
const nameOf = (x: number, y: number, z: number): number => x + SPAN / 2 + SPAN * (y + SPAN / 2 + SPAN * (z + SPAN / 2));
const cellOf = (name: number): Cell => [
  (name % SPAN) - SPAN / 2,
  (Math.floor(name / SPAN) % SPAN) - SPAN / 2,
  Math.floor(name / SPAN / SPAN) - SPAN / 2,
];

/**
 * Finds rock that was cut off from the planet near the removed cells and turns it into rubble. Returns its volume.
 * Rock in untouched chunks holds, so the search never leaves the place where somebody dug. It goes downwards first
 * and usually ends after a few dozen cells.
 */
export function dropIslands(planet: Planet, slide: Slide, removed: Iterable<Cell>): number {
  const attached = new Set<number>();
  let dropped = 0;
  for (const [x, y, z] of removed) {
    for (const n of AROUND) {
      const start: Cell = [x + n.x, y + n.y, z + n.z];
      if (!isSolid(planet, start) || attached.has(nameOf(...start))) continue;
      const piece = new Set([nameOf(...start)]);
      if (holds(planet, piece, start, attached)) {
        for (const name of piece) attached.add(name);
        continue;
      }
      for (const name of piece) {
        const cell = cellOf(name);
        const { rock, fill } = planet.chunk(keyAt(...cell)).block;
        const i = indexAt(...cell);
        planet.set(...cell, 0, fill[i], ROCKS[rock[i] as Rock].crumbles);
      }
      for (const name of piece) slide.wakeAround(...cellOf(name));
      dropped += piece.size;
    }
  }
  return dropped;
}

const isSolid = (planet: Planet, cell: Cell): boolean => planet.chunk(keyAt(...cell)).block.solid[indexAt(...cell)] >= HALF;

function holds(planet: Planet, piece: Set<number>, start: Cell, attached: Set<number>): boolean {
  const stack = [start];
  while (stack.length > 0) {
    const cell = stack.pop()!;
    if (!planet.touched.has(keyAt(...cell)) || attached.has(nameOf(...cell)) || piece.size > LIMIT) return true;
    const height = heightOf(...cell);
    const lower: Cell[] = [];
    for (const n of FACES) {
      const next: Cell = [cell[0] + n.x, cell[1] + n.y, cell[2] + n.z];
      if (piece.has(nameOf(...next)) || !isSolid(planet, next)) continue;
      piece.add(nameOf(...next));
      if (heightOf(...next) < height) lower.push(next);
      else stack.push(next);
    }
    stack.push(...lower);
  }
  return false;
}
