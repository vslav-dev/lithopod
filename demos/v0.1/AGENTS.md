# Lithopod v0.1

Tech demo in the browser: a small diggable planet and a six-legged walking robot. TypeScript + three.js + Vite. Design and decisions: `../../plans/01-lithopod.design-doc.md`.

## Commands

- `npm start` — dev server on port 4218 (runs the game: only when the owner asks)
- `npm run lint`, `npm run typecheck`, `npm run build`
- `npm test` — all tests; `npx vitest run src/world`, `src/robot`, `e2e` for a part
- Browser tests run after the others, one file at a time: two Chromes at once hang on a busy graphics card
- `SHOTS=<existing dir> npx vitest run e2e` — also saves pictures of the scenes

A frozen copy, separate from the project in the repository root: own dependencies, own checks. Run every command from this folder.

A push to `main` publishes it to https://vslav-dev.github.io/lithopod/v0.1/: `../../.github/workflows/pages.yml`.

After every change: lint with 0 findings, types, tests.

## Layers

`config ← world ← robot ← view ← app`. A layer imports only from the ones before it; `world` and `robot` never touch the browser (ESLint checks this), so tests dig and walk in Node.

- `src/config` — the rock table and the numbers behind the sliders in the menu
- `src/world` — the grid and everything that changes it
  - `planet.ts` — the grid: a solid and a loose volume in every cell, sampling, rays, normals
  - `ground.ts` — the only entry for changes: drill, pour, tick
  - `slide.ts` — loose rock flows, soil crumbles; `islands.ts` — cut-off rock falls
  - `surface.ts` — triangles of one chunk; `daylight.ts` — sky and crystal light on a coarse grid
  - `generate.ts` — regions, caves, crystals, sand pockets, starting place
- `src/robot` — the walker
  - `robot.ts` — the hull: support, turning, pushing off the ground
  - `gait.ts` — where and when the feet step: two tripods, hanging, fidgeting
  - `leg.ts` — the pose of five segments between the hull and a foot
  - `body.ts` — springs that give the hull weight; only for the eye, collisions use `robot.position`
- `src/view` — three.js: ground material, robot model, camera, debris, props, sky, stage
- `src/app` — frame loop, input, sound, HUD

## Rules

- Units: metres and seconds. The planet's centre is the origin, "up" is away from it; there is no global up axis.
- A new rock is a row in `src/config/rocks.ts` plus its slot in `surface.ts` and its colours in `view/terrain.ts`.
- `Planet.set` marks chunks for redrawing. Writing to the arrays directly is only for the generator.
- Rock volume is conserved: `slide.ts` only moves it, the drill returns what it took.
- UI text is Russian, code and comments are English.
