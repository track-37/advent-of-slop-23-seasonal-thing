# Seasonal Thing — the Christmas Backrooms

Advent of AI Slop, day 23 ("Seasonal Thing" — a winter-themed horror).

You noclipped out of reality. It is December, somewhere: an endless sprawl of
mono-yellow rooms, damp carpet, humming fluorescent lights — and Christmas
decorations nobody ever took down. String lights sag under the ceiling tiles,
presents sit unopened on the carpet, and one tree stands in the farthest room.
There is nothing in here with you. The lights hum. That is the whole game.

- **Randomly generated**: a new 23×23 maze, fixture layout, flicker pattern,
  string-light routes, present placement and tree position on every visit.
- **Controls**: WASD (or arrows) + mouse-look on desktop; bottom-right
  joystick + drag-to-look on mobile. Nothing else — no jump, no interact.
- **No music.** Only the fluorescent hum-buzz, your footsteps on the carpet,
  and the occasional distant mechanical clank from somewhere in the building.
- **No monsters.** Rule of the house.

## What makes it feel like the Backrooms (research)

- The Backrooms began as a 2019 [/x/ thread](https://en.wikipedia.org/wiki/The_Backrooms)
  around a photo of an empty, yellow, carpeted room under fluorescent light —
  later identified as a renovated HobbyTown store in Oshkosh, Wisconsin. The
  canonical description: "the stink of old moist carpet, the madness of
  mono-yellow, the endless background noise of fluorescent lights at maximum
  hum-buzz, and approximately six hundred million square miles of randomly
  segmented empty rooms."
- Kane Parsons' (*Kane Pixels*) 2022 found-footage short
  [The Backrooms (Found Footage)](https://www.youtube.com/watch?v=HWMmDQY1Ca0)
  and its web series turned the concept into the definitive visual language:
  VHS-era realism, empty partitioned rooms, no windows, one humming light
  source per room. The horror comes from restraint — Kotaku praised the series
  for "exercising restraint in its horror and mystery"; the fear is in what is
  *not* shown.
- Liminal-space atmosphere (the same toolkit Valve's *Portal* and Chinyao Fire's
  *Superliminal* use): familiar-but-empty institutional space, isolation,
  mechanical hum instead of a soundtrack, slow pacing, and a quiet wrongness —
  everything where it should be, and nobody here.
- This entry keeps the "creepy but not scary" line exactly: no entities, no
  jump scares, no threats. The unease is architectural.

## What makes the render read as real

Follows the look-dev playbook this workspace converged on (days 11 + 14):

- ACES filmic tone mapping, sRGB output, exposure 0.85.
- IBL: a tiny procedural gradient environment run through PMREM, so every PBR
  surface shares one light story (`environmentIntensity` 0.35 — the r187
  override lesson).
- Roughness contrast: semi-gloss vinyl wallpaper (0.72) against near-dead
  carpet (0.95) and matte ceiling tile (0.9); metal fixture frames at 0.45.
- Contact seams: walls meet floor and ceiling exactly, presents sit *on* the
  carpet, the tree trunk meets the floor, fixture panels sit flush in their
  frames. Baked contact shading in the wallpaper texture (darker at the
  carpet line and ceiling line) fakes the AO a shadow map would give.
- Fog matched to the ambient yellow hides the maze edge — the rooms genuinely
  seem to continue.
- Per-wall tint jitter, damp blotches, scuffs and moisture patches in every
  procedural texture: no two walls identical, nothing pristine.
- Flat overhead lighting needs no shadow maps — which is also the performance
  story (below).

## Performance on low-end devices

Measured headless (SwiftShader software rendering — a pessimistic floor, not a
phone) and on the draw-call budget:

- **Draw calls: ~14 per frame.** All walls + pillars merge into one geometry;
  floor and ceiling are one plane each; all fluorescent frames and panels are
  two `InstancedMesh`es; all string-light wires are one `LineSegments`, all
  bulbs one `InstancedMesh`; all presents merge into one vertex-coloured mesh.
- **Lights: max 5 point lights.** A pool of 4 point lights hops to the nearest
  fixtures as you walk; everything else is emissive panels + hemisphere fill.
  No shadow maps anywhere.
- **Fog caps the draw distance** at ~27 m, so the maze never overdraws.
- **Adaptive resolution**: a frame-time EMA walks the pixel ratio through
  five steps (1 → 0.46× base) down and back up, so a struggling phone sheds
  resolution before it sheds frames. Base pixel ratio is capped at 1.3 on
  coarse pointers, 1.75 on desktop.
- Canvas sizing comes from `clientWidth/Height` + a `ResizeObserver` (never
  `innerHeight` — the mobile 100vh lesson), and the rAF body is wrapped in
  try/catch so a single bad frame can't kill the page silently.

Numbers from the measurement run are in the commit message / PR notes.

## How it was made

Made with OpenCode and Qwen 4, December 23, 2026. Everything is procedural:
textures are canvas-painted at boot, the maze is a recursive-backtracker carve
with random wall removal, audio is pure WebAudio synthesis (120 Hz saw +
harmonics + bandpassed noise for the tube buzz; filtered-noise footsteps;
randomised triangle-wave clanks). No assets, no network calls, no runtime
dependencies beyond three.js.

Tokens: see the final commit note (queried from the session database).

## Sources

- [The Backrooms — Wikipedia](https://en.wikipedia.org/wiki/The_Backrooms) (origin,
  Kane Parsons adaptations, liminal-space reception)
- [The Backrooms (Found Footage) — Kane Pixels, YouTube](https://www.youtube.com/watch?v=HWMmDQY1Ca0)
- The original 4chan /x/ thread description, quoted via the Wikipedia article
- HobbyTown Oshkosh renovation photos (the original image source), via
  [404 Media](https://www.404media.co/internet-sleuths-trace-the-backrooms-to-a-rc-car-race-track-in-wisconsin/)
- three.js: [tone mapping](https://threejs.org/docs/#api/en/constants/Renderer),
  [InstancedMesh](https://threejs.org/docs/#api/en/objects/InstancedMesh)

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```