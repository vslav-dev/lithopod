import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Points,
  Quaternion,
  ShaderMaterial,
  Vector3,
} from 'three';
import { Rock, ROCKS } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import type { Field } from '@/world/field';
import { crystalColor } from './crystal';
import { type Skylight, skylit } from './skylit';

const CHIPS = 420;
const PUFFS = 260;

interface Chip {
  at: Vector3;
  speed: Vector3;
  turn: Quaternion;
  spin: Vector3;
  size: number;
  life: number;
}

interface Puff {
  at: Vector3;
  speed: Vector3;
  size: number;
  growth: number;
  age: number;
  life: number;
  strength: number;
}

const HIDDEN = new Matrix4().makeScale(0, 0, 0);
const colorOf = (rock: Rock, at: Vector3): Color => (rock === Rock.Crystal ? crystalColor(at) : new Color(ROCKS[rock].color));

/** Stone chips that bounce on the real ground and dust that hangs in the air. */
export class Debris {
  readonly group = new Group();
  private readonly chips: Chip[] = [];
  private readonly mesh: InstancedMesh;
  private nextChip = 0;
  private readonly puffs: Puff[] = [];
  private readonly dust: Points<BufferGeometry, ShaderMaterial>;
  private nextPuff = 0;

  constructor(
    private readonly planet: Field,
    private readonly skylight: Skylight,
  ) {
    const material = skylit(new MeshStandardMaterial({ roughness: 0.9, flatShading: true }), skylight, 'chips');
    this.mesh = new InstancedMesh(new IcosahedronGeometry(1, 0), material, CHIPS);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    for (let i = 0; i < CHIPS; i++) {
      this.chips.push({ at: new Vector3(), speed: new Vector3(), turn: new Quaternion(), spin: new Vector3(), size: 0, life: 0 });
      this.mesh.setMatrixAt(i, HIDDEN);
      this.mesh.setColorAt(i, new Color());
    }
    for (let i = 0; i < PUFFS; i++) {
      this.puffs.push({ at: new Vector3(), speed: new Vector3(), size: 0, growth: 0, age: 1, life: 1, strength: 0 });
    }
    this.dust = dustCloud();
    this.group.add(this.mesh, this.dust);
  }

  /** Throws a stone chip off the ground. */
  chip(at: Vector3, normal: Vector3, rock: Rock, force: number): void {
    const i = this.nextChip;
    this.nextChip = (i + 1) % CHIPS;
    const chip = this.chips[i];
    chip.at.copy(at).addScaledVector(normal, 0.15);
    chip.speed.copy(normal).multiplyScalar(force * (0.5 + Math.random())).add(scatter(force * 0.55));
    chip.spin.copy(scatter(12));
    chip.size = 0.03 + 0.07 * Math.random() ** 2;
    chip.life = 1.5 + Math.random() * 2;
    this.mesh.setColorAt(i, colorOf(rock, at).multiplyScalar(0.7 + 0.5 * Math.random()));
    this.mesh.instanceColor!.needsUpdate = true;
  }

  /** Raises a puff of dust. */
  puff(at: Vector3, normal: Vector3, rock: Rock, size: number, strength: number): void {
    const speed = normal.clone().multiplyScalar(0.5 + Math.random()).add(scatter(0.6));
    const color = colorOf(rock, at).lerp(new Color(0xffffff), 0.15);
    this.blow(at.clone().add(scatter(size * 0.4)), speed, color, size * (0.7 + 0.6 * Math.random()), size * 0.9, 0.9 + Math.random() * 1.3, strength);
  }

  /** A short burst of white gas from a nozzle. */
  gas(at: Vector3, speed: Vector3): void {
    this.blow(at, speed.clone().add(scatter(0.7)), new Color(0xdfeaf2), 0.07, 1.5, 0.22 + Math.random() * 0.16, 0.3);
  }

