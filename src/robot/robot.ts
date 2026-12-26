import { MathUtils, Vector3 } from 'three';
import { ROCKS } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import type { Field } from '@/world/field';
import { accelerate, ENOUGH } from './traction';
import { Body } from './body';
import { BELOW, type Footfall, Gait, type Motion, STANCE } from './gait';
import { type Foothold, type Leg, poseLeg, REACH } from './leg';

const { clamp, lerp } = MathUtils;

/** Hull radius for collisions, m. */
export const HULL = 0.72;
/** The hull speeds up its turn no faster than this, rad/s². */
const TURN_PUSH = 14;

/** A hull that runs into something moves up or down by this much to pass, m, or this fast where it hangs on walls, m/s. */
const DODGE = 0.9;
const DODGE_SPEED = 2.5;

type Triple = [number, number, number];

/** How the robot stands, in plain numbers for the save. A robot that lost its feet would look for new ones and slide away. */
export interface Pose {
  /** From the planet's centre, m. */
  position: Triple;
  up: Triple;
  forward: Triple;
  /** Where every foot stands; null when it does not. */
  feet: (Triple | null)[];
}

/** What the driver wants. */
export interface Drive {
  /** Where the driver looks, a unit world direction. */
  look: Vector3;
  /** Up on the driver's screen: it tells where ahead is when the driver looks straight down. */
  top: Vector3;
  /** −1…1: back and forth along the look. */
  ahead: number;
  /** −1…1: left and right of the look. */
  aside: number;
  /** Speed factor, 1 is a walk. */
  haste: number;
  jump: boolean;
  /** The drill runs. */
  working: boolean;
}

const a = new Vector3();
const b = new Vector3();
const c = new Vector3();

/** A walker that holds on with its feet: the gait finds places to stand and the hull follows them. */
export class Robot implements Motion {
  readonly position = new Vector3();
  readonly desired = new Vector3();
  readonly velocity = new Vector3();
  readonly up = new Vector3(0, 1, 0);
  readonly forward = new Vector3(0, 0, 1);
  readonly right = new Vector3(1, 0, 0);
  /** The hull with its weight, for the eye. */
  readonly body = new Body();
  turning = 0;
  airborne = 0;
  rest = 0;
  working = false;
  /** 0 falls, 1 is fully carried by its feet. */
  support = 0;
  /** Spans a shaft on its rim or opposing walls. */
  braced = false;
  /** Push of the small side thrusters, m/s²; zero while any foot stands. */
  readonly thrust = new Vector3();
  /** Speed of the last landing, m/s; 0 when nothing landed during this step of time. */
  landing = 0;
  /** Where the driver wants to go, a unit vector or zero. */
  private readonly heading = new Vector3();
  /** How to pass what stands in that way: 1 is over it, −1 is under it. */
  private dodge = 0;
  private readonly gait: Gait;
  private readonly footSpeeds: Vector3[];

  constructor(private readonly planet: Field) {
    this.gait = new Gait(planet);
    this.footSpeeds = this.legs.map(() => new Vector3());
  }

  get legs(): Leg[] {
    return this.gait.legs;
  }

  /** Feet that touched the ground during the last step of time. */
  get footfalls(): Footfall[] {
    return this.gait.footfalls;
  }

  get pose(): Pose {
    const { position, up, forward, legs } = this;
    return { position: position.toArray(), up: up.toArray(), forward: forward.toArray(), feet: legs.map(({ stand }) => stand?.point.toArray() ?? null) };
  }

  /** Puts the robot at rest above the ground in a direction from the planet's centre. */
  place(direction: Vector3, height: number, ahead: Vector3): void {
    this.restore({ position: direction.clone().setLength(height).toArray(), up: direction.toArray(), forward: ahead.toArray(), feet: [] });
  }

  /** Puts the robot at rest the way it stood. */
  restore({ position, up, forward, feet }: Pose): void {
    this.position.set(...position);
    this.velocity.set(0, 0, 0);
    this.desired.set(0, 0, 0);
    this.braced = false;
    this.up.set(...up);
    this.forward.set(...forward);
    this.turning = this.airborne = this.support = this.dodge = 0;
    this.squareUp();
    this.body.reset(this);
    this.gait.reset(this, feet.map((foot) => foot && new Vector3(...foot)));
    for (const leg of this.legs) poseLeg(leg, this.body, this.planet, a.set(0, 0, 0), 1);
  }

  step(dt: number, drive: Drive): void {
    this.landing = 0;
    this.airborne = Math.max(0, this.airborne - dt);
    this.rest = drive.ahead || drive.aside || this.velocity.length() > 0.3 || Math.abs(this.turning) > 0.2 ? 0 : this.rest + dt;
    this.working = drive.working;
    this.legs.forEach(({ foot }, i) => this.footSpeeds[i].copy(foot));
    this.gait.checkContacts();
    this.turn(dt, drive);
    const floor = this.distanceTo(-1, tuning.ride + BELOW);
    this.plan(drive, floor);
    this.gait.update(dt, this);
    this.weigh(floor);
    this.push(dt, drive, floor);
    this.legs.forEach(({ foot }, i) => this.footSpeeds[i].subVectors(foot, this.footSpeeds[i]).divideScalar(dt));
    this.steer(dt, drive);
    this.position.addScaledVector(this.velocity, dt);
    this.keepOut();
    this.body.update(dt, this, this.legs, this.footfalls.length, drive.look);
    this.legs.forEach((leg, i) => poseLeg(leg, this.body, this.planet, this.footSpeeds[i], dt));
  }

