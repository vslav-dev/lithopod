import { MathUtils, Vector3 } from 'three';
import type { Rock } from '@/config/rocks';
import type { Field } from '@/world/field';

const { lerp, smoothstep } = MathUtils;

/** Lengths of the segments from the hull to the tip, m, named as in an insect. */
export const [COXA, FEMUR, TIBIA, METATARSUS, TARSUS] = [0.36, 1.2, 1.25, 0.95, 0.55];
/** The farthest a foot gets from its hip, m. */
export const REACH = 3.75;
/** Distance of the hips from the hull centre, m. */
export const HIP = 0.55;
/** The shin joint bends this much of what the knee bends. */
const SHIN_BEND = 0.75;
const STRAIGHT = FEMUR + TIBIA + METATARSUS - 0.005;

/** A place and a pose: "up" and "forward" are square to each other. */
export interface Frame {
  readonly position: Vector3;
  readonly up: Vector3;
  readonly forward: Vector3;
  readonly right: Vector3;
}

export interface Foothold {
  point: Vector3;
  normal: Vector3;
  rock: Rock;
  /** 0…1: how much weight the ground takes here. */
  hold: number;
}

export interface Leg {
  /** Direction of the leg in the body plane, from straight ahead. */
  readonly azimuth: number;
  /** Hip, four joints between the segments and the tip. */
  readonly joints: Vector3[];
  /** Axis the joints turn around. */
  readonly hinge: Vector3;
  /** Where the tip has to be. */
  readonly foot: Vector3;
  /** Ground normal the tip gets ready for. */
  readonly normal: Vector3;
  /** Direction of the last segment, from the tip up. */
  readonly ankle: Vector3;
  /** Only a contact carrying weight. */
  stand: Foothold | null;
  /** On the ground: not swinging and not hanging. */
  readonly planted: boolean;
  /** Progress of the step: negative while it waits its moment, 1 when there is no step. */
  swing: number;
  swingTime: number;
  /** Height of the step, m. */
  lift: number;
  readonly from: Vector3;
  readonly original: Vector3;
  /** World-space landing, separate from the current support. */
  goal: Foothold | null;
  /** Per-leg landing count and accumulated slip time on this contact. */
  contacts: number;
  slip: number;
  /** Relative share of the hull weight. */
  load: number;
  /** Turn of the bent leg around the line to its foot, which keeps the joints out of the walls. */
  twist: number;
}

export const newLeg = (azimuth: number): Leg => ({
  azimuth,
  joints: Array.from({ length: 6 }, () => new Vector3()),
  hinge: new Vector3(1, 0, 0),
  foot: new Vector3(),
  normal: new Vector3(0, 1, 0),
  ankle: new Vector3(0, 1, 0),
  stand: null,
  get planted() {
    return this.stand !== null;
  },
  swing: 1,
  swingTime: 0.2,
  lift: 0,
  from: new Vector3(),
  original: new Vector3(),
  goal: null,
  contacts: 0,
  slip: 0,
  load: 0,
  twist: 0,
});

export const outward = ({ forward, right }: Frame, azimuth: number, out: Vector3): Vector3 =>
  out.copy(forward).multiplyScalar(Math.cos(azimuth)).addScaledVector(right, Math.sin(azimuth));

/** Turns to try when a joint would be inside a wall. */
const TWISTS = [0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, 2.6, -2.6];

const out = new Vector3();
const way = new Vector3();
const axis = new Vector3();
const pole = new Vector3();
const bend = new Vector3();
const target = new Vector3();

/**
 * Puts all joints in their places. The coxa turns after the foot, the tarsus stands along the ground normal,
 * and the three long segments between them arch over in one plane. `trail` is the speed of the foot, m/s:
 * the tip lags behind it.
 */
