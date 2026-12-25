import type { Vector3 } from 'three';
import { type Cells, Field } from './field';
import { CELLS, CHUNK, chunkKey, chunkPlace } from './grid';

const AIR: Cells = { fill: new Uint8Array(CELLS), kind: new Uint8Array(CELLS) };

/** A copy of the ground near the robot: the part of the planet that is drawn in full detail. */
export class Mirror extends Field {
  private readonly chunks = new Map<number, Cells>();

  /** There is nothing but sky above `ceiling`, m from the centre. */
  constructor(private readonly ceiling: number) {
    super();
  }

  put(key: number, cells: Cells): void {
    this.chunks.set(key, cells);
    this.forget();
  }

  drop(key: number): void {
    this.chunks.delete(key);
    this.forget();
  }

  /** Everything within `reach` chunks around a place is here. */
  isReady({ x, y, z }: Vector3, reach: number): boolean {
    const [cx, cy, cz] = [x, y, z].map((c) => Math.floor(c / CHUNK));
    for (let k = -reach; k <= reach; k++) {
      for (let j = -reach; j <= reach; j++) {
        for (let i = -reach; i <= reach; i++) if (!this.find(chunkKey(cx + i, cy + j, cz + k))) return false;
      }
    }
    return true;
  }

  protected find(key: number): Cells | null {
    const cells = this.chunks.get(key);
    if (cells) return cells;
    const nearest = chunkPlace(key).map((c) => (c >= 0 ? c : -c - 1) * CHUNK);
    return Math.hypot(...nearest) > this.ceiling ? AIR : null;
  }
}
