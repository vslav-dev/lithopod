import { indexOf } from './planet';

export interface Neighbor {
  x: number;
  y: number;
  z: number;
  length: number;
  offset: number;
}

/** The 26 cells around a cell. */
export const AROUND: Neighbor[] = [];
for (let z = -1; z <= 1; z++) {
  for (let y = -1; y <= 1; y++) {
    for (let x = -1; x <= 1; x++) {
      if (x || y || z) AROUND.push({ x, y, z, length: Math.hypot(x, y, z), offset: indexOf(x, y, z) });
    }
  }
}

/** The six cells that share a face with it. */
export const FACES = AROUND.filter(({ length }) => length === 1);
