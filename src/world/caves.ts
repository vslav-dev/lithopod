import { Vector3 } from 'three';
import { type Cut, type Hall, pickHall } from './halls';
import { type Random, seeded } from './random';
import { ball, type Rod, rod } from './shapes';

/** Caves are laid out by regions: every cube of this size knows its own hall, and passages lead to the next cubes. */
export const REGION = 56;
/** Nothing a region makes reaches farther from its centre than this. The worst is a steep passage with a tall crack: about 100 m. */
export const REACH = REGION * 2;
/** Rock is changed up to this far from a hollow, m. */
export const SKIN = 4;
/** Halls end this deep below the ground. */
const ROOF = 10;
/** The ground over a hall is looked at this far to all sides, m: on a slope it is lower there. */
const ASIDE = 18;

/** Everything one region hides in the rock. */
export interface Region extends Cut {
  hall: Hall | null;
  /** Closed pockets of sand in the rock. */
  pockets: Rod[];
  /** Where a passage comes out to the surface. */
  mouth: Vector3 | null;
  /** Nothing of this changes rock farther from the middle of the region, m. */
  reach: number;
}

/** What the caves need to know about the ground above them. */
export interface Terrain {
  topAt(direction: Vector3): number;
  /** Radius below which caves may not go: the core. */
  readonly bottom: number;
  /** True where loose sand would pour into an open passage. */
  isDesert(direction: Vector3): boolean;
}

/** One number from a seed and a place. */
export const hash = (seed: number, i: number, j: number, k: number): number => {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(j, 0x165667b1);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) ^ Math.imul(k, 0x61c88647);
  return Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
};

/** Radius of a passage where it leaves a hall and between its sections, m. */
const NECK = 2.4;
/** Two sections may also meet without a neck. */
const JOINT = 4;

/** What a passage opens into between two necks. */
interface Style {
  /** Radius on the way through the section, `share` goes from 0 to 1. */
  radius: (random: Random, share: number) => number;
  /** The same hole again, moved to the side and up, m: makes the section wide or tall. */
  copies: [aside: number, up: number][];
}

const CRAWLWAY: Style = { radius: (random) => 2.4 + 0.8 * random(), copies: [] };
const STYLES: Style[] = [
  CRAWLWAY,
  // A chamber.
  { radius: (random) => 5.5 + 2.5 * random(), copies: [] },
  // A funnel.
  { radius: (_, share) => 2.5 + 6 * share, copies: [] },
  // A tall crack.
  { radius: (random) => 2.4 + 0.6 * random(), copies: [[0, 3.6], [0, 7.2], [0, 10.8]] },
  // A low slot.
  { radius: (random) => 2.3 + 0.4 * random(), copies: [[-7, 0], [-3.5, 0], [3.5, 0], [7, 0]] },
];

const place = (random: Random): Vector3 => new Vector3(random() - 0.5, random() - 0.5, random() - 0.5);
const middleOf = (i: number, j: number, k: number): Vector3 => new Vector3(i + 0.5, j + 0.5, k + 0.5).multiplyScalar(REGION);

/** Everything hidden in the rock. Any region can be computed alone, in any order, always with the same result. */
export class Caves {
  private readonly halls = new Map<string, Hall | null>();
  private readonly regions = new Map<string, Region>();

  constructor(
    private readonly seed: number,
    private readonly terrain: Terrain,
  ) {}

  /** Regions that reach into a ball. */
  near(centre: Vector3, radius: number): Region[] {
    const reach = radius + REACH - REGION / 2;
    const [low, high] = [-1, 1].map((sign) => centre.toArray().map((c) => Math.floor((c + sign * reach) / REGION)));
    const found: Region[] = [];
    for (let k = low[2]; k <= high[2]; k++) {
      for (let j = low[1]; j <= high[1]; j++) {
        for (let i = low[0]; i <= high[0]; i++) {
          const region = this.region(i, j, k);
          if (middleOf(i, j, k).distanceTo(centre) < radius + region.reach) found.push(region);
        }
      }
    }
    return found;
  }

