import { CustomBlending, DoubleSide, GreaterDepth, Group, OneFactor, OneMinusSrcAlphaFactor, ShaderMaterial, type Vector3 } from 'three';
import { tuning } from '@/config/tuning';
import { LAYER_LINE } from './layers';
import { type Looker, PIECE_MATRIX } from './pages';
import type { Skylight } from './skylit';

/** Seconds between two pings. */
export const CHARGE = 12;
/** How fast the wave runs, m/s. */
const SPEED = 28;
/** A wall goes on glowing this long after the wave has passed it, s. */
const GLOW = 7;
/** Height of a layer on the walls, m. */
const STEP = 2;

/** A ping of the robot: a wave runs through the rock, and the caves it meets glow through everything that hides them. */
export class Echo implements Looker {
  readonly group = new Group();
  readonly material: ShaderMaterial;
  readonly seesThrough = true;
  /** Seconds since the last ping. */
  private age = CHARGE;

  constructor(private readonly skylight: Skylight) {
    this.material = hiddenMaterial(skylight);
    // After the ground, which hides the caves, and before everything else, which does not.
    this.group.renderOrder = -1;
    this.update(0);
  }

  /** From 0 right after a ping to 1, when the next one is ready. */
  get charge(): number {
    return Math.min(1, this.age / CHARGE);
  }

  /** Sends a wave as far as the map shows. Says no while it is still charging. */
  send(from: Vector3): boolean {
    if (this.charge < 1) return false;
    const { echoCentre, echoRange } = this.skylight.uniforms;
    echoCentre.value.copy(from);
    echoRange.value = tuning.mapRange;
    this.age = 0;
    return true;
  }

  update(dt: number): void {
    const { echoRun, echoRange } = this.skylight.uniforms;
    this.age += dt;
    echoRun.value = this.age * SPEED;
    this.group.visible = this.age < echoRange.value / SPEED + GLOW;
  }
}

/** Walls of caves, but only where ground stands in front of them. */
function hiddenMaterial({ uniforms: { echoCentre, echoRun, echoRange } }: Skylight): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { echoCentre, echoRun, echoRange },
    vertexShader: `
      attribute vec4 traits;
      varying vec3 vAt, vNormal, vPlace;
      varying float vUnder;
      ${PIECE_MATRIX}
      void main() {
        vec4 place = pieceMatrix() * vec4(position, 1.0);
        vec4 at = modelViewMatrix * place;
        vAt = at.xyz;
        vNormal = normalMatrix * normal;
        vPlace = (modelMatrix * place).xyz;
        vUnder = traits.y;
        gl_Position = projectionMatrix * at;
      }`,
    fragmentShader: `
      uniform vec3 echoCentre;
      uniform float echoRun, echoRange;
      varying vec3 vAt, vNormal, vPlace;
      varying float vUnder;
      ${LAYER_LINE}
      float chance(vec2 seed) {
        vec3 p = fract(seed.xyx * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }
      void main() {
        float away = length(vPlace - echoCentre);
        float since = (echoRun - away) / ${SPEED.toFixed(1)};
        if (since < 0.0 || away > echoRange) discard;
        float flash = exp(-5.0 * since);
        float fade = 1.0 - smoothstep(0.0, ${GLOW.toFixed(1)}, since);

        /* A bad radio signal: worst as the wave comes and as the picture dies, in between it is almost clear. */
        float noise = 0.15 + 0.85 * max(exp(-2.5 * since), smoothstep(0.35, 0.85, since / ${GLOW.toFixed(1)}));
        /* It changes about 14 times a second; the wave is the clock. */
        float beat = floor(echoRun * 0.5);
        /* Strips of the screen slip aside. */
        float strip = chance(vec2(floor(gl_FragCoord.y / 7.0), beat));
        float slip = step(1.0 - 0.3 * noise, strip) * (chance(vec2(beat, floor(gl_FragCoord.y / 7.0))) - 0.5);
        float grain = chance(floor(gl_FragCoord.xy / 2.0) + beat * 17.0);
        float scan = 0.5 + 0.5 * sin(gl_FragCoord.y * 1.6 - echoRun * 2.0);

        /* A wall seen from its edge is bright, so a cave has an outline and can be seen through. */
        float edge = pow(1.0 - abs(dot(normalize(vNormal), normalize(vAt))), 4.0);
        /* Layers of height. The colours of the lines come apart where the signal is bad. */
        float height = length(vPlace) / ${STEP.toFixed(1)};
        float width = fwidth(height);
        float level = height + 0.5 * slip;
        float apart = 2.5 * noise * width;
        vec3 lines = vec3(layerLine(level - apart, width, 1.0), layerLine(level, width, 1.0), layerLine(level + apart, width, 1.0));
        /* Every layer is lit from its lower line up. */
        float body = pow(1.0 - fract(level), 3.0) * (1.0 - smoothstep(0.15, 0.5, width));

        float far = away / echoRange;
        vec3 color = mix(vec3(0.08, 0.6, 1.0), vec3(0.35, 0.2, 1.0), far);
        vec3 light = color * (0.03 + 0.12 * body + 0.7 * edge) * (fade + 1.5 * flash);
        light += mix(vec3(0.3, 0.75, 1.0), vec3(0.6, 0.4, 1.0), far) * lines * 0.6 * (fade + flash);
        light *= 1.0 - noise * (0.45 * grain + 0.35 * scan);
        light *= 1.0 + 1.2 * abs(slip);
        light *= vUnder * (1.0 - smoothstep(0.8, 1.0, far));
        /* Walls of the hall around the robot are big and near: they must not outshine the caves behind them. */
        light *= mix(0.15, 1.0, smoothstep(5.0, 25.0, length(vAt)));
        /* It also covers what is in front: added to sunlit grass, light alone would be too pale. */
        gl_FragColor = vec4(light, min(1.0, 0.8 * max(light.r, max(light.g, light.b))));
      }`,
    side: DoubleSide,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    depthFunc: GreaterDepth,
    depthWrite: false,
    // The ground in plain sight is drawn twice in the same place: pulled closer, it does not count as hidden.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  });
}
