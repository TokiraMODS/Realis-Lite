Realis Lite v1.3 - optimised fork of Realis Shaders v1.2 (MIT)
================================================================

INSTALL
-------
1. Minecraft 1.21.11 with the Iris mod (Fabric) and a current Intel driver.
2. Copy Realis-Lite_v1.3.zip into .minecraft/shaderpacks (do not unzip).
3. Video Settings > Shader Packs > select Realis-Lite.
   The MEDIUM profile (Iris Xe spec) is active by default.

PERFORMANCE TARGET
------------------
60+ fps at 1920x1080 on Intel Iris Xe (96 EU), render distance 8-12 chunks.
Recommended: simulation distance 8, entity distance 75%, particles Fast.
Below 60 fps? Lower render distance first, then pick the LOW profile in the
shader-pack screen, or turn off Volumetric Clouds in the pack settings.
HIGH/ULTRA/EXTREME profiles restore the full v1.2 effect set for stronger GPUs.

WHAT IS DIFFERENT FROM REALIS v1.2
----------------------------------
See shaders/MODIFICATIONS.txt. Short version: lighter defaults (1024px shadows,
no ray-marched GI/SSR/volumetric fog/PCSS/bloom by default - all re-enableable),
volumetric clouds marched over 16 frames instead of 4, and code-level cuts to
texture fetches, buffer bandwidth and pow()-based math throughout. The look,
settings screens and material mappings are unchanged.

LICENSE
-------
MIT License, Copyright (c) 2026 TokiraMODS. This is a modified derivative,
distributed under the same license with the original copyright and permission
notices included (LICENSE at the zip root and shaders/LICENSE.txt), and with
third-party notices preserved in shaders/THIRD_PARTY_NOTICES.txt.
AS IS, WITHOUT WARRANTY OF ANY KIND.
