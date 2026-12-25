import { MathUtils, Vector3 } from 'three';
import type { Random } from './random';
import { ball, type Bowl, type Rod, rod } from './shapes';

const { clamp, lerp } = MathUtils;
const TURN = 2 * Math.PI;
/** Halls this far below the ground are as strange as they get, m. */
const DEEP = 140;
/** Rock between the sand of an hourglass and its empty half, m. */
const PLUG = 3.5;

export const HallKind = {
  Grotto: 'grotto',
  Dome: 'dome',
  Gallery: 'gallery',
  Rift: 'rift',
  Well: 'well',
  Geode: 'geode',
  Needles: 'needles',
  Hourglass: 'hourglass',
} as const;
export type HallKind = (typeof HallKind)[keyof typeof HallKind];

/** What is cut out of the rock and what is put back. */
export interface Cut {
  hollows: Rod[];
  /** Rock left standing in the hollows: columns, bridges, ledges. */
  ribs: Rod[];
  /** Where stone is crystal. */
  crystals: Rod[];
  bowls: Bowl[];
}

/** Lengths are counted in sizes of the hall, if no unit is given. */
interface HallInfo {
  /** How often it is met right below the ground and deep down. */
  often: [shallow: number, deep: number];
  /** Smallest and biggest size, m. */
  size: [least: number, most: number];
  /** How far it goes up and down from its middle. */
  above: number;
  below: number;
  /** Way from its axis to the walls. */
  wall: number;
  /** Heights where passages leave: level and falling ones, and those that go up. */
  doors: [low: number, high: number];
  /** It is full of light, and crystals lead to it. */
  isBright?: boolean;
  cut(hall: Hall, cut: Cut, random: Random): void;
}

/** A place for a hall, with its own idea of up and of the sides. */
export class Hall {
  readonly up: Vector3;
  private readonly east: Vector3;
  private readonly north: Vector3;

  constructor(
    readonly kind: HallKind,
    readonly at: Vector3,
    readonly size: number,
  ) {
    this.up = at.clone().normalize();
    this.east = (Math.abs(this.up.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)).cross(this.up).normalize();
    this.north = this.up.clone().cross(this.east);
  }

  get info(): HallInfo {
    return HALLS[this.kind];
  }

  /** A level direction. */
  side(turn: number): Vector3 {
    return this.east.clone().multiplyScalar(Math.cos(turn)).addScaledVector(this.north, Math.sin(turn));
  }

  /** A place: a turn around the axis, a way from it and a height over the middle, m. */
  spot(turn: number, out: number, height: number): Vector3 {
    return this.side(turn).multiplyScalar(out).addScaledVector(this.up, height).add(this.at);
  }

  /** Where a passage leaves: on the axis and just behind the wall. */
  door(way: Vector3, isUpper: boolean): [inside: Vector3, outside: Vector3] {
    const { wall, doors } = this.info;
    const inside = this.spot(0, 0, this.size * doors[isUpper ? 1 : 0]);
    return [inside, inside.clone().addScaledVector(way, this.size * wall + 1)];
  }
}

const between = (random: Random, least: number, most: number): number => least + (most - least) * random();

/** Crystals make the picture of a hall: a vein in the wall, a floor or a vault full of sparks, or nothing but the dark. */
function light(hall: Hall, { crystals }: Cut, random: Random): void {
  const { size, info: { wall, above, below } } = hall;
  const turn = random() * TURN;
  const luck = random();
  if (luck < 0.2) return;
  if (luck < 0.45) {
    crystals.push(rod(hall.spot(turn, wall * size, -0.8 * below * size), hall.spot(turn + 1, wall * size, 0.8 * above * size), 2.4, 1.6));
    return;
  }
  // The bigger the hall, the more sparks: they show how far its walls are.
  const height = size * (luck < 0.7 ? -below : above);
  for (let lump = 0; lump < size; lump++) {
    const tilt = Math.asin(random());
    crystals.push(ball(hall.spot(random() * TURN, wall * size * Math.cos(tilt), height * Math.sin(tilt)), between(random, 1.3, 2.8)));
  }
}