  private squareUp(): void {
    this.up.normalize();
    this.forward.addScaledVector(this.up, -this.forward.dot(this.up));
    if (this.forward.lengthSq() < 1e-6) this.forward.set(this.up.y, this.up.z, this.up.x).addScaledVector(this.up, -this.forward.dot(this.up));
    this.forward.normalize();
    this.right.crossVectors(this.forward, this.up);
  }

  /** Counts how well the feet hold, and the blow when they catch a falling hull. */
  private weigh(floor: number | null): void {
    this.braced = floor === null && this.gait.spansGap(this);
    const held = this.legs.reduce((sum, { planted, stand }) => sum + (planted && stand ? stand.hold : 0), 0);
    const stable = floor !== null || this.braced;
    const support = stable && this.airborne === 0 ? clamp(held / ENOUGH, 0, 1) : 0;
    const fall = -this.velocity.dot(this.up);
    if (this.support < 0.4 && support >= 0.4 && fall > 1) {
      this.landing = fall;
      this.body.hit(a.copy(this.up).multiplyScalar(-0.3 * fall));
    }
    this.support = support;
  }

  /**
   * The hull lies in the plane of the places where its feet stand, leaning towards the ground.
   * Feet that only touch, as on a ceiling, do not count: the hull turns upright and the robot lets go.
   */
  private turn(dt: number, drive: Drive): void {
    const stands = this.stands().filter(({ hold }) => hold > 0.3);
    const target = a.copy(this.position).normalize();
    if (stands.length >= 3) {
      target.multiplyScalar(0.15);
      const centre = b.set(0, 0, 0);
      for (const { point } of stands) centre.addScaledVector(point, 1 / stands.length);
      const plane = new Vector3();
      const one = new Vector3();
      const two = new Vector3();
      for (let i = 0; i < stands.length; i++) {
        one.subVectors(stands[i].point, centre);
        two.subVectors(stands[(i + 1) % stands.length].point, centre);
        plane.add(one.cross(two));
      }
      if (plane.dot(this.up) < 0) plane.negate();
      target.addScaledVector(plane.normalize(), 0.7);
      for (const { normal } of stands) target.addScaledVector(normal, 0.4 / stands.length);
    }
    this.up.lerp(target.normalize(), 1 - Math.exp(-(stands.length >= 3 ? 7 : 2.5) * dt));
    this.squareUp();

    this.along(drive, c);
    const angle = Math.atan2(b.crossVectors(this.forward, c).dot(this.up), this.forward.dot(c));
    // The look may jump, the hull follows at a pace the feet can keep up with.
    const limit = tuning.turn / Math.max(1, this.velocity.length() / 6);
    const wanted = this.gait.turnLimit(this, clamp(angle * 6, -limit, limit));
    this.turning += clamp(wanted - this.turning, -TURN_PUSH * dt, TURN_PUSH * dt);
    this.forward.applyAxisAngle(this.up, this.turning * dt);
    this.squareUp();
  }

  /** Plan once so that feet and hull use the same course and speed. */
  private plan(drive: Drive, floor: number | null): void {
    const stands = this.stands();
    this.braced = floor === null && this.gait.spansGap(this);
    const pace = stands.length > 0 ? stands.reduce((sum, { rock }) => sum + ROCKS[rock].pace, 0) / stands.length : 1;
    const speed = tuning.speed * drive.haste * pace * (this.braced ? 0.7 : 1);
    const turnSpeed = Math.abs(this.turning) * STANCE;
    const reach = Math.max(...this.legs.map((leg) => leg.stand ? leg.foot.distanceTo(leg.joints[0]) : 0));
    const room = 1 - 0.5 * MathUtils.smoothstep(reach, REACH - 0.3, REACH);
    // Straight travel and sweeping the outer feet share a stride budget.
    const paceLimit = Math.max(3, 11 - turnSpeed);
    const limit = Math.min(paceLimit, speed / (1 + 0.12 * this.turning ** 2)) * room;
    this.course(drive, this.desired).multiplyScalar(speed).clampLength(0, limit);
  }

