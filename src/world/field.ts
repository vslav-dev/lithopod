import { Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import { FULL, indexAt, keyAt } from './grid';

/** What is known about the cells of a block: how full they are and which rock makes up most of each. */
export interface Cells {
  readonly fill: Uint8Array;
  readonly kind: Uint8Array;
}

/**
 * The ground as everybody but the digging sees it: a smooth surface where the interpolated fill crosses one half.
 * The robot, the camera and the debris need nothing else, so they work the same on the real planet and on a copy.
 */
export abstract class Field {
  private lastKey = -1;
  private last: Cells | null = null;

  /** Cells of a chunk, or null when they are not known here. */
  protected abstract find(key: number): Cells | null;

  /** Must be called when `find` would answer differently than before. */
  protected forget(): void {
    this.lastKey = -1;
  }

  cellsAt(x: number, y: number, z: number): Cells | null {
    const key = keyAt(x, y, z);
    if (key !== this.lastKey) {
      this.last = this.find(key);
      this.lastKey = key;
    }
    return this.last;
  }

  fillAt(x: number, y: number, z: number): number {
    const cells = this.cellsAt(x, y, z);
    return cells ? cells.fill[indexAt(x, y, z)] : 0;
  }

  isKnown({ x, y, z }: Vector3): boolean {
    return this.cellsAt(Math.floor(x), Math.floor(y), Math.floor(z)) !== null;
  }

  /** Interpolated fill at a point, 0…1. */
  sample(px: number, py: number, pz: number): number {
    const x = Math.floor(px - 0.5);
    const y = Math.floor(py - 0.5);
    const z = Math.floor(pz - 0.5);
    const u = px - 0.5 - x;
    const v = py - 0.5 - y;
    const w = pz - 0.5 - z;
    let near: number;
    let far: number;
    if ((x & 15) < 15 && (y & 15) < 15 && (z & 15) < 15) {
      const cells = this.cellsAt(x, y, z);
      if (!cells) return 0;
      const f = cells.fill;
      const i = indexAt(x, y, z);
      near = (f[i] * (1 - u) + f[i + 1] * u) * (1 - v) + (f[i + 16] * (1 - u) + f[i + 17] * u) * v;
      far = (f[i + 256] * (1 - u) + f[i + 257] * u) * (1 - v) + (f[i + 272] * (1 - u) + f[i + 273] * u) * v;
    } else {
      const row = (j: number, k: number): number => this.fillAt(x, j, k) * (1 - u) + this.fillAt(x + 1, j, k) * u;
      near = row(y, z) * (1 - v) + row(y + 1, z) * v;
      far = row(y, z + 1) * (1 - v) + row(y + 1, z + 1) * v;
    }
    return (near * (1 - w) + far * w) / FULL;
  }

  isGround(point: Vector3): boolean {
    return this.sample(point.x, point.y, point.z) >= 0.5;
  }

  /** Unit normal out of the ground at a point. */
  normal({ x, y, z }: Vector3, out: Vector3): Vector3 {
    out.set(
      this.sample(x - 1, y, z) - this.sample(x + 1, y, z),
      this.sample(x, y - 1, z) - this.sample(x, y + 1, z),
      this.sample(x, y, z - 1) - this.sample(x, y, z + 1),
    );
    return out.lengthSq() > 1e-8 ? out.normalize() : out.set(x, y, z).normalize();
  }

  /** Walks a straight line and returns the share of it before the ground, or null when nothing is hit. */
  cast(from: Vector3, to: Vector3): number | null {
    const steps = Math.max(1, Math.ceil(from.distanceTo(to) / 0.4));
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

  /** The rock that forms the surface near a point. */
  rockAt({ x, y, z }: Vector3): Rock {
    let best = 0;
    let found: number = Rock.None;
    for (let corner = 0; corner < 8; corner++) {
      const cx = Math.floor(x - 0.5) + (corner & 1);
      const cy = Math.floor(y - 0.5) + ((corner >> 1) & 1);
      const cz = Math.floor(z - 0.5) + (corner >> 2);
      const cells = this.cellsAt(cx, cy, cz);
      const i = indexAt(cx, cy, cz);
      if (!cells || cells.fill[i] <= best) continue;
      best = cells.fill[i];
      found = cells.kind[i];
    }
    return found as Rock;
  }
}
