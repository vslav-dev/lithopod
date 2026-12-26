import {
  BufferAttribute,
  type BufferGeometry,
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
import { seeded } from '@/world/random';
import { type Growth, Thing } from '@/world/scatter';
import type { Debris } from './debris';
import { insertAfter, type Skylight, skylit } from './skylit';

const UP = new Vector3(0, 1, 0);

/** All things of one kind in one mesh, without gaps: the last one takes the slot of the one that is gone. */
interface Kind {
  mesh: InstancedMesh;
  rock: Rock;
  most: number;
  placed: Placed[];
  size: (random: () => number) => Vector3;
}

interface Placed {
  growth: Growth;
  slot: number;
}

/** Draws the stones, tufts and crystals that the world reports for every chunk. */
export class Props {
  readonly group = new Group();
  private readonly kinds: Record<Thing, Kind>;
  private readonly chunks = new Map<number, Placed[]>();

  constructor(
    skylight: Skylight,
    private readonly debris: Debris,
  ) {
    const material = (color: number): MeshStandardMaterial =>
      skylit(new MeshStandardMaterial({ color, roughness: 0.9, flatShading: true }), skylight, 'props');
    const crystal = skylit(new MeshStandardMaterial({ roughness: 0.25, flatShading: true }), skylight, 'crystal', (shader) => {
      shader.fragmentShader = insertAfter(shader.fragmentShader, 'color_fragment', 'diffuseColor.rgb = crystalTint(vPlace) * 0.55;');
      // Facets that look aside shine brighter, otherwise a crystal among crystals would be flat.
      shader.fragmentShader = insertAfter(
        shader.fragmentShader,
        'emissivemap_fragment',
        'totalEmissiveRadiance += crystalTint(vPlace) * (0.08 + 0.7 * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 2.0));',
      );
    });
    this.kinds = {
      [Thing.Stone]: this.kind(new IcosahedronGeometry(1, 0), material(0x8a8a92), Rock.Stone, 4000, (random) => {
        const size = 0.08 + 0.34 * random() ** 4;
        return new Vector3(size * (0.8 + random() * 0.6), size * (0.5 + random() * 0.5), size);
      }),
      [Thing.Tuft]: this.kind(tuft(), material(0x9aa566), Rock.Turf, 9000, (random) => {
        const size = 0.5 + random() * 0.7;
        return new Vector3(size, size * (0.7 + random() * 0.6), size);
      }),
      [Thing.Shard]: this.kind(shard(), crystal, Rock.Crystal, 5000, (random) => {
        const size = 0.12 + random() * 0.24;
        return new Vector3(size, size * (3 + random() * 4), size);
      }),
    };
  }

  /** What stands in a chunk now. Things that were there a moment ago break. */
  show(chunk: number, growths: Growth[]): void {
    const nameOf = ({ thing, at, luck }: Growth): string => `${thing},${at.x},${at.y},${at.z},${luck}`;
    const old = new Map((this.chunks.get(chunk) ?? []).map((placed) => [nameOf(placed.growth), placed]));
    const now: Placed[] = [];
    for (const growth of growths) {
      const name = nameOf(growth);
      const known = old.get(name);
      old.delete(name);
      const placed = known ?? this.place(growth);
      if (placed) now.push(placed);
    }
    for (const placed of old.values()) {
      const { growth } = placed;
      this.remove(placed);
      for (let chip = 0; chip < 5; chip++) this.debris.chip(growth.at, growth.normal, this.kinds[growth.thing].rock, 3);
    }
    this.chunks.set(chunk, now);
  }

  hide(chunk: number): void {
    for (const placed of this.chunks.get(chunk) ?? []) this.remove(placed);
    this.chunks.delete(chunk);
  }

  private kind(geometry: BufferGeometry, material: MeshStandardMaterial, rock: Rock, most: number, size: Kind['size']): Kind {
    const mesh = new InstancedMesh(geometry, material, most);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    this.group.add(mesh);
    return { mesh, rock, most, placed: [], size };
  }

  private place(growth: Growth): Placed | null {
    const kind = this.kinds[growth.thing];
    const slot = kind.placed.length;
    if (slot === kind.most) return null;
    const random = seeded(growth.luck * 2 ** 32);
    const lean = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).setLength(0.35);
    const turn = new Quaternion().setFromUnitVectors(UP, lean.add(growth.normal).normalize());
    turn.multiply(new Quaternion().setFromAxisAngle(UP, random() * 2 * Math.PI));
    this.write(kind, slot, new Matrix4().compose(growth.at, turn, kind.size(random)));
    const placed = { growth, slot };
    kind.placed.push(placed);
    kind.mesh.count = kind.placed.length;
    return placed;
  }

  private remove({ growth, slot }: Placed): void {
    const kind = this.kinds[growth.thing];
    const last = kind.placed.pop()!;
    kind.mesh.count = kind.placed.length;
    if (last.slot === slot) return;
    const matrix = new Matrix4();
    kind.mesh.getMatrixAt(last.slot, matrix);
    this.write(kind, slot, matrix);
    last.slot = slot;
    kind.placed[slot] = last;
  }

  private write({ mesh }: Kind, slot: number, matrix: Matrix4): void {
    mesh.setMatrixAt(slot, matrix);
    mesh.instanceMatrix.needsUpdate = true;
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
