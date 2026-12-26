import { Vector3 } from 'three';
import { Rock, ROCKS } from '@/config/rocks';
import { Daylight, type Light } from './daylight';
import type { Haul } from './drill';
import type { Cells } from './field';
import { Formula } from './formula';
import { type Cell, indexAt, keyAt } from './grid';
import { Ground, TICK } from './ground';
import { Planet } from './planet';
import { type Piece, Rings } from './rings';
import { type Growth, Scatter } from './scatter';

/** Untouched ground farther than this from the robot is forgotten, m. */
const MEMORY = 190;
/** Ticks between two rounds of forgetting. */
const FORGET_EVERY = 40;
/** Light follows the digging with this delay, ticks. */
const RELIGHT_EVERY = 4;
/** Rock poured per second, m³. */
const POUR = 14;

/** What the robot does during one tick. */
export interface Orders {
  robot: Vector3;
  /** Where the drill bites. */
  drill: Vector3 | null;
  /** Where rock comes out of the hopper. */
  pour: Vector3 | null;
}

/** A piece of the picture; the finest ones also bring their ground and what grows on it. */
export interface Shown extends Piece {
  cells: Cells | null;
  growths: Growth[];
}

/** Rock that slid during the last tick. */
export interface Slip {
  at: Cell;
  rock: Rock;
}

/** Everything that changed since the last tick. */
export interface News {
  shown: Shown[];
  hidden: number[];
  light: Light | null;
  hopper: [rock: Rock, volume: number][];
  /** Rock taken and put during the tick, m³. */
  drilled: number;
  poured: number;
  /** How much rock slides now, and how much of the planet broke off, m³. */
  sliding: number;
  collapsed: number;
  slips: Slip[];
  /** With this news the picture is whole, down to the horizon. */
  isWhole: boolean;
}

/** The whole planet without a picture: the ground, its light and what the view has to draw. */
export class World {
  readonly formula: Formula;
  readonly planet: Planet;
  readonly ground: Ground;
  readonly rings: Rings;
  private readonly daylight: Daylight;
  private readonly scatter: Scatter;
  private ticks = 0;
  private isWhole = false;

  constructor(
    seed: number,
    radius: number,
    saved = new Map<number, Uint8Array>(),
    readonly hopper: Haul = new Map(),
  ) {
    this.formula = new Formula(seed, radius);
    this.planet = new Planet(this.formula, saved);
    this.ground = new Ground(this.planet);
    this.rings = new Rings(this.planet, this.formula);
    this.daylight = new Daylight(this.planet, this.formula);
    this.scatter = new Scatter(this.planet, this.formula);
  }

  /** Adds light and detail around the robot for about this long, ms. Returns false when there is nothing left to do. */
  improve(robot: Vector3, time: number): boolean {
    const end = performance.now() + time;
    this.isWhole = false;
    while (performance.now() < end && !this.isWhole) this.isWhole = !this.daylight.prepare(robot) && !this.rings.improve(robot);
    return !this.isWhole;
  }

  tick({ robot, drill, pour }: Orders): News {
    const { planet, ground, rings, daylight } = this;
    const drilled = drill ? this.dig(drill) : 0;
    const poured = pour ? this.unload(pour) : 0;
    ground.tick(robot);
    for (const key of planet.dirty) {
      rings.refresh(key);
      daylight.forget(key);
    }
    planet.dirty.clear();

    const { shown, hidden } = rings.takeRedraw();
    const light = daylight.canMove || this.ticks % RELIGHT_EVERY === 0 ? daylight.refresh() : null;
    if (++this.ticks % FORGET_EVERY === 0) {
      planet.evict(robot, MEMORY);
      this.scatter.evict(robot, MEMORY);
    }
    const slips = ground.slide.traces.map((at): Slip => ({ at, rock: planet.chunk(keyAt(...at)).block.grain[indexAt(...at)] as Rock }));
    return {
      shown: [...shown.values()].map((piece) => this.furnish(piece)),
      hidden: [...hidden],
      light,
      hopper: [...this.hopper],
      drilled,
      poured,
      sliding: ground.slide.moved,
      collapsed: ground.collapsed,
      slips,
      isWhole: this.isWhole,
    };
  }

  private furnish(piece: Piece): Shown {
    if (piece.level > 0) return { ...piece, cells: null, growths: [] };
    const key = chunkOf(piece);
    const { fill, kind } = this.planet.chunk(key).block;
    return { ...piece, cells: { fill: fill.slice(), kind: kind.slice() }, growths: piece.surface ? this.scatter.in(key) : [] };
  }

  /** Crystals are kept as they are, everything else falls into the hopper loose. */
  private dig(at: Vector3): number {
    let volume = 0;
    for (const [rock, amount] of this.ground.drill(at, TICK)) {
      const load = rock === Rock.Crystal ? rock : ROCKS[rock].crumbles;
      this.hopper.set(load, (this.hopper.get(load) ?? 0) + amount);
      volume += amount;
    }
    return volume;
  }

  private unload(at: Vector3): number {
    const rock = nextLoad(this.hopper);
    if (rock === null) return 0;
    const stock = this.hopper.get(rock)!;
    const poured = this.ground.pour(at, rock, Math.min(stock, POUR * TICK));
    this.hopper.set(rock, stock - poured);
    return poured;
  }
}

/** The biggest load goes out first. Crystals stay on board. */
export function nextLoad(hopper: Haul): Rock | null {
  const loads = [...hopper].filter(([rock, volume]) => rock !== Rock.Crystal && volume > 0.01);
  return loads.length > 0 ? loads.reduce((most, load) => (load[1] > most[1] ? load : most))[0] : null;
}

/** The chunk a piece of the finest level stands for. */
export const chunkOf = ({ corner }: { corner: Vector3 }): number => keyAt(corner.x, corner.y, corner.z);
