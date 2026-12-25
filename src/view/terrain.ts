import { BufferAttribute, BufferGeometry, Color, type Data3DTexture, Group, Mesh, MeshStandardMaterial, Sphere, Vector3 } from 'three';
import { Rock, ROCKS } from '@/config/rocks';
import type { Formula } from '@/world/formula';
import { CHUNK } from '@/world/grid';
import type { Piece } from '@/world/rings';
import type { Surface } from '@/world/surface';
import { insertAfter, type Skylight, skylit } from './skylit';

const color = (rock: Rock): { value: Color } => ({ value: new Color(ROCKS[rock].color) });

/** Pieces of this level and finer cast shadows: together they cover the area the shadows are drawn for. */
const CASTS = 0;

/** The patterns of the material repeat after this way, m. Corners of all pieces fit into it, so there are no seams. */
const REPEAT = 64;

/** The ground: one mesh for every piece the world has drawn. */
export class Terrain {
  readonly group = new Group();
  /** The ball the drill would take now; a negative radius hides it. */
  readonly brush = { centre: { value: new Vector3() }, radius: { value: -1 } };
  private readonly meshes = new Map<number, Mesh<BufferGeometry, MeshStandardMaterial>>();
  private readonly material: MeshStandardMaterial;

  constructor(
    private readonly formula: Formula,
    skylight: Skylight,
    detail: Data3DTexture,
  ) {
    this.material = groundMaterial(skylight, detail, this.brush);
    // First of all: the echo asks what the ground hides.
    this.group.renderOrder = -2;
  }

  show({ key, level, corner, surface }: Piece): void {
    const old = this.meshes.get(key);
    if (!surface) {
      if (old) this.hide(key);
      return;
    }
    const geometry = shape(surface, CHUNK * 2 ** level);
    if (old) {
      old.geometry.dispose();
      old.geometry = geometry;
      return;
    }
    const mesh = new Mesh(geometry, this.material);
    mesh.castShadow = level <= CASTS;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.setPosition(corner);
    mesh.matrixWorldNeedsUpdate = true;
    mesh.userData.level = level;
    this.meshes.set(key, mesh);
    this.group.add(mesh);
  }

  hide(key: number): void {
    const mesh = this.meshes.get(key);
    if (!mesh) return;
    mesh.geometry.dispose();
    this.group.remove(mesh);
    this.meshes.delete(key);
  }

  /** Leaves out what lies behind the horizon: more than half of the planet. Down in the ground there is no horizon. */
  cull(eye: Vector3): void {
    const { low, high } = this.formula;
    const height = eye.length();
    const hasHorizon = height > low;
    const horizon = Math.acos(Math.min(1, low / height));
    const centre = new Vector3();
    for (const mesh of this.meshes.values()) {
      if (!hasHorizon || mesh.userData.level === 0) {
        mesh.visible = true;
        continue;
      }
      const { radius, center } = mesh.geometry.boundingSphere!;
      const away = centre.setFromMatrixPosition(mesh.matrix).add(center).length();
      const top = Math.min(high, away + radius);
      const beyond = centre.angleTo(eye) - Math.asin(Math.min(1, radius / away));
      mesh.visible = beyond < horizon + Math.acos(Math.min(1, low / top));
    }
  }
}

