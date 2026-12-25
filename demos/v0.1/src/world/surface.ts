import { Rock } from '@/config/rocks';
import { CELL, CHUNK, CHUNKS, HALF, indexOf, LAYER, type Planet, ROW, SIZE, toWorld } from './planet';

/** Triangles of one chunk of the ground, ready for the GPU. */
export interface Surface {
  positions: Float32Array;
  normals: Float32Array;
  /** Shares of sand, soil, turf and stone in every vertex, 0…255. */
  rocks: Uint8Array;
  /** Shares of crystal, core and loose rock, then how closed-in the vertex is, 0…255. */
  traits: Uint8Array;
  indices: Uint32Array;
}

const SIDE = CHUNK + 1;
const CORNERS = Array.from({ length: 8 }, (_, i) => indexOf(i & 1, (i >> 1) & 1, i >> 2));
const EDGES: [a: number, b: number][] = [];
for (let a = 0; a < 8; a++) for (const bit of [1, 2, 4]) if (!(a & bit)) EDGES.push([a, a | bit]);
const AXES = [1, ROW, LAYER];
const CELL_STEPS = [1, SIDE, SIDE * SIDE];

/** Where a rock is written: 0–3 in `rocks`, 4–5 in `traits`; loose rock also counts as loose. */
const SLOT: Record<Rock, number> = {
  [Rock.None]: 3,
  [Rock.Sand]: 0,
  [Rock.Soil]: 1,
  [Rock.Turf]: 2,
  [Rock.Stone]: 3,
  [Rock.Crystal]: 4,
  [Rock.Core]: 5,
  [Rock.Dirt]: 1,
  [Rock.Rubble]: 3,
};

/**
 * Surface nets: one vertex in every cell the surface crosses, placed at the average of its crossings.
 * One extra layer of cells is computed on the lower sides, so neighbouring chunks share their border exactly.
 */
export function buildSurface(planet: Planet, chunk: number): Surface | null {
  const { fill } = planet;
  const x0 = (chunk % CHUNKS) * CHUNK;
  const y0 = (Math.floor(chunk / CHUNKS) % CHUNKS) * CHUNK;
  const z0 = Math.floor(chunk / CHUNKS / CHUNKS) * CHUNK;
  const positions: number[] = [];
  const normals: number[] = [];
  const rocks: number[] = [];
  const traits: number[] = [];
  const indices: number[] = [];
  const ids = new Uint32Array(SIDE ** 3);
  const shares = new Float64Array(6);
  let cell = -1;

  for (let z = z0 - 1; z < z0 + CHUNK; z++) {
    for (let y = y0 - 1; y < y0 + CHUNK; y++) {
      for (let x = x0 - 1; x < x0 + CHUNK; x++) {
        cell++;
        if (x < 0 || y < 0 || z < 0 || x >= SIZE - 1 || y >= SIZE - 1 || z >= SIZE - 1) continue;
        const i = indexOf(x, y, z);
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
        const px = toWorld(x + sx / count);
        const py = toWorld(y + sy / count);
        const pz = toWorld(z + sz / count);
        const id = (ids[cell] = positions.length / 3);
        positions.push(px, py, pz);

        const e = CELL * 1.2;
        let nx = planet.sample(px - e, py, pz) - planet.sample(px + e, py, pz);
        let ny = planet.sample(px, py - e, pz) - planet.sample(px, py + e, pz);
        let nz = planet.sample(px, py, pz - e) - planet.sample(px, py, pz + e);
        let length = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (length < 1e-3) {
          // Both sides of a thin sheet cancel out; the direction away from the planet is as good as any.
          [nx, ny, nz] = [px, py, pz];
          length = Math.sqrt(px * px + py * py + pz * pz);
        }
        nx /= length;
        ny /= length;
        nz /= length;
        normals.push(nx, ny, nz);

        shares.fill(0);
        let looseness = 0;
        let total = 0;
        for (const corner of CORNERS) {
          const j = i + corner;
          const loose = planet.loose[j];
          shares[SLOT[planet.rock[j] as Rock]] += planet.solid[j];
          shares[SLOT[planet.grain[j] as Rock]] += loose;
          looseness += loose;
          total += fill[j];
        }
        const scale = 255 / total;
        rocks.push(shares[0] * scale, shares[1] * scale, shares[2] * scale, shares[3] * scale);
        const closed =
          planet.sample(px + nx * 0.8, py + ny * 0.8, pz + nz * 0.8) * 0.55 +
          planet.sample(px + nx * 1.8, py + ny * 1.8, pz + nz * 1.8) * 0.45;
        traits.push(shares[4] * scale, shares[5] * scale, looseness * scale, closed * 255);

        if (x < x0 || y < y0 || z < z0) continue;
        const inside = fill[i] >= HALF;
        for (let axis = 0; axis < 3; axis++) {
          if (inside === fill[i + AXES[axis]] >= HALF) continue;
          const u = CELL_STEPS[(axis + 1) % 3];
          const v = CELL_STEPS[(axis + 2) % 3];
          const b = ids[cell - u];
          const c = ids[cell - u - v];
          const d = ids[cell - v];
          if (inside) indices.push(id, b, c, id, c, d);
          else indices.push(id, d, c, id, c, b);
        }
      }
    }
  }
  if (indices.length === 0) return null;
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    rocks: new Uint8Array(rocks),
    traits: new Uint8Array(traits),
    indices: new Uint32Array(indices),
  };
}