  region(i: number, j: number, k: number): Region {
    const key = `${i},${j},${k}`;
    let region = this.regions.get(key);
    if (region) return region;
    // Far regions are cheap to compute again.
    if (this.regions.size > 6000) this.regions.clear();
    region = this.dig(i, j, k);
    this.regions.set(key, region);
    return region;
  }

  private hall(i: number, j: number, k: number): Hall | null {
    const key = `${i},${j},${k}`;
    const known = this.halls.get(key);
    if (known !== undefined) return known;
    if (this.halls.size > 20_000) this.halls.clear();
    const random = seeded(hash(this.seed, i, j, k));
    const at = place(random).multiplyScalar(0.5 * REGION).add(middleOf(i, j, k));
    const height = at.length();
    const hall = random() < 0.8 ? pickHall(at, this.roofOver(at) - ROOF - height, height - this.terrain.bottom - 4, random) : null;
    this.halls.set(key, hall);
    return hall;
  }

  /** Height of the lowest ground around the place above a hall. */
  private roofOver(at: Vector3): number {
    const spots = [at];
    for (const axis of [0, 1, 2]) for (const aside of [-ASIDE, ASIDE]) spots.push(at.clone().setComponent(axis, at.getComponent(axis) + aside));
    return Math.min(...spots.map((spot) => this.terrain.topAt(spot.clone().normalize())));
  }

  private dig(i: number, j: number, k: number): Region {
    const hall = this.hall(i, j, k);
    const region: Region = { hall, hollows: [], ribs: [], crystals: [], bowls: [], pockets: [], mouth: null, reach: 0 };
    const random = seeded(hash(this.seed + 1, i, j, k));
    const middle = middleOf(i, j, k);
    if (hall) {
      hall.info.cut(hall, region, random);
      for (const [di, dj, dk] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
        const next = this.hall(i + di, j + dj, k + dk);
        if (next && random() < 0.65) this.join(region, hall, next, random);
      }
      this.open(region, hall, random);
    }
    for (let tries = 0; tries < 4; tries++) {
      const at = place(random).multiplyScalar(REGION).add(middle);
      const radius = 2 + random() * 3.5;
      const height = at.length();
      if (height < this.terrain.bottom + radius + 3 || height > this.terrain.topAt(at.clone().normalize()) - ROOF - 5) continue;
      region.pockets.push(ball(at, radius));
    }
    for (const { from, to, radius, end } of [...region.hollows, ...region.ribs, ...region.crystals, ...region.pockets]) {
      region.reach = Math.max(region.reach, SKIN + from.distanceTo(middle) + radius, SKIN + to.distanceTo(middle) + end);
    }
    return region;
  }

  /** A passage from hall to hall. It leaves both of them level; a steep one winds on its way. */
  private join(region: Region, from: Hall, to: Hall, random: Random): void {
    const { up } = from;
    const way = to.at.clone().sub(from.at);
    const rise = way.dot(up);
    const flat = way.addScaledVector(up, -rise).length();
    const isSteep = Math.abs(rise) > 1.2 * flat;
    if (isSteep) way.copy(from.side(random() * 2 * Math.PI));
    way.applyAxisAngle(up, (random() - 0.5) * 0.8).normalize();
    // Steep passages come back from the side they went to.
    const back = way.clone().multiplyScalar(isSteep ? 1 : -1);
    const [inside, outside] = from.door(way, rise > 0.4 * flat);
    const [end, last] = to.door(back, rise < -0.4 * flat);
    const bend = 9 + 6 * random();
    const curve = [outside, outside.clone().addScaledVector(way, bend), last.clone().addScaledVector(back, bend), last];
    const points = this.path(curve, up, isSteep ? 13 : 9, isSteep ? 8 : 5 * random(), random);
    region.hollows.push(rod(inside, outside, NECK), rod(last, end, NECK));
    this.bore(region, points, up, NECK, random);
    if (from.info.isBright) this.hint(region, points.slice(1, 4), random);
    if (to.info.isBright) this.hint(region, points.slice(-4, -1).reverse(), random);
  }

