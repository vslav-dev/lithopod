import {
  ACESFilmicToneMapping,
  DirectionalLight,
  InstancedMesh,
  LinearMipmapLinearFilter,
  PCFShadowMap,
  type PerspectiveCamera,
  PointLight,
  RGBFormat,
  Scene,
  ShaderMaterial,
  SpotLight,
  type Texture,
  UnsignedInt101111Type,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/** Sharper than this costs frames and is hardly visible. */
const SHARPEST = 1.5;
const MOST_PIXELS = 4_000_000;
/** The picture that glow is made from is this many times smaller. */
const GLOW_SCALE = 4;

const FULL_SCREEN = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

/** Keeps only what is brighter than a white wall in the sun. */
function brightPass(scene: Texture): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { scene: { value: scene }, texel: { value: new Vector2() } },
    vertexShader: FULL_SCREEN,
    fragmentShader: `
      uniform sampler2D scene;
      uniform vec2 texel;
      varying vec2 vUv;
      void main() {
        vec3 sum = vec3(0.0);
        for (float y = -0.5; y < 1.0; y++)
          for (float x = -0.5; x < 1.0; x++) sum += min(texture2D(scene, vUv + vec2(x, y) * texel * 2.0).rgb, vec3(12.0));
        sum *= 0.25;
        gl_FragColor = vec4(sum * smoothstep(1.0, 1.6, max(sum.r, max(sum.g, sum.b))), 1.0);
      }`,
  });
}

/** Glow from ever blurrier copies of the bright picture. */
function blurPass(bright: Texture): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { bright: { value: bright }, texel: { value: new Vector2() } },
    vertexShader: FULL_SCREEN,
    fragmentShader: `
      uniform sampler2D bright;
      uniform vec2 texel;
      varying vec2 vUv;
      vec3 blurred(float level) {
        vec2 reach = texel * exp2(level);
        vec3 sum = textureLod(bright, vUv, level).rgb * 4.0;
        for (float i = 0.0; i < 8.0; i++) {
          float turn = i * 0.7854;
          sum += textureLod(bright, vUv + vec2(cos(turn), sin(turn)) * reach, level).rgb;
        }
        return sum / 12.0;
      }
      void main() {
        gl_FragColor = vec4(blurred(1.0) * 0.30 + blurred(2.0) * 0.26 + blurred(3.0) * 0.22 + blurred(4.0) * 0.18 + blurred(5.0) * 0.14, 1.0);
      }`,
  });
}

/** Adds the glow, then turns light into screen colours. */
function finalPass(scene: Texture, glow: Texture): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { scene: { value: scene }, glow: { value: glow } },
    vertexShader: FULL_SCREEN,
    fragmentShader: `
      uniform sampler2D scene, glow;
      varying vec2 vUv;
      void main() {
        gl_FragColor = vec4(texture2D(scene, vUv).rgb + texture2D(glow, vUv).rgb, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Light beyond white in four bytes a pixel, half of what the usual half floats take. */
const LIGHT = { format: RGBFormat, type: UnsignedInt101111Type };

/** The canvas: renderer, scene and glow. */
export class Stage {
  readonly scene = new Scene();
  readonly renderer: WebGLRenderer;
  private readonly picture = new WebGLRenderTarget(1, 1, { ...LIGHT, samples: 4 });
  private readonly bright = new WebGLRenderTarget(1, 1, {
    ...LIGHT,
    depthBuffer: false,
    generateMipmaps: true,
    minFilter: LinearMipmapLinearFilter,
  });
  private readonly glow = new WebGLRenderTarget(1, 1, { ...LIGHT, depthBuffer: false });
  private readonly pickBright = new FullScreenQuad(brightPass(this.picture.texture));
  private readonly blur = new FullScreenQuad(blurPass(this.bright.texture));
  private readonly finish = new FullScreenQuad(finalPass(this.picture.texture, this.glow.texture));

  constructor(
    canvas: HTMLCanvasElement,
    private readonly camera: PerspectiveCamera,
  ) {
    this.renderer = new WebGLRenderer({ canvas, powerPreference: 'high-performance', antialias: false, depth: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  render(): void {
    const { renderer } = this;
    renderer.setRenderTarget(this.picture);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(this.bright);
    this.pickBright.render(renderer);
    renderer.setRenderTarget(this.glow);
    this.blur.render(renderer);
    renderer.setRenderTarget(null);
    this.finish.render(renderer);
  }

  /**
   * Draws everything once, hidden and unlit things too. The graphics card builds the code of a material when it first draws with it,
   * and in the middle of the game that is a freeze.
   */
  warmUp(): void {
    const restore: (() => void)[] = [];
    this.scene.traverse((object) => {
      const { visible, frustumCulled } = object;
      object.visible = true;
      object.frustumCulled = false;
      restore.push(() => Object.assign(object, { visible, frustumCulled }));
      if (object instanceof DirectionalLight || object instanceof PointLight || object instanceof SpotLight) object.shadow.needsUpdate = true;
      if (object instanceof InstancedMesh && object.count === 0) {
        object.count = 1;
        restore.push(() => (object.count = 0));
      }
    });
    this.render();
    for (const undo of restore) undo();
  }

  private readonly resize = (): void => {
    const { innerWidth, innerHeight } = window;
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(SHARPEST, window.devicePixelRatio, Math.sqrt(MOST_PIXELS / (innerWidth * innerHeight))));
    this.renderer.setSize(innerWidth, innerHeight, false);
    const { x: width, y: height } = this.renderer.getDrawingBufferSize(new Vector2());
    const small = new Vector2(Math.ceil(width / GLOW_SCALE), Math.ceil(height / GLOW_SCALE));
    this.picture.setSize(width, height);
    this.bright.setSize(small.x, small.y);
    this.glow.setSize(small.x, small.y);
    this.uniform(this.pickBright, 'texel').set(1 / width, 1 / height);
    this.uniform(this.blur, 'texel').set(1 / small.x, 1 / small.y);
  };

  private uniform(quad: FullScreenQuad, name: string): Vector2 {
    return (quad.material as ShaderMaterial).uniforms[name].value as Vector2;
  }
}
