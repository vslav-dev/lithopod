import {
  type BufferGeometry,
  CylinderGeometry,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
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

/** All legs of the robot: five rigid segments each and two pistons that slide as the joints bend. Equal parts of all legs are drawn by one call. */
export class LegsView {
  readonly group = new Group();
  private readonly segments: InstancedMesh[];
  private readonly sleeves: InstancedMesh;
  private readonly rods: InstancedMesh;

  /** The material must take its colours from the vertices. */
  constructor(
    private readonly legs: readonly Leg[],
    material: MeshStandardMaterial,
  ) {
    const copies = (geometry: BufferGeometry, inLeg: number): InstancedMesh => {
      const mesh = new InstancedMesh(geometry, material, legs.length * inLeg);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    this.segments = SEGMENTS.map((segment) => copies(segment, 1));
    this.sleeves = copies(SLEEVE, PISTONS.length);
    this.rods = copies(ROD, PISTONS.length);
  }

  /** Places are counted from the hull: whole ones are too coarse for the graphics card kilometres away from the planet's centre. */
  update(hull: Vector3): void {
    this.group.position.copy(hull);
    this.legs.forEach(({ joints, hinge }, leg) => {
      const knots = joints.map((joint) => joint.clone().sub(hull));
      const frames = this.segments.map((segment, i) => {
        const frame = along(knots[i], knots[i + 1], hinge);
        segment.setMatrixAt(leg, frame);
        return frame;
      });
      PISTONS.forEach(({ from, at, to, end, thick }, i) => {
        const start = at.clone().applyMatrix4(frames[from]);
        const tail = end.clone().applyMatrix4(frames[to]);
        const length = start.distanceTo(tail);
        const slot = leg * PISTONS.length + i;
        this.sleeves.setMatrixAt(slot, along(start, tail, hinge, thick, Math.min(0.4, length * 0.7)));
        this.rods.setMatrixAt(slot, along(tail, start, hinge, thick, length * 0.8));
      });
    });
    for (const { instanceMatrix } of [...this.segments, this.sleeves, this.rods]) instanceMatrix.needsUpdate = true;
  }
}

/** The frame of a part that runs along z from one place to another, with x as close to the hinge as it gets. */
function along(from: Vector3, to: Vector3, hinge: Vector3, thick = 1, length = 1): Matrix4 {
  const z = to.clone().sub(from).normalize();
  const x = hinge.clone().addScaledVector(z, -hinge.dot(z)).normalize();
  const y = z.clone().cross(x);
  return new Matrix4().makeBasis(x.multiplyScalar(thick), y.multiplyScalar(thick), z.multiplyScalar(length)).setPosition(from);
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
