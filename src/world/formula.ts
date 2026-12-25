import { MathUtils, Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import { Block, uniform } from './block';
import { type Ball, Caves, distanceTo, type Region, REGION, type Terrain } from './caves';
import { CHUNK, FULL } from './grid';
import { fractal, type Noise } from './noise';
import { seeded } from './random';

const { clamp, smoothstep } = MathUtils;

/** Grows by one whenever the same number gives another planet: saves of older formulas do not fit any more. */
export const FORMULA = 1;
/** Depth of the turf, m. */
const TURF = 1.6;
/** Coarser cells than this, m, hide the caves. */
const CAVES_UP_TO = 2;

/** Shape of the ground in one direction from the centre. */
export interface Column {
  /** Where rock begins, m from the centre. */
  rock: number;
  /** Where the ground ends, m from the centre. */
  top: number;
  /** 0 is soil, 1 is sand. */
  desert: number;
  /** 1 in the mountains. */
  mountain: number;
}

/** Height of the untouched ground above a place, m from the centre; `r` is the place's own distance from it. */
export type Heights = (x: number, y: number, z: number, r: number) => number;

/** The untouched planet: computes any piece of it from the seed alone. */
export class Formula implements Terrain {
  /** All ground ends between these heights. */
  readonly low: number;
  readonly high: number;
  readonly bottom: number;
  readonly caves: Caves;
  /** Unit direction from the centre to the starting place. */
  readonly start: Vector3;
  /** Where the nearest cave opens. */
  readonly entrance: Vector3 | null;

  private readonly tall: number;
  private readonly broad: number;
  private readonly regions: Noise;
  private readonly dryness: Noise;
  private readonly hills: Noise;
  private readonly ridges: Noise;
  private readonly dunes: Noise;
  private readonly rough: Noise;
  private readonly soft: Noise;
  private readonly shared = new Map<string, Block>();

  constructor(
    readonly seed: number,
    readonly radius: number,
  ) {
    [this.regions, this.dryness, this.hills, this.ridges, this.dunes, this.rough, this.soft] =
      [3, 3, 4, 4, 2, 2, 2].map((octaves, i) => fractal(seed + 1 + i, octaves));
    this.tall = Math.min(90, radius * 0.12);
    this.broad = Math.min(520, radius * 0.6);
    this.low = radius - 26;
    this.high = radius + 14 + this.tall * 1.2;
    this.bottom = Math.max(13, radius * 0.02);
    this.caves = new Caves(seed, this);
    ({ start: this.start, entrance: this.entrance } = this.findStart());
  }

  column(x: number, y: number, z: number): Column {
    const { radius } = this;
    const [mx, my, mz] = [x * radius, y * radius, z * radius];
    const at = (noise: Noise, wave: number): number => noise(mx / wave, my / wave, mz / wave);
    const mountain = smoothstep(at(this.regions, this.broad), 0.08, 0.34);
    const dry = at(this.dryness, this.broad * 0.9);
    const desert = smoothstep(dry, 0.02, 0.1) * (1 - smoothstep(mountain, 0, 0.12));
    const hill = at(this.hills, 95) * 6;
    const ridge = mountain > 0 ? clamp(1 - Math.abs(at(this.ridges, 230)) * 2, 0, 1) : 0;
    const height = mountain * (8 + this.tall * (0.12 + ridge * ridge));
    const rock = radius - 8 - 2.5 * dry - 2 * desert + hill * 0.8 + height;
    const wave = desert > 0 ? 1 - Math.abs(at(this.dunes, 38)) * 2 : 0;
    const top = radius + hill + desert * wave * 1.8 + height * 0.75;
    return { rock, top: Math.max(rock, top), desert, mountain };
  }

  topAt({ x, y, z }: Vector3): number {
    return this.column(x, y, z).top;
  }

  isDesert({ x, y, z }: Vector3): boolean {
    return this.column(x, y, z).desert > 0;
  }

  /** The chunk with the given number along every axis. */
  chunk(cx: number, cy: number, cz: number): Block {
    return this.block(cx * CHUNK, cy * CHUNK, cz * CHUNK, CHUNK, 1);
  }

  /** The same object stands for all blocks of plain rock and of plain air. */
  plain(rock: Rock, side = CHUNK): Block {
    const key = `${rock},${side}`;
    if (!this.shared.has(key)) this.shared.set(key, uniform(rock, side ** 3));
    return this.shared.get(key)!;
  }

  /** A cube of `side` cells, `size` metres each, whose lowest corner is at the given place. */
  block(x0: number, y0: number, z0: number, side: number, size: number): Block {
    const half = (side * size) / 2;
    const centre = new Vector3(x0 + half, y0 + half, z0 + half);
    const reach = half * Math.sqrt(3);
    const height = centre.length();
    if (height - reach > this.high) return this.plain(Rock.None, side);
    if (height + reach < this.bottom) return this.plain(Rock.Core, side);
    const isCrust = height + reach >= this.low;
    // From afar only the mouths of the caves can be seen.
    const regions = size === 1 || (isCrust && size <= CAVES_UP_TO) ? this.caves.near(centre, reach) : [];
    if (isCrust) return this.crust(x0, y0, z0, side, size, centre, regions);
    if (height - reach < this.bottom) {
      const block = new Block(side ** 3);
      this.each(x0, y0, z0, side, size, (i, x, y, z) => block.put(i, FULL, Math.hypot(x, y, z) < this.bottom ? Rock.Core : Rock.Stone, 0, 0));
      return this.hide(block, x0, y0, z0, side, size, centre, regions);
    }
    return this.hide(this.plain(Rock.Stone, side), x0, y0, z0, side, size, centre, regions);
  }

  /** Heights for the places inside a block. */
  heights(x0: number, y0: number, z0: number, side: number, size: number): Heights {
    const half = (side * size) / 2;
    const { at } = this.columns(x0, y0, z0, side, size, new Vector3(x0 + half, y0 + half, z0 + half));
    return (x, y, z, r) => at(x, y, z, r).top;
  }

  /** 1 for every cell of a block that lies above the ground, 0 for those in the rock and in the caves. */
  sky(x0: number, y0: number, z0: number, side: number, size: number): Uint8Array {
    const cells = new Uint8Array(side ** 3);
    const half = (side * size) / 2;
    const centre = new Vector3(x0 + half, y0 + half, z0 + half);
    const [height, reach] = [centre.length(), half * Math.sqrt(3)];
    if (height - reach > this.high) return cells.fill(1);
    if (height + reach < this.low) return cells;
    const { at, highest, lowest } = this.columns(x0, y0, z0, side, size, centre);
    if (height - reach > highest + size) return cells.fill(1);
    if (height + reach < lowest) return cells;
    this.each(x0, y0, z0, side, size, (i, x, y, z) => {
      const r = Math.sqrt(x * x + y * y + z * z);
      if (r > at(x, y, z, r).top + size / 2) cells[i] = 1;
    });
    return cells;
  }

  private each(x0: number, y0: number, z0: number, side: number, size: number, visit: (i: number, x: number, y: number, z: number) => void): void {
    let i = 0;
    for (let k = 0; k < side; k++) {
      for (let j = 0; j < side; j++) {
        for (let h = 0; h < side; h++) visit(i++, x0 + (h + 0.5) * size, y0 + (j + 0.5) * size, z0 + (k + 0.5) * size);
      }
    }
  }

  /** A block that the surface may cross. */
  private crust(x0: number, y0: number, z0: number, side: number, size: number, centre: Vector3, regions: Region[]): Block {
    const { at, highest, lowest } = this.columns(x0, y0, z0, side, size, centre);
    const [height, reach] = [centre.length(), (side * size * Math.sqrt(3)) / 2];
    if (height - reach > highest + size + 1) return this.plain(Rock.None, side);
    if (height + reach < lowest - size - 3) return this.hide(this.plain(Rock.Stone, side), x0, y0, z0, side, size, centre, regions);

    const block = new Block(side ** 3);
    const isFine = size <= CAVES_UP_TO;
    this.each(x0, y0, z0, side, size, (i, x, y, z) => {
      const r = Math.sqrt(x * x + y * y + z * z);
      if (r > highest + size + 1) return;
      if (r < lowest - size - 3) {
        block.put(i, FULL, Rock.Stone, 0, 0);
        return;
      }
      const column = at(x, y, z, r);
      let { rock, top } = column;
      if (r > top + size + 1) return;
      if (isFine && rock > top - 0.3 && r > rock - 4) top = rock += this.rough(x * 0.16, y * 0.16, z * 0.16) * 0.9;
      const total = Math.round(clamp(0.5 + (top - r) / size, 0, 1) * FULL);
      const stone = Math.min(total, Math.round(clamp(0.5 + (rock - r) / size, 0, 1) * FULL));
      if (column.desert > 0.5) {
        block.put(i, stone, Rock.Stone, total - stone, Rock.Sand);
      } else if (stone >= total - stone) {
        block.put(i, total, Rock.Stone, 0, 0);
      } else if (isFine && top - r > 2.5 && this.soft(x * 0.17, y * 0.17, z * 0.17) > 0.52) {
        // Lenses of loose earth: open one from below and a piece of the ceiling falls, the rest holds.
        block.put(i, 0, 0, total, Rock.Dirt);
      } else {
        block.put(i, total, top - r < TURF * size ? Rock.Turf : Rock.Soil, 0, 0);
      }
    });
    return this.hide(block, x0, y0, z0, side, size, centre, regions);
  }

  /**
   * The columns a block needs. All cells in one direction share a column, so a flat net of them is enough: it is laid
   * over the directions as seen on the nearest face of a cube around the planet, two cells apart.
   * Blocks that reach around the centre are so coarse and few that every cell asks for its own column.
   */
  private columns(
    x0: number, y0: number, z0: number, side: number, size: number, centre: Vector3,
  ): { at: (x: number, y: number, z: number, r: number) => Column; highest: number; lowest: number } {
    const half = (side * size) / 2;
    const middle = centre.toArray();
    const c = [0, 1, 2].reduce((best, axis) => (Math.abs(middle[axis]) > Math.abs(middle[best]) ? axis : best));
    const [a, b] = [(c + 1) % 3, (c + 2) % 3];
    const [near, far] = [Math.abs(middle[c]) - half, Math.abs(middle[c]) + half];
    if (near < half) {
      return { at: (x, y, z, r) => this.column(x / r, y / r, z / r), highest: this.high, lowest: this.low };
    }
    const low = [x0, y0, z0];
    const sign = Math.sign(middle[c]);
    const knots = Math.ceil(side / 2) + 1;
    // The widest view of the block's sides from the centre.
    const [from, step] = [a, b].reduce<[number[], number[]]>(([starts, steps], axis) => {
      const [first, last] = [low[axis], low[axis] + side * size];
      const start = first / (first < 0 ? near : far);
      starts.push(start);
      steps.push((last / (last > 0 ? near : far) - start) / (knots - 1));
      return [starts, steps];
    }, [[], []]);
    const net: Column[] = [];
    let highest = 0;
    let lowest = Infinity;
    const direction = [0, 0, 0];
    for (let j = 0; j < knots; j++) {
      for (let i = 0; i < knots; i++) {
        const [u, v] = [from[0] + i * step[0], from[1] + j * step[1]];
        const length = Math.sqrt(u * u + v * v + 1);
        direction[a] = u / length;
        direction[b] = v / length;
        direction[c] = sign / length;
        const column = this.column(direction[0], direction[1], direction[2]);
        net.push(column);
        highest = Math.max(highest, column.top);
        lowest = Math.min(lowest, column.rock);
      }
    }
    const result: Column = { rock: 0, top: 0, desert: 0, mountain: 0 };
    const place = [0, 0, 0];
    const at = (x: number, y: number, z: number): Column => {
      place[0] = x;
      place[1] = y;
      place[2] = z;
      const deep = Math.abs(place[c]);
      const u = (place[a] / deep - from[0]) / step[0];
      const v = (place[b] / deep - from[1]) / step[1];
      const i = Math.min(knots - 2, Math.floor(u));
      const j = Math.min(knots - 2, Math.floor(v));
      const [p, q, s, t] = [net[i + j * knots], net[i + 1 + j * knots], net[i + (j + 1) * knots], net[i + 1 + (j + 1) * knots]];
      const [f, g] = [u - i, v - j];
      const [wp, wq, ws, wt] = [(1 - f) * (1 - g), f * (1 - g), (1 - f) * g, f * g];
      result.rock = p.rock * wp + q.rock * wq + s.rock * ws + t.rock * wt;
      result.top = p.top * wp + q.top * wq + s.top * ws + t.top * wt;
      result.desert = p.desert * wp + q.desert * wq + s.desert * ws + t.desert * wt;
      return result;
    };
    return { at, highest, lowest };
  }

  /** Cuts caves into a block and puts crystals and sand into its rock. */
  private hide(plain: Block, x0: number, y0: number, z0: number, side: number, size: number, centre: Vector3, regions: Region[]): Block {
    const reach = (side * size * Math.sqrt(3)) / 2 + 3;
    const touches = ({ at, radius }: Ball): boolean => at.distanceTo(centre) < reach + radius;
    const hollows = regions.flatMap((region) => region.hollows.filter((hollow) => distanceTo(hollow, centre.x, centre.y, centre.z) < reach + hollow.radius));
    const crystals = regions.flatMap((region) => region.crystals.filter(touches));
    const pockets = regions.flatMap((region) => region.pockets.filter(touches));
    if (hollows.length + crystals.length + pockets.length === 0) return plain;

    const block = plain.copy();
    const { solid, rock, loose, grain } = block;
    // How far every cell is from the nearest hollow; only cells near one are looked at.
    const edges = new Float32Array(side ** 3).fill(Infinity);
    const near = (low: Vector3, high: Vector3, visit: (i: number, x: number, y: number, z: number) => void): void => {
      const first = [low.x - x0, low.y - y0, low.z - z0].map((c) => Math.max(0, Math.floor(c / size)));
      const last = [high.x - x0, high.y - y0, high.z - z0].map((c) => Math.min(side - 1, Math.floor(c / size)));
      for (let k = first[2]; k <= last[2]; k++) {
        for (let j = first[1]; j <= last[1]; j++) {
          for (let h = first[0]; h <= last[0]; h++) visit(h + side * (j + side * k), x0 + (h + 0.5) * size, y0 + (j + 0.5) * size, z0 + (k + 0.5) * size);
        }
      }
    };
    for (const hollow of hollows) {
      const { from, to, radius } = hollow;
      near(from.clone().min(to).subScalar(radius + 4), from.clone().max(to).addScalar(radius + 4), (i, x, y, z) => {
        edges[i] = Math.min(edges[i], distanceTo(hollow, x, y, z) - radius);
      });
    }
    this.each(x0, y0, z0, side, size, (i, x, y, z) => {
      const edge = edges[i];
      if (edge >= 4) return;
      // Loose earth would hang over an open cave.
      if (grain[i] === Rock.Dirt) block.put(i, loose[i], Rock.Soil, 0, 0);
      if (solid[i] === 0 || edge >= 3) return;
      const left = Math.min(solid[i], Math.round(clamp(0.5 + (edge + this.rough(x * 0.19, y * 0.19, z * 0.19) * 1.3) / size, 0, 1) * FULL));
      if (left < solid[i]) block.put(i, left, rock[i], loose[i], grain[i]);
    });
    const fillBall = ({ at, radius }: Ball, put: (i: number) => void): void =>
      near(at.clone().subScalar(radius), at.clone().addScalar(radius), (i, x, y, z) => {
        if (rock[i] === Rock.Stone && (x - at.x) ** 2 + (y - at.y) ** 2 + (z - at.z) ** 2 < radius ** 2) put(i);
      });
    for (const crystal of crystals) fillBall(crystal, (i) => block.put(i, solid[i], Rock.Crystal, loose[i], grain[i]));
    // Sand stays closed in: where a cave comes near, the pocket is left out.
    for (const pocket of pockets) {
      fillBall(pocket, (i) => {
        if (solid[i] === FULL && edges[i] >= 4) block.put(i, 0, 0, FULL, Rock.Sand);
      });
    }
    return block;
  }

  /** A plain with a desert, a mountain and a cave within a short walk. */
  private findStart(): { start: Vector3; entrance: Vector3 | null } {
    const random = seeded(this.seed + 77);
    const pole = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
    const east = new Vector3(pole.y, pole.z, -pole.x).cross(pole).normalize();
    const north = pole.clone().cross(east);
    const reach = Math.min(1500, this.radius * 1.2);
    const count = 2600;
    const spots = Array.from({ length: count }, (_, i) => {
      const away = (reach * Math.sqrt((i + 0.5) / count)) / this.radius;
      const turn = i * Math.PI * (3 - Math.sqrt(5));
      const at = pole.clone().multiplyScalar(Math.cos(away));
      at.addScaledVector(east, Math.sin(away) * Math.cos(turn)).addScaledVector(north, Math.sin(away) * Math.sin(turn));
      return { at, ...this.column(at.x, at.y, at.z) };
    });
    const nearest = (from: Vector3, places: typeof spots): number =>
      Math.sqrt(places.reduce((best, { at }) => Math.min(best, from.distanceToSquared(at)), 4)) * this.radius;
    const deserts = spots.filter(({ desert }) => desert > 0.9);
    const mountains = spots.filter(({ mountain }) => mountain > 0.95);
    const plains = spots
      .filter(({ desert, mountain }) => desert === 0 && mountain === 0)
      .map(({ at }) => ({ at, cost: nearest(at, deserts) + nearest(at, mountains) }))
      .sort((a, b) => a.cost - b.cost)
      .slice(0, 40);
    let best = { start: plains[0]?.at ?? pole, entrance: null as Vector3 | null, cost: Infinity };
    for (const { at, cost } of plains) {
      const ground = at.clone().multiplyScalar(this.topAt(at));
      for (const { mouth } of this.caves.near(ground, REGION)) {
        if (!mouth) continue;
        const way = mouth.distanceTo(ground);
        // Not right on the hole.
        const total = cost + 2 * way + (way < 15 ? 500 : 0);
        if (total < best.cost) best = { start: at, entrance: mouth, cost: total };
      }
    }
    return best;
  }
}
