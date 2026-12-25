import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  Mesh,
  Points,
  PointsMaterial,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  type Vector3,
} from 'three';
import { seeded } from '@/world/random';

/** Distance to the stars in the sky's own units. */
const FAR = 900;
/** The sky is this much bigger than its units: even the far side of the biggest planet stays in front of it. */
const SCALE = 20;
/** Half of the area around the robot that gets sharp shadows, m. */
const SHADED = 64;

/** Stars, the sun and a big neighbour that helps to tell directions apart. */
export class Sky {
  readonly group = new Group();
  readonly light = new DirectionalLight(0xfff0dc, 3.4);

  constructor(private readonly sun: Vector3) {
    this.group.add(stars(), this.disc(), giant(sun));
    this.group.scale.setScalar(SCALE);
    const { shadow } = this.light;
    this.light.castShadow = true;
    shadow.mapSize.set(2048, 2048);
    shadow.camera.left = shadow.camera.bottom = -SHADED;
    shadow.camera.right = shadow.camera.top = SHADED;
    shadow.camera.near = 1;
    shadow.camera.far = 260;
    shadow.bias = -0.0008;
    shadow.normalBias = 0.35;
  }

  /** Keeps the sky around the camera and the shadows around the robot. */
  follow(eye: Vector3, robot: Vector3): void {
    this.group.position.copy(eye);
    this.light.target.position.copy(robot);
    this.light.position.copy(robot).addScaledVector(this.sun, 120);
    this.light.target.updateMatrixWorld();
  }

  private disc(): Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const pen = canvas.getContext('2d')!;
    const glow = pen.createRadialGradient(128, 128, 0, 128, 128, 128);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.09, 'rgba(255,250,235,1)');
    glow.addColorStop(0.13, 'rgba(255,214,150,0.35)');
    glow.addColorStop(1, 'rgba(255,170,90,0)');
    pen.fillStyle = glow;
    pen.fillRect(0, 0, 256, 256);
    const sprite = new Sprite(new SpriteMaterial({ map: new CanvasTexture(canvas), blending: AdditiveBlending, depthWrite: false }));
    sprite.material.color.setScalar(4);
    sprite.position.copy(this.sun).multiplyScalar(FAR * 0.9);
    sprite.scale.setScalar(FAR * 0.42);
    return sprite;
  }
}

function stars(): Points {
  const random = seeded(4);
  const places: number[] = [];
  const colors: number[] = [];
  for (let i = 0; i < 5000; i++) {
    const y = random() * 2 - 1;
    const turn = random() * Math.PI * 2;
    const ring = Math.sqrt(1 - y * y);
    places.push(Math.cos(turn) * ring * FAR, y * FAR, Math.sin(turn) * ring * FAR);
    const light = 0.15 + 0.85 * random() ** 5;
    const warm = random();
    colors.push(light * (0.75 + 0.25 * warm), light * 0.88, light * (1.05 - 0.25 * warm));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(places, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return new Points(geometry, new PointsMaterial({ size: 1.8, sizeAttenuation: false, vertexColors: true, depthWrite: false }));
}

function giant(sun: Vector3): Group {
  const group = new Group();
  const surface = new ShaderMaterial({
    uniforms: { sun: { value: sun } },
    vertexShader: `
      varying vec3 vFace;
      void main() {
        vFace = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 sun;
      varying vec3 vFace;
      void main() {
        float lat = vFace.y + 0.03 * sin(vFace.x * 9.0 + vFace.y * 24.0);
        float bands = 0.5 + 0.5 * sin(lat * 21.0 + 2.0 * sin(lat * 7.0));
        vec3 tone = mix(vec3(0.30, 0.17, 0.20), vec3(0.66, 0.46, 0.38), bands);
        float lit = max(0.0, dot(vFace, sun));
        gl_FragColor = vec4(tone * (0.006 + lit * 0.75), 1.0);
      }`,
  });
  const haze = new ShaderMaterial({
    side: BackSide,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    uniforms: { sun: { value: sun } },
    vertexShader: `
      varying vec3 vFace;
      varying vec3 vEye;
      void main() {
        vFace = normalize(position);
        vEye = normalize((modelMatrix * vec4(position, 1.0)).xyz - cameraPosition);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 sun;
      varying vec3 vFace;
      varying vec3 vEye;
      void main() {
        float edge = pow(clamp(dot(vFace, vEye) * 2.2, 0.0, 1.0), 2.0);
        gl_FragColor = vec4(vec3(0.9, 0.5, 0.4) * edge * 0.35 * smoothstep(-0.2, 0.6, dot(vFace, sun)), 1.0);
      }`,
  });
  const ball = new Mesh(new SphereGeometry(150, 64, 48), surface);
  const rim = new Mesh(new SphereGeometry(160, 64, 48), haze);
  group.add(ball, rim);
  // Off to the side of the sun, so it shows as a crescent.
  group.position.set(-sun.z, 0.35, sun.x).normalize().multiplyScalar(FAR * 0.75);
  return group;
}
