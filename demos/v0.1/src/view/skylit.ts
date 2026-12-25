import { type Data3DTexture, type MeshStandardMaterial, type Vector3, type WebGLProgramParametersWithUniforms } from 'three';
import { CELL, SIZE } from '@/world/planet';

/** Shared by everything that stands on the planet. */
export interface Skylight {
  daylight: { value: Data3DTexture };
  sun: { value: Vector3 };
}

type Patch = (shader: WebGLProgramParametersWithUniforms) => void;

const after = (chunk: string, code: string): [string, string] => [`#include <${chunk}>`, `#include <${chunk}>\n${code}`];

/** Inserts code after a shader chunk of three.js and fails loudly if a new version renames the chunk. */
export function insertAfter(source: string, chunk: string, code: string): string {
  const [from, to] = after(chunk, code);
  if (!source.includes(from)) throw new Error(`Shader chunk is missing: ${chunk}`);
  return source.replace(from, to);
}

/**
 * Replaces the usual constant ambient light with one that knows the place: open sky, a dark tunnel,
 * crystals near by or the hot core.
 */
export function skylit(material: MeshStandardMaterial, skylight: Skylight, key: string, patch?: Patch): MeshStandardMaterial {
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.daylight = skylight.daylight;
    shader.uniforms.sun = skylight.sun;
    shader.vertexShader = insertAfter(shader.vertexShader, 'common', 'varying vec3 vPlace;');
    shader.vertexShader = insertAfter(
      shader.vertexShader,
      'begin_vertex',
      `
      vec4 place = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        place = instanceMatrix * place;
      #endif
      vPlace = (modelMatrix * place).xyz;`,
    );
    shader.fragmentShader = insertAfter(
      shader.fragmentShader,
      'common',
      `
      uniform mediump sampler3D daylight;
      uniform vec3 sun;
      varying vec3 vPlace;
      float closedIn = 0.0;`,
    );
    shader.fragmentShader = insertAfter(
      shader.fragmentShader,
      'emissivemap_fragment',
      `
      {
        vec3 facing = inverseTransformDirection(normal, viewMatrix);
        vec3 upward = normalize(vPlace);
        vec2 around = texture(daylight, (vPlace + facing) / ${(SIZE * CELL).toFixed(1)} + 0.5).rg;
        float day = mix(0.2, 1.0, smoothstep(-0.35, 0.3, dot(upward, sun)));
        vec3 sky = mix(vec3(0.20, 0.13, 0.10), vec3(0.34, 0.41, 0.54), dot(facing, upward) * 0.5 + 0.5);
        vec3 ambient = sky * day * around.r * around.r;
        ambient += vec3(0.10, 0.85, 0.80) * around.g;
        ambient += vec3(1.0, 0.28, 0.06) * 1.3 * smoothstep(21.0, 13.0, length(vPlace));
        ambient += vec3(0.010, 0.013, 0.018);
        totalEmissiveRadiance += diffuseColor.rgb * ambient * (1.0 - closedIn);
      }`,
    );
    patch?.(shader);
  };
  return material;
}