  /** Crystals in a passage tell of the bright hall ahead: the closer, the bigger. */
  private hint({ crystals }: Region, points: Vector3[], random: Random): void {
    points.forEach((point, i) => crystals.push(ball(place(random).setLength(NECK + 1).add(point), 2.6 - 0.5 * i)));
  }

  /** Points of a curve that may wind around itself. */
  private path([a, b, c, d]: Vector3[], up: Vector3, steps: number, swirl: number, random: Random): Vector3[] {
    const first = random() * 2 * Math.PI;
    const ahead = b.clone().sub(a).normalize();
    const aside = up.clone().cross(ahead);
    return Array.from({ length: steps + 1 }, (_, step) => {
      const t = step / steps;
      const s = 1 - t;
      const out = swirl * Math.sin(Math.PI * t);
      const turn = first + 3 * Math.PI * t;
      const point = a.clone().multiplyScalar(s ** 3).addScaledVector(b, 3 * s * s * t).addScaledVector(c, 3 * s * t * t).addScaledVector(d, t ** 3);
      return point.addScaledVector(ahead, out * Math.cos(turn)).addScaledVector(aside, out * Math.sin(turn));
    });
  }

  /** Drives a passage through the points: sections of different length and style, or a single one all the way. */
  private bore({ hollows }: Region, points: Vector3[], up: Vector3, end: number, random: Random, styles = STYLES): void {
    const last = points.length - 1;
    const aside = points[last].clone().sub(points[0]).cross(up).normalize();
    const isWhole = random() < 0.35;
    let style = Math.floor(random() * styles.length);
    let neck = NECK;
    for (let first = 0; first < last; ) {
      const length = 2 + Math.floor(random() * 3);
      const next = isWhole || first + length > last - 2 ? last : first + length;
      const nextNeck = next === last ? end : random() < 0.7 ? NECK : JOINT;
      const { radius, copies } = styles[style];
      const radii = points.slice(first, next + 1).map((_, i) => (i === 0 ? neck : first + i === next ? nextNeck : radius(random, i / (next - first))));
      for (const [side, lift] of [[0, 0], ...copies]) {
        // The copies come together at the necks.
        const moved = points.slice(first, next + 1).map((point, i) =>
          i === 0 || first + i === next ? point : point.clone().addScaledVector(aside, side).addScaledVector(up, lift));
        for (let i = 1; i < moved.length; i++) hollows.push(rod(moved[i - 1], moved[i], radii[i - 1], radii[i]));
      }
      style = (style + 1 + Math.floor(random() * (styles.length - 1))) % styles.length;
      neck = nextNeck;
      first = next;
    }
  }

  /** Halls close to the surface get a way out: a slanted passage that can be walked, or a window in the vault. */
  private open(region: Region, hall: Hall, random: Random): void {
    const { at, up, size, info } = hall;
    if (this.terrain.topAt(up) - at.length() > REGION * 0.9 || random() > 0.3) return;
    const isVault = info.above === 1 && random() < 0.5;
    const way = hall.side(random() * 2 * Math.PI);
    const mouth = (isVault ? at.clone() : at.clone().addScaledVector(way, size * info.wall + 16 + 10 * random())).normalize();
    if (this.terrain.isDesert(mouth)) return;
    mouth.multiplyScalar(this.terrain.topAt(mouth));
    const sky = mouth.clone().multiplyScalar(1 + 3 / mouth.length());
    if (isVault) {
      region.hollows.push(rod(hall.spot(0, 0, size * 0.8), sky, 3.5, 6));
      return;
    }
    region.mouth = mouth;
    const [inside, outside] = hall.door(way, true);
    const curve = [outside, outside.clone().addScaledVector(way, 8), sky.clone().addScaledVector(way, -5).addScaledVector(up, -8), sky];
    region.hollows.push(rod(inside, outside, NECK));
    // Anything wider would tear the ground open.
    this.bore(region, this.path(curve, up, 8, 0, random), up, JOINT, random, [CRAWLWAY]);
  }
}
