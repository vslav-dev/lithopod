import { MathUtils, Vector3 } from 'three';
import { type Rock, ROCKS } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import type { Planet } from '@/world/planet';
import { type Foothold, type Frame, type Leg, newLeg, outward, REACH } from './leg';

const { clamp, degToRad, smoothstep } = MathUtils;

/** Directions of the legs, degrees from straight ahead, around the hull. Every second one makes a tripod. */
const AZIMUTHS = [33, 90, 147, -147, -90, -33];
/** How far from the hull centre a resting foot stands, m. */
export const STANCE = 2.6;
/** How far below its hip level a leg looks for ground, on top of the ride height, m. */
export const BELOW = 1.9;
/** The feet of a tripod land one after another within this time, s. */
const STAGGER = 0.05;
/** Speed of a foot that lost its ground, m/s. */
const HURRY = 14;
/** A robot left alone this long starts to shift its feet, s. */
const BORED = 6;
/** Legs take turns to fidget in this order. */
const FIDGETS = [0, 3, 1, 4, 2, 5];

/** How the hull moves and what the driver does with it. */
export interface Motion extends Frame {
  readonly velocity: Vector3;
  /** Speed of turning around "up", rad/s. */
  readonly turning: number;
  /** Time left before the feet may take hold again after a jump, s. */
  readonly airborne: number;
  /** Time since the driver last wanted to go, s. */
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

  constructor(private readonly planet: Planet) {}

  /** Hangs the legs under a hull that was just put somewhere. */
  reset(frame: Frame): void {
    for (const leg of this.legs) {
      leg.planted = false;
      leg.stand = null;
      leg.swing = 1;
      outward(frame, leg.azimuth, leg.foot).multiplyScalar(STANCE * 0.8).add(frame.position).addScaledVector(frame.up, -1);
    }
  }

  update(dt: number, motion: Motion): void {
    this.footfalls.length = 0;
    const speed = motion.velocity.length() + Math.abs(motion.turning) * STANCE;
    // A foot stands while the other tripod swings, plus the spread of both landings.
    const swingTime = clamp(tuning.stride / Math.max(speed, 0.1) - 2 * STAGGER, 0.14, 0.34);
    // It lands as far ahead of its resting place as it will trail behind it before the next step.
    const lead = swingTime / 2 + STAGGER;
    const lags = this.legs.map((leg) => this.move(leg, motion, lead, dt));

    // A standing robot tidies its feet up, a walking one lets them trail.
    const patience = motion.rest > 0.25 ? 0.3 : tuning.stride * 0.5;
    const need = [0, 1].map((tripod) => Math.max(...lags.filter((_, i) => i % 2 === tripod)));
    const tripod = need[0] >= need[1] ? 0 : 1;
    const isOtherBusy = this.legs.some(({ swing }, i) => i % 2 !== tripod && swing < 1);
    if (need[tripod] > patience && !isOtherBusy) {
      this.legs
        .filter((_, i) => i % 2 === tripod && lags[i] > patience * 0.4)
        .sort((one, two) => one.foot.dot(motion.velocity) - two.foot.dot(motion.velocity))
        .forEach((leg, rank) => this.lift(leg, motion, swingTime, (rank * STAGGER) / 2));
    }
    this.fidget(dt, motion);
  }

  /** Moves one foot and returns how far it is from where it should be, m; 0 when it cannot step. */
  private move(leg: Leg, motion: Motion, lead: number, dt: number): number {
    const isTorn = !leg.planted || !this.isStillThere(leg) || leg.foot.distanceTo(leg.joints[0]) > REACH;
    if (motion.airborne > 0) {
      // The feet push off until the legs are straight.
      if (isTorn || motion.airborne < 0.12) this.hang(leg, motion, dt);
      return 0;
    }
    if (leg.swing < 1) {
      if (leg.swing <= 0 && isTorn) leg.swing = 0;
      const remaining = (1 - leg.swing) * leg.swingTime;
      const goal = this.findFoothold(leg, motion, remaining, lead);
      if (goal) this.swing(leg, goal, motion, dt);
      else if (leg.swing > 0 || isTorn) this.hang(leg, motion, dt);
      else leg.swing = 1;
      return 0;
    }
    const goal = this.findFoothold(leg, motion, 0, lead);
    if (isTorn && goal) {
      leg.stand = goal;
      this.lift(leg, motion, clamp(leg.foot.distanceTo(goal.point) / HURRY, 0.12, 0.3), 0);
      return 0;
    }
    if (isTorn) this.hang(leg, motion, dt);
    return goal && !isTorn ? leg.foot.distanceTo(goal.point) : 0;
  }