const HALLS: Record<HallKind, HallInfo> = {
  /** A small uneven room. */
  [HallKind.Grotto]: {
    often: [3, 1],
    size: [6, 10],
    above: 1.3,
    below: 1.3,
    wall: 0.8,
    doors: [-0.3, 0.3],
    cut(hall, cut, random) {
      const { at, size } = hall;
      cut.hollows.push(ball(at, size * 0.7));
      for (let lump = 0; lump < 5; lump++) {
        const aside = hall.spot(random() * TURN, size * 0.6 * random(), size * between(random, -0.5, 0.5));
        cut.hollows.push(ball(aside, size * between(random, 0.5, 0.8)));
      }
      light(hall, cut, random);
    },
  },
  /** A vault with columns, stalactites and stalagmites. */
  [HallKind.Dome]: {
    often: [2, 2],
    size: [14, 23],
    above: 1,
    below: 1,
    wall: 0.95,
    doors: [-0.6, 0.1],
    cut(hall, cut, random) {
      const { at, size } = hall;
      const turn = random() * TURN;
      cut.hollows.push(ball(at, size));
      for (let bay = 0; bay < 3; bay++) {
        cut.hollows.push(ball(hall.spot(turn + (bay * TURN) / 3, size * 0.75, -size * 0.3 * random()), size * between(random, 0.35, 0.5)));
      }
      const columns = Math.floor(random() * 5);
      for (let i = 0; i < columns; i++) {
        const [side, out] = [turn + (i * TURN) / columns + random(), size * between(random, 0.35, 0.6)];
        const waist = hall.spot(side, out, size * between(random, -0.3, 0.3));
        const thin = between(random, 1.3, 2.2);
        for (const end of [-size, size]) cut.ribs.push(rod(hall.spot(side, out, end), waist, thin * 2.2, thin));
      }
      for (let i = 0; i < 9; i++) {
        const [side, out] = [random() * TURN, size * between(random, 0.1, 0.75)];
        const root = Math.sqrt(size ** 2 - out ** 2) + 5;
        const tip = root - 5 - size * between(random, 0.2, 0.5);
        const sign = i % 3 ? 1 : -1;
        cut.ribs.push(rod(hall.spot(side, out, sign * root), hall.spot(side, out, sign * tip), between(random, 1.8, 3), 1));
      }
      light(hall, cut, random);
    },
  },
  /** Low and wide: bays like petals around a forest of pillars. */
  [HallKind.Gallery]: {
    often: [3, 1.5],
    size: [15, 22],
    above: 0.35,
    below: 0.35,
    wall: 0.7,
    doors: [0, 0],
    cut(hall, cut, random) {
      const { at, size } = hall;
      const turn = random() * TURN;
      for (let bay = 0; bay < 8; bay++) {
        const end = hall.spot(turn + (bay * TURN) / 8, size * between(random, 0.5, 0.9), between(random, -2, 2));
        cut.hollows.push(rod(at, end, 3.4, between(random, 2.6, 5)));
      }
      for (let i = 0; i < 9; i++) {
        const [side, out, lean] = [random() * TURN, size * between(random, 0.2, 0.7), between(random, -2, 2)];
        cut.ribs.push(rod(hall.spot(side, out, -9), hall.spot(side, out + lean, 9), between(random, 1.2, 2.2), between(random, 1.2, 2.2)));
      }
      light(hall, cut, random);
    },
  },
  /** A tall crack with bridges over it. */
  [HallKind.Rift]: {
    often: [2, 2],
    size: [18, 25],
    above: 0.75,
    below: 0.75,
    wall: 0.3,
    doors: [-0.45, 0.3],
    cut(hall, cut, random) {
      const { size, info: { doors } } = hall;
      const [along, across] = [random() * TURN, random() * TURN];
      for (let height = -0.6 * size; height <= 0.6 * size; height += 3.2) {
        const half = size * (1 - (height / size) ** 2);
        const lean = hall.side(along + TURN / 4).multiplyScalar(2 * Math.sin(height * 0.3 + across));
        const [from, to] = [-half, half].map((out) => hall.spot(along, out, height).add(lean));
        cut.hollows.push(rod(from, to, between(random, 2.4, 3.6), between(random, 2.4, 3.6)));
      }
      for (let i = 0; i < 4; i++) {
        // The first one lies under the upper door.
        const [out, height] = i === 0 ? [0, size * doors[1] - 4.6] : [size * between(random, -0.7, 0.7), size * between(random, -0.35, 0.4)];
        const aside = hall.side(along).multiplyScalar(out);
        const [from, to] = [-9, 9].map((reach) => hall.spot(along + TURN / 4, reach, height + between(random, -1, 1)).add(aside));
        cut.ribs.push(rod(from, to, between(random, 1.5, 2.2)));
      }
      // A vein all along the crack shows how long it is.
      if (random() < 0.25) return;
      const height = size * between(random, -0.5, 0.4);
      cut.crystals.push(rod(hall.spot(along, -size, height), hall.spot(along, size, height + between(random, -5, 5)), 4.6, 3));
    },
  },
  /** A deep shaft with a ledge winding down its wall to a shining floor. */
  [HallKind.Well]: {
    often: [1.5, 2],
    size: [18, 25],
    above: 1,
    below: 1.2,
    wall: 0.3,
    doors: [-0.95, 0.85],
    isBright: true,
    cut(hall, cut, random) {
      const { size } = hall;
      const width = between(random, 5.5, 8);
      cut.hollows.push(rod(hall.spot(0, 0, size * 0.95 - 4), hall.spot(0, 0, 4 - size), width, width + 2));
      const turn = random() * TURN;
      const steps = 20;
      const ledge = (step: number): Vector3 =>
        hall.spot(turn + (step * TURN) / 8, width + (2 * step) / steps + 0.4, size * (0.75 - (1.75 * step) / steps));
      for (let step = 0; step < steps; step++) cut.ribs.push(rod(ledge(step), ledge(step + 1), 1.8));
      for (let lump = 0; lump < 6; lump++) cut.crystals.push(ball(hall.spot(lump, width * 0.8, -size - width * 0.6), between(random, 2, 3.5)));
    },
  },
  /** A ball lined with crystal from all sides. */
  [HallKind.Geode]: {
    often: [0.7, 2],
    size: [7, 11],
    above: 1.3,
    below: 1.3,
    wall: 0.95,
    doors: [-0.4, 0.2],
    isBright: true,
    cut(hall, cut, random) {
      const { at, size } = hall;
      cut.hollows.push(ball(at, size));
      cut.crystals.push(ball(at, size + 2.5));
      for (let i = 0; i < 10; i++) {
        // Only up and down: at the doors a passage would cut the roots off.
        const tilt = between(random, 0.75, 1.5) * (i % 2 ? 1 : -1);
        const root = hall.spot(random() * TURN, (size + 3) * Math.cos(tilt), (size + 3) * Math.sin(tilt));
        cut.ribs.push(rod(root, root.clone().lerp(at, between(random, 0.45, 0.65)), 1.8, 1));
      }
    },
  },
  /** Giant crystals lie across the hall like fallen trees. */
  [HallKind.Needles]: {
    often: [0.3, 2],
    size: [12, 17],
    above: 1,
    below: 1,
    wall: 0.95,
    doors: [-0.5, 0.2],
    isBright: true,
    cut(hall, cut, random) {
      const { at, size } = hall;
      cut.hollows.push(ball(at, size));
      for (let i = 0; i < 9; i++) {
        const turn = random() * TURN;
        const from = hall.spot(turn, size * 1.15, size * between(random, -0.7, 0.2));
        const to = hall.spot(turn + between(random, 2.2, 4.1), size * 1.15, size * between(random, -0.4, 0.8));
        const beam = rod(from, to, between(random, 1.2, 2), between(random, 1.1, 1.5));
        cut.ribs.push(beam);
        cut.crystals.push(rod(from, to, beam.radius + 0.8, beam.end + 0.8));
      }
    },
  },
  /** Sand over an empty hall with crystals: drill the floor and it runs down. */
  [HallKind.Hourglass]: {
    often: [2, 1.5],
    size: [9, 13],
    above: 1,
    below: 2.8,
    wall: 1,
    doors: [0.1, 0.3],
    cut(hall, cut, random) {
      const { at, size } = hall;
      const half = size * 0.7;
      const depth = -(size + PLUG + half);
      cut.hollows.push(ball(at, size), ball(hall.spot(0, 0, depth), half));
      cut.bowls.push({ at, radius: size, level: at.length() - 0.3 * size });
      for (let lump = 0; lump < 5; lump++) {
        cut.crystals.push(ball(hall.spot(random() * TURN, half * 0.8, depth - half * 0.7 * random()), between(random, 1.6, 3)));
      }
      cut.crystals.push(ball(hall.spot(random() * TURN, size, size * 0.4), 2.5));
    },
  },
};

/** The hall for a place with so much rock above and below it, m, or null when none fits. */
export function pickHall(at: Vector3, above: number, below: number, random: Random): Hall | null {
  const depth = clamp(above / DEEP, 0, 1);
  const fitting = Object.values(HallKind).filter((kind) => {
    const { size: [, most], ...info } = HALLS[kind];
    return most * info.above < above && most * info.below < below;
  });
  const shares = fitting.map((kind) => lerp(...HALLS[kind].often, depth));
  let luck = random() * shares.reduce((sum, share) => sum + share, 0);
  const kind = fitting.find((_, i) => (luck -= shares[i]) < 0);
  return kind ? new Hall(kind, at, between(random, ...HALLS[kind].size)) : null;
}
