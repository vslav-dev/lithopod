import { MathUtils, Vector3 } from 'three';
import type { Rock } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import type { Field } from '@/world/field';
import { ACCELERATION, BRAKING, holding, SLIP_TIME } from './traction';
import { type Foothold, type Frame, type Leg, HIP, newLeg, outward, REACH } from './leg';

const { clamp, degToRad, smoothstep } = MathUtils;

/** Directions of the legs, degrees from straight ahead, around the hull. Every second one makes a tripod. */
const AZIMUTHS = [33, 90, 147, -147, -90, -33];
/** How far from the hull centre a resting foot stands, m. */
export const STANCE = 2.6;
/** How far below its hip level a leg looks for ground, on top of the ride height, m. */
export const BELOW = 1.9;
/** The feet of a tripod land one after another within this time, s. */
const STAGGER = 0.028;
/** Speed of a foot that lost its ground, m/s. */
const HURRY = 14;
/** A robot left alone this long starts to shift its feet, s. */
const BORED = 6;
/** Legs take turns to fidget in this order. */
const FIDGETS = [0, 3, 1, 4, 2, 5];

/** How the hull moves and what the driver does with it. */
export interface Motion extends Frame {
  readonly desired: Vector3;
  readonly braced: boolean;
  readonly velocity: Vector3;
  /** Speed of turning around "up", rad/s. */
  readonly turning: number;
  /** Time left before the feet may take hold again after a jump, s. */
  readonly airborne: number;
  /** Time since the hull came to rest, s. */
  readonly rest: number;
  /** The drill runs. */
  readonly working: boolean;
}

export interface Footfall {
  at: Vector3;
  normal: Vector3;
  rock: Rock;
}

const a = new Vector3();
const b = new Vector3();

/**
 * Six legs walk like an insect: one tripod carries the hull while the other swings, then they change.
 * Every leg looks for ground along a bent line: out, down and back under the hull, so floors, walls, ledges
 * and shafts are all found the same way.
 */
export class Gait {
  readonly legs: Leg[] = AZIMUTHS.map((degrees) => newLeg(degToRad(degrees)));
  /** Feet that touched the ground during the last step of time. */
  readonly footfalls: Footfall[] = [];
  private boredom = 0;
  private fidgets = 0;

  constructor(private readonly planet: Field) {}

  /** Puts the feet of a hull that was just put somewhere on their places; legs without a place hang. */
  reset(frame: Frame, feet: (Vector3 | null)[]): void {
    this.boredom = this.fidgets = 0;
    for (const [i, leg] of this.legs.entries()) {
      leg.goal = null;
      leg.contacts = leg.slip = leg.load = 0;
      leg.stand = null;
      leg.swing = 1;
      outward(frame, leg.azimuth, leg.foot).multiplyScalar(STANCE * 0.8).add(frame.position).addScaledVector(frame.up, -1);
      const point = feet[i];
      if (!point) continue;
      leg.stand = this.footholdAt(point);
      leg.foot.copy(point);
      leg.normal.copy(leg.stand.normal);
    }
  }

  /** Discard lost contacts before they can steer the hull. */
  checkContacts(): void {
    for (const leg of this.legs) {
      if (leg.stand && (!this.isStillThere(leg.stand) || leg.foot.distanceTo(leg.joints[0]) > REACH)) leg.stand = null;
    }
  }

  /** Slow a turn that would sweep a supporting hip past its foot before it can lift. */
  turnLimit(motion: Motion, wanted: number): number {
    let room = 1;
    for (const leg of this.legs) {
      if (!leg.stand || leg.goal) continue;
      const side = outward(motion, leg.azimuth, a).applyAxisAngle(motion.up, wanted * 0.12);
      const offset = b.subVectors(leg.foot, motion.position).projectOnPlane(motion.up);
      const spread = offset.dot(side);
      const lateral = offset.addScaledVector(side, -spread).length();
      const safe = smoothstep(spread, 0.3, 1.2) * (1 - smoothstep(lateral, 1.6, 2.5));
      room = Math.min(room, safe);
    }
    return wanted * (0.45 + 0.55 * room);
  }

