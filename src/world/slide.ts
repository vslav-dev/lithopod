import type { Vector3 } from 'three';
import { ROCK_IDS, ROCKS } from '@/config/rocks';
import { AROUND, type Cell, CHUNK, FULL, heightOf, indexAt, keyAt } from './grid';
import type { Chunk, Planet } from './planet';
import { seeded } from './random';

/**
 * Rock moves in portions of at least this many units out of 255. Crumbs would creep for minutes after a slide,
 * and every one of them costs a new surface.
 */
const PORTION = 16;
/** Cells looked at in one tick; the rest wait for the next one, so a big slide is slower but never stops the game. */
const BUDGET = 5000;
/** Rock farther than this from the robot stands still until the robot comes back, m. */
const LIVELY = 90;

/**
 * Loose rock flows until no slope is steeper than its rock holds. Only disturbed cells are looked at,
 * so resting ground costs nothing. Solid rock never moves by itself.
 */
export class Slide {
  /** Rock that changed place during the last tick, m³: how loud and dusty the slide is. */
  moved = 0;
  /** A few of the cells where rock landed during the last tick, for dust and sound. */
  readonly traces: Cell[] = [];
  private readonly random = seeded(1);
  /** Rise over run every rock rests at. A portion that is too small to move leaves the slope this much steeper. */
  private readonly slopes = Float64Array.from(ROCK_IDS, (id) => Math.tan(((ROCKS[id].slope ?? 80) * Math.PI) / 180) - (2 * PORTION) / FULL);

  constructor(private readonly planet: Planet) {}

  /** Cells that may still have to move. */
  get restless(): number {
    let sum = 0;
    for (const { awake } of this.planet.restless) sum += awake.length;
    return sum;
  }

  wake(x: number, y: number, z: number): void {
    const chunk = this.planet.chunk(keyAt(x, y, z));
    const i = indexAt(x, y, z);
    if (chunk.block.loose[i] === 0 || chunk.listed[i]) return;
    chunk.listed[i] = 1;
    chunk.awake.push(i);
    this.planet.restless.add(chunk);
  }

  wakeAround(x: number, y: number, z: number): void {
    this.wake(x, y, z);
    for (const n of AROUND) this.wake(x + n.x, y + n.y, z + n.z);
  }

  tick(near: Vector3): void {
    const { restless } = this.planet;
    this.moved = 0;
    this.traces.length = 0;
    let budget = BUDGET;
    for (const chunk of [...restless]) {
      if (budget <= 0) break;
      if (Math.hypot(chunk.x + CHUNK / 2 - near.x, chunk.y + CHUNK / 2 - near.y, chunk.z + CHUNK / 2 - near.z) > LIVELY) continue;
      // Out and in again: chunks that had to wait come first next time.
      restless.delete(chunk);
      const cells = chunk.awake;
      chunk.awake = [];
      for (const i of cells) chunk.listed[i] = 0;
      for (const i of cells) this.flow(chunk, i);
      budget -= cells.length;
    }
  }

  /**
   * Moves a share of the loose rock to the neighbour with the steepest excess over the slope it holds.
   * The surface height of a cell is its own height plus its fill, which makes slopes smooth, not stepped.
   * A portion never raises the common centre of mass, so rock cannot go in circles and always comes to rest.
   */
  private flow({ x: x0, y: y0, z: z0, block }: Chunk, i: number): void {
    const { planet } = this;
    const loose = block.loose[i];
    if (loose === 0) return;
    const [x, y, z] = [x0 + (i & 15), y0 + ((i >> 4) & 15), z0 + (i >> 8)];
    const grain = block.grain[i];
    const slope = this.slopes[grain];
    const level = block.fill[i];
    const height = heightOf(x, y, z);
    let best = 0;
    let target: Cell | null = null;
    let share = 0;
    for (const n of AROUND) {
      const [tx, ty, tz] = [x + n.x, y + n.y, z + n.z];
      const fill = planet.fillAt(tx, ty, tz);
      const room = FULL - fill;
      if (room === 0) continue;
      const drop = height - heightOf(tx, ty, tz);
      if (drop < -0.5) continue;
      const across = Math.sqrt(Math.max(0, n.length * n.length - drop * drop));
      const lower = drop + (level - fill) / FULL;
      const excess = lower - slope * across;
      if (excess <= 0) continue;
      const falls = drop > 0.8 * n.length;
      const amount = Math.min(loose, room, Math.floor((falls ? lower - 0.01 : excess * 0.5) * FULL));
      if (amount < Math.min(PORTION, loose)) continue;
      // The random part spreads a stream over the grid directions around the true "down".
      const score = (excess / n.length) * (0.7 + 0.6 * this.random()) + (falls ? 1 : 0);
      if (score <= best) continue;
      best = score;
      target = [tx, ty, tz];
      share = amount;
    }
    if (!target) return;
    planet.addLoose(...target, share, grain);
    planet.addLoose(x, y, z, -share, grain);
    this.moved += share / FULL;
    if (this.traces.length < 6 && this.random() < 0.03) this.traces.push(target);
    this.wakeAround(x, y, z);
    this.wakeAround(...target);
  }
}