  private push(dt: number, drive: Drive, floor: number | null): void {
    const { position, velocity, up, support } = this;
    const stands = this.stands();
    const roof = this.distanceTo(1, 2.5);
    const wish = a.copy(this.desired);
    this.heading.copy(wish).normalize();
    // A drilling robot does not climb over the rock, it waits until the rock gives way.
    this.dodge = this.working ? 0 : this.dodge * Math.exp(-2.5 * dt);

    const rise = velocity.dot(up);
    const across = b.copy(velocity).addScaledVector(up, -rise);
    const wishRise = wish.dot(up);
    accelerate(this.planet, this, this.legs, across, wish.addScaledVector(up, -wishRise), this.braced, dt);

    const overFeet = stands.length > 0 ? stands.reduce((sum, { point }) => sum + c.subVectors(position, point).dot(up), 0) / stands.length : tuning.ride;
    let climb = rise;
    if (this.braced) {
      const wanted = wishRise + DODGE_SPEED * this.dodge;
      const limited = overFeet > tuning.ride ? Math.min(0, wanted) : overFeet < -0.9 ? Math.max(0, wanted) : wanted;
      climb = lerp(rise, limited, 1 - Math.exp(-10 * dt * support));
    } else {
      const room = (floor ?? tuning.ride) + (roof ?? 9);
      const ride = Math.min(tuning.ride + DODGE * this.dodge, room * 0.47);
      const height = floor === null ? overFeet : (overFeet + floor) / 2;
      climb += (70 * (ride - height) - 13 * rise) * dt * support;
    }

    velocity.copy(across).addScaledVector(up, climb);
    velocity.addScaledVector(c.copy(position).normalize(), -tuning.gravity * (1 - support) * dt);
    if (drive.jump && support > 0.5) {
      // Jump vertically on level ground, pushing away from steep faces.
      const sky = c.copy(position).normalize();
      const wall = 1 - Math.max(0, sky.dot(up));
      velocity.addScaledVector(sky.addScaledVector(up, wall).normalize(), tuning.jump);
      this.airborne = 0.3;
    }
  }

  /** In the air small thrusters push the robot along the ground below, but not faster than it walks. */
  private steer(dt: number, drive: Drive): void {
    this.thrust.set(0, 0, 0);
    if (this.legs.some(({ planted }) => planted)) return;
    const wish = this.course(drive, a);
    const sky = b.copy(this.position).normalize();
    wish.addScaledVector(sky, -wish.dot(sky));
    if (wish.lengthSq() < 0.01) return;
    wish.normalize();
    const missing = tuning.speed * drive.haste - this.velocity.dot(wish);
    if (missing <= 0) return;
    this.thrust.copy(wish).multiplyScalar(Math.min(tuning.thrust, missing / dt));
    this.velocity.addScaledVector(this.thrust, dt);
  }

  private stands(): Foothold[] {
    return this.legs.flatMap(({ stand }) => stand ?? []);
  }

  /** Where to go: along the ground, or right where the driver looks when there is only a hole below. */
  private course(drive: Drive, out: Vector3): Vector3 {
    const { look, ahead, aside } = drive;
    const along = this.along(drive, b);
    const side = c.crossVectors(along, this.up);
    out.copy(this.braced ? look : along).multiplyScalar(ahead).addScaledVector(side, aside);
    return out.lengthSq() > 1 ? out.normalize() : out;
  }

  /** Ahead of the driver along the ground. */
  private along({ look, top }: Drive, out: Vector3): Vector3 {
    const rise = look.dot(this.up);
    out.copy(look).addScaledVector(this.up, -rise);
    if (out.lengthSq() < 0.01) out.copy(top).multiplyScalar(-Math.sign(rise)).addScaledVector(this.up, Math.sign(rise) * top.dot(this.up));
    return out.normalize();
  }

  /** Distance from the hull centre to the ground along ±up, or null when it is farther than `limit`. */
  private distanceTo(sign: number, limit: number): number | null {
    const hit = this.planet.cast(this.position, c.copy(this.position).addScaledVector(this.up, sign * limit));
    return hit === null ? null : hit * limit;
  }

  /** Pushes the hull out of the ground. */
  private keepOut(): void {
    for (let pass = 0; pass < 3; pass++) {
      const out = a.set(0, 0, 0);
      let deepest = 0;
      for (const direction of FEELERS) {
        b.copy(this.position).addScaledVector(direction, HULL);
        const inside = this.planet.sample(b.x, b.y, b.z) - 0.5;
        if (inside <= 0) continue;
        out.addScaledVector(direction, -inside);
        deepest = Math.max(deepest, inside);
      }
      if (deepest === 0) return;
      if (out.lengthSq() < 1e-6) out.copy(this.position);
      out.normalize();
      this.position.addScaledVector(out, deepest * 0.35);
      // Straight up and down there is nothing to dodge: a robot at the bottom of a shaft must stay there.
      const against = -out.dot(this.heading) * (1 - Math.abs(this.heading.dot(this.up)));
      if (against > Math.abs(this.dodge)) this.dodge = out.dot(this.up) < -0.25 ? -against : against;
      const into = this.velocity.dot(out);
      if (into >= 0) continue;
      if (this.support < 0.5) this.landing = Math.max(this.landing, -into);
      this.velocity.addScaledVector(out, -into);
    }
  }
}

/** Points on the hull that feel for ground. */
const FEELERS: Vector3[] = Array.from({ length: 26 }, (_, i) => {
  const y = 1 - (2 * i + 1) / 26;
  const turn = i * Math.PI * (3 - Math.sqrt(5));
  const ring = Math.sqrt(1 - y * y);
  return new Vector3(Math.cos(turn) * ring, y, Math.sin(turn) * ring);
});
