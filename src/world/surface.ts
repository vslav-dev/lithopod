import type { Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import type { Cells } from './field';
import type { Heights } from './formula';
import { CHUNK, HALF } from './grid';

/**
 * Triangles of one piece of the ground, ready for the GPU. Every vertex carries the corner of its piece, so pieces from
 * all over the planet can be drawn together.
 */
export interface Surface {
  /**
   * `SHAPE` numbers a vertex, by fours: its place from the lowest corner of the piece, `STEPS` to a cell; its normal,
   * up to `UNIT`; that corner in chunks and the size of a cell, m.
   */
  shape: Int16Array;
  /**
   * `LOOKS` bytes a vertex: shares of sand, soil, turf and stone; share of crystal, 255 under the ground, share of loose
   * rock, how closed-in the vertex is.
   */
  looks: Uint8Array;
  indices: Uint16Array;
  /** From here on the indices belong to the skirt. */
  skirt: number;
}

export const SHAPE = 12;
export const LOOKS = 8;
/** Neighbours count from corners that are whole cells apart, so rounding never opens a gap between them. */
export const STEPS = 1024;
const UNIT = 32_767;

/** A piece needs cells around it to know its neighbours' ground: this many below its lowest corner … */
export const MARGIN = 3;
/** … and this many cells along every side in all. */
export const SIDE = MARGIN + CHUNK + 3;

const ROW = SIDE;
const LAYER = SIDE * SIDE;
const CORNERS = Array.from({ length: 8 }, (_, i) => (i & 1) + ROW * ((i >> 1) & 1) + LAYER * (i >> 2));
const EDGES: [a: number, b: number][] = [];
for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) EDGES.push([a, a | bit]);
const AXES = [1, ROW, LAYER];

/** Where in the looks of a vertex a rock is written; loose rock also counts as loose. The core needs no place: its depth tells it. */
const SLOT: Record<Rock, number> = {
  [Rock.None]: 3,
  [Rock.Sand]: 0,
  [Rock.Soil]: 1,
  [Rock.Turf]: 2,
  [Rock.Stone]: 3,
  [Rock.Crystal]: 4,
  [Rock.Core]: 3,
  [Rock.Dirt]: 1,
  [Rock.Rubble]: 3,
};
const LOOSE = new Set<number>([Rock.Sand, Rock.Dirt, Rock.Rubble]);

const ids = new Uint16Array(SIDE ** 3);
/** Borders a vertex lies on: one bit for each of the six sides. */
const borders: number[] = [];
const shares = new Float64Array(5);
/** Ground this far below the untouched surface counts as a cave, cells. */
const UNDER = 4;

/**
 * Surface nets: one vertex in every cell the surface crosses, placed at the average of its crossings.
 * One extra layer of cells is computed on the lower sides, so neighbours of the same size share their border exactly.
 * Neighbours of another size do not, so a skirt hangs from every border into the ground and hides the gap.
 * `topAt` is the height of the untouched ground above a place.
 */
