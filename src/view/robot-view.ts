import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  LatheGeometry,
  MathUtils,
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
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { HIP } from '@/robot/leg';
import type { Robot } from '@/robot/robot';
import { LegsView } from './legs-view';
import { coat, FRAME, PAINT, robotMetal, RUBBER, SHELL, STEEL } from './robot-metal';
import type { Skylight } from './skylit';

const FORWARD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);
/** Four side thrusters in the hull that look right, left, back and ahead. */
const NOZZLES = [new Vector3(1, 0, 0), new Vector3(-1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, 0, -1)].map((way) => ({
  way,
  at: way.clone().multiplyScalar(way.z > 0 ? 0.755 : 0.62).setY(way.z > 0 ? -0.1 : 0.2),
  turn: new Quaternion().setFromUnitVectors(UP, way),
}));

/** The walker: a hull with one eye, a turret with the drill, and six legs that follow the simulated joints. */
export class RobotView {
  readonly group = new Group();
  /** Where the drill beam starts, in world space. */
  readonly muzzle = new Vector3();
  private readonly hull = new Group();
  private readonly turret = new Group();
  private readonly jets: Mesh<ConeGeometry, MeshBasicMaterial>[] = [];
  private readonly legs: LegsView;
  private readonly lamp = new SpotLight(0xffe6c0, 0, 48, 0.68, 0.8, 1.7);
  private readonly beacon = new PointLight(0xb9e3ff, 0, 16, 1.8);
  private readonly bulb = new MeshBasicMaterial({ color: 0x73c9e5 });
  private readonly eye: MeshStandardMaterial;

  constructor(
    private readonly robot: Robot,
    private readonly skylight: Skylight,
  ) {
    const metal = robotMetal(skylight);
    this.eye = new MeshStandardMaterial({ color: 0x000000, emissive: new Color(0x7fe9ff), emissiveIntensity: 5 });
    this.buildHull(metal);
    this.buildTurret(metal);
    this.buildJets();
    this.legs = new LegsView(robot.legs, metal);

    this.lamp.castShadow = true;
    this.lamp.shadow.mapSize.set(1024, 1024);
    this.lamp.shadow.camera.near = 0.4;
    this.lamp.shadow.bias = -0.002;
    this.lamp.shadow.normalBias = 0.05;
    this.beacon.castShadow = true;
    this.beacon.shadow.needsUpdate = true;
    this.beacon.shadow.mapSize.set(512, 512);
    this.beacon.shadow.camera.near = 0.12;
    this.beacon.shadow.bias = -0.0006;
    this.beacon.shadow.normalBias = 0.018;
    this.beacon.shadow.intensity = 0.9;
    this.group.add(this.hull, this.turret, this.legs.group, this.lamp, this.lamp.target);
  }

  /** Shows the pose of this moment. `aim` is what the drill points at, `work` is 1 while it runs, `sky` is 0 in the dark. */
  update(dt: number, aim: Vector3, work: number, sky: number, time: number): void {
    const { position, up, forward, right } = this.robot.body;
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
    // The hull is at the origin while the first chunks load.
    const sunHeight = position.dot(this.skylight.sun) / Math.max(1, position.length());
    const daylight = sky * MathUtils.smoothstep(sunHeight, -0.18, 0.18);
    const darkness = 1 - MathUtils.smoothstep(daylight, 0.16, 0.78);
    const strength = 32;
    this.beacon.intensity += (strength * darkness - this.beacon.intensity) * (1 - Math.exp(-4 * dt));
    // Keep the light count constant to avoid recompiling shaders at cave entrances.
    if (darkness === 0 && this.beacon.intensity < 0.05) this.beacon.intensity = 0;
    this.beacon.shadow.autoUpdate = this.beacon.intensity > 0;
    this.bulb.color.setHex(0x73c9e5).multiplyScalar(0.8 + 18 * this.beacon.intensity / strength);
    this.lamp.intensity += (power - this.lamp.intensity) * (1 - Math.exp(-5 * dt));
    this.lamp.target.position.copy(this.lamp.position).addScaledVector(barrel, 10);

    this.legs.update(position);
    this.showJets();
  }

