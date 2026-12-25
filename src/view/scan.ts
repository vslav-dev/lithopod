import { BufferAttribute, BufferGeometry, type Material, Mesh, type Object3D, Sphere, Vector3 } from 'three';
import { CHUNK } from '@/world/grid';
import type { Piece } from '@/world/rings';

/** Somebody who looks through the rock: where the meshes go and what they are made of. */
export interface Looker {
  readonly group: Object3D;
  readonly material: Material;
}

/** The surfaces around the robot for those who look through the rock: the map and the echo. They share the triangles. */
export class Scan {
  private readonly meshes = new Map<number, Mesh[]>();

  constructor(private readonly lookers: Looker[]) {}

  show({ key, level, corner, surface }: Piece): void {
    this.hide(key);
    if (level > 0 || !surface) return;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(surface.normals, 3));
    geometry.setAttribute('traits', new BufferAttribute(surface.traits, 4, true));
    // Skirts hide gaps in solid ground; in clear ground they would be all one sees.
    geometry.setIndex(new BufferAttribute(surface.indices.subarray(0, surface.skirt), 1));
    geometry.boundingSphere = new Sphere(new Vector3().setScalar(CHUNK / 2), CHUNK);
    this.meshes.set(key, this.lookers.map(({ group, material }) => {
      const mesh = new Mesh(geometry, material);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.setPosition(corner);
      group.add(mesh);
      return mesh;
    }));
  }

  hide(key: number): void {
    for (const mesh of this.meshes.get(key) ?? []) {
      mesh.geometry.dispose();
      mesh.removeFromParent();
    }
    this.meshes.delete(key);
  }
}