  update(dt: number, motion: Motion): void {
    this.footfalls.length = 0;
    const speed = this.predict(motion, 0.25).length() + Math.abs(motion.turning) * STANCE;
    const accelerating = motion.desired.length() > motion.velocity.length() + 0.5;
    const swingTime = clamp(0.85 * tuning.stride / Math.max(speed, 0.1) - 2 * STAGGER, 0.12, accelerating ? 0.16 : 0.34);
    const lead = swingTime / 2 + STAGGER;
    for (const leg of this.legs) this.advance(leg, motion, lead, dt);
    if (motion.airborne > 0) return;

    const turning = Math.abs(motion.turning) > 0.35;
    const patience = motion.rest > 0.25 ? 0.3 : tuning.stride * (accelerating ? 0.25 : 0.5);
    const lags = this.legs.map((leg) => {
      if (!leg.planted || leg.goal) return 0;
      const home = this.home(leg, motion, lead, STANCE);
      const offset = a.subVectors(home, leg.foot);
      const lag = motion.braced ? Math.abs(offset.dot(motion.up)) : offset.projectOnPlane(motion.up).length();
      const reach = leg.foot.distanceTo(leg.joints[0]);
      const projected = this.home(leg, motion, lead, HIP).distanceTo(leg.foot);
      const urgency = Math.max(reach, projected) - (REACH - 0.55);
      if (leg.slip >= SLIP_TIME) return patience + 0.1;
      return Math.max(lag, urgency * 2.4);
    });
    const worst = Math.max(...lags);
    if (worst > patience) {
      const first = lags.indexOf(worst);
      const busy = this.legs.some((leg, i) => leg.goal && i % 2 !== first % 2);
      const support = this.legs.filter((leg) => leg.stand && !leg.goal && leg.stand.hold > 0.5);
      const candidates = this.legs.filter((_, i) => i % 2 === first % 2 && lags[i] > (turning ? patience * 0.4 : 0));
      candidates.sort((one, two) => lags[this.legs.indexOf(two)] - lags[this.legs.indexOf(one)]);
      let rank = 0;
      for (const leg of candidates) {
        if (busy && (!turning || worst < patience * 1.25 || rank)) break;
        if (support.includes(leg) && support.length <= 3) continue;
        if (busy && !this.balanced(support.filter((other) => other !== leg), motion)) continue;
        if (this.lift(leg, motion, swingTime, (rank * STAGGER) / 2)) {
          rank++;
          if (support.includes(leg)) support.splice(support.indexOf(leg), 1);
        }
      }
    }
    this.fidget(dt, motion);
  }

  /** Feet on the rim of a hole can support the hull even without a floor at its centre. */
  spansGap(motion: Motion): boolean {
    return this.balanced(this.legs.filter((leg) => leg.stand && leg.stand.hold > 0.3), motion);
  }

  /** The remaining contacts must surround the hull or brace it against opposite walls. */
  private balanced(feet: Leg[], motion: Motion): boolean {
    for (const leg of feet) {
      if (feet.some((other) => leg.normal.dot(other.normal) < -0.6)) return true;
    }
    if (feet.length < 3) return false;
    // The feet are ordered around the hull. A gap over half a turn leaves it outside.
    return feet.every((leg, i) => {
      a.subVectors(leg.foot, motion.position);
      b.subVectors(feet[(i + 1) % feet.length].foot, motion.position);
      return a.cross(b).dot(motion.up) < 0;
    });
  }

  /** A fixed landing deadline keeps the foot from chasing a moving target. */
  private advance(leg: Leg, motion: Motion, lead: number, dt: number): void {
    const torn = !leg.stand;
    if (motion.airborne > 0) {
      if (torn || motion.airborne < 0.12) this.hang(leg, motion, dt);
      return;
    }
    if (leg.goal) {
      if (torn && leg.swing < 0) leg.swing = 0;
      // Reconsider once, early enough to blend the correction without extending the step.
      const next = leg.swing + dt / leg.swingTime;
      if (leg.swing < 0.25 && next >= 0.25) {
        const left = (1 - leg.swing) * leg.swingTime;
        const hip = this.home(leg, motion, left, HIP);
        if (hip.distanceTo(leg.goal.point) > REACH - 0.15 || !this.isStillThere(leg.goal)) {
          leg.goal = this.findFoothold(leg, motion, left, 0) ?? leg.goal;
        }
      }
      const landing = next >= 1;
      if (!landing || (leg.goal.point.distanceTo(leg.joints[0]) <= REACH && this.isStillThere(leg.goal))) {
        this.swing(leg, leg.goal, motion, dt);
        return;
      }
      this.hang(leg, motion, dt);
    }
    if (leg.stand) return;
    const time = clamp(leg.foot.distanceTo(this.home(leg, motion, 0, STANCE)) / HURRY, 0.12, 0.24);
    if (!this.lift(leg, motion, time, 0, lead)) this.hang(leg, motion, dt);
  }

