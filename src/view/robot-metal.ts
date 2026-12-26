import {
  type BufferGeometry,
  Color,
  DataTexture,
  Float32BufferAttribute,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardMaterial,
  RedFormat,
  RepeatWrapping,
} from 'three';
import { insertAfter, type Skylight, skylit } from './skylit';

export const FRAME = 0x343c42;
export const SHELL = 0x859092;
export const PAINT = 0xe19034;
export const STEEL = 0xc1c9c8;
export const RUBBER = 0x191d20;

/** Bake the finish into each part before joining all the parts of a rigid assembly. */
export function coat(color: number, shape: BufferGeometry): BufferGeometry {
  const geometry = shape.index ? shape.toNonIndexed() : shape;
  const { count } = geometry.attributes.position;
  const tint = new Color(color);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) tint.toArray(colors, i * 3);
  const metal = color === RUBBER ? 0 : color === PAINT ? 0.27 : color === STEEL ? 0.9 : 0.65;
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setAttribute('finish', new Float32BufferAttribute(new Float32Array(count).fill(metal), 1));
  return geometry;
}

/** Mipmapped grain stays on the moving parts and fades at a distance. */
function makeGrain(): DataTexture {
  const pixels = new Uint8Array(256 * 256);
  let seed = 42;
  for (let i = 0; i < pixels.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pixels[i] = seed >>> 24;
  }
  const grain = new DataTexture(pixels, 256, 256, RedFormat);
  grain.wrapS = grain.wrapT = RepeatWrapping;
  grain.generateMipmaps = true;
  grain.minFilter = LinearMipmapLinearFilter;
  grain.magFilter = LinearFilter;
  grain.needsUpdate = true;
  return grain;
}

const grain = makeGrain();

export function robotMetal(light: Skylight): MeshStandardMaterial {
  return skylit(new MeshStandardMaterial({ vertexColors: true }), light, 'robot-metal', (shader) => {
    shader.uniforms.grain = { value: grain };
    shader.vertexShader = insertAfter(shader.vertexShader, 'common', 'attribute float finish; varying vec3 vFinish; varying vec3 vPart; varying float vWear;');
    // Copies of one part wear in different places.
    shader.vertexShader = insertAfter(shader.vertexShader, 'begin_vertex', `
      vFinish = vec3(uv, finish);
      vPart = position;
      vWear = 0.0;
      #ifdef USE_INSTANCING
        vWear = float(gl_InstanceID + 1) * 3.71;
      #endif`);
    shader.fragmentShader = insertAfter(shader.fragmentShader, 'common', 'uniform sampler2D grain; varying vec3 vFinish; varying vec3 vPart; varying float vWear;');
    shader.fragmentShader = insertAfter(shader.fragmentShader, 'metalnessmap_fragment', `
      vec2 p = vPart.xy + vec2(0.63, -0.81) * vPart.z + vWear;
      float fleck = texture2D(grain, p * 0.25).r;
      float stain = texture2D(grain, p * 0.048).r;
      float scratch = texture2D(grain, p * vec2(0.07, 0.74)).r;
      vec2 rim = abs(vFinish.xy - 0.5) * 2.0;
      float edge = smoothstep(0.78, 1.0, max(rim.x, rim.y));
      float wear = step(0.1, vFinish.z) * (1.0 - step(0.8, vFinish.z));
      float rust = wear * smoothstep(0.71, 0.91, stain * 0.65 + fleck * 0.35 + edge * 0.17);
      float chip = wear * smoothstep(0.77, 0.96, fleck * 0.7 + scratch * 0.3 + edge * 0.32);
      diffuseColor.rgb *= 0.68 + stain * 0.4 + scratch * 0.18;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.22, 0.065, 0.021), rust);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.44, 0.46, 0.43), chip);
      metalnessFactor = mix(vFinish.z * (1.0 - rust), 0.88, chip);
      roughnessFactor = clamp(0.81 - metalnessFactor * 0.56 + (fleck - 0.5) * 0.24, 0.24, 0.94);
    `);
    // The scene has no environment map. Reflect the local sky above the curved horizon.
    shader.fragmentShader = insertAfter(shader.fragmentShader, 'emissivemap_fragment', `
      vec3 reflected = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
      float horizon = dot(reflected, normalize(vPlace));
      vec3 skyTint = mix(vec3(0.15, 0.10, 0.07), vec3(0.42, 0.58, 0.78), smoothstep(-0.2, 0.22, horizon));
      float grazing = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
      totalEmissiveRadiance += skyTint * sunShare * metalnessFactor * (0.16 + grazing * 0.62) * (1.0 - roughnessFactor);
    `);
  });
}
