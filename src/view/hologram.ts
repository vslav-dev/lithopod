import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  CustomBlending,
  CylinderGeometry,
  DoubleSide,
  Group,
  HalfFloatType,
  MathUtils,
  Matrix4,
  MaxEquation,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PerspectiveCamera,
  RedFormat,
  RingGeometry,
  Scene,
  ShaderMaterial,
  Vector3,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { MapLight, MapMode, switches, tuning } from '@/config/tuning';
import { LAYER_LINE } from './layers';
import { type Looker, PIECE_MATRIX } from './pages';

/** A map that stays upright is looked at from above at this angle, so that what is ahead is not hidden behind what is near. */
const TILT = MathUtils.degToRad(35);
/** Distance from the eye to the middle of the ball, in its radii. This close, what is nearer is clearly bigger. */
const AWAY = 2.3;
/** Height between two contour lines, m. */
const STEP = 4;
/** Seconds between two pulses of the radar, and how many radii of the ball a pulse runs in a second. */
const PULSE = 3.6;
const SPEED = 0.7;

/** Where the player is and looks. All directions have a length of 1. */
export interface Viewer {
  position: Vector3;
  look: Vector3;
  /** Up on the player's screen, square to the look. */
  top: Vector3;
}

/** What points away from the viewer of the map and what points up on it. */
export function stance(mode: MapMode, { position, look, top }: Viewer, pole: Vector3): { ahead: Vector3; up: Vector3 } {
  if (mode === MapMode.Look) return { ahead: look.clone(), up: top.clone() };
  const up = position.clone().normalize();
  const rise = look.dot(up);
  // Looking straight down, "ahead" is where the top of the screen points; straight up, where its bottom does.
  const ahead = mode === MapMode.Fixed ? pole.clone() : look.clone().multiplyScalar(Math.sqrt(Math.max(0, 1 - rise * rise))).addScaledVector(top, -rise);
  return { ahead: ahead.projectOnPlane(up).normalize(), up };
}

/**
 * A ball with the surfaces around the robot in it, as a radar would show them: rock is clear, its borders glow.
 * One side of the ball shines, the other one fades into violet. When the far side shines, whatever is in front of it is
 * dim and lets it through; when the near side does, it hides what is behind it.
 */
export class Hologram implements Looker {
  readonly group = new Scene();
  readonly material = surfaceMaterial();
  readonly seesThrough = true;
  private readonly camera = new PerspectiveCamera(2 * MathUtils.radToDeg(Math.asin(1 / AWAY)), 1);
  /** The arrow and what stands around it: the horizon, the way up and the way north. */
  private readonly marks = new Scene();
  private readonly signs = new Group();
  private readonly arrow = new Mesh(dart(), new MeshBasicMaterial({ vertexColors: true, transparent: true, side: DoubleSide }));
  /** How close to the shining side the surfaces come in every pixel, from 0 at the dark side to 1. */
  private readonly first = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    format: RedFormat,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
    depthBuffer: false,
  });
  private readonly firstMaterial = firstMaterial(this.material);
  private readonly picture = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
  private readonly ballMaterial = ballMaterial(this.picture);
  private readonly ball = new FullScreenQuad(this.ballMaterial);
  /** Its place on the page, CSS pixels. */
  private place = { x: 0, y: 0, size: 1 };

  /** `pole` is the direction from the planet's centre to its north pole. */
  constructor(private readonly pole: Vector3) {
    this.arrow.renderOrder = 1;
    this.signs.add(...makeSigns());
    this.marks.add(this.signs, this.arrow);
    this.material.uniforms.first.value = this.first.texture;
  }

  /** Takes a new place on the page, as the browser laid it out. */
  move({ left, bottom, width }: DOMRect, renderer: WebGLRenderer): void {
    this.place = { x: left, y: window.innerHeight - bottom, size: width };
    const pixels = Math.ceil(width * renderer.getPixelRatio());
    this.picture.setSize(pixels, pixels);
    this.first.setSize(pixels, pixels);
    this.material.uniforms.pixels.value = pixels;
  }

  /** Draws the ball over the finished picture. */
  render(renderer: WebGLRenderer, viewer: Viewer, time: number): void {
    this.aim(viewer);
    const { group, marks, camera } = this;
    const pulse = time % PULSE;
    this.material.uniforms.pulse.value = pulse;
    this.ballMaterial.uniforms.wave.value = pulse * SPEED;
    group.overrideMaterial = this.firstMaterial;
    renderer.setRenderTarget(this.first);
    renderer.render(group, camera);
    group.overrideMaterial = null;
    renderer.setRenderTarget(this.picture);
    renderer.render(group, camera);
    renderer.autoClear = false;
    renderer.render(marks, camera);
    renderer.setRenderTarget(null);
    renderer.setViewport(this.place.x, this.place.y, this.place.size, this.place.size);
    this.ball.render(renderer);
    renderer.setViewport(0, 0, window.innerWidth, window.innerHeight);
    renderer.autoClear = true;
  }

  private aim(viewer: Viewer): void {
    const { camera, signs, arrow, material, pole } = this;
    const { position, look, top } = viewer;
    const range = tuning.mapRange;
    const { ahead, up } = stance(switches.mapMode, viewer, pole);
    // A map that turns with the camera looks exactly where the camera does.
    const tilt = switches.mapMode === MapMode.Look ? 0 : TILT;
    camera.up.copy(up);
    camera.position.copy(position).addScaledVector(ahead, -Math.cos(tilt) * AWAY * range).addScaledVector(up, Math.sin(tilt) * AWAY * range);
    camera.lookAt(position);
    camera.near = (AWAY - 1) * range;
    camera.far = (AWAY + 1) * range;
    camera.updateProjectionMatrix();
    material.uniforms.range.value = range;
    material.uniforms.middle.value = AWAY * range;
    material.uniforms.height.value = position.length();
    material.uniforms.side.value = switches.mapLight === MapLight.Near ? 1 : -1;

    const zenith = position.clone().normalize();
    const north = pole.clone().projectOnPlane(zenith).normalize();
    signs.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(north.clone().cross(zenith), north, zenith));
    arrow.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(top.clone().cross(look), top, look));
    for (const thing of [signs, arrow]) {
      thing.position.copy(position);
      thing.scale.setScalar(range);
    }
  }
}

