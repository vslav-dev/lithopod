import type { Vector3 } from 'three';
import type { Rock } from '@/config/rocks';
import { drill, type Haul, pour } from './drill';
import type { Cell } from './grid';
import { dropIslands } from './islands';
import type { Planet } from './planet';
import { Slide } from './slide';

/** Ground moves this many times a second; loose rock falls about one metre per tick. */
export const TICK = 1 / 20;

/** The living planet: everything that changes the grid goes through here. */
export class Ground {
  readonly slide: Slide;
  /** Rock that was cut off from the planet during the last tick, m³. */
  collapsed = 0;
  private readonly removed: Cell[] = [];

  constructor(readonly planet: Planet) {
    this.slide = new Slide(planet);
  }

  drill(centre: Vector3, seconds: number): Haul {
    return drill(this.planet, this.slide, centre, seconds, this.removed);
  }

  pour(centre: Vector3, rock: Rock, volume: number): number {
    return pour(this.planet, this.slide, centre, rock, volume);
  }

  /** `near` is where the robot is: rock far away waits for it. */
  tick(near: Vector3): void {
    this.collapsed = dropIslands(this.planet, this.slide, this.removed);
    this.removed.length = 0;
    this.slide.tick(near);
  }
}
