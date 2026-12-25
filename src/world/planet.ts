import type { Vector3 } from 'three';
import { type Block, pack, unpack } from './block';
import { Field } from './field';
import { CELLS, CHUNK, chunkKey, chunkPlace, indexAt, keyAt } from './grid';

/** Changed chunks are sorted into cubes of 2³ × 2³ × 2³ chunks, so that nobody has to look through all of them. */
const AREA = 3;

/** Where untouched ground comes from. */
export interface Source {
  /** The block may be shared by many places, so nobody writes to it. */
  chunk(cx: number, cy: number, cz: number): Block;
}

/** A piece of the planet in memory. */
export class Chunk {
  /** Lowest corner, cells. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Marks that keep a cell from being listed as awake twice. */
  readonly listed = new Uint8Array(CELLS);

  constructor(
    readonly key: number,
    /** What the formula put here. The same block as long as nothing changed. */
    readonly plain: Block,
    public block = plain,
    /** Loose cells that may have to move. */
    public awake: number[] = [],
  ) {
    [this.x, this.y, this.z] = chunkPlace(key).map((c) => c * CHUNK);
    for (const i of awake) this.listed[i] = 1;
  }
}

/**
 * The planet is a formula plus what the player changed. Chunks appear when somebody looks at them; an untouched one is
 * forgotten when it is far away, of a changed one only the changes are kept. They are also the saved game.
 */
export class Planet extends Field {
  /** Chunks whose surface may have changed since the view last looked. */
  readonly dirty = new Set<number>();
  /** Changed chunks that the saved game does not have yet. */
  readonly unsaved = new Set<number>();
  /** Loaded chunks where rock may have to move. */
  readonly restless = new Set<Chunk>();
  private readonly chunks = new Map<number, Chunk>();
  private readonly packed: Map<number, Uint8Array>;
  private readonly changed = new Set<number>();
  /** The same keys by areas. */
  private readonly areas = new Map<number, number[]>();

  constructor(
    readonly source: Source,
    saved = new Map<number, Uint8Array>(),
  ) {
    super();
    this.packed = saved;
    for (const key of saved.keys()) this.remember(key);
  }

  /** Keys of all chunks that differ from the formula. */
  get touched(): ReadonlySet<number> {
    return this.changed;
  }

  get loaded(): Iterable<Chunk> {
    return this.chunks.values();
  }

  chunk(key: number): Chunk {
    let chunk = this.chunks.get(key);
    if (!chunk) {
      const plain = this.source.chunk(...chunkPlace(key));
      const saved = this.packed.get(key);
      if (saved) {
        const { block, awake } = unpack(saved, plain);
        chunk = new Chunk(key, plain, block, awake);
        if (awake.length > 0) this.restless.add(chunk);
      } else {
        chunk = new Chunk(key, plain);
      }
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  protected find(key: number): Block {
    return this.chunk(key).block;
  }

  /** Solid rock keeps its kind and never grows: the save relies on it. */
  set(x: number, y: number, z: number, solid: number, loose: number, grain: number): void {
    const key = keyAt(x, y, z);
    const chunk = this.chunk(key);
    if (chunk.block === chunk.plain) {
      // The formula hands out one block for all plain places.
      chunk.block = chunk.plain.copy();
      this.forget();
      this.remember(key);
    }
    this.unsaved.add(key);
    const i = indexAt(x, y, z);
    chunk.block.put(i, solid, chunk.plain.rock[i], loose, grain);
    this.touch(x, y, z, key);
  }

  /** Changes only the loose part of a cell. The bigger share names the mix. */
  addLoose(x: number, y: number, z: number, amount: number, grain: number): void {
    const { solid, loose, grain: old } = this.chunk(keyAt(x, y, z)).block;
    const i = indexAt(x, y, z);
    this.set(x, y, z, solid[i], loose[i] + amount, amount >= loose[i] ? grain : old[i]);
  }

  /** The saved form of a changed chunk as it is now. */
  changes(key: number): Uint8Array {
    const chunk = this.chunks.get(key);
    return chunk ? pack(chunk.block, chunk.plain, chunk.awake) : this.packed.get(key)!;
  }

  /** Keys of the changed chunks in a cube, whose lowest corner is given in metres. */
  changedIn(corner: number[], side: number): number[] {
    const first = corner.map((c) => Math.floor(c / CHUNK));
    const last = corner.map((c) => Math.ceil((c + side) / CHUNK) - 1);
    const [x, y, z] = first.map((c) => c >> AREA);
    const [u, v, w] = last.map((c) => c >> AREA);
    const near: number[] = [];
    for (let k = z; k <= w; k++) for (let j = y; j <= v; j++) for (let i = x; i <= u; i++) near.push(...(this.areas.get(chunkKey(i, j, k)) ?? []));
    return near.filter((key) => chunkPlace(key).every((c, axis) => c >= first[axis] && c <= last[axis]));
  }

  /** Forgets chunks farther than this from a place. Returns how many are left. */
  evict(centre: Vector3, distance: number): number {
    for (const [key, chunk] of this.chunks) {
      const half = CHUNK / 2;
      const away = Math.hypot(chunk.x + half - centre.x, chunk.y + half - centre.y, chunk.z + half - centre.z);
      if (away <= distance) continue;
      if (chunk.block !== chunk.plain) this.packed.set(key, this.changes(key));
      this.restless.delete(chunk);
      this.chunks.delete(key);
    }
    this.forget();
    return this.chunks.size;
  }

  /** Packs what the saved game does not have yet. */
  takeUnsaved(): Map<number, Uint8Array> {
    const taken = new Map<number, Uint8Array>();
    for (const key of this.unsaved) taken.set(key, this.changes(key));
    this.unsaved.clear();
    return taken;
  }

  private remember(key: number): void {
    const [x, y, z] = chunkPlace(key).map((c) => c >> AREA);
    const area = chunkKey(x, y, z);
    if (!this.areas.has(area)) this.areas.set(area, []);
    this.areas.get(area)!.push(key);
    this.changed.add(key);
  }

  /** A cell shapes the surface up to two cells away, so chunks on the other side of a border change too. */
  private touch(x: number, y: number, z: number, key: number): void {
    const [h, j, k] = [x & 15, y & 15, z & 15];
    this.dirty.add(key);
    if (h > 1 && h < 14 && j > 1 && j < 14 && k > 1 && k < 14) return;
    for (let cz = (z - 2) >> 4; cz <= (z + 2) >> 4; cz++) {
      for (let cy = (y - 2) >> 4; cy <= (y + 2) >> 4; cy++) {
        for (let cx = (x - 2) >> 4; cx <= (x + 2) >> 4; cx++) this.dirty.add(chunkKey(cx, cy, cz));
      }
    }
  }
}
