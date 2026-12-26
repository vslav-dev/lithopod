import { Vector3 } from 'three';
import { Rock } from '@/config/rocks';
import { tuning } from '@/config/tuning';
import { type Drive, HULL, type Pose, Robot } from '@/robot/robot';
import { Beam } from '@/view/beam';
import { CameraRig } from '@/view/camera';
import { detailTexture } from '@/view/detail';
import { Debris } from '@/view/debris';
import { Echo } from '@/view/echo';
import { Hologram } from '@/view/hologram';
import { Pages } from '@/view/pages';
import { Props } from '@/view/props';
import { RobotView } from '@/view/robot-view';
import { Sky } from '@/view/sky';
import { Skylight } from '@/view/skylit';
import { Stage } from '@/view/stage';
import { Terrain } from '@/view/terrain';
import { type Haul, JET } from '@/world/drill';
import { Formula } from '@/world/formula';
import { TICK } from '@/world/ground';
import { Mirror } from '@/world/mirror';
import { chunkOf, type News, nextLoad } from '@/world/world';
import type { Place } from './address';
import { Compass } from './compass';
import type { Hud, Screen } from './hud';
import { Input } from './input';
import { Link } from './link';
import { Sound } from './sound';
import { Tool, TOOLS } from './tools';

/** How far the drill reaches, m. The ground is known in full detail up to 80 m. */
const RANGE = 60;
/** How far rock is thrown out of the hopper, m. */
const THROW = 17;
/** A drilling robot stays this far from the ground it drills, m. */
const KEEP_OFF = 2.3;
/** When the ground is farther than that, rock is dropped this far ahead, m. */
const DROP = 7;
/** The longest step of the walk; slow frames are split into several. */
const STEP = 1 / 60;
const RUN = 1.7;
/** The way to the cave is shown from this far, m. */
const CAVE_SIGN = 220;
/** The robot appears when this many chunks around it are there. */
const READY = 2;
/** How far above or below a place its ground is looked for, m. */
const DROP_IN = 14;

interface Aim {
  point: Vector3;
  normal: Vector3;
  rock: Rock;
}

