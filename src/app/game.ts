import { Vector3 } from 'three';
import { Rock, ROCKS } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { type Drive, HULL, Robot } from '@/robot/robot';
import { Beam } from '@/view/beam';
import { CameraRig } from '@/view/camera';
import { daylightTexture, detailTexture } from '@/view/detail';
import { Debris } from '@/view/debris';
import { Props } from '@/view/props';
import { RobotView } from '@/view/robot-view';
import { Sky } from '@/view/sky';
import type { Skylight } from '@/view/skylit';
import { Stage } from '@/view/stage';
import { Terrain } from '@/view/terrain';
import { Daylight } from '@/world/daylight';
import { type Haul, JET } from '@/world/drill';
import { generate, type World } from '@/world/generate';
import { Ground, TICK } from '@/world/ground';
import { cellX, cellY, cellZ, CHUNKS, toWorld } from '@/world/planet';
import type { Hud, Screen } from './hud';
import { Input } from './input';
import { Sound } from './sound';

/** How far the drill reaches, m. */
const RANGE = 17;
/** A drilling robot stays this far from the ground it drills, m. */
const KEEP_OFF = 2.3;
/** The longest step of the walk; slow frames are split into several. */
const STEP = 1 / 60;
/** Rock poured per second, m³. */
const POUR = 9;
const RUN = 1.7;
/** Light follows the digging with this delay, s. */
const RELIGHT = 0.2;

interface Aim {
  point: Vector3;
  normal: Vector3;
  rock: Rock;
}