export function buildSurface({ fill, kind }: Cells, size: number, corner: Vector3, topAt: Heights): Surface | null {
  const shape: number[] = [];
  const looks: number[] = [];
  const indices: number[] = [];
  const [cx, cy, cz] = [corner.x / CHUNK, corner.y / CHUNK, corner.z / CHUNK];
  borders.length = 0;

  const sample = (x: number, y: number, z: number): number => {
    const h = Math.floor(x);
    const k = Math.floor(y);
    const l = Math.floor(z);
    const u = x - h;
    const v = y - k;
    const w = z - l;
    const i = h + ROW * k + LAYER * l;
    const j = i + LAYER;
    const near = (fill[i] * (1 - u) + fill[i + 1] * u) * (1 - v) + (fill[i + ROW] * (1 - u) + fill[i + ROW + 1] * u) * v;
    const far = (fill[j] * (1 - u) + fill[j + 1] * u) * (1 - v) + (fill[j + ROW] * (1 - u) + fill[j + ROW + 1] * u) * v;
    return near * (1 - w) + far * w;
  };

  for (let z = MARGIN - 1; z < MARGIN + CHUNK; z++) {
    for (let y = MARGIN - 1; y < MARGIN + CHUNK; y++) {
      for (let x = MARGIN - 1; x < MARGIN + CHUNK; x++) {
        const i = x + ROW * y + LAYER * z;
        let mask = 0;
        for (let k = 0; k < 8; k++) if (fill[i + CORNERS[k]] >= HALF) mask |= 1 << k;
        if (mask === 0 || mask === 255) continue;

        let sx = 0;
        let sy = 0;
        let sz = 0;
        let count = 0;
        for (const [a, b] of EDGES) {
          if (((mask >> a) & 1) === ((mask >> b) & 1)) continue;
          const from = fill[i + CORNERS[a]];
          const t = (from - (HALF - 0.5)) / (from - fill[i + CORNERS[b]]);
          sx += (a & 1) + (b - a === 1 ? t : 0);
          sy += ((a >> 1) & 1) + (b - a === 2 ? t : 0);
          sz += (a >> 2) + (b - a === 4 ? t : 0);
          count++;
        }
        const px = x + sx / count;
        const py = y + sy / count;
        const pz = z + sz / count;
        const id = (ids[i] = borders.length);
        const place = (c: number): number => (c - MARGIN + 0.5) * size;
        const [wx, wy, wz] = [corner.x + place(px), corner.y + place(py), corner.z + place(pz)];

        let nx = sample(px - 1, py, pz) - sample(px + 1, py, pz);
        let ny = sample(px, py - 1, pz) - sample(px, py + 1, pz);
        let nz = sample(px, py, pz - 1) - sample(px, py, pz + 1);
        let length = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (length < 0.3) {
          // Both sides of a thin sheet cancel out; the direction away from the planet is as good as any.
          [nx, ny, nz] = [wx, wy, wz];
          length = Math.sqrt(nx * nx + ny * ny + nz * nz);
        }
        nx /= length;
        ny /= length;
        nz /= length;
        const step = (c: number): number => Math.round((c - MARGIN + 0.5) * STEPS);
        shape.push(step(px), step(py), step(pz), 0, Math.round(nx * UNIT), Math.round(ny * UNIT), Math.round(nz * UNIT), 0, cx, cy, cz, size);

        shares.fill(0);
        let looseness = 0;
        let total = 0;
        for (const c of CORNERS) {
          const rock = kind[i + c] as Rock;
          const amount = fill[i + c];
          shares[SLOT[rock]] += amount;
          if (LOOSE.has(rock)) looseness += amount;
          total += amount;
        }
        const scale = 255 / total;
        const closed = sample(px + nx * 0.6, py + ny * 0.6, pz + nz * 0.6) * 0.5 + sample(px + nx * 1.5, py + ny * 1.5, pz + nz * 1.5) * 0.5;
        const r = Math.sqrt(wx * wx + wy * wy + wz * wz);
        const under = r < topAt(wx, wy, wz, r) - UNDER * size ? 255 : 0;
        looks.push(shares[0] * scale, shares[1] * scale, shares[2] * scale, shares[3] * scale, shares[4] * scale, under, looseness * scale, closed);
        borders.push(side(x, 1) | side(y, 4) | side(z, 16));

        if (x < MARGIN || y < MARGIN || z < MARGIN) continue;
        const inside = fill[i] >= HALF;
        for (let axis = 0; axis < 3; axis++) {
          if (inside === fill[i + AXES[axis]] >= HALF) continue;
          const u = AXES[(axis + 1) % 3];
          const v = AXES[(axis + 2) % 3];
          const [b, c, d] = [ids[i - u], ids[i - u - v], ids[i - v]];
          if (inside) indices.push(id, b, c, id, c, d);
          else indices.push(id, d, c, id, c, b);
        }
      }
    }
  }
  if (indices.length === 0) return null;
  const skirt = indices.length;
  hangSkirt(shape, looks, indices);
  return { shape: Int16Array.from(shape), looks: Uint8Array.from(looks), indices: Uint16Array.from(indices), skirt };
}

/** Which of the two sides along an axis a layer of vertices belongs to. */
const side = (c: number, bit: number): number => (c === MARGIN - 1 ? bit : c === MARGIN + CHUNK - 1 ? bit * 2 : 0);

/** Triangles come in pairs that share the edge between their first and last corner; the other four edges may be open. */
function hangSkirt(shape: number[], looks: number[], indices: number[]): void {
  const lowered = new Map<number, number>();
  const lower = (id: number): number => {
    const known = lowered.get(id);
    if (known !== undefined) return known;
    const copy = looks.length / LOOKS;
    const from = id * SHAPE;
    for (let c = 0; c < SHAPE; c++) shape.push(shape[from + c] - (c < 3 ? Math.round((shape[from + 4 + c] / UNIT) * STEPS) : 0));
    for (let c = 0; c < LOOKS; c++) looks.push(looks[id * LOOKS + c]);
    lowered.set(id, copy);
    return copy;
  };
  const all = indices.length;
  for (let i = 0; i < all; i += 6) {
    const [a, b, c, d] = [indices[i], indices[i + 1], indices[i + 2], indices[i + 5]];
    for (const [from, to] of [[a, b], [b, c], [c, d], [d, a]]) {
      if ((borders[from] & borders[to]) === 0) continue;
      indices.push(to, from, lower(from), to, lower(from), lower(to));
    }
  }
}
