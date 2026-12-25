import { Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import { hash } from './caves';
import type { Formula } from './formula';
import { CHUNK, chunkKey, chunkPlace } from './grid';
import { Planet } from './planet';
import { type Random, seeded } from './random';
import { edgeOf } from './shapes';

export const Thing = { Stone: 0, Tuft: 1, Shard: 2 } as const;
export type Thing = (typeof Thing)[keyof typeof Thing];

/** Something small that stands on the ground. It is only drawn: nobody collides with it and nobody saves it. */
export interface Growth {
  thing: Thing;
  at: Vector3;
  normal: Vector3;
  /** 0…1: decides its size and turn. */
  luck: number;
}

/** Places to try in a chunk; those that miss it or fall on another rock stay empty. */
const STONES = 16;
const TUFTS = 32;
/** The same for a lump of crystal; bigger ones get more. */
const SHARDS = 9;
/** How deep a thing is rooted, m. */
const ROOT = 0.3;

const direction = (random: Random): Vector3 => new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();

/**
 * Stones, tufts and crystals. They grow on the untouched planet, so their places follow from the formula,
 * and go when the ground they are rooted in is dug away.
 */
export class Scatter {
  private readonly grown = new Map<number, Growth[]>();
  private readonly untouched: Planet;

  constructor(
    private readonly planet: Planet,
    private readonly formula: Formula,
  ) {
    this.untouched = new Planet({ chunk: (cx, cy, cz) => planet.chunk(chunkKey(cx, cy, cz)).plain });
  }

  /** What stands in a chunk now. */
  in(key: number): Growth[] {
    let all = this.grown.get(key);
    if (!all) this.grown.set(key, (all = this.grow(key)));
    return all.filter(({ at, normal }) => this.planet.isGround(at.clone().addScaledVector(normal, -ROOT)));
  }

  evict(centre: Vector3, distance: number): void {
    this.untouched.evict(centre, distance);
    for (const key of this.grown.keys()) {
      if (new Vector3(...chunkPlace(key)).addScalar(0.5).multiplyScalar(CHUNK).distanceTo(centre) > distance) this.grown.delete(key);
    }
  }

  private grow(key: number): Growth[] {
    const { formula, untouched } = this;
    const [cx, cy, cz] = chunkPlace(key);
    const corner = new Vector3(cx, cy, cz).multiplyScalar(CHUNK);
    const centre = corner.clone().addScalar(CHUNK / 2);
    const reach = (CHUNK / 2) * Math.sqrt(3);
    const growths: Growth[] = [];
    const plant = (thing: Thing, on: Rock[], from: Vector3, to: Vector3, luck: number): void => {
      if (untouched.isGround(from)) return;
      const hit = untouched.cast(from, to);
      if (hit === null) return;
      const at = from.clone().lerp(to, hit);
      const isInside = at.clone().divideScalar(CHUNK).floor().equals(new Vector3(cx, cy, cz));
      if (isInside && on.includes(untouched.rockAt(at))) growths.push({ thing, at, normal: untouched.normal(at, new Vector3()), luck });
    };

    if (centre.length() + reach > formula.low && centre.length() - reach < formula.high) {
      const random = seeded(hash(formula.seed + 3, cx, cy, cz));
      for (let i = 0; i < STONES + TUFTS; i++) {
        const up = new Vector3(random(), random(), random()).multiplyScalar(CHUNK).add(corner).normalize();
        const luck = random();
        const top = formula.topAt(up);
        const isNear = up.clone().multiplyScalar(top).distanceTo(centre) < reach + 2;
        if (!isNear) continue;
        const [from, to] = [up.clone().multiplyScalar(top + 3), up.multiplyScalar(top - 3)];
        if (i < STONES) plant(Thing.Stone, [Rock.Turf, Rock.Stone, Rock.Sand], from, to, luck);
        else plant(Thing.Tuft, [Rock.Turf], from, to, luck);
      }
    }
    for (const { crystals } of formula.caves.near(centre, reach)) {
      for (const crystal of crystals) {
        const { from, to, radius } = crystal;
        if (edgeOf(crystal, centre.x, centre.y, centre.z) > reach + 1) continue;
        // The same rays for every chunk that shares the crystal.
        const random = seeded(hash(formula.seed + 4, ...(from.clone().multiplyScalar(8).round().toArray())));
        const shards = SHARDS * Math.max(1, Math.round((radius / 4) ** 2 + from.distanceTo(to) / 8));
        for (let i = 0; i < shards; i++) {
          const inside = from.clone().lerp(to, random());
          const outside = inside.clone().addScaledVector(direction(random), radius + 1.5);
          // A lump in a wall is seen from outside, a geode from inside.
          const [eye, end] = untouched.isGround(outside) ? [inside, outside] : [outside, inside];
          plant(Thing.Shard, [Rock.Crystal], eye, end, random());
        }
      }
    }
    return growths;
  }
}
