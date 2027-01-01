# Realis Lite — Minecraft Shader Lab

A browser app that loads and runs **Minecraft Java shaderpacks** (Iris / OptiFine style)
directly on the website, and lets you review them in a single explorable voxel world
where **all major overworld biomes sit within a few hundred blocks of each other** —
mountain biomes included.

The bundled pack (`Realis_v1.2.zip`) is loaded automatically. **Shader files are never
modified** — they are compiled in your browser by an Iris/OptiFine-compatible WebGL2
pipeline.

## Running it

Serve the folder over HTTP (ES modules + `fetch` don't work from `file://`):

```sh
npm start            # python3 http.server on 0.0.0.0:5173
# or: python3 -m http.server 5173 --bind 0.0.0.0
```

Then open `http://localhost:5173/`.

## Loading your own shaders

- **Open .zip** — any Iris/OptiFine shaderpack zip.
- **Open folder** — a pack folder (or its `shaders/` folder).
- **Drag & drop** a `.zip`, folder, or shader files anywhere on the page.

The loader parses `shaders.properties` (profiles, settings screens, program
enable-conditions, blend states, custom uniforms, render-target formats), expands
`#include`s, translates desktop GLSL (`#version 330 compatibility` and friends) to
WebGL2 GLSL ES 3.00, and runs the full pipeline:

```
shadow → prepare (sky LUT) → gbuffers (sky/terrain/weather/overlay)
       → deferred (clouds · GI · lighting · reflections)
       → translucent (water/glass) → composite (fog · TAA · bloom) → final
```

Render targets `colortex0…15`, `depthtex0/1`, shadow maps (`shadowtex0/1`,
`shadowcolor0/1`), `gtexture`, `noisetex`, labPBR `normals`/`specular` slots are all
provided. Buffers a pass reads while writing (TAA history, GI, clouds, …) are
ping-ponged automatically.

If a program can't be compiled on your GPU, a small built-in fallback shader takes
over that stage (see the **Diagnostics** panel for the per-program log with pack
file/line references), and if a whole pack fails the world stays explorable with the
built-in renderer. Geometry/compute shaders are not supported by WebGL2 and packs
using them will use fallbacks for those stages.

## The world

A deterministic 384×384 island: every major surface biome (plains to pale garden,
badlands, cherry grove, mushroom fields, warm ocean, ice spikes…) as a compact zone
around spawn, jagged/stony/frozen peaks to the north-east, plus houses, trees,
plants, a material showcase plaza, lava pool, Nether/End portals, mobs and weather.
Use the **Biome tour**, the teleport chips, or just fly.

### Controls

| Input | Action |
|---|---|
| Click view | capture mouse (pointer lock) |
| `W A S D` | move |
| `Space` / `C` | up / down (fly) · jump (walk) |
| `Shift` | sprint |
| Scroll | fly speed |
| `F` | teleport to crosshair block |
| Double-click | teleport to clicked block |
| `V` | fly / walk toggle |
| `T` | biome tour |
| `R` | back to spawn |
| `L` | lightning flash |
| `H` | hide/show panel |

## Settings

Quality profiles and every option from the pack's `shaders.properties` screens are
generated in the side panel (sliders/toggles/selects with the pack's own labels),
plus render scale, view distance, time of day and weather. Changing a setting
recompiles the pack with your overrides applied to `settings.glsl` on the fly —
files on disk are untouched.

## Files

| Path | What |
|---|---|
| `index.html`, `styles.css` | page shell + UI |
| `src/main.js` | app, camera, controls, dynamic entities/weather, UI wiring |
| `src/renderer.js` | WebGL2 Iris-style pipeline, framebuffers, fallbacks |
| `src/glsl.js` | `#include` expansion + desktop GLSL → ES 3.00 translator |
| `src/pack.js` | pack/zip properties parsing, profiles, custom-uniform evaluator |
| `src/zip.js` | in-browser ZIP reader (store/deflate) |
| `src/world.js` | biome-atlas world generation + voxel meshing |
| `src/textures.js` | procedural texture atlas (no external assets) |
| `src/mat4.js` | small matrix library |
| `tools/test-pack.mjs` | headless translator checks (`npm test`) |

## Notes & limitations

- Needs **WebGL2** (any modern desktop/mobile browser); where WebGL2 is unavailable, a built-in software (Canvas2D) renderer keeps the world explorable with simplified flat shading. Heavy packs (volumetric
  clouds, SSGI, SSR…) are GPU-hungry; the **Auto quality** toggle lowers render
  scale automatically if the FPS dips.
- The translator targets the common Iris/OptiFine GLSL dialect. Exotic packs
  (geometry/compute shaders, hardcoded GL constants, sampler arrays with dynamic
  indexing…) may fall back per-stage; the diagnostics log shows exactly which
  program and line was affected.
- The world is a review diorama, not a Minecraft save: no block breaking/placing,
  Overworld sky/biomes (dimension program folders are honoured for sky/fog when a
  pack provides them).
