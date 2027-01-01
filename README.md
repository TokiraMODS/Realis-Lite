# Realis Lite

A highly optimised fork of **Realis Shaders v1.2** (by TokiraMODS), tuned to run at
**60+ fps on Intel Iris Xe integrated graphics at 1080p**. Same Realis look — atmospheric
sky, volumetric clouds, colored block light, water, wet surfaces, TAA — with the
per-pixel costs that an iGPU cannot afford removed or spread over time.

> This is a modified derivative distributed under the MIT License. The original
> copyright notice and license text are included in the repository, in the
> distribution zip, and inside the pack (`shaders/LICENSE.txt`). Third-party
> notices are preserved in `shaders/THIRD_PARTY_NOTICES.txt`. See
> `shaders/MODIFICATIONS.txt` for the full list of changes and the license notes.

## Install

1. Install Minecraft **1.21.11** with the **Iris** shader mod (Fabric), and an
   up-to-date Intel graphics driver.
2. Put `Realis-Lite_v1.3.zip` into your `.minecraft/shaderpacks` folder
   (do not unzip it).
3. In Minecraft: *Options → Video Settings → Shader Packs* → select
   **Realis-Lite** and apply.
4. The pack loads with the **MEDIUM** (Iris Xe) settings already active.
   If a previous Realis config is remembered, pick the **MEDIUM** profile in
   the shader-pack screen.

## Recommended Minecraft settings (Iris Xe)

| Setting | Recommended |
|---|---|
| Resolution | 1920×1080 |
| Render distance | 8–12 chunks |
| Simulation distance | 8 chunks |
| Entity distance | 75% |
| Graphics mode | Fast (pack overrides most lighting anyway) |
| Particles | Fast or Decreased |

Expected result: 60+ fps at 1080p with an 8–12 chunk render distance on Iris Xe
(96 EU parts, e.g. Tiger Lake / Alder Lake / Raptor Lake iGPUs) in typical
Overworld terrain. Frame rate varies with CPU, memory speed, scene density,
weather and dimension — it is a target, not a guarantee.

**Still below 60 fps?** Work down this list:

1. Lower the render distance (12 → 10 → 8 chunks) — biggest single win.
2. Select the **LOW** profile in the shader-pack screen.
3. Turn off **Volumetric Clouds** in the pack settings (sky LUT, fog and water stay).
4. Lower resolution to 75–85% (video settings / display scaling).

**Want more quality?** The **HIGH** profile restores SSAO, PCSS + colored shadows,
SSR, parallax, bloom and more for stronger GPUs. Every effect is also toggleable
individually in the pack's settings screens; ULTRA/EXTREME match or exceed the
original v1.2 feature set.

## What changed vs Realis v1.2

Defaults/profiles (MEDIUM = Iris Xe spec): 1024² shadow map at 96 blocks with 4 taps;
SSAO/SSGI, volumetric fog, SSR, PCSS/colored/contact/cloud shadows, parallax, bloom,
lens flare, heat haze and wet shore off by default (all re-enableable); volumetric
clouds at 8 steps marched over 16 frames instead of 4; fewer water/atmosphere/aurora
steps; `colortex8` down to RGBA8.

Code (every quality level, marked `Lite` in the source): polynomial gamma instead of
`pow()`, `d·sqrt(d)` for the HG phase function, golden-angle recurrence for the Vogel
shadow disk, early-outs for lit shadow texels / dry-weather wetness / offset-free
colored-light pixels / far-water micro ripples / border-fog sky taps / off-corner
sky-LUT writes, and a rational AO-filter falloff. Full details in
[`shaders/MODIFICATIONS.txt`](shaders/MODIFICATIONS.txt).

## Source layout / rebuilding the zip

The pack source lives in `shaders/` (identical layout to the original v1.2 pack).
To rebuild the distributable:

```bash
zip -r Realis-Lite_v1.3.zip LICENSE README.txt shaders
```

`Realis_v1.2.zip` (the unmodified upstream release) is kept in the repo root for
reference. Validation for this fork: all 186 shader programs compile with
glslangValidator with error sets identical to v1.2 (both at the new defaults and
with every effect enabled), and settings/profiles/screens were machine-checked for
consistency. It was not run inside Minecraft in the build sandbox — if you hit a
visual bug or a crash, please report it with your GPU/driver and render distance.

## License

MIT. Copyright (c) 2026 TokiraMODS. See [LICENSE](LICENSE) — the notice must be
included in all copies or substantial portions of the software, which is why
`LICENSE`/`shaders/LICENSE.txt`, `shaders/MODIFICATIONS.txt` and
`shaders/THIRD_PARTY_NOTICES.txt` ship inside every distribution.