/** `vShine` is 1 at the shining side of the ball and 0 at the dark one, `vAway` is the way from the robot in the ball's radii. */
const VERTEX = `
  uniform float range, middle, side;
  attribute vec4 traits;
  varying vec3 vAt, vNormal, vAway;
  varying float vUnder, vHeight, vShine;
  ${PIECE_MATRIX}
  void main() {
    vec4 place = pieceMatrix() * vec4(position, 1.0);
    vec4 at = modelViewMatrix * place;
    vAt = at.xyz;
    vAway = (at.xyz + vec3(0.0, 0.0, middle)) / range;
    vShine = 0.5 + 0.5 * side * vAway.z;
    vNormal = normalMatrix * normal;
    vUnder = traits.y;
    vHeight = length((modelMatrix * place).xyz);
    gl_Position = projectionMatrix * at;
  }`;

function surfaceMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      range: { value: 1 },
      middle: { value: 1 },
      side: { value: 1 },
      height: { value: 0 },
      pulse: { value: 0 },
      first: { value: null },
      pixels: { value: 1 },
    },
    vertexShader: VERTEX,
    fragmentShader: `
      uniform float range, height, pulse, pixels;
      uniform sampler2D first;
      varying vec3 vAt, vNormal, vAway;
      varying float vUnder, vHeight, vShine;
      ${LAYER_LINE}
      void main() {
        float away = length(vAway);
        if (away > 1.0) discard;
        vec3 eye = -normalize(vAt);
        vec3 facing = normalize(vNormal);
        facing *= sign(dot(facing, eye));
        /* From -1 at the shining side to 1 at the dark one; the middle, where the robot is, keeps the plain colours. */
        float depth = clamp(1.2 * (1.0 - 2.0 * vShine), -1.0, 1.0);
        float after = max(0.0, texture2D(first, gl_FragCoord.xy / pixels).r - vShine);

        /* A wall seen from its edge is bright, so a passage looks like a pipe. */
        float edge = pow(1.0 - dot(facing, eye), 2.5);
        float level = vHeight / ${STEP.toFixed(1)};
        float line = layerLine(level, fwidth(level), 1.0 - 0.55 * depth);
        float light = 0.05 + 0.75 * edge + 0.28 * line;
        /* The wall closest to the shining side has a body, lit from above and from the left. */
        float lamp = max(0.0, dot(facing, vec3(-0.5, 0.74, 0.45)));
        light += vUnder * (0.05 + 0.2 * lamp) * exp(-14.0 * after);

        /* The pulse runs from the robot, lights up what it meets and leaves an afterglow. */
        float since = pulse - away / ${SPEED.toFixed(2)};
        since += since < 0.0 ? ${PULSE.toFixed(2)} : 0.0;
        light = light * (0.72 + 0.75 * exp(-1.5 * since)) + mix(0.1, 0.55, vUnder) * exp(-11.0 * since);

        light *= mix(1.0, 0.55, away) * (1.0 - smoothstep(0.86, 1.0, away));
        /* What is lower than the robot is darker. */
        light *= mix(0.65, 1.15, smoothstep(-0.7, 0.7, (vHeight - height) / range));
        light *= exp2(-1.35 * depth) * exp(-2.5 * after);

        /* Green under the open sky, blue below the ground. */
        vec3 here = mix(vec3(0.35, 1.0, 0.72), vec3(0.16, 0.55, 1.0), vUnder);
        vec3 bright = mix(vec3(0.7, 1.0, 0.55), vec3(0.6, 0.95, 1.0), vUnder);
        vec3 dim = mix(vec3(0.02, 0.75, 0.5), vec3(0.45, 0.26, 1.0), vUnder);
        gl_FragColor = vec4(mix(here, depth < 0.0 ? bright : dim, abs(depth)) * light, 1.0);
      }`,
    side: DoubleSide,
    blending: AdditiveBlending,
    depthTest: false,
    depthWrite: false,
  });
}

