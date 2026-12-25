import {
  BufferAttribute,
  type BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rock } from '@/config/rocks';
import { CHUNK, CHUNKS, type Planet, toCell } from '@/world/planet';
import { seeded } from '@/world/random';
import type { World } from '@/world/generate';
import type { Debris } from './debris';
import { type Skylight, skylit } from './skylit';

interface Kind {
  mesh: InstancedMesh;
  rock: Rock;
  /** Direction the thing grows in, and the point in the ground it holds on to. */
  roots: { root: Vector3; normal: Vector3 }[];
}

const UP = new Vector3(0, 1, 0);

/** Stones, tufts and crystals. They hold on to a point in the ground and go when that point is dug away. */
export class Props {
  readonly group = new Group();
  private readonly kinds: Kind[] = [];
  private readonly byChunk = new Map<number, [kind: Kind, i: number][]>();
  private readonly planet: Planet;

  constructor(
    world: World,
    skylight: Skylight,
    private readonly debris: Debris,
  ) {
    this.planet = world.planet;
    const random = seeded(9);
    const direction = (): Vector3 => new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize();
    const material = (color: number, options: object = {}): MeshStandardMaterial =>
      skylit(new MeshStandardMaterial({ color, roughness: 0.9, flatShading: true, ...options }), skylight, 'props');

    const outside = (): [Vector3, Vector3] => {
      const d = direction();
      return [d.clone().multiplyScalar(56), d.multiplyScalar(30)];
    };
    this.scatter(new IcosahedronGeometry(1, 0), material(0x8a8a92), Rock.Stone, 1500, outside, [Rock.Turf, Rock.Stone, Rock.Sand], () => {
      const size = 0.08 + 0.34 * random() ** 4;
      return new Vector3(size * (0.8 + random() * 0.6), size * (0.5 + random() * 0.5), size);
    });
    this.scatter(tuft(), material(0x9aa566), Rock.Turf, 2600, outside, [Rock.Turf], () => {
      const size = 0.5 + random() * 0.7;
      return new Vector3(size, size * (0.7 + random() * 0.6), size);
    });
    const inside = (): [Vector3, Vector3] => {
      const from = direction().multiplyScalar(15 + random() * 23);
      return [from, from.clone().addScaledVector(direction(), 14)];
    };
    const crystal = material(0x49d8cc, { emissive: new Color(0x2fd6c6), emissiveIntensity: 0.35, roughness: 0.25 });
    this.scatter(shard(), crystal, Rock.Crystal, 700, inside, [Rock.Crystal], () => {
      const size = 0.12 + random() * 0.24;
      return new Vector3(size, size * (3 + random() * 4), size);
    });
  }

  /** Removes what lost its root in the changed chunks. */
  refresh(chunks: Iterable<number>): void {
    for (const chunk of chunks) {
      const held = this.byChunk.get(chunk);
      if (!held) continue;
      const left = held.filter(([kind, i]) => {
        const { root, normal } = kind.roots[i];
        if (this.planet.isGround(root)) return true;
        kind.mesh.setMatrixAt(i, new Matrix4().makeScale(0, 0, 0));
        kind.mesh.instanceMatrix.needsUpdate = true;
        for (let chip = 0; chip < 5; chip++) this.debris.chip(root, normal, kind.rock, 3);
        return false;
      });
      this.byChunk.set(chunk, left);
    }
  }

  /** Shoots lines at the ground and puts a thing where they hit a fitting rock. */
  private scatter(
    geometry: BufferGeometry,
    material: MeshStandardMaterial,
    rock: Rock,
    count: number,
    line: () => [Vector3, Vector3],
    on: Rock[],
    size: () => Vector3,
  ): void {
    const mesh = new InstancedMesh(geometry, material, count);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    const kind: Kind = { mesh, rock, roots: [] };
    const turn = new Quaternion();
    const spin = new Quaternion();
    for (let tries = 0; kind.roots.length < count && tries < count * 30; tries++) {
      const [from, to] = line();
      if (this.planet.isGround(from)) continue;
      const hit = this.planet.cast(from, to);
      if (hit === null) continue;
      const at = from.lerp(to, hit);
      if (!on.includes(this.planet.rockAt(at))) continue;
      const normal = this.planet.normal(at, new Vector3());
      const root = at.clone().addScaledVector(normal, -0.3);
      const i = kind.roots.push({ root, normal }) - 1;
      const lean = new Vector3().randomDirection().multiplyScalar(0.35);
      turn.setFromUnitVectors(UP, lean.add(normal).normalize()).multiply(spin.setFromAxisAngle(UP, tries));
      mesh.setMatrixAt(i, new Matrix4().compose(at, turn, size()));
      const chunk = this.chunkOf(root);
      if (!this.byChunk.has(chunk)) this.byChunk.set(chunk, []);
      this.byChunk.get(chunk)!.push([kind, i]);
    }
    mesh.count = kind.roots.length;
    this.kinds.push(kind);
    this.group.add(mesh);
  }

  private chunkOf({ x, y, z }: Vector3): number {
    const [cx, cy, cz] = [x, y, z].map((w) => Math.floor(toCell(w) / CHUNK));
    return cx + CHUNKS * (cy + CHUNKS * cz);
  }
}

function tuft(): BufferGeometry {
  const blades = Array.from({ length: 5 }, (_, i) =>
    new ConeGeometry(0.035, 0.5, 3).translate(0, 0.25, 0).rotateZ(0.25 + 0.12 * (i % 3)).rotateY(i * 1.26),
  );
  return mergeGeometries(blades);
}

/** A six-sided crystal with a pointed end, one metre high and one wide. */
function shard(): BufferGeometry {
  const body = new CylinderGeometry(0.8, 1, 0.75, 6, 1, true).translate(0, 0.32, 0);
  const point = new ConeGeometry(0.8, 0.3, 6, 1, true).translate(0, 0.845, 0);
  const whole = mergeGeometries([body, point]);
  whole.deleteAttribute('uv');
  return whole.setAttribute('uv', new BufferAttribute(new Float32Array(whole.getAttribute('position').count * 2), 2));
}
