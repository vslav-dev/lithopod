import type { Vector3 } from 'three';
import type { Rock } from '@/config/rocks';
import { drill, type Haul, pour } from './drill';
import { dropIslands } from './islands';
import type { Planet } from './planet';
import { Slide } from './slide';

/** Ground moves this many times a second; loose rock falls at most one cell per tick. */
export const TICK = 1 / 30;

/** The living planet: everything that changes the grid goes through here. */
export class Ground {
  readonly slide: Slide;
  /** Rock cells that lost their hold during the last tick, by falling off or by being cut from the planet. */
  collapsed = 0;
  private readonly removed: number[] = [];

  constructor(readonly planet: Planet) {
    this.slide = new Slide(planet);
  }

  drill(centre: Vector3, seconds: number): Haul {
    return drill(this.planet, this.slide, centre, seconds, this.removed);
  }

  pour(centre: Vector3, rock: Rock, volume: number): number {
    return pour(this.planet, this.slide, centre, rock, volume);
  }

  tick(): void {
    this.slide.tick();
    const dropped = dropIslands(this.planet, this.slide, [...this.removed, ...this.slide.broken]);
    this.collapsed = this.slide.broken.length + dropped;
    this.removed.length = 0;
  }
}
