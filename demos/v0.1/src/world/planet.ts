import { Vector3 } from 'three';
import { Rock } from '@/config/rocks';

export const SIZE = 224;
/** Cell edge, m. */
export const CELL = 0.5;
export const CHUNK = 16;
export const CHUNKS = SIZE / CHUNK;
export const FULL = 255;
export const HALF = 128;
export const ROW = SIZE;
export const LAYER = SIZE * SIZE;
const MIDDLE = (SIZE - 1) / 2;
/** Cells this close to the edge of the grid are never written. */
const MARGIN = 3;

export const indexOf = (x: number, y: number, z: number): number => x + y * ROW + z * LAYER;
export const cellX = (i: number): number => i % ROW;
export const cellY = (i: number): number => Math.floor(i / ROW) % SIZE;
export const cellZ = (i: number): number => Math.floor(i / LAYER);
/** World position of a cell centre along one axis; the planet's centre is the origin. */
export const toWorld = (c: number): number => (c - MIDDLE) * CELL;
export const toCell = (w: number): number => w / CELL + MIDDLE;

/**
 * The planet as a grid of volumes. A cell holds two of them: `solid` stays where it is, `loose` flows.
 * Together they are `fill`, and the ground surface is where the interpolated fill crosses one half.
 */
export class Planet {
  readonly solid = new Uint8Array(SIZE ** 3);
  readonly loose = new Uint8Array(SIZE ** 3);
  readonly fill = new Uint8Array(SIZE ** 3);
  /** What the solid part is made of. */
  readonly rock = new Uint8Array(SIZE ** 3);
  /** What the loose part is made of. */
  readonly grain = new Uint8Array(SIZE ** 3);
  /** Chunks whose surface may have changed since the view last looked. */
  readonly dirty = new Set<number>();

  set(i: number, solid: number, loose: number): void {
    this.solid[i] = solid;
    this.loose[i] = loose;
    this.fill[i] = solid + loose;
    this.touch(cellX(i), cellY(i), cellZ(i));
  }

  /** Adds loose rock to a cell. The bigger share names the mix. */
  addLoose(i: number, amount: number, grain: number): void {
    if (amount >= this.loose[i]) this.grain[i] = grain;
    this.set(i, this.solid[i], this.loose[i] + amount);
  }

  isInside(x: number, y: number, z: number): boolean {
    const last = SIZE - 1 - MARGIN;
    return x >= MARGIN && y >= MARGIN && z >= MARGIN && x <= last && y <= last && z <= last;
  }

  /** Interpolated fill at a world point, 0…1. */
  sample(px: number, py: number, pz: number): number {
    const x = px / CELL + MIDDLE;
    const y = py / CELL + MIDDLE;
    const z = pz / CELL + MIDDLE;
    if (!this.isInside(x, y, z)) return 0;
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    const cz = Math.floor(z);
    const u = x - cx;
    const v = y - cy;
    const w = z - cz;
    const i = indexOf(cx, cy, cz);
    const f = this.fill;
    const near = (f[i] * (1 - u) + f[i + 1] * u) * (1 - v) + (f[i + ROW] * (1 - u) + f[i + ROW + 1] * u) * v;
    const j = i + LAYER;
    const far = (f[j] * (1 - u) + f[j + 1] * u) * (1 - v) + (f[j + ROW] * (1 - u) + f[j + ROW + 1] * u) * v;
    return (near * (1 - w) + far * w) / FULL;
  }

  isGround(point: Vector3): boolean {
    return this.sample(point.x, point.y, point.z) >= 0.5;
  }

  /** Unit normal out of the ground at a world point. */
  normal({ x, y, z }: Vector3, out: Vector3): Vector3 {
    const e = CELL;
    out.set(
      this.sample(x - e, y, z) - this.sample(x + e, y, z),
      this.sample(x, y - e, z) - this.sample(x, y + e, z),
      this.sample(x, y, z - e) - this.sample(x, y, z + e),
    );
    return out.lengthSq() > 1e-8 ? out.normalize() : out.set(x, y, z).normalize();
  }

  /** Walks a straight line and returns the share of it before the ground, or null when nothing is hit. */
  cast(from: Vector3, to: Vector3): number | null {
    const steps = Math.max(1, Math.ceil(from.distanceTo(to) / (CELL * 0.5)));
    const at = (t: number): number =>
      this.sample(from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, from.z + (to.z - from.z) * t);
    for (let step = 0; step <= steps; step++) {
      if (at(step / steps) < 0.5) continue;
      if (step === 0) return 0;
      let free = (step - 1) / steps;
      let hit = step / steps;
      for (let i = 0; i < 6; i++) {
        const middle = (free + hit) / 2;
        if (at(middle) < 0.5) free = middle;
        else hit = middle;
      }
      return hit;
    }
    return null;
  }

  /** The rock that forms the surface near a world point. */
  rockAt({ x, y, z }: Vector3): Rock {
    const cx = Math.floor(toCell(x));
    const cy = Math.floor(toCell(y));
    const cz = Math.floor(toCell(z));
    if (!this.isInside(cx, cy, cz)) return Rock.None;
    let best = 0;
    let found: number = Rock.None;
    for (let corner = 0; corner < 8; corner++) {
      const i = indexOf(cx + (corner & 1), cy + ((corner >> 1) & 1), cz + (corner >> 2));
      if (this.solid[i] > best) {
        best = this.solid[i];
        found = this.rock[i];
      }
      if (this.loose[i] > best) {
        best = this.loose[i];
        found = this.grain[i];
      }
    }
    return found as Rock;
  }

  /** A cell shapes the surface up to two cells away, so chunks on the other side of a border change too. */
  private touch(x: number, y: number, z: number): void {
    const reach = 2;
    for (let cz = Math.floor((z - reach) / CHUNK); cz <= Math.floor((z + reach) / CHUNK); cz++) {
      for (let cy = Math.floor((y - reach) / CHUNK); cy <= Math.floor((y + reach) / CHUNK); cy++) {
        for (let cx = Math.floor((x - reach) / CHUNK); cx <= Math.floor((x + reach) / CHUNK); cx++) {
          this.dirty.add(cx + CHUNKS * (cy + CHUNKS * cz));
        }
      }
    }
  }
}