function shape({ positions, normals, rocks, traits, indices }: Surface, size: number): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setAttribute('rocks', new BufferAttribute(rocks, 4, true));
  geometry.setAttribute('traits', new BufferAttribute(traits, 4, true));
  geometry.setIndex(new BufferAttribute(indices, 1));
  // The cube with its skirts.
  geometry.boundingSphere = new Sphere(new Vector3().setScalar(size / 2), size);
  return geometry;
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
      varying vec4 vTraits;
      varying vec3 vPattern;`,
    );
    // Kilometres away from the centre a whole place is too coarse for fine patterns, so they count from the piece.
    shader.vertexShader = insertAfter(
      shader.vertexShader,
      'begin_vertex',
      `vRocks = rocks; vTraits = traits; vPattern = position + mod(modelMatrix[3].xyz, ${REPEAT.toFixed(1)});`,
    );
    shader.fragmentShader = insertAfter(
      shader.fragmentShader,
      'common',
      `
      uniform mediump sampler3D detail;
      uniform vec3 sandColor, soilColor, turfColor, stoneColor, brushCentre;
      uniform float brushRadius;
      varying vec4 vRocks;
      varying vec4 vTraits;
      varying vec3 vPattern;
      float relief = 0.0;
      vec3 shine = vec3(0.0);
      const float TURN = 6.283185 / ${REPEAT.toFixed(1)};

      /* A pattern that repeats this many times over the common way. */
      vec2 pattern(float times) {
        return texture(detail, vPattern * times / ${REPEAT.toFixed(1)}).rg;
      }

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
        vec2 broad = pattern(3.0);
        vec2 fine = pattern(13.0);
        vec2 grit = pattern(58.0);
        // From afar the patterns would repeat like a wallpaper; ever bigger ones take over.
        float distant = smoothstep(50.0, 260.0, far);
        vec2 vast = texture(detail, vPlace * 0.0061).rg;
        vec2 vaster = texture(detail, vPlace * 0.00083).rg;
        broad = mix(broad, vast * 0.6 + vaster * 0.4, distant);
        fine.r = mix(fine.r, 0.5 * vast.g + 0.5 * vaster.g, 0.8 * distant);

        // Sharp, ragged borders between rocks instead of a blur one cell wide.
        vec4 share = vRocks;
        float crystal = vTraits.x;
        buried = step(0.99, vTraits.y);
        float ragged = (fine.g - 0.5) * 0.7;
        share.xz += ragged * share.xz;
        share.yw -= ragged * share.yw;
        share = share * share * share;
        crystal = crystal * crystal * crystal;
        float total = dot(share, vec4(1.0)) + crystal + 1e-4;
        share /= total;
        crystal /= total;
        float height = length(vPlace);
        float core = 1.0 - smoothstep(coreRadius, coreRadius + 0.6, height);
        share *= 1.0 - core;
        crystal *= 1.0 - core;

        float ripple = sin(dot(vPattern, vec3(32.0, 17.0, 26.0)) * TURN + broad.r * 26.0);
        vec3 sand = sandColor * (0.86 + 0.22 * broad.r + 0.05 * ripple * (1.0 - distant) + 0.14 * (grit.g - 0.5));
        vec3 soil = soilColor * (0.62 + 0.55 * fine.r + 0.5 * smoothstep(0.62, 0.72, grit.g));
        vec3 turf = turfColor * (0.55 + 0.75 * fine.r * (0.5 + grit.g)) * mix(vec3(1.0), vec3(1.25, 1.0, 0.7), broad.r);
        float layer = height * 1.15 + broad.r * 5.0;
        float band = smoothstep(0.25, 0.75, abs(fract(layer * 0.37) * 2.0 - 1.0));
        // Layers thinner than a few pixels would flicker.
        band = mix(band, 0.5, smoothstep(0.15, 0.6, fwidth(layer) * 0.74));
        float crack = smoothstep(0.035, 0.0, abs(broad.g - 0.5)) * 0.5 + smoothstep(0.05, 0.0, abs(fine.r - 0.47)) * 0.35;
        crack *= 1.0 - distant;
        vec3 stone = stoneColor * mix(vec3(0.60, 0.58, 0.66), vec3(1.12, 0.98, 0.88), band) * (0.5 + 0.7 * fine.r + 0.3 * (grit.r - 0.5));
        stone *= 1.0 - 0.45 * crack;
        vec3 crystalColor = crystalTint(vPlace);
        float facet = abs(fract(fine.r * 5.0 + dot(vPattern, vec3(45.0, 83.0, 58.0)) / ${REPEAT.toFixed(1)}) * 2.0 - 1.0);

        diffuseColor.rgb = sand * share.x + soil * share.y + turf * share.z + stone * share.w
          + crystalColor * (0.15 + 0.3 * facet) * crystal + vec3(0.09, 0.05, 0.04) * core;
        diffuseColor.rgb *= mix(1.0, 0.82 + 0.5 * grit.r, vTraits.z);

        shine += crystalColor * crystal * (0.10 + 0.85 * facet * facet * facet * facet + 0.5 * smoothstep(0.62, 0.75, grit.g));
        shine += vec3(1.0, 0.25, 0.04) * core * smoothstep(0.46, 0.34, fine.r) * 1.6;

        float near = 1.0 - smoothstep(14.0, 45.0, far);
        relief = near * (share.x * 0.012 * ripple
          + (share.y + share.z) * 0.10 * fine.r + share.z * 0.05 * grit.r
          + (share.w + core) * (0.32 * fine.r + 0.10 * grit.r + 0.05 * band - 0.05 * crack)
          + crystal * 0.25 * fine.g + vTraits.z * (1.0 - share.x) * 0.10 * grit.r);
        closedIn = smoothstep(0.02, 0.6, vTraits.w) * 0.85;

        float ring = abs(length(vPlace - brushCentre) - brushRadius);
        shine += vec3(0.2, 0.66, 1.0) * (1.0 - smoothstep(0.03, 0.031 + fwidth(ring) * 1.5, ring)) * step(0.0, brushRadius);
      }`,
    );
    shader.fragmentShader = insertAfter(shader.fragmentShader, 'normal_fragment_maps', 'normal = roughen(-vViewPosition, normal, relief);');
    shader.fragmentShader = insertAfter(shader.fragmentShader, 'emissivemap_fragment', 'totalEmissiveRadiance += shine;');
  });
}
