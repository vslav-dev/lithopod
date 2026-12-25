import { AdditiveBlending, CylinderGeometry, Group, Mesh, MeshBasicMaterial, PointLight, SphereGeometry, type Vector3, Vector3 as Vec } from 'three';

const FORWARD = new Vec(0, 0, 1);

/** The drill beam and the hot spot where it meets the ground. */
export class Beam {
  readonly group = new Group();
  private readonly rays: Mesh<CylinderGeometry, MeshBasicMaterial>[];
  private readonly spot: Mesh<SphereGeometry, MeshBasicMaterial>;
  private readonly light = new PointLight(0xffa04a, 0, 12, 1.6);

  constructor() {
    const ray = (radius: number, color: number, strength: number): Mesh<CylinderGeometry, MeshBasicMaterial> => {
      const material = new MeshBasicMaterial({ color, blending: AdditiveBlending, transparent: true, depthWrite: false });
      material.color.multiplyScalar(strength);
      return new Mesh(new CylinderGeometry(radius, radius, 1, 8, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5), material);
    };
    this.rays = [ray(0.022, 0xfff2d8, 6), ray(0.075, 0xff7a22, 0.9)];
    const glow = new MeshBasicMaterial({ color: 0xffa050, blending: AdditiveBlending, transparent: true, depthWrite: false });
    glow.color.multiplyScalar(3);
    this.spot = new Mesh(new SphereGeometry(0.2, 12, 8), glow);
    this.group.add(...this.rays, this.spot, this.light);
  }

  /** The light stays in the scene with no power when idle: adding or removing lights recompiles every shader. */
  update(from: Vector3, to: Vector3 | null, time: number): void {
    const flicker = 0.75 + 0.25 * Math.sin(time * 71) * Math.sin(time * 43);
    for (const part of [...this.rays, this.spot]) part.visible = to !== null;
    this.light.intensity = to ? 13 * flicker : 0;
    if (!to) return;
    const way = to.clone().sub(from);
    const length = way.length();
    for (const ray of this.rays) {
      ray.position.copy(from);
      ray.scale.set(flicker, flicker, length);
      ray.quaternion.setFromUnitVectors(FORWARD, way.clone().divideScalar(length || 1));
    }
    this.spot.position.copy(to);
    this.spot.scale.setScalar(0.7 + flicker * 0.6);
    this.light.position.copy(to).addScaledVector(way, -1.1 / (length || 1));
  }
}