  private lift(leg: Leg, motion: Motion, time: number, pause: number, lead = time / 2 + STAGGER): boolean {
    const goal = this.findFoothold(leg, motion, time + pause, lead);
    if (!goal || (leg.planted && time < 0.5 && goal.point.distanceTo(leg.foot) < 0.18)) return false;
    leg.goal = goal;
    leg.swing = -pause / time;
    leg.swingTime = time;
    leg.from.copy(leg.foot);
    leg.original.copy(goal.point);
    leg.lift = Math.min(0.65, 0.14 + 0.15 * leg.foot.distanceTo(goal.point));
    const blocked = (part: number): boolean =>
      this.planet.isGround(a.lerpVectors(leg.foot, goal.point, part).addScaledVector(motion.up, leg.lift));
    while (leg.lift < 2 && [0.3, 0.5, 0.7].some(blocked)) leg.lift += 0.2;
    return true;
  }

  private swing(leg: Leg, goal: Foothold, motion: Motion, dt: number): void {
    leg.swing = Math.min(1, leg.swing + dt / leg.swingTime);
    if (leg.swing <= 0) return;
    leg.stand = null;
    const glide = smoothstep(leg.swing, 0.04, 0.96);
    const height = leg.lift * Math.sin(Math.PI * leg.swing) ** 2;
    leg.normal.lerp(goal.normal, glide).normalize();
    const side = outward(motion, leg.azimuth, b);
    const near = clamp(1.6 - leg.from.distanceTo(leg.joints[0]), 0, 1);
    const target = a.lerpVectors(leg.original, goal.point, smoothstep(leg.swing, 0.25, 0.85));
    const bow = Math.min(0.52, leg.from.distanceTo(target) * 0.14);
    leg.foot.lerpVectors(leg.from, target, glide);
    const rise = a.copy(leg.normal).add(motion.up).addScaledVector(side, 3 * near).normalize();
    leg.foot.addScaledVector(rise, height).addScaledVector(side, bow * Math.sin(Math.PI * glide));
    if (leg.swing < 1) return;
    leg.foot.copy(goal.point);
    leg.normal.copy(goal.normal);
    leg.stand = goal;
    leg.goal = null;
    leg.contacts++;
    leg.slip = 0;
    this.footfalls.push({ at: goal.point.clone(), normal: goal.normal.clone(), rock: goal.rock });
  }

  /** In the air the legs trail on the way up, gather at the top and reach for the ground on the way down. */
  private hang(leg: Leg, motion: Motion, dt: number): void {
    const { position, velocity, up } = motion;
    leg.stand = null;
    leg.goal = null;
    leg.swing = 1;
    const rise = velocity.dot(b.copy(position).normalize());
    const rising = smoothstep(rise, 0, 6);
    const falling = smoothstep(-rise, 0, 5);
    outward(motion, leg.azimuth, a).multiplyScalar(2.15 - 0.25 * rising + 0.5 * falling);
    a.add(position).addScaledVector(up, -0.8 - 1.3 * rising - 0.8 * falling);
    leg.foot.addScaledVector(velocity, dt).lerp(a, 1 - Math.exp(-(8 + 2 * Math.abs(Math.cos(leg.azimuth))) * dt));
    leg.normal.lerp(up, 1 - Math.exp(-8 * dt)).normalize();
  }

  private fidget(dt: number, motion: Motion): void {
    const isCalm = motion.rest > BORED && !motion.working && this.legs.every(({ planted, swing }) => planted && swing === 1);
    this.boredom = isCalm ? this.boredom + dt : 0;
    if (this.boredom < 1.4 + 0.9 * (this.fidgets % 3)) return;
    this.lift(this.legs[FIDGETS[this.fidgets++ % FIDGETS.length]], motion, 0.5, 0);
  }

