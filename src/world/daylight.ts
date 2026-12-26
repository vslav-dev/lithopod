import { Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import type { Formula } from './formula';
import { AROUND, CHUNK, chunkKey, chunkPlace, FULL } from './grid';
import type { Planet } from './planet';

/** One light cell is a cube with this side, m. */
const BLOCK = 2;
/** Light cells along the window that moves with the robot. */
export const LIGHT_SIDE = 64;
/** Side of the window, m. */
export const LIGHT_SPAN = LIGHT_SIDE * BLOCK;
const COUNT = LIGHT_SIDE ** 3;
/** Light cells and chunks along one side of a chunk and of the window. */
const PART = CHUNK / BLOCK;
const CHUNKS = LIGHT_SIDE / PART;
/** The window moves when the robot is this far from its middle, m. */
const DRIFT = 20;
/** Light runs out after this much way: down the open sky costs little, around a corner a lot. */
const REACH = 40;
const DOWN = 2;
const ASIDE = 5;
const UP = 7;

/** The glow of one cell reaches this many cells away. */
const SPREAD = 2;

const at = (x: number, y: number, z: number): number => x + LIGHT_SIDE * (y + LIGHT_SIDE * z);
/** Cells that have at least so many others on every side. */
const isInner = (x: number, y: number, z: number, others: number): boolean => Math.min(x, y, z) >= others && Math.max(x, y, z) < LIGHT_SIDE - others;
const STEPS = AROUND.map(({ x, y, z, length }) => ({ x, y, z, length, offset: at(x, y, z) }));
const SIDES = STEPS.filter(({ length }) => length === 1);
/** How the glow of one cell spreads over the cells around it. */
const GLOW = kernel();
/** Brightness after so much way, one byte. */
const LEFT = Uint8Array.from({ length: REACH + 1 }, (_, way) => Math.round((1 - way / REACH) * FULL));
const NOTHING = new Uint8Array();

/** What the light needs to know about one chunk, cell by cell. */
interface Part {
  /** Open to the sky on the untouched planet: never changes. */
  readonly sky: Uint8Array;
  open: Uint8Array;
  /** Share of crystal. */
  crystal: Uint8Array;
}

/** Light in a cube around the robot: two bytes per cell, sky and glow. */
export interface Light {
  /** Lowest corner of the cube, m. */
  corner: Vector3;
  data: Uint8Array;
}

/** Sky seen from a place, 0…1. Outside the cube there is only the open planet. */
export function skyAt({ corner, data }: Light, { x, y, z }: Vector3): number {
  const [h, j, k] = [x - corner.x, y - corner.y, z - corner.z].map((c) => Math.floor(c / BLOCK));
  const isInside = [h, j, k].every((c) => c >= 0 && c < LIGHT_SIDE);
  return isInside ? data[at(h, j, k) * 2] / FULL : 1;
}

/**
 * How much sky every place near the robot sees and how strongly crystals glow there, on a coarse grid.
 * This is what makes tunnels dark and lets light into a freshly dug shaft.
 */
export class Daylight {
  /** First chunk of the window along every axis, or null before the first look. */
  private corner: Vector3 | null = null;
  /** Where the window goes next, and the chunks there that nobody has looked at yet. */
  private next: { corner: Vector3; unknown: number[] } | null = null;
  private readonly parts = new Map<number, Part>();
  /** Chunks whose rock changed since the last look. */
  private readonly changed = new Set<number>();
  private readonly open = new Uint8Array(COUNT);
  private readonly sky = new Uint8Array(COUNT);
  /** Way of the light before it spreads: none in the sky, all of it everywhere else. */
  private readonly unlit = new Uint8Array(COUNT);
  /** Cells of the sky that have something left to light. */
  private edge: number[] = [];
  /** Glow of the crystals, one byte. */
  private readonly glow = new Uint8Array(COUNT);

  constructor(
    private readonly planet: Planet,
    private readonly formula: Formula,
  ) {}

  /** Rock in a chunk changed. */
  forget(key: number): void {
    this.changed.add(key);
  }

  /** Looks at one more chunk of the window that the robot needs next. Returns false when it knows all of them. */
  prepare(robot: Vector3): boolean {
    if (!this.next && this.isAway(robot)) {
      const corner = robot.clone().divideScalar(CHUNK).round().subScalar(CHUNKS / 2);
      this.next = { corner, unknown: windowAt(corner).filter((key) => !this.parts.has(key)) };
    }
    const key = this.next?.unknown.pop();
    if (key === undefined) return false;
    const [x, y, z] = chunkPlace(key).map((c) => c * CHUNK);
    const part = { sky: this.formula.sky(x, y, z, PART, BLOCK), open: NOTHING, crystal: NOTHING };
    this.measure(key, part);
    this.parts.set(key, part);
    return true;
  }

  /** The next window is known, so the light can go there. */
  get canMove(): boolean {
    return this.next?.unknown.length === 0;
  }

  /** Counts the light again if the window moves or light can pass in new places; otherwise returns null. */
  refresh(): Light | null {
    const isMoving = this.canMove;
    let isNew = isMoving;
    let isGlowNew = isMoving;
    for (const key of this.changed) {
      const part = this.parts.get(key);
      if (!part) continue;
      const { open, crystal } = part;
      this.measure(key, part);
      isGlowNew ||= part.crystal.some((share, i) => share !== crystal[i]);
      if (isMoving || part.open.every((value, i) => value === open[i]) || !this.isInWindow(key)) continue;
      this.lay(key, part);
      isNew = true;
    }
    this.changed.clear();
    if (isMoving) this.move();
    if (!this.corner) return null;
    if (isGlowNew) this.shine();
    return isNew || isGlowNew ? { corner: this.corner.clone().multiplyScalar(CHUNK), data: this.count() } : null;
  }

  private isAway({ x, y, z }: Vector3): boolean {
    if (!this.corner) return true;
    const middle = this.corner.clone().multiplyScalar(CHUNK).addScalar(LIGHT_SPAN / 2);
    return Math.max(Math.abs(x - middle.x), Math.abs(y - middle.y), Math.abs(z - middle.z)) > DRIFT;
  }

  private move(): void {
    this.corner = this.next!.corner;
    this.next = null;
    const used = new Set(windowAt(this.corner));
    for (const key of this.parts.keys()) if (!used.has(key)) this.parts.delete(key);
    for (const [key, part] of this.parts) this.lay(key, part);
    for (let i = 0; i < COUNT; i++) this.unlit[i] = this.sky[i] ? 0 : REACH;
    this.edge = [];
    const last = LIGHT_SIDE - 1;
    for (let z = 1; z < last; z++) {
      for (let y = 1; y < last; y++) {
        for (let i = at(1, y, z); i < at(last, y, z); i++) if (this.sky[i] && SIDES.some(({ offset }) => !this.sky[i + offset])) this.edge.push(i);
      }
    }
  }

  /** Chunks of the next window are known already, but have no place in this one. */
  private isInWindow(key: number): boolean {
    const { x, y, z } = this.corner ?? { x: Infinity, y: 0, z: 0 };
    const [cx, cy, cz] = chunkPlace(key);
    return Math.min(cx - x, cy - y, cz - z) >= 0 && Math.max(cx - x, cy - y, cz - z) < CHUNKS;
  }

  /** Puts a chunk into its place in the window. */
  private lay(key: number, { open, sky }: Part): void {
    const from = this.cornerOf(key);
    for (let i = 0; i < PART ** 3; i++) {
      const to = from + at(i & (PART - 1), (i >> 3) & (PART - 1), i >> 6);
      this.open[to] = open[i];
      this.sky[to] = sky[i];
    }
  }

  private cornerOf(key: number): number {
    const [x, y, z] = chunkPlace(key);
    const { x: cx, y: cy, z: cz } = this.corner!;
    return at((x - cx) * PART, (y - cy) * PART, (z - cz) * PART);
  }

  private measure(key: number, part: Part): void {
    const { block } = this.planet.chunk(key);
    part.open = new Uint8Array(PART ** 3);
    part.crystal = new Uint8Array(PART ** 3);
    for (let i = 0; i < PART ** 3; i++) {
      const first = BLOCK * ((i % PART) + CHUNK * ((Math.floor(i / PART) % PART) + CHUNK * Math.floor(i / PART / PART)));
      let ground = 0;
      let shining = 0;
      for (let corner = 0; corner < 8; corner++) {
        const c = first + (corner & 1) + CHUNK * ((corner >> 1) & 1) + CHUNK * CHUNK * (corner >> 2);
        ground += block.fill[c];
        if (block.rock[c] === Rock.Crystal) shining += block.solid[c];
      }
      part.open[i] = ground < 8 * FULL * 0.65 ? 1 : 0;
      part.crystal[i] = shining / 8;
    }
  }

  /** Every bit of crystal lights up the cells around it. At the very edge of the window nobody would see that. */
  private shine(): void {
    const sum = new Float32Array(COUNT);
    for (const [key, { crystal }] of this.parts) {
      if (!this.isInWindow(key)) continue;
      const from = this.cornerOf(key);
      crystal.forEach((share, i) => {
        if (share === 0) return;
        const c = from + at(i % PART, Math.floor(i / PART) % PART, Math.floor(i / PART / PART));
        if (isInner(...placeOf(c), SPREAD)) for (const { offset, weight } of GLOW) sum[c + offset] += share * weight;
      });
    }
    for (let i = 0; i < COUNT; i++) this.glow[i] = sum[i] === 0 ? 0 : Math.min(FULL, Math.round(sum[i] * 6));
  }

  private count(): Uint8Array {
    const cost = this.spread();
    const data = new Uint8Array(COUNT * 2);
    for (let i = 0; i < COUNT; i++) {
      data[i * 2] = LEFT[cost[i]];
      data[i * 2 + 1] = this.glow[i];
    }
    return data;
  }

  /** Spreads light from the sky into the open cells, nearest first. Returns the way it took to every cell. */
  private spread(): Uint8Array {
    const { open } = this;
    const corner = this.corner!.clone().multiplyScalar(CHUNK);
    const cost = this.unlit.slice();
    const queues: number[][] = Array.from({ length: REACH + 1 }, () => []);
    queues[0] = this.edge;
    const lit: number[] = [];
    for (let spent = 0; spent < REACH; spent++) {
      for (const i of queues[spent]) {
        if (cost[i] !== spent) continue;
        const [x, y, z] = placeOf(i);
        if (!isInner(x, y, z, 1)) continue;
        lit.push(i);
        const [ux, uy, uz] = [corner.x + (x + 0.5) * BLOCK, corner.y + (y + 0.5) * BLOCK, corner.z + (z + 0.5) * BLOCK];
        const steep = 0.5 * Math.sqrt(ux * ux + uy * uy + uz * uz);
        for (const side of SIDES) {
          const j = i + side.offset;
          if (!open[j]) continue;
          const rise = side.x * ux + side.y * uy + side.z * uz;
          const next = spent + (rise < -steep ? DOWN : rise > steep ? UP : ASIDE);
          if (next >= cost[j]) continue;
          cost[j] = next;
          queues[next].push(j);
        }
      }
    }
    // Ground next to lit air takes its light, otherwise the surface would be blotched where the grids disagree.
    for (const i of lit) {
      for (const { offset } of STEPS) if (!open[i + offset] && cost[i + offset] > cost[i]) cost[i + offset] = cost[i];
    }
    return cost;
  }
}

const placeOf = (i: number): [x: number, y: number, z: number] => [i % LIGHT_SIDE, Math.floor(i / LIGHT_SIDE) % LIGHT_SIDE, Math.floor(i / LIGHT_SIDE / LIGHT_SIDE)];

/** Keys of all chunks of a window. */
const windowAt = ({ x, y, z }: Vector3): number[] =>
  Array.from({ length: CHUNKS ** 3 }, (_, i) => chunkKey(x + (i % CHUNKS), y + (Math.floor(i / CHUNKS) % CHUNKS), z + Math.floor(i / CHUNKS / CHUNKS)));

/** Two soft spreads one after the other. */
function kernel(): { offset: number; weight: number }[] {
  const once = [{ offset: 0, weight: 2 / 19 }, ...STEPS.map(({ offset, length }) => ({ offset, weight: 1 / length / 19 }))];
  const twice = new Map<number, number>();
  for (const a of once) for (const b of once) twice.set(a.offset + b.offset, (twice.get(a.offset + b.offset) ?? 0) + a.weight * b.weight);
  return [...twice].map(([offset, weight]) => ({ offset, weight }));
}
