// A cell is a cube of one metre, so cells and metres are the same numbers. The planet's centre is the origin.

/** Chunk edge, cells. */
export const CHUNK = 16;
export const CELLS = CHUNK ** 3;
export const FULL = 255;
export const HALF = 128;

/** Chunks along one side of the space the keys can name: planets up to 8 km in radius fit. */
const SPAN = 1024;
const MIDDLE = SPAN / 2;

export const chunkKey = (cx: number, cy: number, cz: number): number =>
  cx + MIDDLE + SPAN * (cy + MIDDLE + SPAN * (cz + MIDDLE));

export const chunkPlace = (key: number): [cx: number, cy: number, cz: number] => [
  (key % SPAN) - MIDDLE,
  (Math.floor(key / SPAN) % SPAN) - MIDDLE,
  Math.floor(key / SPAN / SPAN) - MIDDLE,
];

/** The key of the chunk that holds a cell. */
export const keyAt = (x: number, y: number, z: number): number => chunkKey(x >> 4, y >> 4, z >> 4);

/** Place of a cell inside its chunk. */
export const indexAt = (x: number, y: number, z: number): number => (x & 15) | ((y & 15) << 4) | ((z & 15) << 8);

/** Distance of a cell centre from the planet's centre. */
export const heightOf = (x: number, y: number, z: number): number =>
  Math.sqrt((x + 0.5) ** 2 + (y + 0.5) ** 2 + (z + 0.5) ** 2);

export type Cell = [x: number, y: number, z: number];

export interface Neighbor {
  x: number;
  y: number;
  z: number;
  length: number;
}

/** The 26 cells around a cell. */
export const AROUND: Neighbor[] = [];
for (let z = -1; z <= 1; z++) {
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      if (x || y || z) AROUND.push({ x, y, z, length: Math.hypot(x, y, z) });
    }
  }
}

/** The six cells that share a face with it. */
export const FACES = AROUND.filter(({ length }) => length === 1);
