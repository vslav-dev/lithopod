import { MathUtils, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { tuning } from '@/config/tuning';
import type { Robot } from '@/robot/robot';
import type { Field } from '@/world/field';

const { clamp, degToRad, smoothstep } = MathUtils;
/** How high above the hull the camera looks, m. */
const RAISE = 2.2;
/** On ground flatter than the first angle the view stays level, on ground steeper than the second it leans in full. */
const LEVEL = degToRad(12);
const STEEP = degToRad(35);

/** Third-person camera whose idea of "up" follows the ground the robot stands on. */
export class CameraRig {
  readonly camera = new PerspectiveCamera(62, 1, 0.15, 20_000);
  /** Where the driver looks. */
  readonly look = new Vector3(0, 0, 1);
  /** Up on the screen. */
  readonly top = new Vector3(0, 1, 0);
  /** The point the camera turns around. */
  readonly pivot = new Vector3();
  readonly up = new Vector3(0, 1, 0);
  private readonly heading = new Vector3(0, 0, 1);
  private pitch = -0.22;
  private wanted = 8;
  private distance = 8;
  private shake = 0;

  constructor(
    private readonly planet: Field,
    private readonly robot: Robot,
  ) {
    this.reset();
  }

  /** Stands behind the robot that was just put somewhere. */
  reset(): void {
    const { robot } = this;
    this.up.copy(robot.position).normalize();
    this.heading.copy(robot.forward);
    this.pivot.copy(robot.position).addScaledVector(this.up, RAISE);
    this.pitch = -0.22;
    this.aim();
  }

  turn(dx: number, dy: number): void {
    const scale = 0.0022 * tuning.mouse;
    this.heading.applyAxisAngle(this.up, -dx * scale);
    this.pitch = clamp(this.pitch - dy * scale, -Math.PI / 2, 1.35);
  }

  zoom(delta: number): void {
    this.wanted = clamp(this.wanted * Math.exp(delta * 0.001), 3.5, 18);
  }

  hit(strength: number): void {
    this.shake = Math.min(0.5, Math.max(this.shake, strength));
  }

  update(dt: number): void {
    const { position } = this.robot;
    // The view turns together with the ground, so walking onto a wall keeps the wall under the feet.
    const ground = position.clone().normalize();
    const lean = tuning.cameraTilt * smoothstep(ground.angleTo(this.robot.up), LEVEL, STEEP);
    const goal = ground.lerp(this.robot.up, lean).normalize();
    const old = this.up.clone();
    this.up.lerp(goal, 1 - Math.exp(-3.5 * dt)).normalize();
    this.heading.applyQuaternion(new Quaternion().setFromUnitVectors(old, this.up));
    this.aim();

    const raised = position.clone().addScaledVector(this.up, RAISE + 0.5);
    const roof = this.planet.cast(position, raised);
    const pivot = position.clone().addScaledVector(this.up, roof === null ? RAISE : Math.max(0.2, (RAISE + 0.5) * roof - 0.5));
    // Along the ground the camera keeps up at once, up and down it is soft: steps must not shake the picture.
    const lag = pivot.sub(this.pivot);
    const rise = lag.dot(this.up);
    lag.addScaledVector(this.up, -rise);
    this.pivot.addScaledVector(lag, 1 - Math.exp(-22 * dt)).addScaledVector(this.up, rise * (1 - Math.exp(-9 * dt)));

    const free = this.freeWay();
    this.distance = free < this.distance ? free : this.distance + (free - this.distance) * (1 - Math.exp(-4 * dt));
    this.shake *= Math.exp(-6 * dt);
    const tremble = new Vector3().randomDirection().multiplyScalar(this.shake * 0.25);
    this.camera.position.copy(this.pivot).addScaledVector(this.look, -this.distance).add(tremble);
    this.camera.up.copy(this.top);
    this.camera.lookAt(this.camera.position.clone().add(this.look));
    this.camera.updateMatrixWorld();
  }

  private aim(): void {
    this.heading.addScaledVector(this.up, -this.heading.dot(this.up)).normalize();
    const [level, rise] = [Math.cos(this.pitch), Math.sin(this.pitch)];
    this.look.copy(this.heading).multiplyScalar(level).addScaledVector(this.up, rise);
    this.top.copy(this.up).multiplyScalar(level).addScaledVector(this.heading, -rise);
  }

  /** How far back the camera fits: a few parallel lines instead of one, so it does not cut corners. */
  private freeWay(): number {
    const side = new Vector3().crossVectors(this.look, this.top);
    let free = this.wanted;
    for (const [x, y] of [[0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35]]) {
      const shift = side.clone().multiplyScalar(x).addScaledVector(this.top, y);
      const to = this.pivot.clone().add(shift).addScaledVector(this.look, -this.wanted);
      const hit = this.planet.cast(this.pivot, to);
      if (hit !== null) free = Math.min(free, hit * this.wanted - 0.25);
    }
    return Math.max(0.4, free);
  }
}
