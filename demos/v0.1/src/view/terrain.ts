import {
  BufferAttribute,
  BufferGeometry,
  Color,
  type Data3DTexture,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from 'three';
import { Rock, ROCKS } from '@/config/rocks';
import type { Planet } from '@/world/planet';
import { buildSurface } from '@/world/surface';
import { insertAfter, type Skylight, skylit } from './skylit';

const color = (rock: Rock): { value: Color } => ({ value: new Color(ROCKS[rock].color) });

/** The ground: one mesh per chunk, rebuilt when the chunk changes. */
export class Terrain {
  readonly group = new Group();
  /** The ball the drill would take now; a negative radius hides it. */
  readonly brush = { centre: { value: new Vector3() }, radius: { value: -1 } };
  private readonly meshes = new Map<number, Mesh<BufferGeometry, MeshStandardMaterial>>();
  private readonly material: MeshStandardMaterial;

  constructor(
    private readonly planet: Planet,
    skylight: Skylight,
    detail: Data3DTexture,
  ) {
    this.material = groundMaterial(skylight, detail, this.brush);
  }

  rebuild(chunks: Iterable<number>): void {
    for (const chunk of chunks) {
      const old = this.meshes.get(chunk);
      const surface = buildSurface(this.planet, chunk);
      if (!surface) {
        if (!old) continue;
        old.geometry.dispose();
        this.group.remove(old);
        this.meshes.delete(chunk);
        continue;
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(surface.positions, 3));
      geometry.setAttribute('normal', new BufferAttribute(surface.normals, 3));
      geometry.setAttribute('rocks', new BufferAttribute(surface.rocks, 4, true));
      geometry.setAttribute('traits', new BufferAttribute(surface.traits, 4, true));
      geometry.setIndex(new BufferAttribute(surface.indices, 1));
      geometry.computeBoundingSphere();
      if (old) {
        old.geometry.dispose();
        old.geometry = geometry;
        continue;
      }
      const mesh = new Mesh(geometry, this.material);
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.meshes.set(chunk, mesh);
      this.group.add(mesh);
    }
  }
}

function groundMaterial(skylight: Skylight, detail: Data3DTexture, brush: Terrain['brush']): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.95, metalness: 0 });
  return skylit(material, skylight, 'ground', (shader) => {
    Object.assign(shader.uniforms, {
      detail: { value: detail },
      sandColor: color(Rock.Sand),
      soilColor: color(Rock.Soil),
      turfColor: color(Rock.Turf),
      stoneColor: color(Rock.Stone),
      crystalColor: color(Rock.Crystal),
      brushCentre: brush.centre,
      brushRadius: brush.radius,
    });
    shader.vertexShader = insertAfter(
      shader.vertexShader,
      'common',
      `
      attribute vec4 rocks;
      attribute vec4 traits;
      varying vec4 vRocks;
      varying vec4 vTraits;`,
    );
    shader.vertexShader = insertAfter(shader.vertexShader, 'begin_vertex', 'vRocks = rocks; vTraits = traits;');
    shader.fragmentShader = insertAfter(
      shader.fragmentShader,
      'common',
      `
      uniform mediump sampler3D detail;
      uniform vec3 sandColor, soilColor, turfColor, stoneColor, crystalColor, brushCentre;
      uniform float brushRadius;
      varying vec4 vRocks;
      varying vec4 vTraits;
      float relief = 0.0;
      vec3 shine = vec3(0.0);

      vec3 roughen(vec3 at, vec3 n, float height) {
        vec3 across = dFdx(at), along = dFdy(at);
        vec3 r1 = cross(along, n), r2 = cross(n, across);
        float area = dot(across, r1);
        vec3 slope = sign(area) * (dFdx(height) * r1 + dFdy(height) * r2);
        return normalize(max(abs(area), 1e-6) * n - slope);
      }`,
    );
    shader.fragmentShader = insertAfter(
      shader.fragmentShader,
      'color_fragment',
      `
      {
        float far = length(vPlace - cameraPosition);
        vec2 broad = texture(detail, vPlace * 0.045).rg;
        vec2 fine = texture(detail, vPlace * 0.21).rg;
        vec2 grit = texture(detail, vPlace * 0.9).rg;
        float height = length(vPlace);

        // Sharp, ragged borders between rocks instead of a blur one cell wide.
        vec4 share = vRocks;
        float crystal = vTraits.x;
        float ragged = (fine.g - 0.5) * 0.7;
        share.xz += ragged * share.xz;
        share.yw -= ragged * share.yw;
        share = share * share * share;
        crystal = crystal * crystal * crystal;
        float total = dot(share, vec4(1.0)) + crystal + vTraits.y + 1e-4;
        share /= total;
        crystal /= total;
        float core = vTraits.y / total;

        float ripple = sin(dot(vPlace, vec3(3.1, 1.7, 2.6)) + broad.r * 26.0);
        vec3 sand = sandColor * (0.86 + 0.22 * broad.r + 0.05 * ripple + 0.14 * (grit.g - 0.5));
        vec3 soil = soilColor * (0.62 + 0.55 * fine.r + 0.5 * smoothstep(0.62, 0.72, grit.g));
        vec3 turf = turfColor * (0.55 + 0.75 * fine.r * (0.5 + grit.g)) * mix(vec3(1.0), vec3(1.25, 1.0, 0.7), broad.r);
        float layer = height * 1.15 + broad.r * 5.0;
        float band = smoothstep(0.25, 0.75, abs(fract(layer * 0.37) * 2.0 - 1.0));
        float crack = smoothstep(0.035, 0.0, abs(broad.g - 0.5)) * 0.5 + smoothstep(0.05, 0.0, abs(fine.r - 0.47)) * 0.35;
        vec3 stone = stoneColor * mix(vec3(0.60, 0.58, 0.66), vec3(1.12, 0.98, 0.88), band) * (0.5 + 0.7 * fine.r + 0.3 * (grit.r - 0.5));
        stone *= 1.0 - 0.45 * crack;
        float facet = abs(fract(fine.r * 5.0 + dot(vPlace, vec3(0.7, 1.3, 0.9))) * 2.0 - 1.0);

        diffuseColor.rgb = sand * share.x + soil * share.y + turf * share.z + stone * share.w
          + crystalColor * (0.15 + 0.3 * facet) * crystal + vec3(0.09, 0.05, 0.04) * core;
        diffuseColor.rgb *= mix(1.0, 0.82 + 0.5 * grit.r, vTraits.z);

        shine += crystalColor * crystal * (0.10 + 0.85 * facet * facet * facet * facet + 0.5 * smoothstep(0.62, 0.75, grit.g));
        shine += vec3(1.0, 0.25, 0.04) * core * smoothstep(0.56, 0.42, fine.r) * 3.0;

        float near = 1.0 - smoothstep(14.0, 45.0, far);
        relief = near * (share.x * 0.012 * ripple
          + (share.y + share.z) * 0.10 * fine.r + share.z * 0.05 * grit.r
          + (share.w + core) * (0.32 * fine.r + 0.10 * grit.r + 0.05 * band - 0.05 * crack)
          + crystal * 0.25 * fine.g + vTraits.z * (1.0 - share.x) * 0.10 * grit.r);
        closedIn = smoothstep(0.02, 0.6, vTraits.w) * 0.85;

        float ring = abs(length(vPlace - brushCentre) - brushRadius);
        shine += vec3(1.0, 0.62, 0.22) * 0.8 * (1.0 - smoothstep(0.03, 0.031 + fwidth(ring) * 1.5, ring)) * step(0.0, brushRadius);
      }`,
    );
    shader.fragmentShader = insertAfter(shader.fragmentShader, 'normal_fragment_maps', 'normal = roughen(-vViewPosition, normal, relief);');
    shader.fragmentShader = insertAfter(shader.fragmentShader, 'emissivemap_fragment', 'totalEmissiveRadiance += shine;');
  });
}