  /** Thrusters that fire now: where the gas comes out and where it goes, in world space. */
  get exhausts(): { at: Vector3; way: Vector3 }[] {
    return this.jets
      .filter(({ visible }) => visible)
      .map((jet) => ({ at: jet.getWorldPosition(new Vector3()), way: UP.clone().applyQuaternion(jet.getWorldQuaternion(new Quaternion())) }));
  }

  /** The nozzles that look away from the push breathe fire, each as much as it helps. */
  private showJets(): void {
    const push = this.robot.thrust.clone().applyQuaternion(this.hull.quaternion.clone().invert());
    const strongest = Math.max(1, push.length());
    this.hull.updateMatrixWorld();
    this.jets.forEach((jet, i) => {
      const share = -push.dot(NOZZLES[i].way) / strongest;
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

  private buildHull(metal: MeshStandardMaterial): void {
    const outline = [
      [0, -0.34], [0.34, -0.32], [0.6, -0.12], [0.66, 0.02], [0.6, 0.14], [0.42, 0.34], [0.2, 0.43], [0, 0.45],
    ].map(([x, y]) => new Vector2(x, y));
    const parts = [
      coat(SHELL, new LatheGeometry(outline, 12).scale(1, 1, 1.12)),
      coat(FRAME, new CylinderGeometry(0.7, 0.7, 0.14, 12).scale(1, 1, 1.12)),
      coat(FRAME, new CylinderGeometry(0.3, 0.42, 0.2, 10).translate(0, -0.36, 0)),
      coat(RUBBER, new CylinderGeometry(0.36, 0.41, 0.11, 16).translate(0, 0.35, -0.12)),
      coat(STEEL, new CylinderGeometry(0.35, 0.35, 0.045, 16).translate(0, 0.42, -0.12)),
      panel(FRAME, 0.86, 0.4, 0.4, 0, 0.17, 0.565),
      panel(RUBBER, 0.42, 0.27, 0.1, 0, 0.19, 0.744),
      panel(STEEL, 0.76, 0.058, 0.08, 0, -0.036, 0.77),
      panel(FRAME, 0.23, 0.14, 0.21, 0, -0.105, 0.65),
    ];
    for (const { azimuth } of this.robot.legs) {
      const x = Math.sin(azimuth) * HIP;
      const z = -Math.cos(azimuth) * HIP;
      parts.push(
        coat(FRAME, new CylinderGeometry(0.173, 0.192, 0.32, 12).translate(x, 0, z)),
        coat(STEEL, new CylinderGeometry(0.14, 0.15, 0.036, 12).translate(x, 0.17, z)),
        coat(FRAME, new CylinderGeometry(0.082, 0.082, 0.051, 6).translate(x, 0.195, z)),
      );
    }
    // Split service covers leave the radiator open between them.
    for (const side of [-1, 1]) {
      const x = side * 0.315;
      parts.push(
        panel(PAINT, 0.245, 0.38, 0.47, x, 0.21, 0.57),
        panel(SHELL, 0.21, 0.09, 0.48, x, 0.06, 0.59),
        panel(RUBBER, 0.18, 0.086, 0.035, x, 0.265, 0.804),
        panel(PAINT, 0.23, 0.145, 0.47, side * 0.37, 0.26, -0.23),
        panel(FRAME, 0.052, 0.058, 0.48, side * 0.37, 0.32, -0.23),
      );
      for (const z of [0.46, 0.68]) {
        parts.push(coat(STEEL, new CylinderGeometry(0.024, 0.024, 0.015, 6).translate(x, 0.404, z)));
      }
    }
    const slits = [-1, 1].map((side) => new BoxGeometry(0.125, 0.031, 0.016).translate(side * 0.315, 0.267, 0.822));
    this.add(this.hull, mergeGeometries(slits), this.eye);
    for (let i = 0; i < 6; i++) {
      parts.push(coat(SHELL, new BoxGeometry(0.33, 0.017, 0.064).rotateX(0.28).translate(0, 0.08 + i * 0.044, 0.796)));
    }
    const mast = new Matrix4().makeRotationX(0.2).setPosition(0.24, 0.52, 0.55);
    parts.push(
      coat(FRAME, new CylinderGeometry(0.043, 0.068, 0.18, 10).translate(0.24, 0.46, 0.55)),
      coat(STEEL, new CylinderGeometry(0.016, 0.025, 1, 8).translate(0, 0.5, 0).applyMatrix4(mast)),
      coat(FRAME, new CylinderGeometry(0.044, 0.03, 0.1, 10).translate(0, 0.96, 0).applyMatrix4(mast)),
    );
    for (const { at, turn } of NOZZLES) {
      parts.push(coat(FRAME, new CylinderGeometry(0.075, 0.045, 0.13, 8).applyQuaternion(turn).translate(at.x, at.y, at.z)));
    }
    this.add(this.hull, mergeGeometries(parts), metal);
    // The glass must not cast a shadow over the light inside it.
    const tip = new Mesh(new SphereGeometry(0.067, 16, 12), this.bulb);
    tip.position.set(0, 1.06, 0).applyMatrix4(mast);
    tip.add(this.beacon);
    this.hull.add(tip);
  }

  private buildJets(): void {
    const glow = new MeshBasicMaterial({ color: 0x9fd8ff, blending: AdditiveBlending, transparent: true, depthWrite: false });
    glow.color.multiplyScalar(1.6);
    // The wide end sits in the nozzle, the tip points away.
    const flame = new ConeGeometry(0.06, 0.7, 8, 1, true).translate(0, 0.38, 0);
    for (const { at, turn } of NOZZLES) {
      const jet = new Mesh(flame, glow);
      jet.position.copy(at);
      jet.quaternion.copy(turn);
      jet.visible = false;
      this.hull.add(jet);
      this.jets.push(jet);
    }
  }

  private buildTurret(metal: MeshStandardMaterial): void {
    const ring = (color: number, radius: number, length: number, at: number) =>
      coat(color, new CylinderGeometry(radius, radius, length, 14).rotateX(Math.PI / 2).translate(0, -0.13, at));
    const parts = [
      panel(FRAME, 0.52, 0.414, 0.53, 0, 0, 0),
      panel(PAINT, 0.5, 0.125, 0.46, 0, 0.175, -0.012),
      panel(SHELL, 0.34, 0.07, 0.44, 0, 0.224, -0.026),
      panel(RUBBER, 0.295, 0.147, 0.045, 0, 0.007, -0.26),
      ring(FRAME, 0.115, 0.66, 0.53),
      ring(STEEL, 0.132, 0.065, 0.364),
      ring(PAINT, 0.137, 0.15, 0.497),
      ring(STEEL, 0.105, 0.088, 0.89),
      ring(RUBBER, 0.078, 0.022, 0.936),
    ];
    for (let i = 0; i < 6; i++) {
      const tooth = new BoxGeometry(0.032, 0.042, 0.073).translate(0, 0.113, 0.918).rotateZ(i * Math.PI / 3);
      parts.push(coat(STEEL, tooth.translate(0, -0.13, 0)));
    }
    for (let i = 0; i < 4; i++) {
      parts.push(ring(SHELL, 0.13, 0.028, 0.61 + i * 0.06));
      parts.push(coat(SHELL, new BoxGeometry(0.23, 0.012, 0.019).translate(0, -0.044 + i * 0.033, -0.284)));
    }
    for (const side of [-1, 1]) {
      parts.push(
        panel(SHELL, 0.088, 0.242, 0.476, 0.255 * side, -0.012, 0.04),
        coat(FRAME, new CylinderGeometry(0.095, 0.095, 0.042, 12).rotateZ(Math.PI / 2).translate(0.3 * side, 0, -0.04)),
      );
    }
    this.add(this.turret, mergeGeometries(parts), metal);
    this.add(this.turret, new SphereGeometry(0.103, 16, 10).scale(1, 0.86, 0.74).translate(0, 0.089, 0.24), this.eye);
  }
}

function panel(color: number, width: number, height: number, depth: number, x: number, y: number, z: number): BufferGeometry {
  return coat(color, new RoundedBoxGeometry(width, height, depth, 1, 0.038).translate(x, y, z));
}
