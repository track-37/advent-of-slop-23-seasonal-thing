# Seasonal Thing — the Christmas Backrooms

Advent of AI Slop, day 23 ("Seasonal Thing" — a winter-themed horror).

You noclipped out of reality. It is December, somewhere: an endless sprawl of
mono-yellow rooms, damp carpet, humming fluorescent lights — and Christmas
decorations nobody ever took down. String lights sag under the ceiling tiles,
presents sit unopened on the carpet, and every so often a tree with a star
stands in a room nobody decorated. There is nothing in here with you. The
lights hum. That is the whole game.

- **Infinite and rearranging**: the maze is generated per 8×8-cell chunk from a
  deterministic hash of (chunk coords, visit epoch, world seed). Chunks load
  around you and evict behind you; **re-entering a chunk rolls a new epoch, so
  the rooms quietly rearrange themselves** and the way you came in is not the
  way you will find it again. Nothing is saved, nothing to load.
- **Randomly generated**: a new world seed, fixture layout, flicker pattern,
  string-light routes, present placement and tree positions every visit.
- **Controls**: WASD (or arrows) + mouse-look on desktop, **Shift to sprint**;
  bottom-right joystick + drag-to-look on mobile. Nothing else — no jump, no
  interact.
- **No music.** Only the fluorescent hum-buzz, your footsteps on the carpet,
  the occasional distant mechanical clank — and a real Shepard stack folded
  into the hum: five static octaves (30–480 Hz) under a heavy 400 Hz
  lowpass, a gaussian window sliding down one octave every five seconds, a
  low-heavy amplitude profile (loudest at 60 Hz, slow steady fall-off upward)
  and gains normalised to a constant total — so the tone descends forever
  without ever pulsing, and each voice re-enters at the quiet top of the
  stack where you cannot hear it arrive.
- **No monsters.** Rule of the house.

## What makes it feel like the Backrooms (research)

The world is infinite in the Minecraft sense: three by three chunks of 8×8
cells stay resident (a 24×24-cell window, ~82 m across, comfortably wider than
the 27 m fog), everything outside is evicted, and crossing a chunk boundary
rebuilds the merged meshes in one go. Wall lines on chunk borders are computed
from a global hash, so a border looks identical no matter which side asks;
interior walls come from a seeded recursive-backtracker carve per chunk. The
creep is free: because re-entry re-rolls the chunk's epoch, progress cannot be
saved *or* recalled — the building forgets you and reshuffles.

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
- Floor and ceiling carry **world-space UVs**, so streaming chunks in and out
  can never shift their pattern, and their damp stains live in **per-vertex
  noise fields** (one continuous world-space field, so nothing repeats like a
  stain tile and nothing seams at a chunk border) while the fine grain (carpet
  pile, tile speckle, grid lines) stays in the texture.
- Per-wall tint jitter, damp blotches, scuffs and moisture patches in every
  procedural texture: no two walls identical, nothing pristine.
- Flat overhead lighting needs no shadow maps — which is also the performance
  story (below).

## What makes the decorations read as real (round 13)

Research: three.js `MeshPhysicalMaterial` docs (clearcoat / sheen /
transmission), plus the standard configurator practice of faking refractive
glass with clearcoat + alpha instead of the multi-pass transmission pass —
the transmission pass re-renders the scene every frame and this game has to
run on low-end phones.

- **Tree** (round 15 rework): branch structure, not stacked cones — seven
  tiers of tapered limb cones radiating from the trunk with droop, alpha-tested
  needle sprig cards laid *along each limb* (stems aligned with the branch
  direction), upward tip foliage at the apex, a thin dark inner cone for depth
  shadow, bark trunk, metal star. Spawn rate 6% -> 12% (round 15) -> 18% of
  rooms. Research:
  80 Level / Ben Keeling foliage talks — big trees need branch geometry with
  cards attached along the branches; shell cones plus scattered cards read as
  a starfish.
- **Bulbs** (round 14): each bulb is a tiny bright filament speck (over-1
  colour so ACES rolls it off) inside a clear coloured glass case
  (opacity 0.32, clearcoat 0.4, depthWrite false, renderOrder after the core).
- **Ceiling anchors** (round 16): each catenary end meets the ceiling in a
  zinc-plated screw-in hook (flange + shank + up-opening U loop, metalness
  0.9) with the cord tied off in a knot sitting in the loop — the ends no
  longer float below the ceiling.
- **Ornaments**: `MeshPhysicalMaterial` glass — roughness 0.04, clearcoat 1,
  opacity 0.5, `envMapIntensity` 3.5, ior 1.5 — with metal caps; per-instance
  colours.
