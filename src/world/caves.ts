import { Vector3 } from 'three';
import { type Random, seeded } from './random';

/** Caves are laid out by regions: every cube of this size knows its own room, and passages lead to the next cubes. */
export const REGION = 56;
/** Nothing a region makes reaches farther from its centre than this. */
const REACH = REGION * 1.7;
/** Rooms stay this deep below the ground. */
const ROOF = 15;

/** A round hole from one point to another. */
export interface Hollow {
  from: Vector3;
  to: Vector3;
  radius: number;
}

export interface Ball {
  at: Vector3;
  radius: number;
}

export interface Region {
  hollows: Hollow[];
  /** Crystal lumps in the walls of the room. */
  crystals: Ball[];
  /** Closed pockets of sand in the rock. */
  pockets: Ball[];
  /** Where a passage comes out to the surface. */
  mouth: Vector3 | null;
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

const place = (random: Random): Vector3 => new Vector3(random() - 0.5, random() - 0.5, random() - 0.5);
const segment = new Vector3();
const offset = new Vector3();

export function distanceTo({ from, to }: Hollow, x: number, y: number, z: number): number {
  segment.subVectors(to, from);
  offset.set(x, y, z).sub(from);
  const length = segment.lengthSq();
  const t = length > 0 ? Math.max(0, Math.min(1, offset.dot(segment) / length)) : 0;
  return offset.addScaledVector(segment, -t).length();
}

/** Everything hidden in the rock. Any region can be computed alone, in any order, always with the same result. */
export class Caves {
  private readonly rooms = new Map<string, Ball | null>();
  private readonly regions = new Map<string, Region>();

  constructor(
    private readonly seed: number,
    private readonly terrain: Terrain,
  ) {}

  /** Regions that may reach into a ball. */
  near(centre: Vector3, radius: number): Region[] {
    const reach = radius + REACH - REGION / 2;
    const [low, high] = [-1, 1].map((sign) => centre.toArray().map((c) => Math.floor((c + sign * reach) / REGION)));
    const found: Region[] = [];
    for (let k = low[2]; k <= high[2]; k++) {
      for (let j = low[1]; j <= high[1]; j++) for (let i = low[0]; i <= high[0]; i++) found.push(this.region(i, j, k));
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

  private room(i: number, j: number, k: number): Ball | null {
    const key = `${i},${j},${k}`;
    const known = this.rooms.get(key);
    if (known !== undefined) return known;
    if (this.rooms.size > 20_000) this.rooms.clear();
    const random = seeded(hash(this.seed, i, j, k));
    const at = new Vector3(i + 0.5, j + 0.5, k + 0.5).add(place(random).multiplyScalar(0.5)).multiplyScalar(REGION);
    const radius = 5 + 5 * random();
    const height = at.length();
    const fits = random() < 0.8 && height > this.terrain.bottom + radius + 4 && height < this.terrain.topAt(at.clone().normalize()) - ROOF - radius * 0.6;
    const room = fits ? { at, radius } : null;
    this.rooms.set(key, room);
    return room;
  }

  private dig(i: number, j: number, k: number): Region {
    const region: Region = { hollows: [], crystals: [], pockets: [], mouth: null };
    const random = seeded(hash(this.seed + 1, i, j, k));
    const room = this.room(i, j, k);
    if (room) {
      const { at, radius } = room;
      region.hollows.push({ from: at, to: at, radius: radius * 0.7 });
      for (let lump = 0; lump < 5; lump++) {
        const aside = at.clone().add(place(random).multiplyScalar(radius * 1.1));
        region.hollows.push({ from: aside, to: aside, radius: radius * (0.5 + random() * 0.3) });
      }
      for (let lump = 0; lump < 7; lump++) {
        const wall = place(random).normalize().multiplyScalar(radius * 1.05);
        region.crystals.push({ at: wall.add(at), radius: 1.4 + random() * 1.6 });
      }
      for (const [di, dj, dk] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
        const next = this.room(i + di, j + dj, k + dk);
        if (next && random() < 0.65) this.passage(region, at, next.at, 2.8 + random(), random);
      }
      this.open(region, room, random);
    }
    for (let tries = 0; tries < 4; tries++) {
      const at = new Vector3(i, j, k).add(place(random)).addScalar(0.5).multiplyScalar(REGION);
      const radius = 2 + random() * 3.5;
      const height = at.length();
      if (height < this.terrain.bottom + radius + 3 || height > this.terrain.topAt(at.clone().normalize()) - ROOF) continue;
      region.pockets.push({ at, radius });
    }
    return region;
  }

  /** A passage that bends on its way. */
  private passage({ hollows }: Region, from: Vector3, to: Vector3, radius: number, random: Random): void {
    const bend = from.clone().add(to).multiplyScalar(0.5).add(place(random).multiplyScalar(REGION * 0.6));
    let last = from;
    for (let step = 1; step <= 7; step++) {
      const t = step / 7;
      const next = from.clone().multiplyScalar((1 - t) ** 2).addScaledVector(bend, 2 * t * (1 - t)).addScaledVector(to, t ** 2);
      hollows.push({ from: last, to: next, radius: radius * (0.85 + 0.3 * random()) });
      last = next;
    }
  }

  /** Rooms close to the surface get a way out, slanted so that it can be walked. */
  private open(region: Region, { at, radius }: Ball, random: Random): void {
    const top = this.terrain.topAt(at.clone().normalize());
    if (top - at.length() > REGION * 0.9 || random() > 0.3) return;
    const aside = place(random).cross(at).normalize().multiplyScalar(radius + 14 * random());
    const mouth = at.clone().add(aside).normalize();
    if (this.terrain.isDesert(mouth)) return;
    mouth.multiplyScalar(this.terrain.topAt(mouth));
    region.mouth = mouth;
    this.passage(region, at, mouth.clone().multiplyScalar(1 + 3 / mouth.length()), 3.2, random);
  }
}