  private blow(at: Vector3, speed: Vector3, color: Color, size: number, growth: number, life: number, strength: number): void {
    const i = this.nextPuff;
    this.nextPuff = (i + 1) % PUFFS;
    const puff = this.puffs[i];
    puff.at.copy(at);
    puff.speed.copy(speed);
    Object.assign(puff, { size, growth, age: 0, life, strength });
    // Dust has no lighting of its own: it is as bright as the place it rises in.
    color.multiplyScalar(0.18 + 0.82 * this.skylight.skyAt(at) ** 2).toArray(this.dust.geometry.getAttribute('color').array, i * 3);
    this.dust.geometry.getAttribute('color').needsUpdate = true;
  }

  update(dt: number, height: number): void {
    this.moveChips(dt);
    this.movePuffs(dt);
    this.dust.material.uniforms.scale.value = height;
  }

  private moveChips(dt: number): void {
    const matrix = new Matrix4();
    const size = new Vector3();
    const down = new Vector3();
    const normal = new Vector3();
    const turn = new Quaternion();
    this.chips.forEach((chip, i) => {
      if (chip.life <= 0) return;
      chip.life -= dt;
      chip.speed.addScaledVector(down.copy(chip.at).normalize(), -tuning.gravity * dt);
      chip.at.addScaledVector(chip.speed, dt);
      if (this.planet.isGround(chip.at)) {
        this.planet.normal(chip.at, normal);
        const into = chip.speed.dot(normal);
        if (into < 0) chip.speed.addScaledVector(normal, -1.35 * into).multiplyScalar(0.6);
        chip.at.addScaledVector(normal, 0.06);
        chip.spin.multiplyScalar(0.6);
      }
      turn.set(chip.spin.x * dt * 0.5, chip.spin.y * dt * 0.5, chip.spin.z * dt * 0.5, 1).normalize();
      chip.turn.premultiply(turn);
      const shown = chip.life <= 0 ? 0 : chip.size * Math.min(1, chip.life * 2);
      this.mesh.setMatrixAt(i, matrix.compose(chip.at, chip.turn, size.setScalar(shown)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  private movePuffs(dt: number): void {
    const place = this.dust.geometry.getAttribute('position') as BufferAttribute;
    const shape = this.dust.geometry.getAttribute('shape') as BufferAttribute;
    this.puffs.forEach((puff, i) => {
      if (puff.age >= puff.life && shape.getY(i) === 0) return;
      puff.age += dt;
      puff.speed.multiplyScalar(Math.exp(-1.8 * dt));
      puff.at.addScaledVector(puff.speed, dt);
      puff.size += puff.growth * dt;
      place.setXYZ(i, puff.at.x, puff.at.y, puff.at.z);
      const t = Math.min(1, puff.age / puff.life);
      shape.setXY(i, puff.size, puff.strength * Math.min(1, t * 8) * (1 - t) ** 1.5);
    });
    place.needsUpdate = shape.needsUpdate = true;
  }
}

const scatter = (reach: number): Vector3 => new Vector3().randomDirection().multiplyScalar(reach * Math.random());

function dustCloud(): Points<BufferGeometry, ShaderMaterial> {
  const geometry = new BufferGeometry();
  for (const [name, size] of [['position', 3], ['color', 3], ['shape', 2]] as const) {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(PUFFS * size), size).setUsage(DynamicDrawUsage));
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const pen = canvas.getContext('2d')!;
  const soft = pen.createRadialGradient(32, 32, 0, 32, 32, 32);
  soft.addColorStop(0, 'rgba(255,255,255,1)');
  soft.addColorStop(0.5, 'rgba(255,255,255,0.4)');
  soft.addColorStop(1, 'rgba(255,255,255,0)');
  pen.fillStyle = soft;
  pen.fillRect(0, 0, 64, 64);
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { map: { value: new CanvasTexture(canvas) }, scale: { value: 900 } },
    vertexShader: `
      uniform float scale;
      attribute vec3 color;
      attribute vec2 shape;
      varying vec4 vColor;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * eye;
        gl_PointSize = shape.y > 0.0 ? min(512.0, shape.x * scale / -eye.z) : 0.0;
        vColor = vec4(color, shape.y * smoothstep(0.6, 2.5, -eye.z));
      }`,
    fragmentShader: `
      uniform sampler2D map;
      varying vec4 vColor;
      void main() {
        gl_FragColor = vec4(vColor.rgb, vColor.a * texture2D(map, gl_PointCoord).a);
      }`,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return points;
}
