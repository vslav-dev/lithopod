import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  type Group,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COXA, FEMUR, type Leg, METATARSUS, TARSUS, TIBIA } from '@/robot/leg';

const SHELL = 0xd8d5cc;
const DARK = 0x2b2f38;
const ACCENT = 0xe2752a;
const STEEL = 0x9aa3ad;

/** Shapes of the segments. Each starts at its joint and runs along z; x is the hinge, y the outer side. */
const SEGMENTS: BufferGeometry[] = [
  mergeGeometries([box(DARK, COXA, [0.2, 0.2], [0.15, 0.17])]),
  mergeGeometries([
    joint(DARK, 0.13, 0.26),
    box(DARK, FEMUR, [0.09, 0.14], [0.08, 0.1]),
    box(SHELL, FEMUR * 0.86, [0.05, 0.25], [0.045, 0.16], { x: 0.085, z: 0.08 }),
    box(SHELL, FEMUR * 0.86, [0.05, 0.25], [0.045, 0.16], { x: -0.085, z: 0.08 }),
    box(ACCENT, 0.13, [0.225, 0.215], [0.222, 0.205], { z: 0.66 }),
  ]),
  mergeGeometries([
    joint(ACCENT, 0.125, 0.25),
    box(DARK, 0.3, [0.1, 0.12], [0.1, 0.12]),
    box(SHELL, TIBIA * 0.78, [0.15, 0.17], [0.1, 0.12], { z: 0.17 }),
    box(DARK, TIBIA * 0.3, [0.07, 0.08], [0.07, 0.08], { z: TIBIA * 0.7 }),
  ]),
  mergeGeometries([
    joint(DARK, 0.095, 0.19),
    box(DARK, METATARSUS, [0.085, 0.11], [0.055, 0.065]),
    box(ACCENT, 0.15, [0.105, 0.125], [0.1, 0.115], { z: 0.2 }),
  ]),
  mergeGeometries([
    joint(STEEL, 0.06, 0.12),
    paint(DARK, new CylinderGeometry(0.022, 0.05, TARSUS, 6).rotateX(Math.PI / 2).translate(0, 0, TARSUS / 2)),
    paint(STEEL, new SphereGeometry(0.035, 7, 5).translate(0, 0, TARSUS - 0.02)),
  ]),
];

/** Pistons across the inner side of a joint: which segments they join and where, in the frames of the segments. */
const PISTONS = [
  { from: 1, at: new Vector3(0, -0.11, 0.42), to: 2, end: new Vector3(0, -0.09, 0.5), thick: 0.042 },
  { from: 2, at: new Vector3(0, -0.075, 0.72), to: 3, end: new Vector3(0, -0.06, 0.36), thick: 0.03 },
];
const SLEEVE = paint(DARK, new CylinderGeometry(1, 1, 1, 7).rotateX(Math.PI / 2).translate(0, 0, 0.5));
const ROD = paint(STEEL, new CylinderGeometry(0.55, 0.55, 1, 6).rotateX(Math.PI / 2).translate(0, 0, 0.5));

const x = new Vector3();
const y = new Vector3();
const z = new Vector3();
const basis = new Matrix4();
const start = new Vector3();
const end = new Vector3();

/** One leg: five rigid segments and two pistons that slide as the joints bend. */
export class LegView {
  private readonly segments: Mesh[];
  private readonly pistons: { sleeve: Mesh; rod: Mesh }[];

  /** The material must take its colours from the vertices. */
  constructor(parent: Group, material: MeshStandardMaterial) {
    const add = (geometry: BufferGeometry): Mesh => {
      const mesh = new Mesh(geometry, material);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    this.segments = SEGMENTS.map(add);
    this.pistons = PISTONS.map(() => ({ sleeve: add(SLEEVE), rod: add(ROD) }));
  }

  update({ joints, hinge }: Leg): void {
    this.segments.forEach((segment, i) => {
      lay(segment, joints[i], joints[i + 1], hinge);
      segment.updateMatrix();
    });
    PISTONS.forEach(({ from, at, to, end: tail, thick }, i) => {
      start.copy(at).applyMatrix4(this.segments[from].matrix);
      end.copy(tail).applyMatrix4(this.segments[to].matrix);
      const length = start.distanceTo(end);
      const { sleeve, rod } = this.pistons[i];
      lay(sleeve, start, end, hinge);
      sleeve.scale.set(thick, thick, Math.min(0.4, length * 0.7));
      lay(rod, end, start, hinge);
      rod.scale.set(thick, thick, length * 0.8);
    });
  }
}

/** Points a mesh along z from one point to another with x as close to the hinge as it gets. */
function lay(mesh: Mesh, from: Vector3, to: Vector3, hinge: Vector3): void {
  z.subVectors(to, from).normalize();
  x.copy(hinge).addScaledVector(z, -hinge.dot(z)).normalize();
  y.crossVectors(z, x);
  mesh.position.copy(from);
  mesh.quaternion.setFromRotationMatrix(basis.makeBasis(x, y, z));
}

function paint(color: number, geometry: BufferGeometry): BufferGeometry {
  const { r, g, b } = new Color(color);
  const { count } = geometry.attributes.position;
  return geometry.setAttribute('color', new Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
}

/** A box along z that changes its width and height from one end to the other. */
function box(color: number, length: number, from: [number, number], to: [number, number], shift: { x?: number; z?: number } = {}): BufferGeometry {
  const geometry = new BoxGeometry(1, 1, 1).translate(0, 0, 0.5);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const [width, height] = position.getZ(i) < 0.5 ? from : to;
    position.setXY(i, position.getX(i) * width, position.getY(i) * height);
  }
  geometry.scale(1, 1, length).translate(shift.x ?? 0, 0, shift.z ?? 0);
  return paint(color, geometry);
}

/** A drum around the hinge. */
function joint(color: number, radius: number, width: number): BufferGeometry {
  return paint(color, new CylinderGeometry(radius, radius, width, 10).rotateZ(Math.PI / 2));
}