  /** Starts a step after a pause. */
  private lift(leg: Leg, motion: Motion, time: number, pause: number): void {
    leg.swing = -pause / time;
    leg.swingTime = time;
    leg.from.copy(leg.foot);
    leg.aim.copy(this.findFoothold(leg, motion, time + pause, time / 2)?.point ?? leg.foot);
    leg.lift = Math.min(0.6, 0.24 + 0.12 * leg.foot.distanceTo(leg.aim));
    const isBlocked = (part: number): boolean =>
      this.planet.isGround(a.lerpVectors(leg.foot, leg.aim, part).addScaledVector(motion.up, leg.lift));
    while (leg.lift < 2 && [0.3, 0.5, 0.7].some(isBlocked)) leg.lift += 0.2;
  }

  /** The foot peels off quickly, glides over and comes down almost straight. */
  private swing(leg: Leg, goal: Foothold, motion: Motion, dt: number): void {
    leg.swing = Math.min(1, leg.swing + dt / leg.swingTime);
    if (leg.swing <= 0) return;
    leg.planted = false;
    leg.stand = goal;
    leg.aim.lerp(goal.point, 1 - Math.exp(-25 * dt));
    // The foot does not land until it is over the place.
    if (leg.aim.distanceTo(goal.point) > 0.2) leg.swing = Math.min(leg.swing, 0.95);
    const glide = smoothstep(leg.swing, 0.05, 0.92);
    const height = leg.lift * Math.sin(Math.PI * leg.swing ** 0.8);
    leg.normal.lerp(goal.normal, glide).normalize();
    // Bowed outwards, the leg does not fold up when it passes its hip. A foot next to the hip leaves sideways.
    const side = outward(motion, leg.azimuth, b);
    const near = clamp(1.6 - leg.from.distanceTo(leg.joints[0]), 0, 1);
    const rise = a.copy(leg.normal).add(motion.up).addScaledVector(side, 3 * near).normalize();
    leg.foot.lerpVectors(leg.from, leg.aim, glide).addScaledVector(rise, height).addScaledVector(side, 0.65 * Math.sin(Math.PI * glide));
    if (leg.swing < 1) return;
    leg.foot.copy(goal.point);
    leg.normal.copy(goal.normal);
    leg.planted = true;
    this.footfalls.push({ at: goal.point, normal: goal.normal, rock: goal.rock });
  }

  /** In the air the legs trail on the way up, gather at the top and reach for the ground on the way down. */
  private hang(leg: Leg, motion: Motion, dt: number): void {
    const { position, velocity, up } = motion;
    leg.planted = false;
    leg.stand = null;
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
  private isStillThere({ foot, normal }: Leg): boolean {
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
    let best: Foothold | null = null;
    for (const [ahead, spread] of [[lead, STANCE], [0, STANCE], [0, STANCE * 0.7]]) {
      const found = this.feel(leg, motion, remaining, ahead, spread);
      if (found && found.hold > (best?.hold ?? -1)) best = found;
      if (best && best.hold > 0.5) break;
    }
    return best;
  }

  private feel(leg: Leg, motion: Motion, remaining: number, lead: number, spread: number): Foothold | null {
    const { position, velocity, up } = motion;
    const side = outward(motion, leg.azimuth, new Vector3());
    const centre = position.clone().addScaledVector(velocity, remaining + lead);
    const path = [
      position,
      centre.clone().addScaledVector(side, spread).addScaledVector(up, -0.35),
      centre.clone().addScaledVector(side, spread).addScaledVector(up, -tuning.ride - BELOW),
      centre.clone().addScaledVector(side, 0.2).addScaledVector(up, -tuning.ride - BELOW + 0.4),
    ];
    const hip = leg.joints[0].clone().addScaledVector(velocity, remaining);
    for (let i = 1; i < path.length; i++) {
      const hit = this.planet.cast(path[i - 1], path[i]);
      if (hit === null) continue;
      const point = path[i - 1].clone().lerp(path[i], hit);
      if (point.distanceTo(hip) > REACH - 0.15) return null;
      const normal = this.planet.normal(point, new Vector3());
      const rock = this.planet.rockAt(point);
      const steep = Math.acos(clamp(normal.dot(a.copy(point).normalize()), -1, 1));
      const grip = degToRad(ROCKS[rock].grip);
      return { point, normal, rock, hold: 1 - smoothstep(steep, grip - 0.2, grip) };
    }
    return null;
  }
}
