# Lithopod

Tech demo in the browser: a big diggable planet and a six-legged walking robot. TypeScript + three.js + Vite. Design and decisions: `plans/01-lithopod.design-doc.md` (robot, rocks), `plans/02-big-planet.design-doc.md` (planet, saving, threads), `plans/03-caves.design-doc.md` (caves), `plans/05-performance.design-doc.md` (speed: what was measured, what helped and what did not).

## Commands

- `npm start` — dev server on port 4217 (runs the game: only when the owner asks)
- `npm run lint`, `npm run typecheck`, `npm run build`
- `npm test` — all tests; `npx vitest run src/world`, `src/robot`, `e2e` for a part
- Browser tests run after the others, one file and two pages at a time: two Chromes at once hang on a busy graphics card, six big planets run out of memory
- `SHOTS=<existing dir> npx vitest run e2e` — also saves pictures of the scenes

A push to `main` tests `src`, builds and publishes to GitHub Pages: `.github/workflows/pages.yml`. The root project goes to `/lithopod/`, a frozen demo to `/lithopod/<version>/`.

Version: any change, new features included, bumps only the patch. Minor and major go up only when the owner asks.

## Tests

What to run:

- After every change — lint with 0 findings, types and the quick tests, about 3 s: `npx vitest run src/robot src/view src/app`.
- `src/world` was changed — its tests too, about 20 s.
- The browser — not for trifles. Only when the change can break what nothing else checks, and only that test: `npx vitest run e2e/play.test.ts -t '<name>'`.
- Everything — when the owner asks or reports a problem, or when physics, the formula, the world's thread or the drawing of the ground is rebuilt.

A heavy test that cannot notice the change is not run "just in case".

What to write:

- A test has to catch a real mistake: break the code, and it must fail. If it cannot, it is not needed.
- What Node can check is not checked in the browser.
- After a big feature look over all tests from above: what does each one catch that no other does? Fix or delete the empty ones.

A test that fails for another reason than the change shows a mistake in the game or in the test. Find the cause and fix it in the same task. Never call it flaky, run it until it passes and leave it: the next session starts the same search again.

## Frozen demos

`demos/<version>` is a finished demo kept as a separate project: own code, dependencies and checks. The root never imports from it, and changes in the root never touch it.

- `demos/v0.1` — detailed diggable planet, six-legged walker, flowing rock

## Layers

`config ← world ← robot ← view ← app`. A layer imports only from the ones before it; `world` and `robot` never touch the browser (ESLint checks this), so tests dig and walk in Node.

- `src/config` — the rock table and the numbers and choices behind the sliders and switches in the menu
- `src/world` — the planet: a formula plus the player's changes, in chunks of 16³ cells of 1 m
  - `formula.ts` — any piece of the planet from its seed and radius; `scatter.ts` — stones, grass and crystals
  - `caves.ts` — halls and passages by regions; `halls.ts` — the table of halls; `shapes.ts` — the simple forms they are made of
  - `grid.ts` — numbering of cells and chunks; `block.ts` — cells of one piece and their packed form, which is the save: only what differs from the formula
  - `planet.ts` — chunks around the robot, loaded from the formula or the save, copied on the first change
  - `field.ts` — sampling, rays and normals, all the robot knows about the ground; `mirror.ts` — the same on the page's side of the thread
  - `ground.ts` — the only entry for changes: drill, pour, tick
  - `slide.ts` — loose rock flows near the robot; `islands.ts` — cut-off rock falls
  - `rings.ts` — which pieces to draw and how fine; `surface.ts` — triangles of one piece, packed as the graphics card reads them; `daylight.ts` — sky and crystal light around the robot, its next window is measured ahead in portions
  - `world.ts` — one tick: orders in, news out
- `src/robot` — the walker
  - `robot.ts` — the hull and its pose for the save: support, turning, pushing off the ground, side thrusters in the air
  - `gait.ts` — where and when the feet step: two tripods, hanging, fidgeting
  - `leg.ts` — the pose of five segments between the hull and a foot
  - `body.ts` — springs that give the hull weight; only for the eye, collisions use `robot.position`
- `src/view` — three.js: ground material, robot model, camera, debris, props, sky, stage; `pages.ts` — buffers with the triangles of the ground, shared by everybody who draws it; `hologram.ts` — the map in the corner; `echo.ts` — the ping that shows caves through the rock; `layers.ts` — lines of height for both; `crystal.ts` — the colour of crystal by place, for code and shaders
- `src/app` — frame loop, input, sound, HUD
  - `world-worker.ts` — the world in its own thread; `link.ts` — the page's end of the line; `protocol.ts` — the messages
  - `storage.ts` — saves in IndexedDB; `address.ts` — which planet to open; `settings.ts` — sliders and switches in Local Storage
  - `tools.ts` — what the left button does: tools on number keys
  - `input.ts` — keys, mouse, menu or play; `icons.ts` — pictures of the loads; `compass.ts` — coordinates counted from the start

## Rules

- Units: metres and seconds. The planet's centre is the origin, "up" is away from it; there is no global up axis.
- A new rock is a row in `src/config/rocks.ts` plus its slot in `surface.ts` and its colours in `view/terrain.ts`.
- A new hall is a row in `HALLS` in `world/halls.ts`: what is cut out, what rock is put back, where the crystals are. Nothing of a region may reach farther than `REACH`.
- A new tool is a row in `TOOLS` in `app/tools.ts`, plus where it can work in `Game.toolAim` and its order in `Game.giveOrders`.
- The dot is always in the middle of the screen; the ring on the ground shows where the tool in hand can work now.
- During the game every key and mouse button belongs to the game, `Input` keeps them from the browser. The exceptions are Ctrl, Cmd and `BROWSER_KEYS`.
- A new switch in the menu is a row in `SWITCHES` in `src/config/tuning.ts`.
- Whoever draws the ground is a `Looker` in `Pages`: one call draws a whole page. Meshes of their own for pieces, legs or props bring the freezes back.
- Buffers that are drawn every frame are rewritten as a whole, never in part: the driver copies all of a busy buffer for every part.
- `Stage.warmUp` draws everything once behind the loading screen. What is created later compiles in the middle of the game.
- Interface parts that change during play have a layer of their own in `style.css`.
- The ground is drawn first, the echo right after it, everything else later: the echo shows what the ground hides, not what the robot does.
- `Planet.set` marks chunks for redrawing and saving. Writing to a block directly is only for the formula.
- Solid rock only wears away: it never grows and keeps the kind the formula gave it. The save relies on it. Whatever is added is loose.
- The menu stops the game: no frames, no orders, no sound. Whatever has to show up behind it asks for one drawing, `Game.refresh`.
- The page never changes the ground: it sends orders and gets news. Cells and triangles of a chunk arrive in the same message, so feet match the picture.
- Nothing may depend on the size of the planet: memory, a tick and a frame cost the same at 440 m and 4.4 km.
- `FORMULA` in `formula.ts` goes up when the formula changes: saves hold differences from it. A test compares its fingerprint.
- Rock volume is conserved: `slide.ts` only moves it, the drill returns what it took.
- UI text is Russian, code and comments are English.