/** Keeps the greatest `vShine` of a pixel. It shares its numbers with the material of the surfaces. */
function firstMaterial({ uniforms }: ShaderMaterial): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { range: uniforms.range, middle: uniforms.middle, side: uniforms.side },
    vertexShader: VERTEX,
    fragmentShader: `
      varying vec3 vAway;
      varying float vShine;
      void main() {
        if (length(vAway) > 1.0) discard;
        gl_FragColor = vec4(vShine);
      }`,
    side: DoubleSide,
    blending: CustomBlending,
    blendEquation: MaxEquation,
    blendSrc: OneFactor,
    blendDst: OneFactor,
    depthTest: false,
    depthWrite: false,
  });
}

/** Dark glass with a bright rim; the picture inside only adds light to it. */
function ballMaterial(picture: WebGLRenderTarget): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { picture: { value: picture.texture }, wave: { value: 0 } },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `
      uniform sampler2D picture;
      uniform float wave;
      varying vec2 vUv;
      /* How far from the middle the outline of a ball inside this one is seen. */
      float outline(float radius) {
        float turn = radius / ${AWAY.toFixed(1)};
        return turn / sqrt(1.0 - turn * turn);
      }
      void main() {
        float reach = length(vUv * 2.0 - 1.0);
        float pixel = fwidth(reach);
        float inside = 1.0 - smoothstep(1.0 - 2.0 * pixel, 1.0, reach);
        float rim = pow(min(reach, 1.0), 9.0);
        vec3 light = texture2D(picture, vUv).rgb;
        light = 1.0 - exp(-1.5 * light);
        /* The front of the pulse. */
        float gap = (reach - outline(min(wave, 1.0)) / outline(1.0)) / 0.025;
        light += vec3(0.1, 0.3, 0.45) * exp(-gap * gap) * max(0.0, 1.0 - wave);
        light += vec3(0.01, 0.03, 0.07) + vec3(0.12, 0.38, 0.62) * rim;
        light *= 0.97 + 0.03 * sin(vUv.y / fwidth(vUv.y) * 1.6);
        gl_FragColor = vec4(light, mix(0.8, 0.9, rim)) * inside;
      }`,
    blending: CustomBlending,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
  });
}

const glow = (red: number, green: number, blue: number): MeshBasicMaterial =>
  new MeshBasicMaterial({ color: new Color().setRGB(red, green, blue), blending: AdditiveBlending, depthTest: false, depthWrite: false, side: DoubleSide });

/** Signs of a ball with a radius of 1: x is east, y is north, z is up. */
function makeSigns(): Mesh[] {
  const horizon = new Mesh(new RingGeometry(0.965, 0.985, 96), glow(0.1, 0.3, 0.45));
  const stem = new Mesh(new CylinderGeometry(0.005, 0.005, 0.84).rotateX(Math.PI / 2).translate(0, 0, 0.42), glow(0.2, 0.4, 0.5));
  const up = new Mesh(new ConeGeometry(0.055, 0.12, 20).rotateX(Math.PI / 2).translate(0, 0, 0.9), glow(0.9, 1, 1));
  const north = new Mesh(new ConeGeometry(0.035, 0.09, 3).translate(0, 0.92, 0), glow(1.6, 0.16, 0.08));
  return [horizon, stem, up, north];
}

/** An arrow along z with its back towards y. Every side has its own shade, so it is clear how it is turned. */
function dart(): BufferGeometry {
  const [nose, left, right, notch, ridge] = [[0, 0, 0.17], [0.09, 0, -0.1], [-0.09, 0, -0.1], [0, 0.01, -0.055], [0, 0.045, 0]];
  const sides: [shade: number, corners: number[][]][] = [
    [1, [nose, ridge, left]],
    [0.6, [nose, right, ridge]],
    [0.85, [left, ridge, notch]],
    [0.45, [right, notch, ridge]],
    [0.25, [nose, left, notch]],
    [0.25, [nose, notch, right]],
  ];
  const places = sides.flatMap(([, corners]) => corners.flat());
  const colors = sides.flatMap(([shade]) => [3.2, 1, 0.2, 3.2, 1, 0.2, 3.2, 1, 0.2].map((light) => light * shade));
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(places), 3));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
  return geometry;
}