- **Presents**: printed wrapping paper from a 2×2 grayscale atlas (stripes /
  snowflakes / stars / check) tinted per box by vertex colour, with a
  roughness map (ink glossier than paper) and fibre normal; ribbons are a
  separate mesh in satin — sheen 1, clearcoat 0.35, weave normal.
- **String lights**: rubber cord tubes (`TubeGeometry` along the catenary,
  noise normal + roughness) with a socket cylinder at every bulb, instead of
  1-px lines.
- **Outlets**: ivory plates with dark slots and screws on real wall faces at
  0.3 m, clearcoated plastic.
- Still ~11-20 draw calls: everything merges or instances per material.

## Performance on low-end devices

Measured headless (Chromium + SwiftShader — a *software* rasteriser, i.e. a
pessimistic floor well below any phone GPU from the last decade) with
Playwright, 300-frame rAF samples after a 2.5 s warm-up:

| viewport | avg frame | p95 frame | draw calls | triangles |
| --- | --- | --- | --- | --- |
| 1280×800 desktop | ~113 ms | ~150 ms | 8 | ~90–100 k |
| 390×844 mobile portrait | ~34 ms | ~50 ms | 8 | ~90–100 k |

Read that as "the CPU-only rasteriser manages ~9 fps at desktop size and ~29
fps at phone size on a scene that costs a real GPU almost nothing": the budget
that matters is the one below, and the adaptive-resolution ladder is the thing
that protects a weak phone's fill rate.

- **Draw calls: 8 per frame.** All walls + pillars of the active window merge
  into one geometry (rebuilt only when you cross a chunk boundary); floor and
  ceiling are one plane each; all fluorescent frames and panels are two
  `InstancedMesh`es; all string-light wires are one `LineSegments`, all bulbs
  (string + tree) one `InstancedMesh`; all presents and tree cones merge into
  one vertex-coloured mesh.
- **Lights: max 5 point lights.** A pool of 4 point lights hops to the nearest
  fixtures as you walk; everything else is emissive panels + hemisphere fill.
  No shadow maps anywhere.
- **Fog caps the draw distance** at ~27 m, so the maze never overdraws.
- **Adaptive resolution**: a frame-time EMA walks the pixel ratio through
  five steps (1 → 0.46× base) down and back up; verified live — under
  sustained ~90 ms frames it stepped to 0.85× and back. Base pixel ratio is
  capped at 1.3 on coarse pointers, 1.75 on desktop.
- Canvas sizing comes from `clientWidth/Height` + a `ResizeObserver` (never
  `innerHeight` — the mobile 100vh lesson), and the rAF body is wrapped in
  try/catch so a single bad frame can't kill the page silently.

## How it was made

Made with OpenCode and Qwen 4, December 23, 2026. Everything is procedural:
textures are canvas-painted at boot, the world is a per-chunk
recursive-backtracker carve with random wall removal, generated on demand
around the player and rearranged on re-entry, audio is pure WebAudio synthesis
(120 Hz saw + harmonics + bandpassed noise for the tube buzz; filtered-noise
footsteps; randomised triangle-wave clanks; a six-layer Shepard glide folded
into the hum). No assets, no network calls, no runtime dependencies beyond
three.js.

Tokens (session `ses_d5ed91154ffe1m5fMnZ4Hd5w9q`, as of the final push):
14,272,359 in / 158,623 out / 179,055 reasoning / 59,086,488 cache-read.

## Sources

- [The Backrooms — Wikipedia](https://en.wikipedia.org/wiki/The_Backrooms) (origin,
  Kane Parsons adaptations, liminal-space reception)
- [The Backrooms (Found Footage) — Kane Pixels, YouTube](https://www.youtube.com/watch?v=HWMmDQY1Ca0)
- The original 4chan /x/ thread description, quoted via the Wikipedia article
- HobbyTown Oshkosh renovation photos (the original image source), via
  [404 Media](https://www.404media.co/internet-sleuths-trace-the-backrooms-to-a-rc-car-race-track-in-wisconsin/)
- three.js: [tone mapping](https://threejs.org/docs/#api/en/constants/Renderer),
  [InstancedMesh](https://threejs.org/docs/#api/en/objects/InstancedMesh),
  [MeshPhysicalMaterial](https://threejs.org/docs/#api/en/materials/MeshPhysicalMaterial)
  (clearcoat / sheen / transmission trade-offs)

## Commands

```sh
pnpm install
pnpm dev      # http://localhost:5173/
pnpm build    # typecheck and build to dist/
```