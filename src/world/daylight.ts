import { Rock } from '@/config/rocks';
import { AROUND } from './neighbors';
import { CELL, CHUNK, CHUNKS, FULL, indexOf, type Planet, SIZE, toWorld } from './planet';

/** One light cell is a cube of this many ground cells. */
const BLOCK = 4;
export const LIGHT_SIZE = SIZE / BLOCK;
const COUNT = LIGHT_SIZE ** 3;
/** Light runs out after this much way: down the open sky costs little, around a corner a lot. */
const REACH = 40;
const DOWN = 2;
const ASIDE = 5;
const UP = 7;

const at = (x: number, y: number, z: number): number => x + LIGHT_SIZE * (y + LIGHT_SIZE * z);
const STEPS = AROUND.map(({ x, y, z, length }) => ({ x, y, z, length, offset: at(x, y, z) }));
const SIDES = STEPS.filter(({ length }) => length === 1);

/**
 * How much sky every place sees and how strongly crystals glow there, on a coarse grid.
 * This is what makes tunnels dark and lets light into a freshly dug shaft.
 */
export class Daylight {
  /** Two bytes per light cell: sky, then glow. */
  readonly data = new Uint8Array(COUNT * 2);
  private readonly open = new Uint8Array(COUNT);
  private readonly sky: Uint8Array;
  private readonly crystal = new Float32Array(COUNT);

  constructor(
    private readonly planet: Planet,
    topAt: (x: number, y: number, z: number) => number,
  ) {
    this.sky = new Uint8Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      const [x, y, z] = this.centre(i);
      const r = Math.hypot(x, y, z);
      this.sky[i] = r > 30 && r > topAt(x / r, y / r, z / r) + CELL * BLOCK * 0.5 ? 1 : 0;
    }
    this.refresh(Array.from({ length: CHUNKS ** 3 }, (_, i) => i));
  }

  /** Recounts light after the given chunks changed. */
  refresh(chunks: Iterable<number>): void {
    const side = CHUNK / BLOCK;
    let glowChanged = false;
    for (const chunk of chunks) {
      const [cx, cy, cz] = [chunk % CHUNKS, Math.floor(chunk / CHUNKS) % CHUNKS, Math.floor(chunk / CHUNKS / CHUNKS)];
      for (let k = 0; k < side; k++) {
        for (let j = 0; j < side; j++) {
          for (let h = 0; h < side; h++) {
            glowChanged = this.measure(cx * side + h, cy * side + j, cz * side + k) || glowChanged;
          }
        }
      }
    }
    this.spreadSky();
    if (glowChanged) this.spreadGlow();
  }

  /** Sky seen from a world point, 0…1. */
  skyAt(x: number, y: number, z: number): number {
    const cell = (w: number): number => Math.max(0, Math.min(LIGHT_SIZE - 1, Math.floor(w / CELL / BLOCK + LIGHT_SIZE / 2)));
    return this.data[at(cell(x), cell(y), cell(z)) * 2] / FULL;
  }

  private centre(i: number): [number, number, number] {
    const middle = (c: number): number => toWorld(c * BLOCK + (BLOCK - 1) / 2);
    return [middle(i % LIGHT_SIZE), middle(Math.floor(i / LIGHT_SIZE) % LIGHT_SIZE), middle(Math.floor(i / LIGHT_SIZE / LIGHT_SIZE))];
  }

  private measure(x: number, y: number, z: number): boolean {
    const { fill, solid, rock } = this.planet;
    let ground = 0;
    let crystal = 0;
    for (let k = 0; k < BLOCK; k++) {
      for (let j = 0; j < BLOCK; j++) {
        let i = indexOf(x * BLOCK, y * BLOCK + j, z * BLOCK + k);
        for (let h = 0; h < BLOCK; h++, i++) {
          ground += fill[i];
          if (rock[i] === Rock.Crystal) crystal += solid[i];
        }
      }
    }
    const cell = at(x, y, z);
    const volume = BLOCK ** 3 * FULL;
    this.open[cell] = ground < volume * 0.65 ? 1 : 0;
    const changed = this.crystal[cell] !== crystal / volume;
    this.crystal[cell] = crystal / volume;
    return changed;
  }

  /** Spreads light from the sky into the open cells, nearest first. */
  private spreadSky(): void {
    const { data, open, sky } = this;
    const queues: number[][] = Array.from({ length: REACH + 1 }, () => []);
    const cost = new Uint8Array(COUNT).fill(REACH);
    for (let i = 0; i < COUNT; i++) {
      if (!sky[i]) continue;
      cost[i] = 0;
      queues[0].push(i);
    }
    const last = LIGHT_SIZE - 1;
    for (let spent = 0; spent < REACH; spent++) {
      for (const i of queues[spent]) {
        if (cost[i] !== spent) continue;
        const [x, y, z] = [i % LIGHT_SIZE, Math.floor(i / LIGHT_SIZE) % LIGHT_SIZE, Math.floor(i / LIGHT_SIZE / LIGHT_SIZE)];
        if (x === 0 || y === 0 || z === 0 || x === last || y === last || z === last) continue;
        const [ux, uy, uz] = this.centre(i);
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
    for (let i = 0; i < COUNT; i++) {
      let best = cost[i];
      if (!open[i] && !sky[i]) for (const { offset } of STEPS) best = Math.min(best, cost[i + offset] ?? REACH);
      data[i * 2] = Math.round((1 - best / REACH) * FULL);
    }
  }

  private spreadGlow(): void {
    let glow = Float32Array.from(this.crystal);
    for (let pass = 0; pass < 2; pass++) {
      const next = new Float32Array(COUNT);
      for (let i = 0; i < COUNT; i++) {
        let sum = glow[i] * 2;
        for (const { offset, length } of STEPS) sum += (glow[i + offset] ?? 0) / length;
        next[i] = sum / 19;
      }
      glow = next;
    }
    for (let i = 0; i < COUNT; i++) this.data[i * 2 + 1] = Math.min(FULL, Math.round(glow[i] * 6 * FULL));
  }
}
