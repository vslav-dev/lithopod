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

const at = (x: number, y: number, z: number): number => x + LIGHT_SIDE * (y + LIGHT_SIDE * z);
const STEPS = AROUND.map(({ x, y, z, length }) => ({ x, y, z, length, offset: at(x, y, z) }));
const SIDES = STEPS.filter(({ length }) => length === 1);
/** How the glow of one cell spreads over the cells around it. */
const GLOW = kernel();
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
  private readonly parts = new Map<number, Part>();
  /** Chunks whose rock changed since the last look. */
  private readonly changed = new Set<number>();
  private readonly open = new Uint8Array(COUNT);
  private readonly sky = new Uint8Array(COUNT);
  private glow = new Float32Array(COUNT);

  constructor(
    private readonly planet: Planet,
    private readonly formula: Formula,
  ) {}

  /** Rock in a chunk changed. */
  forget(key: number): void {
    this.changed.add(key);
  }

  /** Counts the light again if the robot went away or light can pass in new places; otherwise returns null. */
  refresh(robot: Vector3): Light | null {
    const middle = this.corner?.clone().multiplyScalar(CHUNK).addScalar(LIGHT_SPAN / 2);
    const isAway = !middle || [robot.x - middle.x, robot.y - middle.y, robot.z - middle.z].some((c) => Math.abs(c) > DRIFT);
    let isNew = isAway;
    let isGlowNew = isAway;
    for (const key of this.changed) {
      const part = this.parts.get(key);
      if (!part) continue;
      const { open, crystal } = part;
      this.measure(key, part);
      isGlowNew ||= part.crystal.some((share, i) => share !== crystal[i]);
      if (isAway || part.open.every((value, i) => value === open[i])) continue;
      this.lay(key, part);
      isNew = true;
    }
    this.changed.clear();
    if (isAway) this.move(robot.clone().divideScalar(CHUNK).round().subScalar(CHUNKS / 2));
    if (isGlowNew) this.shine();
    return isNew || isGlowNew ? { corner: this.corner!.clone().multiplyScalar(CHUNK), data: this.count() } : null;
  }

  private move(corner: Vector3): void {
    this.corner = corner;
    const used = new Set<number>();
    for (let i = 0; i < CHUNKS ** 3; i++) {
      const key = chunkKey(corner.x + (i % CHUNKS), corner.y + (Math.floor(i / CHUNKS) % CHUNKS), corner.z + Math.floor(i / CHUNKS / CHUNKS));
      used.add(key);
      let part = this.parts.get(key);
      if (!part) {
        const [x, y, z] = chunkPlace(key).map((c) => c * CHUNK);
        part = { sky: this.formula.sky(x, y, z, PART, BLOCK), open: NOTHING, crystal: NOTHING };
        this.measure(key, part);
        this.parts.set(key, part);
      }
      this.lay(key, part);
    }
    for (const key of this.parts.keys()) if (!used.has(key)) this.parts.delete(key);
  }

  /** Puts a chunk into its place in the window. */
  private lay(key: number, { open, sky }: Part): void {
    const from = this.cornerOf(key);
    for (let row = 0; row < PART * PART; row++) {
      const to = from + at(0, row % PART, Math.floor(row / PART));
      this.open.set(open.subarray(row * PART, (row + 1) * PART), to);
      this.sky.set(sky.subarray(row * PART, (row + 1) * PART), to);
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

  /** Every bit of crystal lights up the cells around it. */
  private shine(): void {
    this.glow = new Float32Array(COUNT);
    for (const [key, { crystal }] of this.parts) {
      const from = this.cornerOf(key);
      crystal.forEach((share, i) => {
        if (share === 0) return;
        const c = from + at(i % PART, Math.floor(i / PART) % PART, Math.floor(i / PART / PART));
        const [x, y, z] = [c % LIGHT_SIDE, Math.floor(c / LIGHT_SIDE) % LIGHT_SIDE, Math.floor(c / LIGHT_SIDE / LIGHT_SIDE)];
        for (const [dx, dy, dz, weight] of GLOW) {
          const [h, j, k] = [x + dx, y + dy, z + dz];
          if (h >= 0 && j >= 0 && k >= 0 && h < LIGHT_SIDE && j < LIGHT_SIDE && k < LIGHT_SIDE) this.glow[at(h, j, k)] += share * weight;
        }
      });
    }
  }

  private count(): Uint8Array {
    const cost = this.spread();
    const data = new Uint8Array(COUNT * 2);
    for (let i = 0; i < COUNT; i++) {
      data[i * 2] = Math.round((1 - cost[i] / REACH) * FULL);
      data[i * 2 + 1] = Math.min(FULL, Math.round(this.glow[i] * 6));
    }
    return data;
  }

  /** Spreads light from the sky into the open cells, nearest first. Returns the way it took to every cell. */
  private spread(): Uint8Array {
    const { open, sky } = this;
    const corner = this.corner!.clone().multiplyScalar(CHUNK);
    const cost = new Uint8Array(COUNT).fill(REACH);
    const queues: number[][] = Array.from({ length: REACH + 1 }, () => []);
    const last = LIGHT_SIDE - 1;
    const isInner = (x: number, y: number, z: number): boolean => x > 0 && y > 0 && z > 0 && x < last && y < last && z < last;
    for (let i = 0; i < COUNT; i++) {
      if (!sky[i]) continue;
      cost[i] = 0;
      // Only the edge of the sky has something left to light.
      if (isInner(i % LIGHT_SIDE, Math.floor(i / LIGHT_SIDE) % LIGHT_SIDE, Math.floor(i / LIGHT_SIDE / LIGHT_SIDE)) && SIDES.some(({ offset }) => !sky[i + offset])) queues[0].push(i);
    }
    const lit: number[] = [];
    for (let spent = 0; spent < REACH; spent++) {
      for (const i of queues[spent]) {
        if (cost[i] !== spent) continue;
        const [x, y, z] = [i % LIGHT_SIDE, Math.floor(i / LIGHT_SIDE) % LIGHT_SIDE, Math.floor(i / LIGHT_SIDE / LIGHT_SIDE)];
        if (!isInner(x, y, z)) continue;
        lit.push(i);
        const [ux, uy, uz] = [corner.x + (x + 0.5) * BLOCK, corner.y + (y + 0.5) * BLOCK, corner.z + (z + 0.5) * BLOCK];
        const r = Math.hypot(ux, uy, uz) || 1;
        for (const side of SIDES) {
          const j = i + side.offset;
          if (!open[j]) continue;
          const rise = (side.x * ux + side.y * uy + side.z * uz) / r;
          const next = spent + (rise < -0.5 ? DOWN : rise > 0.5 ? UP : ASIDE);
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

/** Two soft spreads one after the other. */
function kernel(): [x: number, y: number, z: number, weight: number][] {
  const once = [{ x: 0, y: 0, z: 0, weight: 2 / 19 }, ...AROUND.map(({ x, y, z, length }) => ({ x, y, z, weight: 1 / length / 19 }))];
  const twice = new Map<string, [number, number, number, number]>();
  for (const a of once) {
    for (const b of once) {
      const spot = [a.x + b.x, a.y + b.y, a.z + b.z] as const;
      const known = twice.get(spot.join());
      twice.set(spot.join(), [...spot, (known?.[3] ?? 0) + a.weight * b.weight]);
    }
  }
  return [...twice.values()];
}
