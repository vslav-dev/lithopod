import {
  Data3DTexture,
  LinearFilter,
  type MeshStandardMaterial,
  RGFormat,
  ShaderChunk,
  Vector3,
  type WebGLProgramParametersWithUniforms,
} from 'three';
import { type Light, LIGHT_SIDE, LIGHT_SPAN, skyAt } from '@/world/daylight';
import { CRYSTAL_TINT } from './crystal';
import { LAYER_LINE } from './layers';

/** Light that everything on the planet shares: the sun, the cube around the robot that knows the caves, and the wave of an echo. */
export class Skylight {
  readonly uniforms: {
    daylight: { value: Data3DTexture };
    lightCorner: { value: Vector3 };
    sun: { value: Vector3 };
    coreRadius: { value: number };
    /** Where the wave started, how far it has run and how far it is heard, m. */
    echoCentre: { value: Vector3 };
    echoRun: { value: number };
    echoRange: { value: number };
  };
  private light: Light = { corner: new Vector3(), data: new Uint8Array(LIGHT_SIDE ** 3 * 2) };

  constructor(
    readonly sun: Vector3,
    coreRadius: number,
  ) {
    const texture = new Data3DTexture(this.light.data, LIGHT_SIDE, LIGHT_SIDE, LIGHT_SIDE);
    texture.format = RGFormat;
    texture.minFilter = texture.magFilter = LinearFilter;
    texture.unpackAlignment = 1;
    this.uniforms = {
      daylight: { value: texture },
      lightCorner: { value: this.light.corner },
      sun: { value: sun },
      coreRadius: { value: coreRadius },
      echoCentre: { value: new Vector3() },
      echoRun: { value: 0 },
      echoRange: { value: 1 },
    };
  }

  show(light: Light): void {
    this.light = light;
    const { daylight, lightCorner } = this.uniforms;
    lightCorner.value = light.corner;
    daylight.value.image.data = light.data;
    daylight.value.needsUpdate = true;
  }

  /** Sky seen from a place, 0…1. */
  skyAt(place: Vector3): number {
    return skyAt(this.light, place);
  }
}

type Patch = (shader: WebGLProgramParametersWithUniforms) => void;

/** Replaces code of three.js and fails loudly if a new version renames it. */
export function replace(source: string, from: string, to: string): string {
  if (!source.includes(from)) throw new Error(`Shader code is missing: ${from}`);
  return source.replace(from, to);
}

/** Inserts code after a shader chunk of three.js. */
export const insertAfter = (source: string, chunk: string, code: string): string =>
  replace(source, `#include <${chunk}>`, `#include <${chunk}>\n${code}`);

const SUN_INFO = 'getDirectionalLightInfo( directionalLight, directLight );';

/**
 * Replaces the usual constant ambient light with one that knows the place: open sky, a dark tunnel,
 * crystals near by or the hot core. The sun shines only on its side of the planet and never underground.
 */
export function skylit(material: MeshStandardMaterial, skylight: Skylight, key: string, patch?: Patch): MeshStandardMaterial {
  material.customProgramCacheKey = () => key;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, skylight.uniforms);
    shader.vertexShader = insertAfter(shader.vertexShader, 'common', 'varying vec3 vPlace;');
    shader.vertexShader = insertAfter(
      shader.vertexShader,
      'begin_vertex',
      `
      vec4 place = vec4(transformed, 1.0);
      #ifdef USE_BATCHING
        place = batchingMatrix * place;
      #endif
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
      uniform vec3 lightCorner, sun, echoCentre;
      uniform float coreRadius, echoRun, echoRange;
      varying vec3 vPlace;
      float closedIn = 0.0;
      float buried = 0.0;
      float sunShare = 1.0;
      ${CRYSTAL_TINT}
      ${LAYER_LINE}`,
    );
    shader.fragmentShader = insertAfter(
      shader.fragmentShader,
      'emissivemap_fragment',
      `
      {
        vec3 facing = inverseTransformDirection(normal, viewMatrix);
        vec3 upward = normalize(vPlace);
        vec3 spot = (vPlace + facing - lightCorner) / ${LIGHT_SPAN.toFixed(1)};
        vec3 margin = min(spot, 1.0 - spot);
        float known = smoothstep(0.0, 0.06, min(margin.x, min(margin.y, margin.z)));
        // Outside the cube there is only the open planet and the dark under it.
        vec2 around = mix(vec2(1.0 - buried, 0.0), texture(daylight, spot).rg, known);
        float height = dot(upward, sun);
        float day = mix(0.2, 1.0, smoothstep(-0.35, 0.3, height));
        sunShare = smoothstep(-0.05, 0.03, height) * smoothstep(0.03, 0.35, around.r);
        vec3 sky = mix(vec3(0.20, 0.13, 0.10), vec3(0.34, 0.41, 0.54), dot(facing, upward) * 0.5 + 0.5);
        vec3 ambient = sky * day * around.r * around.r;
        // Many crystals together must not drown everything in one colour.
        ambient += crystalTint(vPlace) * around.g * (1.2 - 0.5 * around.g);
        ambient += vec3(1.0, 0.28, 0.06) * 1.3 * smoothstep(coreRadius + 8.0, coreRadius, length(vPlace));
        ambient += vec3(0.010, 0.013, 0.018);
        totalEmissiveRadiance += diffuseColor.rgb * ambient * (1.0 - closedIn);
        // The front of an echo; behind it the layers of height shine for a moment.
        float heard = length(vPlace - echoCentre);
        // Never below zero: kilometres ahead of the wave the powers below would overflow.
        float tail = max(0.0, echoRun - heard);
        float level = length(vPlace);
        float wave = 0.9 * exp(-2.5 * tail) + 0.12 * exp(-0.35 * tail) + 0.5 * exp(-0.12 * tail) * layerLine(level, fwidth(level), 0.8);
        totalEmissiveRadiance += vec3(0.15, 0.6, 1.0) * step(heard, echoRun) * wave * (1.0 - smoothstep(0.6, 1.0, heard / echoRange));
      }`,
    );
    shader.fragmentShader = replace(
      shader.fragmentShader,
      '#include <lights_fragment_begin>',
      replace(ShaderChunk.lights_fragment_begin, SUN_INFO, `${SUN_INFO}\ndirectLight.color *= sunShare;`),
    );
    patch?.(shader);
  };
  return material;
}
