import { MathUtils, Vector3 } from 'three';
import { type Rock, ROCKS } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import type { Field } from '@/world/field';
import type { Frame, Leg } from './leg';

const { clamp } = MathUtils;
/** Effective number of loaded feet needed to support the hull. */
export const ENOUGH = 2.4;
/** Motor limits on firm ground, m/s². */
export const ACCELERATION = 15;
export const BRAKING = 18;
export const SLIP_TIME = 0.14;
const direction = new Vector3();
const from = new Vector3();
const to = new Vector3();

/** Fraction of weight the slope can hold, independent of the tangential grip. */
export function holding(point: Vector3, normal: Vector3, rock: Rock): number {
  const steep = Math.acos(clamp(normal.dot(from.copy(point).normalize()), -1, 1));
  const grip = MathUtils.degToRad(ROCKS[rock].grip);
  return 1 - MathUtils.smoothstep(steep, grip - 0.2, grip);
}

/** A patch of loose rock keeps the same strength until the next footfall. */
function patch(index: number, contacts: number): number {
  const seed = Math.imul(contacts, 0x9e3779b1) ^ Math.imul(index + 1, 0x85ebca6b);
  return 1 + 0.35 * (Math.imul(seed ^ (seed >>> 16), 0x45d9f3b) / 0x80000000);
}

/** Move the contact along the surface, never across a gap. */
function slide(planet: Field, leg: Leg, dt: number): void {
  const { stand, foot, normal } = leg;
  if (!stand) return;
  const step = Math.min(dt, SLIP_TIME - leg.slip);
  leg.slip += step;
  from.copy(direction).projectOnPlane(normal).setLength(-1.5 * step).add(foot);
  to.copy(from).addScaledVector(normal, -0.12);
  from.addScaledVector(normal, 0.12);
  const hit = planet.cast(from, to);
  if (hit === null) {
    leg.stand = null;
    return;
  }
  foot.lerpVectors(from, to, hit);
  stand.point.copy(foot);
  planet.normal(foot, normal);
  stand.normal.copy(normal);
  stand.rock = planet.rockAt(foot);
  stand.hold = holding(foot, normal, stand.rock);
}

/** Share the requested acceleration between the loaded feet, in the local tangent plane. */
export function accelerate(planet: Field, frame: Frame, legs: Leg[], across: Vector3, wish: Vector3, braced: boolean, dt: number): void {
  direction.subVectors(wish, across);
  const demand = Math.min(direction.length() / dt, direction.dot(across) < 0 ? BRAKING : ACCELERATION);
  direction.normalize();
  let capacity = 0;
  let weight = 0;
  let weakest: Leg | null = null;
  let excess = 0;
  let lost = 0;
  for (const [i, leg] of legs.entries()) {
    const { stand, goal } = leg;
    leg.load = 0;
    if (!stand || !stand.hold) continue;
    const pressure = braced ? 11 : tuning.gravity;
    const grip = ROCKS[stand.rock].traction;
    const loose = grip < 1.5;
    const limit = pressure * grip * (loose ? patch(i, leg.contacts) : 1);
    const arm = from.subVectors(leg.foot, frame.position).dot(direction);
    const load = stand.hold * (goal ? 0.4 : 1) * clamp(1 - arm * demand * 0.01, 0.5, 1.5);
    weight += load;
    leg.load = load;
    capacity += load * limit;
    // Neighbouring feet take over from the first one to lose purchase.
    const overload = demand - limit;
    if (loose && !goal && leg.slip < SLIP_TIME && overload > excess) {
      weakest = leg;
      excess = overload;
      lost = load * limit;
    }
  }
  if (weakest) {
    slide(planet, weakest, dt);
    const retained = weakest.stand ? 0.55 : 0;
    weakest.load *= retained;
    capacity -= lost * (1 - retained);
  }
  const available = capacity / Math.max(ENOUGH, weight);
  across.addScaledVector(direction, Math.min(demand, available) * dt);
}
