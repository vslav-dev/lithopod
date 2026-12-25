import type { Rock } from '@/config/rocks';
import type { Cells } from './field';
import { CELLS, FULL } from './grid';

/**
 * Rock in a cube of cells. A cell holds two volumes: `solid` stays where it is, `loose` flows.
 * `fill` and `kind` follow from the rest and are kept because everything reads them.
 */
export class Block implements Cells {
  readonly solid: Uint8Array;
  readonly loose: Uint8Array;
  /** What the solid part is made of. */
  readonly rock: Uint8Array;
  /** What the loose part is made of. */
  readonly grain: Uint8Array;
  readonly fill: Uint8Array;
  readonly kind: Uint8Array;

  constructor(cells: number) {
    this.solid = new Uint8Array(cells);
    this.loose = new Uint8Array(cells);
    this.rock = new Uint8Array(cells);
    this.grain = new Uint8Array(cells);
    this.fill = new Uint8Array(cells);
    this.kind = new Uint8Array(cells);
  }

  put(i: number, solid: number, rock: number, loose: number, grain: number): void {
    this.solid[i] = solid;
    this.rock[i] = solid > 0 ? rock : 0;
    this.loose[i] = loose;
    this.grain[i] = loose > 0 ? grain : 0;
    this.fill[i] = solid + loose;
    this.kind[i] = solid >= loose ? this.rock[i] : grain;
  }

  copy(): Block {
    const copy = new Block(this.fill.length);
    for (const layer of ['solid', 'loose', 'rock', 'grain', 'fill', 'kind'] as const) copy[layer].set(this[layer]);
    return copy;
  }
}

/** A block of one solid rock from end to end, or of air. */
export function uniform(rock: Rock, cells = CELLS): Block {
  const block = new Block(cells);
  if (rock) {
    block.solid.fill(FULL);
    block.fill.fill(FULL);
    block.rock.fill(rock);
    block.kind.fill(rock);
  }
  return block;
}

/** What a run of cells in a saved chunk is, the two highest bits of its first byte. */
const KEPT = 0;
const EMPTY = 1;
const SOLID = 2;
const LOOSE = 3;
/** Joins the name of loose rock when solid rock is in the same cells. */
const MIXED = 128;
/** The first byte of a run counts up to this many cells, one more byte adds up to 255. */
const SHORT = 64;
const LONG = SHORT + 255;

/** The way a saved chunk lists its cells: back and forth, so that every cell touches the last one and runs are long. */
const PATH = Uint16Array.from({ length: CELLS }, (_, step) => {
  const z = step >> 8;
  const y = z & 1 ? 15 - ((step >> 4) & 15) : (step >> 4) & 15;
  const x = (step >> 4) & 1 ? 15 - (step & 15) : step & 15;
  return x | (y << 4) | (z << 8);
});

/**
 * Saved form of a changed chunk: the cells on the move, then runs of cells that differ from what the formula put there.
 * Solid rock only ever wears away, so its kind is known from the formula and only its amount is written.
 */
export function pack({ solid, loose, grain }: Block, plain: Block, awake: number[]): Uint8Array {
  const out = [awake.length & 255, awake.length >> 8];
  for (const i of awake) out.push(i & 255, i >> 8);
  // The first two bytes of the run that a cell belongs to, without its length.
  const markOf = (i: number): number => {
    if (solid[i] === plain.solid[i] && loose[i] === plain.loose[i] && grain[i] === plain.grain[i]) return KEPT;
    if (loose[i] === 0) return solid[i] > 0 ? SOLID : EMPTY;
    return LOOSE | ((grain[i] | (solid[i] > 0 ? MIXED : 0)) << 2);
  };
  // Whatever the runs do not reach is as the formula made it.
  let last = CELLS;
  while (last > 0 && markOf(PATH[last - 1]) === KEPT) last--;
  for (let step = 0; step < last; ) {
    const mark = markOf(PATH[step]);
    let run = 1;
    while (run < LONG && step + run < last && markOf(PATH[step + run]) === mark) run++;
    out.push(((mark & 3) << 6) | (Math.min(run, SHORT) - 1));
    if (run >= SHORT) out.push(run - SHORT);
    if (mark > LOOSE) out.push(mark >> 2);
    for (const end = step + run; step < end; step++) {
      const i = PATH[step];
      if (mark === KEPT || mark === EMPTY) continue;
      if (solid[i] > 0) out.push(solid[i]);
      if (loose[i] > 0) out.push(loose[i]);
    }
  }
  return Uint8Array.from(out);
}

/** Calls back for every cell of a saved chunk that differs from the formula. */
export function eachChange(bytes: Uint8Array, visit: (i: number, solid: number, loose: number, grain: number) => void): void {
  let from = 2 + 2 * countAwake(bytes);
  for (let step = 0; from < bytes.length; ) {
    const what = bytes[from] >> 6;
    let run = (bytes[from++] & (SHORT - 1)) + 1;
    if (run === SHORT) run += bytes[from++];
    if (what === KEPT) {
      step += run;
      continue;
    }
    const name = what === LOOSE ? bytes[from++] : 0;
    const hasSolid = what === SOLID || name >= MIXED;
    for (const end = step + run; step < end; step++) {
      const solid = hasSolid ? bytes[from++] : 0;
      const loose = what === LOOSE ? bytes[from++] : 0;
      visit(PATH[step], solid, loose, name % MIXED);
    }
  }
}

export function unpack(bytes: Uint8Array, plain: Block): { block: Block; awake: number[] } {
  const block = plain.copy();
  eachChange(bytes, (i, solid, loose, grain) => block.put(i, solid, plain.rock[i], loose, grain));
  const awake = Array.from({ length: countAwake(bytes) }, (_, n) => bytes[2 + 2 * n] | (bytes[3 + 2 * n] << 8));
  return { block, awake };
}

const countAwake = (bytes: Uint8Array): number => bytes[0] | (bytes[1] << 8);