/** Puts the robot, the picture and the controls together, runs the frames and talks to the world in its thread. */
export class Game {
  readonly formula: Formula;
  readonly mirror: Mirror;
  readonly robot: Robot;
  readonly camera: CameraRig;
  readonly stage: Stage;
  readonly map: Hologram;
  readonly echo: Echo;
  readonly link: Link;
  hopper: Haul = new Map();
  /** The robot stands in the world: false before it appears for the first time and while it is on its way. */
  isHere = false;
  /** The world has sent everything there is to see from here. */
  private isWhole = false;
  private readonly input: Input;
  private readonly compass: Compass;
  private readonly sound = new Sound();
  private readonly terrain: Terrain;
  private readonly ground: Pages;
  private readonly skylight: Skylight;
  private readonly sky: Sky;
  private readonly walker: RobotView;
  private readonly beam = new Beam();
  private readonly debris: Debris;
  private readonly props: Props;
  /** Where the robot is about to appear as soon as there is ground. */
  private arrival: { pose: Pose; isOnFeet: boolean } | null = null;
  private tool: Tool | null = null;
  private aim: Aim | null = null;
  /** What the world is drilling or filling now. */
  private work: Aim | null = null;
  private bite: Rock | null = null;
  private jump = false;
  private slideNoise = 0;
  private groundClock = 0;
  private last = 0;
  private time = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly hud: Hud,
    { seed, radius }: Place,
  ) {
    this.formula = new Formula(seed, radius);
    const { start, entrance, high, bottom } = this.formula;
    this.mirror = new Mirror(high);
    this.robot = new Robot(this.mirror);

    // The cave lies north of the start. The sun stands over the equator, east of the start and low enough for long shadows.
    const north = (entrance ?? new Vector3(1, 2, 3)).clone().projectOnPlane(start).normalize();
    const east = north.clone().cross(start);
    const sun = start.clone().multiplyScalar(0.75).addScaledVector(east, 0.8).normalize();
    this.compass = new Compass(start, north);
    this.skylight = new Skylight(sun, bottom);
    this.terrain = new Terrain(this.skylight, detailTexture());
    this.sky = new Sky(sun);
    this.walker = new RobotView(this.robot, this.skylight);
    this.debris = new Debris(this.mirror, this.skylight);
    this.props = new Props(this.skylight, this.debris);
    this.camera = new CameraRig(this.mirror, this.robot);
    this.echo = new Echo(this.skylight);

    this.stage = new Stage(canvas, this.camera.camera);
    const parts = [this.sky, this.terrain, this.walker, this.beam, this.debris, this.props, this.echo];
    this.stage.scene.add(...parts.map(({ group }) => group), this.sky.light, this.sky.light.target);
    this.map = new Hologram(north);
    this.ground = new Pages(this.formula, [this.terrain, this.echo, this.map]);
    this.placeMap();
    this.take(Tool.Drill);
    window.addEventListener('resize', () => this.refresh());
    this.input = new Input(canvas, (code) => this.press(code), (playing) => {
      this.hud.showMenu(!playing);
      if (playing) this.run();
      else if (this.isHere) this.pause();
      // Short of disk space, browsers throw saved games away, unless they are asked not to.
      if (playing) void navigator.storage?.persist();
    });
    this.link = new Link(seed, radius, {
      onOpened: (pose) => (pose ? this.arrive(pose, true) : this.goHome()),
      onNews: (news) => this.receive(news),
      onUnsaved: (reason) => this.hud.showTrouble(`Игра не сохраняется: ${reason}`),
      onStopped: (reason) => this.hud.showTrouble(`Планета остановилась, перезагрузи страницу: ${reason}`),
    });
  }

  run(): void {
    this.last = performance.now();
    this.sound.resume();
    this.stage.renderer.setAnimationLoop((now) => this.frame(now));
  }

  /** Nothing is drawn or counted until the next run: the world only works on orders, and orders come from frames. */
  private pause(): void {
    this.stage.renderer.setAnimationLoop(null);
    this.sound.pause();
    void this.link.save();
  }

  /** Draws the same moment again: the window or a slider has changed. */
  refresh(): void {
    this.placeMap();
    this.draw(0);
  }

  play(): void {
    this.input.play();
  }

  /** Puts the robot on the ground under or above a place. */
  goTo(place: Vector3, ahead: Vector3): void {
    this.arrive({ position: place.toArray(), up: place.toArray(), forward: ahead.toArray(), feet: [] }, false);
  }

  goHome(): void {
    const { start, entrance } = this.formula;
    const at = start.clone().multiplyScalar(this.formula.topAt(start) + tuning.ride);
    this.goTo(at, (entrance ?? new Vector3(1, 2, 3)).clone().sub(at));
  }

  private arrive(pose: Pose, isOnFeet: boolean): void {
    this.arrival = { pose, isOnFeet };
    this.isHere = false;
    this.hud.showLoading(true);
    this.run();
  }

  private take(tool: Tool | null): void {
    this.tool = tool;
    this.hud.showTool(tool);
  }

  private get isDrilling(): boolean {
    return this.input.working && this.tool === Tool.Drill;
  }

  private press(code: string): void {
    const chosen = TOOLS.find(({ key }) => code === `Digit${key}`);
    if (chosen) this.take(chosen.tool === this.tool ? null : chosen.tool);
    if (code === 'Space') this.jump = true;
    if (code === 'KeyV' && this.isHere && this.echo.send(this.robot.position)) this.sound.ping();
  }

  private placeMap(): void {
    this.map.move(this.hud.mapPlace, this.stage.renderer);
  }

  // ---- The world

  private giveOrders(dt: number): void {
    this.groundClock += dt;
    if (this.groundClock < TICK || this.link.busy) return;
    this.groundClock = Math.min(this.groundClock - TICK, TICK);
    const { robot, arrival, input, tool } = this;
    const pose = arrival?.pose ?? robot.pose;
    this.work = !arrival && input.working ? this.toolAim() : null;
    const point = this.work?.point ?? null;
    this.link.send({ robot: new Vector3(...pose.position), drill: tool === Tool.Drill ? point : null, pour: tool === Tool.Pour ? point : null }, pose);
  }

  /** Where the tool in hand can work now. */
  private toolAim(): Aim | null {
    if (this.tool === Tool.Drill) return this.aim;
    return this.tool === Tool.Pour ? this.pourAim() : null;
  }

  /** Where rock comes out of the hopper, or null when there is none or it would land inside the robot. */
  private pourAim(): Aim | null {
    if (nextLoad(this.hopper) === null) return null;
    const { position } = this.robot;
    const aim = this.aim && this.aim.point.distanceTo(position) < THROW ? this.aim : null;
    const normal = aim?.normal ?? position.clone().normalize();
    const point = aim ? aim.point.clone().addScaledVector(normal, 0.5) : position.clone().addScaledVector(this.camera.look, DROP);
    return point.distanceTo(position) > HULL + JET ? { point, normal, rock: Rock.None } : null;
  }

  /** Everything the world changed becomes visible and solid in the same frame. */
  private receive(news: News): void {
    for (const key of news.hidden) {
      this.ground.hide(key);
      // Keys of the finest pieces are the keys of their chunks.
      this.mirror.drop(key);
      this.props.hide(key);
    }
    for (const piece of news.shown) {
      this.ground.show(piece);
      if (!piece.cells) continue;
      this.mirror.put(chunkOf(piece), piece.cells);
      this.props.show(chunkOf(piece), piece.growths);
    }
    if (news.light) this.skylight.show(news.light);
    this.hopper = new Map(news.hopper);
    this.isWhole = news.isWhole;
    this.showWork(news);
    this.showSlide(news);
  }

  private showWork({ drilled, poured }: News): void {
    this.bite = drilled > 0 && this.work ? this.work.rock : null;
    if (!this.work) return;
    const { point, normal, rock } = this.work;
    if (poured > 0 && Math.random() < 0.5) this.debris.puff(point, normal, nextLoad(this.hopper) ?? Rock.Dirt, 0.9, 0.25);
    if (this.bite === null) return;
    const spray = (): Vector3 => point.clone().add(new Vector3().randomDirection().multiplyScalar(tuning.drillRadius * 0.6 * Math.random()));
    const isHard = rock === Rock.Stone || rock === Rock.Crystal || rock === Rock.Core;
    if (isHard || Math.random() < 0.3) this.debris.chip(spray(), normal, rock, 5);
    if (Math.random() < 0.6) this.debris.puff(spray(), normal, rock, isHard ? 0.7 : 1.2, isHard ? 0.2 : 0.32);
    if (isHard) this.camera.hit(0.05);
  }

  private showSlide({ slips, sliding, collapsed }: News): void {
    let near = 0;
    for (const { at, rock } of slips) {
      const place = new Vector3(...at).addScalar(0.5);
      near = Math.max(near, 1 - place.distanceTo(this.robot.position) / 45);
      this.debris.puff(place, place.clone().normalize(), rock, 1.2, 0.3);
    }
    const loud = near * Math.min(1, sliding / 90);
    this.slideNoise = Math.max(loud, this.slideNoise * 0.93);
    if (collapsed > 20) {
      this.sound.crack();
      this.camera.hit(0.35);
    }
    if (loud > 0.4) this.camera.hit(loud * 0.12);
  }

  // ---- One frame

  private frame(now: number): void {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.last) / 1000));
    this.last = now;
    this.time += dt;

    this.camera.turn(this.input.dx, this.input.dy);
    this.camera.zoom(this.input.wheel);
    this.input.dx = this.input.dy = this.input.wheel = 0;
    this.land();
    // Where the world is not ready yet, the robot waits.
    if (this.isHere && this.mirror.isReady(this.robot.position, 1)) this.moveRobot(dt);
    this.camera.update(dt);
    this.aim = this.takeAim();
    this.giveOrders(dt);
    this.draw(dt);
    // Behind the menu a new planet is built up to the horizon, then it stands still.
    if (!this.input.playing && this.isHere && this.isWhole) this.pause();
  }

  /** Puts the robot into its new place once there is ground around it. */
  private land(): void {
    if (!this.arrival) return;
    const { pose, isOnFeet } = this.arrival;
    const at = new Vector3(...pose.position);
    if (!this.mirror.isReady(at, READY)) return;
    const isBuried = this.mirror.isGround(at);
    if (isOnFeet && !isBuried) this.robot.restore(pose);
    else {
      const from = at.length() + (isBuried ? DROP_IN : 0);
      const hit = this.mirror.cast(at.clone().setLength(from), at.clone().setLength(from - 2 * DROP_IN));
      const height = hit === null ? at.length() : from - 2 * DROP_IN * hit + tuning.ride;
      this.robot.place(at, height, new Vector3(...pose.forward));
    }
    this.camera.reset();
    this.arrival = null;
    this.isHere = true;
    this.stage.warmUp();
    this.hud.showLoading(false);
  }

  private moveRobot(dt: number): void {
    const { input, robot } = this;
    const drive: Drive = {
      look: this.camera.look,
      top: this.camera.top,
      ahead: Math.min(this.wayAhead(), input.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp'])),
      aside: input.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']),
      haste: input.isHeld('ShiftLeft') || input.isHeld('ShiftRight') ? RUN : 1,
      jump: this.jump,
      working: this.isDrilling,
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
    if (!this.isDrilling || !this.aim) return 1;
    return Math.max(0, Math.min(1, this.aim.point.distanceTo(this.robot.position) - KEEP_OFF));
  }

  /** The drill works from the hull, parallel to the view, so a level look digs a level tunnel. */
  private takeAim(): Aim | null {
    const { mirror } = this;
    const { pivot, up, look } = this.camera;
    const raised = pivot.clone().sub(this.robot.position).dot(up);
    const from = pivot.clone().addScaledVector(up, Math.min(0, tuning.drillRadius - tuning.ride - raised));
    if (mirror.isGround(from)) from.copy(this.robot.position);
    const to = from.clone().addScaledVector(look, RANGE);
    const hit = mirror.cast(from, to);
    if (hit === null) return null;
    const point = from.lerp(to, hit);
    return { point, normal: mirror.normal(point, new Vector3()), rock: mirror.rockAt(point) };
  }

  private draw(dt: number): void {
    const { aim, robot, camera, input, terrain, formula, walker, isDrilling } = this;
    const sky = this.skylight.skyAt(robot.position);
    const ahead = aim?.point ?? robot.position.clone().addScaledVector(camera.look, RANGE);
    walker.update(dt, ahead, isDrilling ? 1 : 0, sky, this.time);
    for (const { at, way } of walker.exhausts) if (Math.random() < dt * 40) this.debris.gas(at, way.multiplyScalar(5).add(robot.velocity));
    // Closer than this the robot would fill the whole picture.
    walker.group.visible = camera.camera.position.distanceTo(robot.position) > 1.5;
    this.beam.update(walker.muzzle, isDrilling ? ahead : null, this.time);
    const target = input.playing ? this.toolAim() : null;
    const reach = this.tool === Tool.Drill ? tuning.drillRadius : JET;
    terrain.brush.radius.value = target ? reach : -1;
    if (target) terrain.brush.centre.value.copy(target.point);
    this.ground.follow(camera.camera.position);
    this.debris.update(dt, window.innerHeight);
    this.echo.update(dt);
    this.sky.follow(camera.camera.position, robot.position);

    if (input.playing) this.sound.start();
    const depth = formula.topAt(robot.position.clone().normalize()) - robot.position.length();
    this.sound.update(sky, this.slideNoise, isDrilling ? this.bite : null, isDrilling, robot.thrust.lengthSq() > 0, this.time);
    this.showCave(depth);
    this.hud.showPlace(depth, this.compass.at(robot.position));
    this.hud.showCargo(this.hopper, nextLoad(this.hopper));
    this.hud.showEcho(this.echo.charge);
    this.stage.render();
    if (this.isHere) this.map.render(this.stage.renderer, { position: robot.position, look: camera.look, top: camera.top }, this.time);
  }

  private showCave(depth: number): void {
    const { entrance } = this.formula;
    if (!entrance) return;
    const way = entrance.distanceTo(this.robot.position);
    this.hud.showCave(way > 9 && way < CAVE_SIGN && depth < 3 ? this.onScreen(entrance) : null, way);
  }

  private onScreen(point: Vector3): Screen | null {
    const seen = point.clone().project(this.camera.camera);
    if (seen.z > 1 || Math.abs(seen.x) > 0.95 || Math.abs(seen.y) > 0.95) return null;
    return { x: (seen.x * 0.5 + 0.5) * window.innerWidth, y: (0.5 - seen.y * 0.5) * window.innerHeight };
  }
}