export function poseLeg(leg: Leg, body: Frame, planet: Field, trail: Vector3, dt: number): void {
  const [hip, root, knee, shin, heel, tip] = leg.joints;
  outward(body, leg.azimuth, out);
  hip.copy(body.position).addScaledVector(out, HIP);
  way.subVectors(leg.foot, hip);
  way.addScaledVector(body.up, -way.dot(body.up)).clampLength(0, 1.5);
  root.copy(out).addScaledVector(way, 0.6).addScaledVector(body.up, 0.3).setLength(COXA).add(hip);

  // A stretched leg gives up the straight tarsus for the reach.
  way.subVectors(root, leg.foot);
  const stretched = smoothstep(way.length(), 2.7, 3.6);
  target.copy(leg.normal).addScaledVector(way.normalize(), 0.45 + 4 * stretched).addScaledVector(way.copy(trail).multiplyScalar(0.05).clampLength(0, 0.7), 1);
  leg.ankle.lerp(target.normalize(), 1 - Math.exp(-22 * dt)).normalize();
  heel.copy(leg.foot).addScaledVector(leg.ankle, TARSUS);

  // Keep the last segment inside the reachable cone even during a fast change of normal.
  if (heel.distanceToSquared(root) > STRAIGHT ** 2) {
    way.subVectors(root, leg.foot);
    const distance = way.length();
    const cosine = Math.min(1, (distance ** 2 + TARSUS ** 2 - STRAIGHT ** 2) / (2 * distance * TARSUS));
    way.normalize();
    leg.ankle.projectOnPlane(way).setLength(Math.sqrt(1 - cosine ** 2)).addScaledVector(way, cosine).normalize();
    heel.copy(leg.foot).addScaledVector(leg.ankle, TARSUS);
  }

  axis.subVectors(heel, root);
  const arch = bendArch(axis.length());
  axis.normalize();
  // The hinges lie level across the coxa. Taken from them, the plane of the arch never flips over,
  // wherever the foot goes: ahead, right under the hull or up a wall.
  way.subVectors(root, hip).cross(body.up);
  pole.crossVectors(way, axis).normalize();

  const place = (twist: number): void => {
    bend.copy(pole).applyAxisAngle(axis, twist);
    knee.copy(root).addScaledVector(axis, arch.knee.along).addScaledVector(bend, arch.knee.aside);
    shin.copy(root).addScaledVector(axis, arch.shin.along).addScaledVector(bend, arch.shin.aside);
  };
  let best = 0;
  let cost = Infinity;
  for (const twist of TWISTS) {
    const price = Math.abs(twist) + 0.5 * Math.abs(twist - leg.twist);
    if (price >= cost) continue;
    place(twist);
    if (planet.sample(knee.x, knee.y, knee.z) > 0.35 || planet.sample(shin.x, shin.y, shin.z) > 0.35) continue;
    best = twist;
    cost = price;
  }
  leg.twist = lerp(leg.twist, best, 1 - Math.exp(-14 * dt));
  place(leg.twist);
  leg.hinge.crossVectors(bend, axis);
  heel.copy(root).addScaledVector(axis, arch.span);
  tip.copy(heel).addScaledVector(leg.ankle, -TARSUS);
}

interface Arch {
  /** Distance between the ends, m. */
  span: number;
  knee: { along: number; aside: number };
  shin: { along: number; aside: number };
}

/** Bends the three long segments one way until their ends are `span` apart. */
export function bendArch(span: number): Arch {
  const ends = (curl: number): [x: number, y: number] => {
    const [first, second] = [curl, curl * (1 + SHIN_BEND)];
    return [
      FEMUR + TIBIA * Math.cos(first) + METATARSUS * Math.cos(second),
      TIBIA * Math.sin(first) + METATARSUS * Math.sin(second),
    ];
  };
  // The ends only come closer while the arch curls up, so halving finds the bend.
  let [low, high] = [0, 2.15];
  for (let i = 0; i < 18; i++) {
    const middle = (low + high) / 2;
    if (Math.hypot(...ends(middle)) > Math.min(span, STRAIGHT)) low = middle;
    else high = middle;
  }
  const [x, y] = ends(low);
  const length = Math.hypot(x, y);
  // Turned so that the ends lie on the line between them.
  const lay = (px: number, py: number): { along: number; aside: number } => ({
    along: (px * x + py * y) / length,
    aside: (px * y - py * x) / length,
  });
  return { span: length, knee: lay(FEMUR, 0), shin: lay(FEMUR + TIBIA * Math.cos(low), TIBIA * Math.sin(low)) };
}
