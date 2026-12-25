import { MathUtils, Vector3 } from 'three';
import type { Motion } from './gait';
import { type Frame, HIP, type Leg, outward, REACH } from './leg';

const { smoothstep } = MathUtils;

/** Follows a target with some overshoot, like a mass on a spring. */
class Spring {
  readonly value = new Vector3();
  readonly speed = new Vector3();

  constructor(
    private readonly stiffness: number,
    private readonly damping: number,
  ) {}

  pull(target: Vector3, dt: number): void {
    this.speed.addScaledVector(target, this.stiffness * dt).addScaledVector(this.value, -this.stiffness * dt);
    this.speed.multiplyScalar(Math.exp(-this.damping * dt));
    this.value.addScaledVector(this.speed, dt);
  }

  stop(): void {
    this.value.set(0, 0, 0);
    this.speed.set(0, 0, 0);
  }
}

/**
 * The hull as it is seen: the simulated one plus its weight. It sways over the feet that carry it, leans into
 * its speed, nods after the driver's look, sinks when it lands and breathes when it rests. The legs hang on
 * this hull, so every one of these moves bends them too.
 */
export class Body implements Frame {
  readonly position = new Vector3();
  readonly up = new Vector3(0, 1, 0);
  readonly forward = new Vector3(0, 0, 1);
  readonly right = new Vector3(1, 0, 0);
  /** Offset of the hull, m. */
  private readonly shift = new Spring(150, 13);
  /** What is added to "up". */
  private readonly tilt = new Spring(90, 10);
  private readonly velocity = new Vector3();
  private time = 0;

  reset(motion: Motion): void {
    this.shift.stop();
    this.tilt.stop();
    this.velocity.set(0, 0, 0);
    this.settle(motion);
  }

  /** A blow, m/s. */
  hit(blow: Vector3): void {
    this.shift.speed.add(blow);
  }

  update(dt: number, motion: Motion, legs: Leg[], steps: number, look: Vector3): void {
    const { position, velocity, up, forward, rest, working } = motion;
    this.time += dt;

    const planted = legs.filter((leg) => leg.planted);
    const sway = new Vector3();
    const weight = planted.reduce((sum, leg) => sum + leg.load, 0);
    if (weight > 0) {
      for (const { foot, load } of planted) sway.addScaledVector(foot, load / weight);
      sway.sub(position).addScaledVector(up, -sway.dot(up)).multiplyScalar(0.1).clampLength(0, 0.12);
    }

    const push = velocity.clone().sub(this.velocity).divideScalar(dt).clampLength(0, 30);
    this.velocity.copy(velocity);
    const lean = push.multiplyScalar(0.01).addScaledVector(velocity, 0.007);
    lean.addScaledVector(up, -lean.dot(up));
    // The side without a foot sinks a little.
    lean.addScaledVector(sway, -0.5).addScaledVector(forward, -0.16 * look.dot(up));

    const calm = working ? 0 : smoothstep(rest, 0.3, 1.5);
    const height = 0.03 * calm * Math.sin(this.time * 1.8) - (working ? 0.16 : 0);
    const recoil = working ? -0.08 + 0.02 * Math.sin(this.time * 61) : 0;
    this.shift.speed.addScaledVector(up, -0.16 * steps);
    this.shift.pull(sway.addScaledVector(up, height).addScaledVector(look, recoil), dt);
    let room = 0.4;
    for (const leg of planted) {
      const hip = outward(motion, leg.azimuth, sway).multiplyScalar(HIP).add(position);
      room = Math.min(room, Math.max(0, REACH - hip.distanceTo(leg.foot)));
    }
    this.shift.value.clampLength(0, room);
    this.tilt.pull(lean, dt);
    this.settle(motion);
  }

  private settle({ position, up, forward }: Motion): void {
    this.position.copy(position).add(this.shift.value);
    this.up.copy(up).add(this.tilt.value).normalize();
    this.forward.copy(forward).addScaledVector(this.up, -forward.dot(this.up)).normalize();
    this.right.crossVectors(this.forward, this.up);
  }
}