  /** The ground under a planted foot can be dug away or buried. */
  private isStillThere({ point: foot, normal }: Foothold): boolean {
    a.copy(foot).addScaledVector(normal, -0.3);
    b.copy(foot).addScaledVector(normal, 0.35);
    return this.planet.isGround(a) && !this.planet.isGround(b);
  }

  /**
   * Where to stand for a foot that lands after `remaining` seconds, `lead` seconds of travel ahead of its rest.
   * Over a crest the place ahead is too far down, then a nearer one will do. In a pit with loose walls
   * only the floor right under the hull holds.
   */
  private findFoothold(leg: Leg, motion: Motion, remaining: number, lead: number): Foothold | null {
    const nextHip = this.home(leg, motion, remaining + 2 * lead, HIP);
    let score = -Infinity;
    let best: Foothold | null = null;
    for (const [ahead, spread, angle] of [[lead, STANCE, 0], [0, STANCE, 0], [lead, STANCE, 0.24], [lead, STANCE, -0.24], [0, STANCE * 0.7, 0]]) {
      const found = this.feel(leg, motion, remaining, ahead, spread, angle);
      if (!found) continue;
      const crowded = this.legs.some((other) => other !== leg && (other.goal?.point ?? other.foot).distanceToSquared(found.point) < 0.49);
      const stretch = Math.max(0, nextHip.distanceTo(found.point) - REACH + 0.2);
      const knee = a.lerpVectors(nextHip, found.point, 0.5).addScaledVector(motion.up, 1.2);
      const clearance = this.planet.isGround(knee) ? 0.5 : 0;
      const value = found.hold - stretch - clearance - (crowded ? 1 : 0) - Math.abs(angle);
      if (value > score) {
        score = value;
        best = found;
      }
      if (score >= 0.99) break;
    }
    return best;
  }

  /** Average travel velocity while accelerating or braking. */
  private predict(motion: Motion, time: number): Vector3 {
    if (!time) return motion.velocity;
    const change = motion.desired.clone().sub(motion.velocity);
    if (!motion.braced) change.projectOnPlane(motion.up);
    const rate = change.dot(motion.velocity) < 0 ? BRAKING : ACCELERATION;
    const duration = Math.min(time, change.length() / rate);
    return change.setLength(rate * duration * (1 - duration / (2 * time))).add(motion.velocity);
  }

  private home(leg: Leg, motion: Motion, time: number, spread: number): Vector3 {
    const side = outward(motion, leg.azimuth, new Vector3()).applyAxisAngle(motion.up, motion.turning * time);
    return side.multiplyScalar(spread).add(motion.position).addScaledVector(this.predict(motion, time), time);
  }

  private feel(leg: Leg, motion: Motion, remaining: number, lead: number, spread: number, angle: number): Foothold | null {
    const { position, up } = motion;
    const velocity = this.predict(motion, remaining + lead);
    const side = outward(motion, leg.azimuth, new Vector3()).applyAxisAngle(up, motion.turning * (remaining + lead) + angle);
    const centre = position.clone().addScaledVector(velocity, remaining + lead);
    const path = [
      position,
      centre.clone().addScaledVector(side, spread).addScaledVector(up, -0.35),
      centre.clone().addScaledVector(side, spread).addScaledVector(up, -tuning.ride - BELOW),
      centre.clone().addScaledVector(side, 0.2).addScaledVector(up, -tuning.ride - BELOW + 0.4),
    ];
    const hip = this.home(leg, motion, remaining, HIP);
    for (let i = 1; i < path.length; i++) {
      const hit = this.planet.cast(path[i - 1], path[i]);
      if (hit === null) continue;
      const point = path[i - 1].clone().lerp(path[i], hit);
      if (point.distanceTo(hip) > REACH - 0.15) return null;
      return this.footholdAt(point);
    }
    return null;
  }

  private footholdAt(point: Vector3): Foothold {
    const normal = this.planet.normal(point, new Vector3());
    const rock = this.planet.rockAt(point);
    return { point, normal, rock, hold: holding(point, normal, rock) };
  }
}
