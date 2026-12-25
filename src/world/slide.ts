import { ROCK_IDS, ROCKS, Rock } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { AROUND } from './neighbors';
import { cellX, cellY, cellZ, FULL, type Planet, SIZE, toWorld } from './planet';
import { seeded } from './random';

/** Smaller amounts stay put, otherwise a slope would creep forever. */
const LEAST = 3;
/** Chance per tick that a piece of an overloaded face breaks off: faces crumble instead of vanishing. */
const CRUMBLE = 0.16;

/**
 * Loose rock flows until no slope is steeper than its rock holds; solid rock that no longer holds becomes loose.
 * Only disturbed cells are looked at, so resting ground costs nothing.
 */
export class Slide {
  /** Loose cells that changed place during the last tick: how loud and dusty the slide is. */
  moved = 0;
  /** A few of the cells where rock landed during the last tick, for dust and sound. */
  readonly traces: number[] = [];
  /** Solid cells that broke off during the last tick. */
  readonly broken: number[] = [];
  private awake: number[] = [];
  private readonly listed = new Uint8Array(SIZE ** 3);
  private readonly random = seeded(1);
  private readonly slope = new Float32Array(ROCK_IDS.length);
  private readonly keeps = new Float32Array(ROCK_IDS.length);

  constructor(private readonly planet: Planet) {}

  get restless(): number {
    return this.awake.length;
  }

  wake(i: number): void {
    if (this.listed[i] || this.planet.fill[i] === 0) return;
    this.listed[i] = 1;
    this.awake.push(i);
  }

  wakeAround(i: number): void {
    this.wake(i);
    for (const { offset } of AROUND) this.wake(i + offset);
  }

  tick(): void {
    this.readLimits();
    this.moved = 0;
    this.broken.length = 0;
    this.traces.length = 0;
    const cells = this.awake;
    this.awake = [];
    for (const i of cells) this.listed[i] = 0;
    for (const i of cells) {
      const x = cellX(i);
      const y = cellY(i);
      const z = cellZ(i);
      if (!this.planet.isInside(x, y, z)) continue;
      const ux = toWorld(x);
      const uy = toWorld(y);
      const uz = toWorld(z);
      const r = Math.sqrt(ux * ux + uy * uy + uz * uz) || 1;
      if (this.planet.solid[i] > 0) this.crumble(i, ux / r, uy / r, uz / r);
      if (this.planet.loose[i] > 0) this.flow(i, ux / r, uy / r, uz / r);
    }
  }

  private readLimits(): void {
    for (const id of ROCK_IDS) {
      const holds = id === Rock.Sand ? tuning.sandHolds : id === Rock.Soil || id === Rock.Turf ? tuning.soilHolds : ROCKS[id].holds;
      this.slope[id] = Math.tan((Math.min(holds, 80) * Math.PI) / 180);
      this.keeps[id] = holds >= 180 ? -2 : Math.cos((holds * Math.PI) / 180);
    }
  }

  /** Compares the face of a solid cell with the angle its rock holds. */
  private crumble(i: number, ux: number, uy: number, uz: number): void {
    const { solid, loose, fill, rock } = this.planet;
    const keeps = this.keeps[rock[i]];
    if (keeps < -1) return;
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let air = 0;
    let below = 0;
    let weight = 0;
    for (const n of AROUND) {
      const empty = (FULL - fill[i + n.offset]) / n.length;
      air += empty;
      nx += n.x * empty;
      ny += n.y * empty;
      nz += n.z * empty;
      const down = -(n.x * ux + n.y * uy + n.z * uz) / n.length;
      if (down > 0.7) {
        below += fill[i + n.offset] * down;
        weight += down;
      }
    }
    if (air < FULL) return;
    const facing = (nx * ux + ny * uy + nz * uz) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
    const hangs = below < weight * FULL * 0.3;
    if (facing >= keeps && !hangs) return;
    if (this.random() > CRUMBLE) {
      this.wake(i);
      return;
    }
    const amount = solid[i];
    const crumbs = ROCKS[rock[i] as Rock].crumbles;
    if (amount >= loose[i]) this.planet.grain[i] = crumbs;
    this.planet.set(i, 0, loose[i] + amount);
    this.broken.push(i);
    this.wakeAround(i);
  }

  /**
   * Moves a share of the loose rock to the neighbour with the steepest excess over the slope it holds.
   * The surface height of a cell is its own height plus its fill, which makes slopes smooth, not stepped.
   */
  private flow(i: number, ux: number, uy: number, uz: number): void {
    const { fill, loose, grain } = this.planet;
    const slope = this.slope[grain[i]];
    const level = fill[i] / FULL;
    let best = 0;
    let target = -1;
    let share = 0;
    for (const n of AROUND) {
      const room = FULL - fill[i + n.offset];
      if (room < LEAST) continue;
      const drop = -(n.x * ux + n.y * uy + n.z * uz);
      if (drop < -0.5) continue;
      const across = Math.sqrt(Math.max(0, n.length * n.length - drop * drop));
      const excess = drop + level - fill[i + n.offset] / FULL - slope * across;
      if (excess <= 0) continue;
      const falls = drop > 0.8 * n.length;
      // The random part spreads a stream over the grid directions around the true "down".
      const score = (excess / n.length) * (0.7 + 0.6 * this.random()) + (falls ? 1 : 0);
      if (score <= best) continue;
      const amount = Math.min(loose[i], room, falls ? FULL : Math.round(excess * 0.5 * FULL));
      if (amount < Math.min(LEAST, loose[i])) continue;
      best = score;
      target = i + n.offset;
      share = amount;
    }
    if (target < 0) return;
    this.planet.addLoose(target, share, grain[i]);
    this.planet.set(i, this.planet.solid[i], loose[i] - share);
    this.moved += share / FULL;
    if (this.traces.length < 6 && this.random() < 0.03) this.traces.push(target);
    this.wakeAround(i);
    this.wakeAround(target);
  }
}
