import {
  type BufferGeometry,
  CylinderGeometry,
  type Group,
  Matrix4,
  Mesh,
  type MeshStandardMaterial,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COXA, FEMUR, type Leg, METATARSUS, TARSUS, TIBIA } from '@/robot/leg';
import { coat, FRAME, PAINT, RUBBER, SHELL, STEEL } from './robot-metal';

/** Each link runs along z. The hinge is x, the outside of the leg is y. */
const SEGMENTS: BufferGeometry[] = [
  mergeGeometries([
    beam(FRAME, COXA, 0.24, 0.24, 0.82),
    tube(STEEL, 0.14, 0.05, 0.18),
  ]),
  mergeGeometries([
    ...joint(0.155, 0.31),
    beam(FRAME, FEMUR, 0.18, 0.19, 0.8),
    ...[-1, 1].flatMap((side) => [
      beam(SHELL, FEMUR - 0.27, 0.066, 0.28, 0.8, 0.135, side * 0.103),
      beam(FRAME, 0.48, 0.015, 0.052, 0.8, 0.29, side * 0.136),
      tube(STEEL, 0.023, 0.8, 0.2, side * 0.055, 0.104),
    ]),
    beam(PAINT, 0.185, 0.297, 0.26, 0.97, 0.79),
    beam(RUBBER, 0.028, 0.298, 0.264, 1, 0.82),
  ]),
  mergeGeometries([
    ...joint(0.166, 0.31),
    beam(FRAME, TIBIA, 0.16, 0.18, 0.62),
    beam(PAINT, 0.34, 0.24, 0.22, 0.87, 0.11),
    beam(SHELL, 0.57, 0.204, 0.184, 0.73, 0.465),
    tube(STEEL, 0.066, 0.22, 1.005),
    ...[-1, 1].map((side) => tube(FRAME, 0.024, 0.68, 0.37, side * 0.09, 0.067)),
    ...[0.2, 0.26, 0.32].map((at) => beam(RUBBER, 0.028, 0.24, 0.024, 1, at, 0, 0.1)),
  ]),
  mergeGeometries([
    ...joint(0.113, 0.216),
    beam(FRAME, METATARSUS, 0.126, 0.152, 0.56),
    beam(PAINT, 0.15, 0.145, 0.161, 0.94, 0.17),
    tube(STEEL, 0.022, 0.53, 0.32, 0, 0.045),
    tube(SHELL, 0.069, 0.093, 0.74),
  ]),
  mergeGeometries([
    ...joint(0.076, 0.154),
    tube(FRAME, 0.064, TARSUS - 0.07, 0, 0, 0, 0.036),
    tube(STEEL, 0.051, 0.105, 0.322),
    tube(RUBBER, 0.067, 0.066, TARSUS - 0.132),
    tube(STEEL, 0.07, 0.066, TARSUS - 0.066, 0, 0, 0.043),
  ]),
];

/** Pistons across the inner side of a joint: which segments they join and where, in the frames of the segments. */
const PISTONS = [
  { from: 1, at: new Vector3(0, -0.11, 0.42), to: 2, end: new Vector3(0, -0.09, 0.5), thick: 0.055 },
  { from: 2, at: new Vector3(0, -0.075, 0.72), to: 3, end: new Vector3(0, -0.06, 0.36), thick: 0.041 },
];
const SLEEVE = mergeGeometries([tube(FRAME, 1, 1, 0), tube(SHELL, 1.1, 0.13, 0.8), tube(RUBBER, 1.05, 0.07, 0.93)]);
const ROD = tube(STEEL, 0.59, 1, 0);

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

function tube(color: number, radius: number, length: number, z: number, x = 0, y = 0, tip = radius): BufferGeometry {
  return coat(color, new CylinderGeometry(tip, radius, length, 10).rotateX(Math.PI / 2).translate(x, y, z + length / 2));
}

/** A tapered casting with a small machined bevel. */
function beam(color: number, length: number, width: number, height: number, taper: number, z = 0, x = 0, y = 0): BufferGeometry {
  const geometry = new RoundedBoxGeometry(width, height, length, 1, 0.014).translate(0, 0, length / 2);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    const scale = 1 + (taper - 1) * position.getZ(i) / length;
    position.setXY(i, position.getX(i) * scale, position.getY(i) * scale);
  }
  geometry.computeVertexNormals();
  return coat(color, geometry.translate(x, y, z));
}

/** Bearing, retaining rings and exposed hexagonal axle ends. */
function joint(radius: number, width: number): BufferGeometry[] {
  const axle = (color: number, r: number, length: number, sides = 14) =>
    coat(color, new CylinderGeometry(r, r, length, sides).rotateZ(Math.PI / 2));
  return [
    axle(FRAME, radius, width),
    axle(SHELL, radius * 0.8, width + 0.018),
    axle(RUBBER, radius * 0.61, width + 0.027),
    axle(STEEL, radius * 0.37, width + 0.044, 6),
  ];
}
