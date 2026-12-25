// Small planets for tests.

import type { Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import { Block } from './block';
import { CELLS, CHUNK, FULL } from './grid';
import { Ground, TICK } from './ground';
import { Planet, type Source } from './planet';

/** A smooth ball of stone, with a coat of another rock when its depth is given. */
export function ball(radius: number, coat: Rock = Rock.Stone, depth = 0, isLoose = false): Source {
  return {
    chunk(cx, cy, cz) {
      const block = new Block(CELLS);
      for (let i = 0; i < CELLS; i++) {
        const r = Math.hypot(cx * CHUNK + (i & 15) + 0.5, cy * CHUNK + ((i >> 4) & 15) + 0.5, cz * CHUNK + (i >> 8) + 0.5);
        const fill = Math.round(Math.max(0, Math.min(1, 0.5 + radius - r)) * FULL);
        if (fill === 0) continue;
        if (r < radius - depth) block.put(i, fill, Rock.Stone, 0, 0);
        else if (isLoose) block.put(i, 0, 0, fill, coat);
        else block.put(i, fill, coat, 0, 0);
      }
      return block;
    },
  };
}

/** All rock in the loaded chunks, m³. */
export function volume(planet: Planet): number {
  let sum = 0;
  for (const { block } of planet.loaded) sum += block.fill.reduce((all, fill) => all + fill, 0);
  return sum / FULL;
}

/** Runs until nothing moves and returns the time it took, s. */
export function rest(ground: Ground, near: Vector3, limit = 60): number {
  let seconds = 0;
  while (ground.slide.restless > 0 && seconds < limit) {
    ground.tick(near);
    seconds += TICK;
  }
  return seconds;
}
