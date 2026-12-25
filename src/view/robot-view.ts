import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  Quaternion,
  SphereGeometry,
  SpotLight,
  Vector2,
  Vector3,
} from 'three';
import { HIP } from '@/robot/leg';
import type { Robot } from '@/robot/robot';
import { LegView } from './leg-view';
import { type Skylight, skylit } from './skylit';

const FORWARD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
/** Directions of the four side thrusters in the hull: right, left, back and ahead. */
const NOZZLES = [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1)];

/** The walker: a hull with one eye, a turret with the drill, and six legs that follow the simulated joints. */
export class RobotView {
  readonly group = new Group();
  /** Where the drill beam starts, in world space. */
  readonly muzzle = new Vector3();
  private readonly hull = new Group();
  private readonly turret = new Group();
  private readonly jets: Mesh<ConeGeometry, MeshBasicMaterial>[] = [];
  private readonly legs: LegView[];
  private readonly lamp = new SpotLight(0xffe6c0, 0, 48, 0.68, 0.8, 1.7);
  private readonly fill = new PointLight(0xbfd4ff, 0, 12, 1.4);
  private readonly eye: MeshStandardMaterial;

  constructor(
    private readonly robot: Robot,
    skylight: Skylight,
  ) {
    const metal = (color: number, roughness: number, metalness: number): MeshStandardMaterial =>
      skylit(new MeshStandardMaterial({ color, roughness, metalness, flatShading: true }), skylight, 'metal');
    const shell = metal(0xd8d5cc, 0.55, 0.15);
    const dark = metal(0x2b2f38, 0.5, 0.5);
    const accent = metal(0xe2752a, 0.5, 0.1);
    this.eye = new MeshStandardMaterial({ color: 0x000000, emissive: new Color(0x7fe9ff), emissiveIntensity: 5 });

    this.buildHull(shell, dark, accent);
    this.buildTurret(shell, dark);
    this.buildNozzles(dark);
    const painted = metal(0xffffff, 0.52, 0.25);
    painted.vertexColors = true;
    this.legs = robot.legs.map(() => new LegView(this.group, painted));

    this.lamp.castShadow = true;
    this.lamp.shadow.mapSize.set(1024, 1024);
    this.lamp.shadow.camera.near = 0.4;
    this.lamp.shadow.bias = -0.002;
    this.lamp.shadow.normalBias = 0.05;
    this.group.add(this.hull, this.turret, this.lamp, this.lamp.target, this.fill);
  }