/** Puts the world, the robot, the picture and the controls together and runs the frames. */
export class Game {
  readonly robot: Robot;
  readonly ground: Ground;
  readonly camera: CameraRig;
  readonly hopper: Haul = new Map();
  private readonly world: World;
  private readonly input: Input;
  private readonly sound = new Sound();
  private readonly stage: Stage;
  private readonly terrain: Terrain;
  private readonly daylight: Daylight;
  private readonly skylight: Skylight;
  private readonly sky: Sky;
  private readonly walker: RobotView;
  private readonly beam = new Beam();
  private readonly debris: Debris;
  private readonly props: Props;
  private readonly unlit = new Set<number>();
  private aim: Aim | null = null;
  private bite: Rock | null = null;
  private jump = false;
  private slideNoise = 0;
  private groundClock = 0;
  private lightClock = 0;
  private last = 0;
  private time = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly hud: Hud,
    seed: number,
  ) {
    this.world = generate(seed);
    const { planet, start, entrance } = this.world;
    this.ground = new Ground(planet);
    this.robot = new Robot(planet);
    this.goHome();
    this.camera = new CameraRig(planet, this.robot);

    // The sun stands over the start, low enough for long shadows, on the side of the cave.
    const side = entrance.clone().cross(start).normalize();
    const sun = start.clone().multiplyScalar(0.75).addScaledVector(side, 0.8).normalize();
    this.daylight = new Daylight(planet, (x, y, z) => this.world.topAt(new Vector3(x, y, z)));
    this.skylight = { daylight: { value: daylightTexture(this.daylight.data) }, sun: { value: sun } };
    this.terrain = new Terrain(planet, this.skylight, detailTexture());
    this.terrain.rebuild(Array.from({ length: CHUNKS ** 3 }, (_, i) => i));
    this.sky = new Sky(sun);
    this.walker = new RobotView(this.robot, this.skylight);
    this.debris = new Debris(planet, this.daylight, this.skylight);
    this.props = new Props(this.world, this.skylight, this.debris);

    this.stage = new Stage(canvas, this.camera.camera);
    const parts = [this.sky, this.terrain, this.walker, this.beam, this.debris, this.props];
    this.stage.scene.add(...parts.map(({ group }) => group), this.sky.light, this.sky.light.target);
    this.input = new Input(canvas, (code) => this.press(code), (captured) => this.hud.showMenu(!captured));
  }

  start(): void {
    this.last = performance.now();
    this.stage.renderer.setAnimationLoop((now) => this.frame(now));
  }

  play(): void {
    this.sound.start();
    this.input.capture();
  }

  private goHome(): void {
    const { planet, start, entrance } = this.world;
    const above = start.clone().multiplyScalar(this.world.topAt(start) + 10);
    const height = above.length() * (1 - (planet.cast(above, new Vector3()) ?? 0));
    this.robot.place(start, height + tuning.ride + 0.5, entrance.clone().sub(above));
  }

  private press(code: string): void {
    if (code === 'Space') this.jump = true;
    if (code === 'KeyR') this.goHome();
    if (code === 'KeyH') this.hud.toggleKeys();
    if (code === 'KeyM') this.sound.toggle();
  }

  // ---- One frame

  private frame(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.time += dt;

    this.camera.turn(this.input.dx, this.input.dy);
    this.camera.zoom(this.input.wheel);
    this.input.dx = this.input.dy = this.input.wheel = 0;
    this.moveRobot(dt);
    this.camera.update(dt);
    this.aim = this.takeAim();
    this.workGround(dt);
    this.relight(dt);
    this.draw(dt);
  }

  private moveRobot(dt: number): void {
    const { input, robot } = this;
    const drive: Drive = {
      look: this.camera.look,
      ahead: Math.min(this.wayAhead(), input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp'])),
      aside: input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']),
      haste: input.isHeld('ShiftLeft') || input.isHeld('ShiftRight') ? RUN : 1,
      jump: this.jump,
      working: input.drilling,
    };
    if (this.jump && robot.support > 0.5) this.sound.jump();
    const steps = Math.ceil(dt / STEP);
    for (let i = 0; i < steps; i++) {
      robot.step(dt / steps, drive);
      drive.jump = false;
      for (const { at, normal, rock } of robot.footfalls) {
        this.sound.step(rock);
        const dusty = rock === Rock.Sand || rock === Rock.Dirt;
        if (rock !== Rock.Stone && rock !== Rock.Crystal) this.debris.puff(at, normal, rock, dusty ? 0.5 : 0.3, dusty ? 0.35 : 0.16);
      }
      if (robot.landing > 3) {
        this.sound.thud(robot.landing);
        this.camera.hit(robot.landing * 0.05);
      }
    }
    this.jump = false;
  }

  /** While drilling, the robot waits for the ground to give way instead of climbing over it. */
  private wayAhead(): number {
    if (!this.input.drilling || !this.aim) return 1;
    return Math.max(0, Math.min(1, this.aim.point.distanceTo(this.robot.position) - KEEP_OFF));
  }

  /** The drill works from the hull, parallel to the view, so a level look digs a level tunnel. */
  private takeAim(): Aim | null {
    const { planet } = this.ground;
    const { pivot, up, look } = this.camera;
    const raised = pivot.clone().sub(this.robot.position).dot(up);
    const from = pivot.clone().addScaledVector(up, Math.min(0, tuning.drillRadius - tuning.ride - raised));
    if (planet.isGround(from)) from.copy(this.robot.position);
    const to = from.clone().addScaledVector(look, RANGE);
    const hit = planet.cast(from, to);
    if (hit === null) return null;
    const point = from.lerp(to, hit);
    return { point, normal: planet.normal(point, new Vector3()), rock: planet.rockAt(point) };
  }

  private workGround(dt: number): void {
    this.groundClock += dt;
    if (this.groundClock < TICK) return;
    // One tick per frame at most: on a slow computer rock falls slower instead of stopping the game.
    this.groundClock = Math.min(this.groundClock - TICK, TICK);
    this.bite = null;
    if (this.aim && this.input.drilling) this.drill(this.aim);
    else if (this.aim && this.input.pouring) this.pour(this.aim);
    this.ground.tick();
    this.showSlide();

    const { dirty } = this.ground.planet;
    this.terrain.rebuild(dirty);
    this.props.refresh(dirty);
    for (const chunk of dirty) this.unlit.add(chunk);
    dirty.clear();
  }

  private drill({ point, normal, rock }: Aim): void {
    this.bite = rock;
    let volume = 0;
    for (const [kind, amount] of this.ground.drill(point, TICK)) {
      const load = kind === Rock.Crystal ? kind : ROCKS[kind].crumbles;
      this.hopper.set(load, (this.hopper.get(load) ?? 0) + amount);
      volume += amount;
    }
    const spray = (): Vector3 => point.clone().add(new Vector3().randomDirection().multiplyScalar(tuning.drillRadius * 0.6 * Math.random()));
    const hard = rock === Rock.Stone || rock === Rock.Crystal || rock === Rock.Core;
    if (hard || Math.random() < 0.3) this.debris.chip(spray(), normal, rock, 5);
    if (volume > 0.02 && Math.random() < 0.5) this.debris.puff(spray(), normal, rock, hard ? 0.5 : 0.9, hard ? 0.2 : 0.32);
    if (hard) this.camera.hit(0.05);
  }

  private pour({ point, normal }: Aim): void {
    const rock = this.nextLoad();
    if (rock === null) return;
    const stock = this.hopper.get(rock)!;
    const spot = point.clone().addScaledVector(normal, 0.5);
    // Rock must not land inside the robot.
    if (spot.distanceTo(this.robot.position) < HULL + JET) return;
    this.hopper.set(rock, stock - this.ground.pour(spot, rock, Math.min(stock, POUR * TICK)));
    if (Math.random() < 0.3) this.debris.puff(spot, normal, rock, 0.6, 0.25);
  }

  /** The biggest load goes out first. Crystals stay on board. */
  private nextLoad(): Rock | null {
    const loads = [...this.hopper].filter(([rock, volume]) => rock !== Rock.Crystal && volume > 0.01);
    return loads.length > 0 ? loads.reduce((most, load) => (load[1] > most[1] ? load : most))[0] : null;
  }

  private showSlide(): void {
    const { slide, planet, collapsed } = this.ground;
    let near = 0;
    for (const i of slide.traces) {
      const at = new Vector3(toWorld(cellX(i)), toWorld(cellY(i)), toWorld(cellZ(i)));
      near = Math.max(near, 1 - at.distanceTo(this.robot.position) / 45);
      this.debris.puff(at, at.clone().normalize(), planet.grain[i] as Rock, 0.9, 0.3);
    }
    const loud = near * Math.min(1, slide.moved / 90);
    this.slideNoise = Math.max(loud, this.slideNoise * 0.93);
    if (collapsed > 150) {
      this.sound.crack();
      this.camera.hit(0.35);
    }
    if (loud > 0.4) this.camera.hit(loud * 0.12);
  }

  private relight(dt: number): void {
    this.lightClock += dt;
    if (this.lightClock < RELIGHT || this.unlit.size === 0) return;
    this.lightClock = 0;
    this.daylight.refresh(this.unlit);
    this.unlit.clear();
    this.skylight.daylight.value.needsUpdate = true;
  }

  private draw(dt: number): void {
    const { aim, robot, camera, input, terrain } = this;
    const { x, y, z } = robot.position;
    const sky = this.daylight.skyAt(x, y, z);
    const working = input.drilling && aim !== null;
    const ahead = aim?.point ?? robot.position.clone().addScaledVector(camera.look, RANGE);
    this.walker.update(dt, ahead, input.drilling ? 1 : 0, sky, this.time);
    // Closer than this the robot would fill the whole picture.
    this.walker.group.visible = camera.camera.position.distanceTo(robot.position) > 1.5;
    this.beam.update(this.walker.muzzle, input.drilling ? ahead : null, this.time);
    terrain.brush.radius.value = aim && input.captured ? tuning.drillRadius : -1;
    if (aim) terrain.brush.centre.value.copy(aim.point);
    this.debris.update(dt, window.innerHeight);
    this.sky.follow(camera.camera.position, robot.position);

    const depth = this.world.topAt(robot.position.clone().normalize()) - robot.position.length();
    this.sound.update(sky, this.slideNoise, working ? this.bite : null, input.drilling, this.time);
    this.hud.showAim(aim && this.onScreen(aim.point), aim?.rock ?? Rock.None, aim ? this.ringOnScreen(aim.point) : 0);
    const toCave = this.world.entrance.distanceTo(robot.position);
    this.hud.showCave(toCave > 9 && depth < 3 ? this.onScreen(this.world.entrance) : null, toCave);
    this.hud.showState(depth, this.hopper, this.nextLoad());
    this.stage.render();
  }

  /** Size of the drill ring in pixels. */
  private ringOnScreen(point: Vector3): number {
    const { fov, position } = this.camera.camera;
    return ((tuning.drillRadius / position.distanceTo(point)) * window.innerHeight * 0.5) / Math.tan((fov * Math.PI) / 360);
  }

  private onScreen(point: Vector3): Screen | null {
    const seen = point.clone().project(this.camera.camera);
    if (seen.z > 1 || Math.abs(seen.x) > 0.95 || Math.abs(seen.y) > 0.95) return null;
    return { x: (seen.x * 0.5 + 0.5) * window.innerWidth, y: (0.5 - seen.y * 0.5) * window.innerHeight };
  }
}