  /** Shows the pose of this moment. `aim` is what the drill points at, `work` is 1 while it runs, `sky` is 0 in the dark. */
  update(dt: number, aim: Vector3, work: number, sky: number, time: number): void {
    const { body, legs } = this.robot;
    const { position, up, forward, right } = body;
    this.hull.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, up, forward.clone().negate()));
    this.hull.position.copy(position);

    this.turret.position.copy(position).addScaledVector(up, 0.5).addScaledVector(forward, 0.12);
    const toAim = aim.clone().sub(this.turret.position).normalize();
    // Straight down or up the hull's own up says nothing about how to turn, its forward does.
    const top = up.clone().addScaledVector(forward, -toAim.dot(up));
    const pose = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(), toAim.clone().negate(), top));
    this.turret.quaternion.slerp(pose, 1 - Math.exp(-18 * dt));
    const barrel = FORWARD.clone().applyQuaternion(this.turret.quaternion);
    this.muzzle.copy(this.turret.position).addScaledVector(barrel, 0.95);
    this.eye.emissiveIntensity = 4 + work * (3 + 2 * Math.sin(time * 40));

    this.lamp.position.copy(this.turret.position).addScaledVector(up, 0.25).addScaledVector(barrel, 0.8);
    // The lamp dims itself on near ground, otherwise a wall in front of the robot would be plain white;
    // across a big hall it shines brighter, otherwise nobody would see how big it is.
    const reach = Math.min(28, this.lamp.position.distanceTo(aim));
    const power = (6 + 1.5 * reach ** 1.7) * (2.6 - 1.6 * sky);
    this.fill.intensity += (3 * (1 - sky) - this.fill.intensity) * (1 - Math.exp(-3 * dt));
    this.lamp.intensity += (power - this.lamp.intensity) * (1 - Math.exp(-5 * dt));
    this.lamp.target.position.copy(this.lamp.position).addScaledVector(barrel, 10);
    this.fill.position.copy(position).addScaledVector(up, 1.9).addScaledVector(forward, -0.6);

    this.legs.forEach((view, i) => view.update(legs[i]));
    this.showJets();
  }

  /** Thrusters that fire now: where the gas comes out and where it goes, in world space. */
  get exhausts(): { at: Vector3; way: Vector3 }[] {
    return this.jets
      .filter(({ visible }) => visible)
      .map(({ parent }) => ({ at: parent!.getWorldPosition(new Vector3()), way: UP.clone().applyQuaternion(parent!.getWorldQuaternion(new Quaternion())) }));
  }

  /** The nozzles that look away from the push breathe fire, each as much as it helps. */
  private showJets(): void {
    const push = this.robot.thrust.clone().applyQuaternion(this.hull.quaternion.clone().invert());
    const strongest = Math.max(1, push.length());
    this.hull.updateMatrixWorld();
    this.jets.forEach((jet, i) => {
      const share = -push.dot(NOZZLES[i]) / strongest;
      jet.visible = share > 0.25;
      jet.scale.set(1, share * (0.7 + 0.5 * Math.random()), 1);
    });
  }

  private add(parent: Group, geometry: BufferGeometry, material: MeshStandardMaterial): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  private buildHull(shell: MeshStandardMaterial, dark: MeshStandardMaterial, accent: MeshStandardMaterial): void {
    const outline = [
      [0, -0.34], [0.34, -0.32], [0.6, -0.12], [0.66, 0.02], [0.6, 0.14], [0.42, 0.34], [0.2, 0.43], [0, 0.45],
    ].map(([x, y]) => new Vector2(x, y));
    this.add(this.hull, new LatheGeometry(outline, 12), shell).scale.set(1, 1, 1.12);
    this.add(this.hull, new CylinderGeometry(0.7, 0.7, 0.1, 12), dark).scale.set(1, 1, 1.12);
    this.add(this.hull, new CylinderGeometry(0.3, 0.42, 0.2, 10), dark).position.y = -0.36;
    for (const { azimuth } of this.robot.legs) {
      const socket = this.add(this.hull, new CylinderGeometry(0.17, 0.19, 0.3, 10), dark);
      socket.position.set(Math.sin(azimuth) * HIP, 0, -Math.cos(azimuth) * HIP);
    }
    const pack = this.add(this.hull, new BoxGeometry(0.62, 0.34, 0.34), accent);
    pack.position.set(0, 0.2, 0.62);
    pack.rotation.x = 0.35;
    const mast = this.add(this.hull, new CylinderGeometry(0.012, 0.02, 0.85, 5), dark);
    mast.position.set(0.24, 0.75, 0.55);
    mast.rotation.x = 0.2;
    const tip = this.add(this.hull, new SphereGeometry(0.035, 6, 5), this.eye);
    tip.position.set(0.24, 1.17, 0.635);
  }

  private buildNozzles(dark: MeshStandardMaterial): void {
    const glow = new MeshBasicMaterial({ color: 0x9fd8ff, blending: AdditiveBlending, transparent: true, depthWrite: false });
    glow.color.multiplyScalar(1.6);
    for (const way of NOZZLES) {
      const nozzle = this.add(this.hull, new CylinderGeometry(0.075, 0.045, 0.13, 8), dark);
      nozzle.position.copy(way).multiplyScalar(0.62).setY(0.2);
      nozzle.quaternion.setFromUnitVectors(UP, way);
      // The wide end sits in the nozzle, the tip points away.
      const jet = new Mesh(new ConeGeometry(0.06, 0.7, 8, 1, true).translate(0, 0.38, 0), glow);
      jet.visible = false;
      nozzle.add(jet);
      this.jets.push(jet);
    }
  }

  private buildTurret(shell: MeshStandardMaterial, dark: MeshStandardMaterial): void {
    this.add(this.turret, new SphereGeometry(0.27, 10, 8), shell);
    const lens = this.add(this.turret, new SphereGeometry(0.13, 12, 10), this.eye);
    lens.position.set(0, 0.06, 0.2);
    for (const x of [-0.24, 0.24]) {
      const cheek = this.add(this.turret, new BoxGeometry(0.1, 0.2, 0.5), dark);
      cheek.position.set(x, -0.04, 0.12);
    }
    const barrel = this.add(this.turret, new CylinderGeometry(0.05, 0.08, 0.7, 8), dark);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, -0.13, 0.5);
  }
}
