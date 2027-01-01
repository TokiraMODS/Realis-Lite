// Exploratory voxel world: a compact "biome atlas" island — all major
// overworld surface biomes within a few hundred blocks of spawn, mountain
// biomes included. Deterministic (fixed seed). Builds chunked triangle
// meshes in the canonical attribute layout the renderer binds to shader
// programs (position/normal/color/uv/lightmap/material ids...).

import { tileUV, mulberry32 } from './textures.js';

export const WORLD_W = 384;
export const WORLD_D = 384;
export const SEA_LEVEL = 63;          // water surface plane height (63.0)
export const CHUNK = 32;
const HALF_W = WORLD_W / 2, HALF_D = WORLD_D / 2;

// ---------------------------------------------------------------------------
// Block registry: tiles per face, material id (block.properties MAT_*),
// render layer, shape.
// ---------------------------------------------------------------------------
const B = (def) => def;
export const BLOCKS = {
  grass: B({ top: 'grass_top', side: 'grass_side', bottom: 'dirt', mat: 50 }),
  snow_grass: B({ top: 'snow', side: 'snow_side', bottom: 'dirt', mat: 50 }),
  dirt: B({ all: 'dirt', mat: 50 }),
  coarse_dirt: B({ all: 'coarse_dirt', mat: 50 }),
  rooted_dirt: B({ all: 'rooted_dirt', mat: 50 }),
  podzol: B({ top: 'podzol_top', side: 'podzol_side', bottom: 'dirt', mat: 50 }),
  mycelium: B({ top: 'mycelium_top', side: 'mycelium_side', bottom: 'dirt', mat: 50 }),
  moss_block: B({ all: 'moss_block', mat: 50 }),
  pale_moss: B({ all: 'moss_block', mat: 50, tint: [0.75, 0.8, 0.72] }),
  sand: B({ all: 'sand', mat: 50 }),
  red_sand: B({ all: 'red_sand', mat: 50 }),
  gravel: B({ all: 'gravel', mat: 50 }),
  clay: B({ all: 'clay', mat: 50 }),
  mud: B({ all: 'mud', mat: 50 }),
  mud_bricks: B({ all: 'mud_bricks', mat: 50 }),
  stone: B({ all: 'stone', mat: 0 }),
  cobblestone: B({ all: 'cobblestone', mat: 0 }),
  mossy_cobblestone: B({ all: 'cobblestone_mossy', mat: 0 }),
  deepslate: B({ all: 'deepslate', mat: 0 }),
  sandstone: B({ top: 'sandstone_top', side: 'sandstone', bottom: 'sandstone', mat: 50 }),
  terracotta_white: B({ all: 'terracotta_white', mat: 50 }),
  terracotta_orange: B({ all: 'terracotta_orange', mat: 50 }),
  terracotta_yellow: B({ all: 'terracotta_yellow', mat: 50 }),
  terracotta_red: B({ all: 'terracotta_red', mat: 50 }),
  terracotta_brown: B({ all: 'terracotta_brown', mat: 50 }),
  snow: B({ all: 'snow', mat: 0 }),
  ice: B({ all: 'ice', mat: 41, layer: 'translucent' }),
  packed_ice: B({ all: 'packed_ice', mat: 41 }),
  blue_ice: B({ all: 'blue_ice', mat: 41 }),
  water: B({ all: 'water', mat: 1, layer: 'water' }),
  lava: B({ all: 'lava', mat: 32 }),
  glowstone: B({ all: 'glowstone', mat: 30 }),
  sea_lantern: B({ all: 'sea_lantern', mat: 30 }),
  lantern: B({ all: 'lantern', mat: 31 }),
  soul_lantern: B({ all: 'soul_lantern', mat: 38 }),
  torch: B({ shape: 'cross', tile: 'torch', mat: 31, layer: 'cutout' }),
  soul_torch: B({ shape: 'cross', tile: 'soul_torch', mat: 34, layer: 'cutout' }),
  magma_block: B({ all: 'magma_block', mat: 35 }),
  iron_block: B({ all: 'iron_block', mat: 40 }),
  gold_block: B({ all: 'gold_block', mat: 40 }),
  copper_block: B({ all: 'copper_block', mat: 40 }),
  diamond_block: B({ all: 'diamond_block', mat: 42 }),
  emerald_block: B({ all: 'emerald_block', mat: 42 }),
  lapis_block: B({ all: 'lapis_block', mat: 42 }),
  redstone_block: B({ all: 'redstone_block', mat: 42 }),
  amethyst_block: B({ all: 'amethyst_block', mat: 42 }),
  obsidian: B({ all: 'obsidian', mat: 44 }),
  polished_andesite: B({ all: 'polished_andesite', mat: 41 }),
  polished_diorite: B({ all: 'polished_diorite', mat: 41 }),
  polished_granite: B({ all: 'polished_granite', mat: 41 }),
  smooth_stone: B({ all: 'smooth_stone', mat: 41 }),
  quartz_block: B({ all: 'quartz_block', mat: 41 }),
  basalt: B({ all: 'basalt', mat: 41 }),
  blackstone: B({ all: 'blackstone', mat: 0 }),
  soul_sand: B({ all: 'soul_sand', mat: 50 }),
  netherrack: B({ all: 'netherrack', mat: 0 }),
  end_stone: B({ all: 'end_stone', mat: 0 }),
  purpur: B({ all: 'purpur', mat: 41 }),
  end_portal: B({ all: 'end_portal', mat: 60 }),
  nether_portal: B({ all: 'nether_portal', mat: 36, layer: 'translucent' }),
  bricks: B({ all: 'bricks', mat: 50 }),
  stone_bricks: B({ all: 'stone_bricks', mat: 0 }),
  bookshelf: B({ top: 'oak_planks', side: 'bookshelf', bottom: 'oak_planks', mat: 51 }),
  crafting_table: B({ top: 'crafting_table', side: 'oak_planks', bottom: 'oak_planks', mat: 51 }),
  furnace: B({ top: 'stone', side: 'furnace', bottom: 'stone', mat: 0 }),
  chest: B({ all: 'chest', mat: 51 }),
  hay_block: B({ all: 'hay_block', mat: 50 }),
  pumpkin: B({ all: 'pumpkin', mat: 0 }),
  melon: B({ all: 'melon', mat: 0 }),
  cactus: B({ all: 'cactus', mat: 0 }),
  sponge: B({ all: 'sponge', mat: 50 }),
  prismarine: B({ all: 'prismarine', mat: 41 }),
  dark_prismarine: B({ all: 'dark_prismarine', mat: 41 }),
  coral_block: B({ all: 'coral', mat: 0 }),
  glass: B({ all: 'glass', mat: 43, layer: 'cutout' }),
  oak_log: B({ top: 'oak_log_top', side: 'oak_log', bottom: 'oak_log_top', mat: 51 }),
  birch_log: B({ top: 'birch_log_top', side: 'birch_log', bottom: 'birch_log_top', mat: 51 }),
  spruce_log: B({ top: 'spruce_log_top', side: 'spruce_log', bottom: 'spruce_log_top', mat: 51 }),
  jungle_log: B({ top: 'jungle_log_top', side: 'jungle_log', bottom: 'jungle_log_top', mat: 51 }),
  acacia_log: B({ top: 'acacia_log_top', side: 'acacia_log', bottom: 'acacia_log_top', mat: 51 }),
  dark_oak_log: B({ top: 'dark_oak_log_top', side: 'dark_oak_log', bottom: 'dark_oak_log_top', mat: 51 }),
  mangrove_log: B({ top: 'mangrove_log_top', side: 'mangrove_log', bottom: 'mangrove_log_top', mat: 51 }),
  cherry_log: B({ top: 'cherry_log_top', side: 'cherry_log', bottom: 'cherry_log_top', mat: 51 }),
  pale_oak_log: B({ top: 'pale_oak_log_top', side: 'pale_oak_log', bottom: 'pale_oak_log_top', mat: 51 }),
  oak_planks: B({ all: 'oak_planks', mat: 51 }),
  spruce_planks: B({ all: 'spruce_planks', mat: 51 }),
  birch_planks: B({ all: 'birch_planks', mat: 51 }),
  jungle_planks: B({ all: 'jungle_planks', mat: 51 }),
  acacia_planks: B({ all: 'acacia_planks', mat: 51 }),
  dark_oak_planks: B({ all: 'dark_oak_planks', mat: 51 }),
  cherry_planks: B({ all: 'cherry_planks', mat: 51 }),
  pale_oak_planks: B({ all: 'pale_oak_planks', mat: 51 }),
  crimson_planks: B({ all: 'crimson_planks', mat: 51 }),
  warped_planks: B({ all: 'warped_planks', mat: 51 }),
  oak_leaves: B({ all: 'oak_leaves', mat: 13 }),
  spruce_leaves: B({ all: 'spruce_leaves', mat: 13 }),
  birch_leaves: B({ all: 'birch_leaves', mat: 13 }),
  jungle_leaves: B({ all: 'jungle_leaves', mat: 13 }),
  acacia_leaves: B({ all: 'acacia_leaves', mat: 13 }),
  dark_oak_leaves: B({ all: 'dark_oak_leaves', mat: 13 }),
  mangrove_leaves: B({ all: 'mangrove_leaves', mat: 13 }),
  cherry_leaves: B({ all: 'cherry_leaves', mat: 13 }),
  pale_oak_leaves: B({ all: 'pale_oak_leaves', mat: 13 }),
  azalea_leaves: B({ all: 'azalea_leaves', mat: 13 }),
  flowering_azalea_leaves: B({ all: 'flowering_azalea_leaves', mat: 13 }),
  // Cross-shaped plants (cutout layer)
  short_grass: B({ shape: 'cross', tile: 'short_grass', mat: 10, layer: 'cutout' }),
  tall_grass_lower: B({ shape: 'cross', tile: 'tall_grass', mat: 11, layer: 'cutout' }),
  tall_grass_upper: B({ shape: 'cross', tile: 'tall_grass', mat: 12, layer: 'cutout' }),
  fern: B({ shape: 'cross', tile: 'fern', mat: 10, layer: 'cutout' }),
  dead_bush: B({ shape: 'cross', tile: 'dead_bush', mat: 10, layer: 'cutout' }),
  poppy: B({ shape: 'cross', tile: 'poppy', mat: 10, layer: 'cutout' }),
  dandelion: B({ shape: 'cross', tile: 'dandelion', mat: 10, layer: 'cutout' }),
  azure_bluet: B({ shape: 'cross', tile: 'azure_bluet', mat: 10, layer: 'cutout' }),
  sunflower_lower: B({ shape: 'cross', tile: 'sunflower', mat: 11, layer: 'cutout' }),
  sunflower_upper: B({ shape: 'cross', tile: 'sunflower', mat: 12, layer: 'cutout' }),
  lilac_lower: B({ shape: 'cross', tile: 'lilac', mat: 11, layer: 'cutout' }),
  lilac_upper: B({ shape: 'cross', tile: 'lilac', mat: 12, layer: 'cutout' }),
  rose_bush_lower: B({ shape: 'cross', tile: 'rose_bush', mat: 11, layer: 'cutout' }),
  rose_bush_upper: B({ shape: 'cross', tile: 'rose_bush', mat: 12, layer: 'cutout' }),
  peony_lower: B({ shape: 'cross', tile: 'peony', mat: 11, layer: 'cutout' }),
  peony_upper: B({ shape: 'cross', tile: 'peony', mat: 12, layer: 'cutout' }),
  pitcher_lower: B({ shape: 'cross', tile: 'pitcher_plant', mat: 11, layer: 'cutout' }),
  pitcher_upper: B({ shape: 'cross', tile: 'pitcher_plant', mat: 12, layer: 'cutout' }),
  sweet_berry_bush: B({ shape: 'cross', tile: 'sweet_berry_bush', mat: 10, layer: 'cutout' }),
  brown_mushroom: B({ shape: 'cross', tile: 'brown_mushroom', mat: 10, layer: 'cutout' }),
  red_mushroom: B({ shape: 'cross', tile: 'red_mushroom', mat: 10, layer: 'cutout' }),
  melon_block: B({ all: 'melon', mat: 0 }),
  kelp: B({ shape: 'cross', tile: 'kelp', mat: 10, layer: 'cutout' }),
  seagrass: B({ shape: 'cross', tile: 'seagrass', mat: 10, layer: 'cutout' }),
  coral_fan: B({ shape: 'cross', tile: 'coral_fan', mat: 10, layer: 'cutout' }),
  lily_pad: B({ shape: 'flat', tile: 'lily_pad', mat: 10, layer: 'cutout' }),
  bamboo: B({ shape: 'cross', tile: 'bamboo', mat: 10, layer: 'cutout' }),
  sugar_cane: B({ shape: 'cross', tile: 'sugar_cane', mat: 10, layer: 'cutout' }),
  vine: B({ shape: 'cross', tile: 'vine', mat: 14, layer: 'cutout' }),
  weeping_vines: B({ shape: 'cross', tile: 'weeping_vines', mat: 14, layer: 'cutout' }),
  twisting_vines: B({ shape: 'cross', tile: 'twisting_vines', mat: 14, layer: 'cutout' }),
};

const EMITTER_LEVEL = {
  lantern: 14, glowstone: 15, sea_lantern: 15, lava: 15, torch: 14,
  soul_lantern: 10, soul_torch: 10, magma_block: 7,
};

// ---------------------------------------------------------------------------
// Biomes. rainfall: 0..1 humidity; precip: 0 none, 1 rain, 2 snow.
// ---------------------------------------------------------------------------
function biome(def) { return Object.assign({ grassTint: [1, 1, 1], waterTint: [1, 1, 1], precip: 1, rainfall: 0.6, tree: null, treeDensity: 0, plantChance: 0.05 }, def); }
export const BIOMES = {
  plains: biome({ name: 'Plains', base: 66, amp: 3, scale: 0.02, tree: 'oak', treeDensity: 0.012, plantChance: 0.14 }),
  sunflower_plains: biome({ name: 'Sunflower Plains', base: 66, amp: 3, scale: 0.02, tree: 'oak', treeDensity: 0.01, plantChance: 0.1 }),
  meadow: biome({ name: 'Meadow', base: 70, amp: 5, scale: 0.02, tree: 'oak', treeDensity: 0.02, plantChance: 0.12 }),
  flower_forest: biome({ name: 'Flower Forest', base: 67, amp: 4, scale: 0.02, tree: 'oak', treeDensity: 0.05, plantChance: 0.3 }),
  forest: biome({ name: 'Forest', base: 67, amp: 5, scale: 0.02, tree: 'oak', treeDensity: 0.09 }),
  birch_forest: biome({ name: 'Birch Forest', base: 67, amp: 5, scale: 0.02, tree: 'birch', treeDensity: 0.09 }),
  old_growth_birch_forest: biome({ name: 'Old Growth Birch Forest', base: 68, amp: 6, scale: 0.02, tree: 'birch', treeDensity: 0.12 }),
  dark_forest: biome({ name: 'Dark Forest', base: 66, amp: 6, scale: 0.02, tree: 'dark_oak', treeDensity: 0.1, rainfall: 0.8 }),
  taiga: biome({ name: 'Taiga', base: 67, amp: 6, scale: 0.02, tree: 'spruce', treeDensity: 0.09, rainfall: 0.7 }),
  old_growth_taiga: biome({ name: 'Old Growth Taiga', base: 69, amp: 7, scale: 0.02, tree: 'spruce', treeDensity: 0.13, rainfall: 0.8 }),
  snowy_taiga: biome({ name: 'Snowy Taiga', base: 67, amp: 6, scale: 0.02, tree: 'spruce', treeDensity: 0.09, precip: 2, rainfall: 0.7 }),
  snowy_plains: biome({ name: 'Snowy Plains', base: 66, amp: 3, scale: 0.02, tree: 'oak', treeDensity: 0.008, precip: 2 }),
  snowy_beach: biome({ name: 'Snowy Beach', base: 62, amp: 1, scale: 0.03, precip: 2, rainfall: 0.5 }),
  ice_spikes: biome({ name: 'Ice Spikes', base: 66, amp: 5, scale: 0.02, precip: 2, rainfall: 0.4 }),
  desert: biome({ name: 'Desert', base: 68, amp: 5, scale: 0.03, precip: 0, rainfall: 0.05, plantChance: 0.01 }),
  badlands: biome({ name: 'Badlands', base: 72, amp: 9, scale: 0.018, precip: 0, rainfall: 0.05, terrace: 7 }),
  eroded_badlands: biome({ name: 'Eroded Badlands', base: 74, amp: 12, scale: 0.025, ridge: 10, precip: 0, rainfall: 0.05 }),
  wooded_badlands: biome({ name: 'Wooded Badlands', base: 74, amp: 10, scale: 0.02, tree: 'oak', treeDensity: 0.03, precip: 0, rainfall: 0.1, terrace: 6 }),
  savanna: biome({ name: 'Savanna', base: 68, amp: 5, scale: 0.02, tree: 'acacia', treeDensity: 0.035, rainfall: 0.35, grassTint: [0.92, 0.95, 0.62] }),
  savanna_plateau: biome({ name: 'Savanna Plateau', base: 76, amp: 7, scale: 0.02, tree: 'acacia', treeDensity: 0.03, rainfall: 0.35, grassTint: [0.92, 0.95, 0.62], terrace: 5 }),
  jungle: biome({ name: 'Jungle', base: 67, amp: 8, scale: 0.02, tree: 'jungle', treeDensity: 0.11, rainfall: 1, grassTint: [0.72, 0.9, 0.6] }),
  sparse_jungle: biome({ name: 'Sparse Jungle', base: 67, amp: 6, scale: 0.02, tree: 'jungle', treeDensity: 0.05, rainfall: 0.9, grassTint: [0.72, 0.9, 0.6] }),
  bamboo_jungle: biome({ name: 'Bamboo Jungle', base: 67, amp: 8, scale: 0.02, tree: 'jungle', treeDensity: 0.08, rainfall: 1, grassTint: [0.72, 0.92, 0.62] }),
  swamp: biome({ name: 'Swamp', base: 62, amp: 2, scale: 0.03, tree: 'oak', treeDensity: 0.045, rainfall: 0.95, grassTint: [0.66, 0.8, 0.55], waterTint: [0.62, 0.78, 0.72] }),
  mangrove_swamp: biome({ name: 'Mangrove Swamp', base: 62, amp: 2, scale: 0.03, tree: 'mangrove', treeDensity: 0.07, rainfall: 1, grassTint: [0.68, 0.82, 0.55], waterTint: [0.6, 0.76, 0.7] }),
  beach: biome({ name: 'Beach', base: 62, amp: 1, scale: 0.04, rainfall: 0.4 }),
  stony_shore: biome({ name: 'Stony Shore', base: 64, amp: 3, scale: 0.03, rainfall: 0.6 }),
  ocean: biome({ name: 'Ocean', base: 50, amp: 5, scale: 0.02, rainfall: 0.8 }),
  deep_ocean: biome({ name: 'Deep Ocean', base: 38, amp: 6, scale: 0.015, rainfall: 0.9 }),
  lukewarm_ocean: biome({ name: 'Lukewarm Ocean', base: 52, amp: 5, scale: 0.02, rainfall: 0.6, waterTint: [0.85, 0.97, 1] }),
  warm_ocean: biome({ name: 'Warm Ocean', base: 55, amp: 4, scale: 0.02, rainfall: 0.4, waterTint: [0.8, 0.96, 1] }),
  cold_ocean: biome({ name: 'Cold Ocean', base: 50, amp: 5, scale: 0.02, precip: 2, rainfall: 0.7, waterTint: [0.92, 0.97, 1] }),
  frozen_ocean: biome({ name: 'Frozen Ocean', base: 60, amp: 3, scale: 0.02, precip: 2, rainfall: 0.6 }),
  river: biome({ name: 'River', base: 60, amp: 2, scale: 0.03, rainfall: 0.8 }),
  frozen_river: biome({ name: 'Frozen River', base: 60, amp: 2, scale: 0.03, precip: 2, rainfall: 0.7 }),
  mushroom_fields: biome({ name: 'Mushroom Fields', base: 65, amp: 2, scale: 0.03, rainfall: 0.9, grassTint: [0.9, 0.88, 0.95] }),
  cherry_grove: biome({ name: 'Cherry Grove', base: 75, amp: 8, scale: 0.02, tree: 'cherry', treeDensity: 0.07, rainfall: 0.8, grassTint: [1, 0.92, 0.95] }),
  pale_garden: biome({ name: 'Pale Garden', base: 66, amp: 3, scale: 0.02, tree: 'pale_oak', treeDensity: 0.06, rainfall: 0.5, precip: 0, grassTint: [0.85, 0.88, 0.8] }),
  stony_peaks: biome({ name: 'Stony Peaks', base: 80, amp: 15, scale: 0.016, ridge: 34, rainfall: 0.45 }),
  jagged_peaks: biome({ name: 'Jagged Peaks', base: 84, amp: 17, scale: 0.014, ridge: 56, rainfall: 0.45 }),
  frozen_peaks: biome({ name: 'Frozen Peaks', base: 84, amp: 17, scale: 0.014, ridge: 52, precip: 2, rainfall: 0.5 }),
  snowy_slopes: biome({ name: 'Snowy Slopes', base: 76, amp: 10, scale: 0.018, ridge: 16, precip: 2, rainfall: 0.6 }),
  windswept_hills: biome({ name: 'Windswept Hills', base: 72, amp: 9, scale: 0.018, ridge: 10, tree: 'oak', treeDensity: 0.015, rainfall: 0.4 }),
  windswept_forest: biome({ name: 'Windswept Forest', base: 72, amp: 9, scale: 0.018, ridge: 8, tree: 'oak', treeDensity: 0.05, rainfall: 0.5 }),
  grove: biome({ name: 'Grove', base: 74, amp: 7, scale: 0.02, tree: 'spruce', treeDensity: 0.06, precip: 2, rainfall: 0.6 }),
  dripstone_caves: biome({ name: 'Dripstone Caves (surface)', base: 70, amp: 6, scale: 0.02, rainfall: 0.3 }),
  deep_dark: biome({ name: 'Deep Dark (surface)', base: 66, amp: 4, scale: 0.02, precip: 0, rainfall: 0.2, grassTint: [0.5, 0.62, 0.6] }),
  lush_caves: biome({ name: 'Lush Caves (surface)', base: 66, amp: 4, scale: 0.02, tree: 'azalea', treeDensity: 0.04, rainfall: 1 }),
};
BIOMES.azalea = Object.assign({}, BIOMES.forest, { name: 'Azalea surface', tree: 'azalea' });
for (const [k, def] of Object.entries(BIOMES)) def.key = k;

// ---------------------------------------------------------------------------
// Deterministic value noise
// ---------------------------------------------------------------------------
function hash2(ix, iz, seed) {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 974634211)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function smooth01(t) { return t * t * (3 - 2 * t); }
function valueNoise(x, z, seed) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const sx = smooth01(fx), sz = smooth01(fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sz;
}
function fbm(x, z, octaves, seed) {
  let sum = 0, amp = 0.5, tot = 0, fx = x, fz = z;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise(fx, fz, seed + i * 101) * amp;
    tot += amp; fx *= 2.03; fz *= 2.03; amp *= 0.5;
  }
  return sum / tot;
}
function ridged(x, z, octaves, seed) {
  let sum = 0, amp = 0.55, tot = 0, fx = x, fz = z;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise(fx, fz, seed + i * 77);
    sum += (1 - Math.abs(2 * n - 1)) * amp;
    tot += amp; fx *= 2.11; fz *= 2.11; amp *= 0.5;
  }
  return sum / tot;
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------------
// World generation
// ---------------------------------------------------------------------------
export async function generateWorld(seed = 20261004, onProgress = null) {
  const tick = async (frac) => {
    if (typeof onProgress === 'function') onProgress(frac);
    await new Promise((r) => setTimeout(r, 0));
  };
  const rng = mulberry32(seed);
  const W = WORLD_W, D = WORLD_D;
  const idx = (x, z) => (z + HALF_D) * W + (x + HALF_W);
  const inWorld = (x, z) => x >= -HALF_W && x < HALF_W && z >= -HALF_D && z < HALF_D;

  // --- Zone layout: 8x8 grid of 48-block cells, one biome centre per cell.
  const GRID = 8, CELL = W / GRID;
  const primaries = Object.keys(BIOMES).filter(k => k !== 'azalea');
  const cells = new Array(GRID * GRID).fill(null);
  const setCell = (cx, cz, key) => { cells[cz * GRID + cx] = key; };
  setCell(4, 4, 'plains');            // spawn
  setCell(6, 1, 'jagged_peaks');
  setCell(7, 1, 'frozen_peaks');
  setCell(6, 2, 'stony_peaks');
  setCell(7, 2, 'snowy_slopes');
  setCell(4, 7, 'ocean');
  setCell(5, 7, 'deep_ocean');
  setCell(6, 7, 'warm_ocean');
  setCell(2, 7, 'lukewarm_ocean');
  setCell(3, 7, 'cold_ocean');
  setCell(0, 7, 'beach');
  setCell(1, 7, 'snowy_beach');
  setCell(7, 4, 'mushroom_fields');
  setCell(1, 2, 'badlands');
  setCell(0, 2, 'desert');
  setCell(2, 1, 'snowy_plains');
  setCell(5, 1, 'cherry_grove');
  const reserved = new Set(cells.filter(Boolean));
  const rest = primaries.filter(k => !reserved.has(k));
  // shuffle rest, place into remaining cells
  for (let i = rest.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; [rest[i], rest[j]] = [rest[j], rest[i]]; }
  const fillPool = ['forest', 'plains', 'birch_forest', 'taiga', 'savanna', 'jungle', 'swamp', 'ocean', 'flower_forest', 'windswept_hills', 'meadow', 'dark_forest', 'beach', 'river'];
  let ri = 0;
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) cells[i] = ri < rest.length ? rest[ri++] : fillPool[(rng() * fillPool.length) | 0];
  }
  const zones = [];
  for (let cz = 0; cz < GRID; cz++) for (let cx = 0; cx < GRID; cx++) {
    const key = cells[cz * GRID + cx];
    zones.push({
      key, biome: BIOMES[key],
      x: -HALF_W + (cx + 0.5) * CELL + (rng() * 16 - 8),
      z: -HALF_D + (cz + 0.5) * CELL + (rng() * 16 - 8),
      cx, cz,
    });
  }

  const biomeIdx = new Int16Array(W * D);
  const heights = new Int16Array(W * D);
  const heightF = new Float32Array(W * D);
  const riverX = (z) => -72 + 34 * Math.sin(z * 0.011) + 14 * Math.sin(z * 0.037 + 1.7);

  for (let z = -HALF_D; z < HALF_D; z++) {
    if ((z & 15) === 0) await tick(0.3 * (z + HALF_D) / WORLD_D);
    for (let x = -HALF_W; x < HALF_W; x++) {
      // nearest & second nearest zone centres
      let d1 = Infinity, d2 = Infinity, z1 = null, z2 = null;
      for (const zn of zones) {
        const dx = x - zn.x, dz = z - zn.z;
        const d = dx * dx + dz * dz;
        if (d < d1) { d2 = d1; z2 = z1; d1 = d; z1 = zn; }
        else if (d < d2) { d2 = d; z2 = zn; }
      }
      const i = idx(x, z);
      biomeIdx[i] = zones.indexOf(z1);
      const t = clamp(0.5 + (Math.sqrt(d2) - Math.sqrt(d1)) / 28, 0, 1); // 1 = fully z1
      const hOf = (b, seedOff) => {
        let h = b.base + (fbm(x * b.scale, z * b.scale, 4, seed + seedOff) - 0.5) * 2 * b.amp;
        if (b.ridge) {
          const r = ridged(x * b.scale * 0.9, z * b.scale * 0.9, 4, seed + 500 + seedOff);
          h += Math.pow(r, 1.6) * b.ridge;
        }
        if (b.terrace) {
          const micro = (fbm(x * 0.06, z * 0.06, 2, seed + 900 + seedOff) - 0.5) * 2;
          h = b.base + Math.round(((h - b.base) + micro * b.terrace * 0.5) / b.terrace) * b.terrace;
        }
        return h;
      };
      let h = lerp(hOf(z2.biome, 31), hOf(z1.biome, 7), t);
      h += (valueNoise(x * 0.3, z * 0.3, seed + 55) - 0.5) * 1.2;

      // River carve
      const rd = Math.abs(x - riverX(z));
      if (rd < 13 && z1.key !== 'ocean' && z1.key !== 'deep_ocean' && z1.key !== 'warm_ocean' && z1.key !== 'lukewarm_ocean' && z1.key !== 'cold_ocean' && z1.key !== 'frozen_ocean') {
        const carve = clamp(1 - rd / 13, 0, 1);
        h = lerp(h, Math.min(h, 58 + (valueNoise(z * 0.05, 3, seed + 9) - 0.5) * 2), carve * carve);
        if (rd < 5.5) biomeIdx[i] = zones.indexOf(z1); // keep biome, water reads as river anyway
      }
      // Island edge falloff into ocean
      const edge = Math.min(x + HALF_W, HALF_W - 1 - x, z + HALF_D, HALF_D - 1 - z);
      if (edge < 26) {
        const f = smooth01(clamp(edge / 26, 0, 1));
        h = lerp(46, h, f);
      }
      heightF[i] = h;
    }
  }
  // Smooth heights (gentle pass, keeps mountains sharp-ish), then quantise.
  for (let pass = 0; pass < 2; pass++) {
    const copy = Float32Array.from(heightF);
    for (let z = -HALF_D; z < HALF_D; z++) for (let x = -HALF_W; x < HALF_W; x++) {
      const b = BIOMES[zones[biomeIdx[idx(x, z)]].key];
      if (b.ridge && b.ridge > 20) continue;
      let s = 0, n = 0;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, nz = z + dz;
        if (!inWorld(nx, nz)) continue;
        s += copy[idx(nx, nz)]; n++;
      }
      const i = idx(x, z);
      heightF[i] = lerp(copy[i], s / n, 0.45);
    }
  }
  for (let i = 0; i < heights.length; i++) heights[i] = clamp(Math.round(heightF[i]), 24, 176);

  const heightAt = (x, z) => {
    if (!inWorld(x, z)) return 40;
    return heights[idx(x, z)];
  };
  const biomeAt = (x, z) => {
    if (!inWorld(x, z)) return BIOMES.ocean;
    return zones[biomeIdx[idx(x, z)]].biome;
  };
  const zoneAt = (x, z) => {
    if (!inWorld(x, z)) return zones[0];
    return zones[biomeIdx[idx(x, z)]];
  };

  // Column random helper
  const colRand = (x, z, salt) => hash2(x, z, seed + salt * 7919);

  // Top/sub block selection per column (before overrides)
  function columnBlocks(x, z) {
    const h = heightAt(x, z);
    const b = biomeAt(x, z);
    let slope = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) slope = Math.max(slope, Math.abs(h - heightAt(x + dx, z + dz)));
    const n1 = valueNoise(x * 0.08, z * 0.08, seed + 21);
    const n2 = valueNoise(x * 0.23, z * 0.23, seed + 33);
    let top, sub;
    const badlandBand = (y) => ['terracotta_white', 'terracotta_orange', 'terracotta_yellow', 'terracotta_red', 'terracotta_brown'][((Math.floor((y - 56) / 5) % 5) + 5) % 5];
    if (h < SEA_LEVEL - 3) {
      // ocean floor
      if (b.key === 'warm_ocean') { top = 'sand'; sub = 'sand'; }
      else if (b.key === 'deep_ocean') { top = n2 > 0.4 ? 'gravel' : 'dirt'; sub = 'dirt'; }
      else { top = n1 > 0.55 ? 'gravel' : (n2 > 0.6 ? 'clay' : 'sand'); sub = top === 'clay' ? 'clay' : 'sand'; }
    } else if (b.key === 'desert') { top = 'sand'; sub = 'sand'; }
    else if (b.key === 'badlands' || b.key === 'eroded_badlands' || b.key === 'wooded_badlands') { top = badlandBand(h); sub = badlandBand(h - 3); }
    else if (b.key === 'beach' || b.key === 'snowy_beach') { top = b.precip === 2 ? 'snow_grass' : 'sand'; sub = 'sand'; }
    else if (b.key === 'stony_shore') { top = slope >= 2 ? 'stone' : 'gravel'; sub = 'gravel'; }
    else if (b.key === 'mushroom_fields') { top = 'mycelium'; sub = 'dirt'; }
    else if (b.key === 'mangrove_swamp') { top = n2 > 0.35 ? 'mud' : 'grass'; sub = 'mud'; }
    else if (b.key === 'swamp') { top = n2 > 0.5 ? 'mud' : 'grass'; sub = 'dirt'; }
    else if (b.key === 'savanna' || b.key === 'savanna_plateau') { top = n1 > 0.62 ? 'coarse_dirt' : 'grass'; sub = 'dirt'; }
    else if (b.key === 'taiga' || b.key === 'old_growth_taiga' || b.key === 'snowy_taiga') {
      top = b.precip === 2 ? 'snow_grass' : (n1 > 0.6 ? 'podzol' : 'grass'); sub = 'dirt';
    }
    else if (b.precip === 2 || b.key === 'ice_spikes' || b.key === 'grove' || b.key === 'snowy_slopes' || b.key === 'frozen_peaks') {
      top = 'snow_grass'; sub = 'dirt';
    }
    else if (b.key === 'pale_garden') { top = n1 > 0.4 ? 'pale_moss' : 'grass'; sub = 'dirt'; }
    else if (b.key === 'deep_dark') { top = n1 > 0.5 ? 'soul_sand' : 'grass'; sub = 'dirt'; }
    else if (b.key === 'dripstone_caves') { top = slope >= 2 ? 'deepslate' : 'dirt'; sub = 'stone'; }
    else { top = 'grass'; sub = 'dirt'; }

    // Mountain exposure overrides
    if (b.ridge && b.ridge >= 16) {
      if (h >= 112 || (b.key === 'frozen_peaks' && h >= 100)) top = 'snow';
      else if (h >= 96 && n1 > 0.45) top = 'snow_grass';
      else if (slope >= 2 || h >= 92) top = n2 > 0.7 ? 'cobblestone' : 'stone';
      if (top === 'snow' || top === 'stone' || top === 'cobblestone') sub = 'stone';
    }
    if (h < SEA_LEVEL && top === 'grass') top = b.precip === 2 ? 'snow_grass' : 'sand';

    return { top, sub, slope, h, biome: b };
  }

  const topOverride = new Map(); // "x,z" -> block type for top block (plaza/paths/houses floor)

  // --- Spawn plaza + paths + material showcase -----------------------------
  const spawnH = heightAt(0, 0);
  const flatten = (cx, cz, r, h) => {
    for (let z = cz - r; z <= cz + r; z++) for (let x = cx - r; x <= cx + r; x++) {
      if (!inWorld(x, z)) continue;
      if (Math.abs(x - cx) + Math.abs(z - cz) > r + 2) continue;
      heights[idx(x, z)] = h;
    }
  };
  flatten(0, 0, 7, spawnH);
  for (let x = -HALF_W; x < HALF_W; x++) {
    for (let z = 0; z < 0; z++) {}
  }
  // paths out of spawn (top block override)
  for (let r = 4; r < 44; r++) {
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      for (let w = -1; w <= 1; w++) {
        const x = dx * r + (dz !== 0 ? w : 0), z = dz * r + (dx !== 0 ? w : 0);
        if (inWorld(x, z) && heightAt(x, z) >= SEA_LEVEL) topOverride.set(`${x},${z}`, 'gravel');
      }
    }
  }

  const voxels = new Map(); // "x,y,z" -> block type
  const vkey = (x, y, z) => `${x},${y},${z}`;
  const setVoxel = (x, y, z, type) => { if (type === null) voxels.delete(vkey(x, y, z)); else voxels.set(vkey(x, y, z), type); };
  const getVoxel = (x, y, z) => voxels.get(vkey(x, y, z)) || null;

  const showcase = [
    'iron_block', 'gold_block', 'diamond_block', 'emerald_block', 'lapis_block', 'redstone_block',
    'amethyst_block', 'obsidian', 'glowstone', 'sea_lantern', 'magma_block', 'quartz_block',
    'basalt', 'copper_block', 'packed_ice', 'prismarine', 'purpur', 'end_stone',
  ];
  showcase.forEach((type, i) => {
    const a = (i / showcase.length) * Math.PI * 2;
    const x = Math.round(Math.cos(a) * 11), z = Math.round(Math.sin(a) * 11);
    const h = heightAt(x, z);
    for (let y = h + 1; y <= h + 2; y++) setVoxel(x, y, z, type);
    setVoxel(x, h + 3, z, i % 3 === 0 ? 'soul_lantern' : 'lantern');
  });
  // Lava pool near plaza
  flatten(14, -10, 4, spawnH);
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
    heights[idx(14 + dx, -10 + dz)] = spawnH - 1;
    setVoxel(14 + dx, spawnH - 1, -10 + dz, 'lava');
  }
  for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) === 2) setVoxel(14 + dx, spawnH + 1, -10 + dz, 'basalt');
  }
  // Lamp posts along paths
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (const r of [9, 21, 33]) {
      const x = dx * r + dz * 2, z = dz * r + dx * 2;
      if (!inWorld(x, z)) continue;
      const h = heightAt(x, z);
      if (h < SEA_LEVEL) continue;
      setVoxel(x, h + 1, z, 'spruce_planks');
      setVoxel(x, h + 2, z, 'spruce_planks');
      setVoxel(x, h + 3, z, 'lantern');
    }
  }

  // --- Houses ---------------------------------------------------------------
  const houseCenters = [];
  function placeHouse(cx, cz, style) {
    const h0 = heightAt(cx, cz);
    flatten(cx, cz, 5, h0);
    houseCenters.push([cx, cz]);
    const wall = style === 'spruce' ? 'spruce_planks' : (style === 'birch' ? 'birch_planks' : 'oak_planks');
    const roof = style === 'spruce' ? 'spruce_planks' : 'oak_planks';
    const log = style === 'spruce' ? 'spruce_log' : (style === 'birch' ? 'birch_log' : 'oak_log');
    const W2 = 3;
    for (let dx = -W2; dx <= W2; dx++) for (let dz = -W2; dz <= W2; dz++) {
      topOverride.set(`${cx + dx},${cz + dz}`, 'oak_planks');
      const edge = Math.max(Math.abs(dx), Math.abs(dz)) === W2;
      if (!edge) continue;
      for (let y = h0 + 1; y <= h0 + 3; y++) {
        const isDoor = (dz === W2 && dx === 0 && y <= h0 + 2);
        const isWindow = (y === h0 + 2 && ((Math.abs(dx) === W2 && dz === 0) || (Math.abs(dz) === W2 && dx !== 0)));
        setVoxel(cx + dx, y, cz + dz, isDoor ? null : (isWindow ? 'glass' : (Math.abs(dx) === W2 && Math.abs(dz) === W2 ? log : wall)));
      }
    }
    // stepped pyramid roof
    for (let dx = -W2 - 1; dx <= W2 + 1; dx++) for (let dz = -W2 - 1; dz <= W2 + 1; dz++) {
      const m = Math.max(Math.abs(dx), Math.abs(dz));
      if (m === W2 + 1) setVoxel(cx + dx, h0 + 4, cz + dz, roof);
      else if (m === W2) setVoxel(cx + dx, h0 + 5, cz + dz, roof);
      else if (m <= 1) setVoxel(cx + dx, h0 + 6, cz + dz, roof);
    }
    setVoxel(cx, h0 + 5, cz, 'lantern');
    const chx = cx + W2, chz = cz - W2;
    setVoxel(chx, h0 + 6, chz, 'cobblestone');
    setVoxel(chx, h0 + 7, chz, 'cobblestone');
    setVoxel(cx - 1, h0 + 1, cz - 1, 'crafting_table');
    setVoxel(cx + 1, h0 + 1, cz - 1, 'furnace');
    setVoxel(cx, h0 + 1, cz - 2, 'chest');
    setVoxel(cx + W2 + 2, h0 + 1, cz, 'torch');
  }

  // --- Trees ----------------------------------------------------------------
  const treePos = [];
  const treeNear = (x, z, r) => treePos.some(([tx, tz]) => Math.abs(tx - x) <= r && Math.abs(tz - z) <= r);

  function canopy(x, y, z, r, type, mat = 'oak_leaves') {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) for (let dy = -1; dy <= 1; dy++) {
      if (Math.abs(dx) === r && Math.abs(dz) === r && rng() > 0.45) continue;
      if (dy === 1 && Math.abs(dx) === r && Math.abs(dz) === r) continue;
      const bx = x + dx, by = y + dy, bz = z + dz;
      if (!getVoxel(bx, by, bz) && heightAt(bx, bz) < by) setVoxel(bx, by, bz, mat);
    }
    void type;
  }

  function placeTree(x, z, kind) {
    const h = heightAt(x, z);
    const gy = h + 1;
    treePos.push([x, z]);
    const log = (lx, ly, lz, t = 'oak_log') => setVoxel(lx, ly, lz, t);
    switch (kind) {
      case 'oak': {
        const th = 4 + ((rng() * 3) | 0);
        for (let y = gy; y < gy + th; y++) log(x, y, z);
        canopy(x, gy + th, z, 2, kind);
        canopy(x, gy + th + 1, z, 1, kind);
        log(x, gy + th + 1, z); log(x, gy + th + 2, z);
        break;
      }
      case 'birch': {
        const th = 5 + ((rng() * 3) | 0);
        for (let y = gy; y < gy + th; y++) log(x, y, z, 'birch_log');
        canopy(x, gy + th, z, 2, kind, 'birch_leaves');
        canopy(x, gy + th + 1, z, 1, kind, 'birch_leaves');
        log(x, gy + th + 2, z, 'birch_log');
        break;
      }
      case 'spruce': {
        const th = 6 + ((rng() * 4) | 0);
        for (let y = gy; y < gy + th; y++) log(x, y, z, 'spruce_log');
        for (let i = 0; i < 4; i++) {
          const y = gy + th - 3 + i, r = 2 - (i > 1 ? 1 : 0);
          for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
            if (Math.abs(dx) === r && Math.abs(dz) === r && rng() > 0.5) continue;
            if (dx === 0 && dz === 0) continue;
            if (!getVoxel(x + dx, y, z + dz)) setVoxel(x + dx, y, z + dz, 'spruce_leaves');
          }
        }
        setVoxel(x, gy + th + 1, z, 'spruce_leaves');
        break;
      }
      case 'jungle': {
        const th = 8 + ((rng() * 5) | 0);
        for (let y = gy; y < gy + th; y++) log(x, y, z, 'jungle_log');
        canopy(x, gy + th, z, 3, kind, 'jungle_leaves');
        canopy(x, gy + th + 1, z, 2, kind, 'jungle_leaves');
        log(x, gy + th + 1, z, 'jungle_log');
        // hanging vines
        for (let i = 0; i < 4; i++) {
          const vx = x + ((rng() * 5) | 0) - 2, vz = z + ((rng() * 5) | 0) - 2;
          const len = 2 + ((rng() * 3) | 0);
          for (let y = gy + th - 1; y > gy + th - 1 - len; y--) if (!getVoxel(vx, y, vz)) setVoxel(vx, y, vz, 'vine');
        }
        break;
      }
      case 'acacia': {
        let px = x, pz = z;
        const th = 4;
        for (let y = gy; y < gy + th; y++) log(px, y, pz, 'acacia_log');
        const lean = rng() > 0.5 ? 1 : -1;
        for (let y = gy + th; y < gy + th + 2; y++) { px += lean; log(px, y, pz, 'acacia_log'); }
        for (let dx = -3; dx <= 3; dx++) for (let dz = -2; dz <= 2; dz++) {
          if (Math.abs(dx) === 3 && Math.abs(dz) === 2 && rng() > 0.4) continue;
          if (!getVoxel(px + dx, gy + th + 2, pz + dz)) setVoxel(px + dx, gy + th + 2, pz + dz, 'acacia_leaves');
        }
        for (let dx = -2; dx <= 2; dx++) for (let dz = -1; dz <= 1; dz++) {
          if (!getVoxel(px + dx, gy + th + 3, pz + dz) && rng() > 0.3) setVoxel(px + dx, gy + th + 3, pz + dz, 'acacia_leaves');
        }
        break;
      }
      case 'dark_oak': {
        for (let y = gy; y < gy + 5; y++) for (let dx = 0; dx <= 1; dx++) for (let dz = 0; dz <= 1; dz++) log(x + dx, y, z + dz, 'dark_oak_log');
        canopy(x, gy + 5, z, 3, kind, 'dark_oak_leaves');
        canopy(x + 1, gy + 6, z + 1, 2, kind, 'dark_oak_leaves');
        if (rng() > 0.5) setVoxel(x, gy + 1, z - 1, 'brown_mushroom');
        break;
      }
      case 'mangrove': {
        const th = 4 + ((rng() * 2) | 0);
        // roots
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
          setVoxel(x + dx, gy, z + dz, 'mangrove_log');
          setVoxel(x + dx, gy + 1, z + dz, 'mangrove_log');
        }
        for (let y = gy; y < gy + th; y++) log(x, y, z, 'mangrove_log');
        canopy(x, gy + th, z, 3, kind, 'mangrove_leaves');
        canopy(x, gy + th + 1, z, 1, kind, 'mangrove_leaves');
        break;
      }
      case 'cherry': {
        const th = 4 + ((rng() * 2) | 0);
        for (let y = gy; y < gy + th; y++) log(x, y, z, 'cherry_log');
        for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = 0; dy <= 1; dy++) {
          const corner = Math.abs(dx) === 2 && Math.abs(dz) === 2;
          if (corner && rng() > 0.35) continue;
          if (!getVoxel(x + dx, gy + th + dy, z + dz)) setVoxel(x + dx, gy + th + dy, z + dz, 'cherry_leaves');
        }
        break;
      }
      case 'pale_oak': {
        const th = 5 + ((rng() * 2) | 0);
        for (let y = gy; y < gy + th; y++) log(x, y, z, 'pale_oak_log');
        canopy(x, gy + th, z, 2, kind, 'pale_oak_leaves');
        for (let i = 0; i < 3; i++) {
          const vx = x + ((rng() * 5) | 0) - 2, vz = z + ((rng() * 5) | 0) - 2;
          for (let y = gy + th - 1; y > gy + th - 3; y--) if (!getVoxel(vx, y, vz)) setVoxel(vx, y, vz, 'weeping_vines');
        }
        break;
      }
      case 'azalea': {
        const th = 3 + ((rng() * 2) | 0);
        for (let y = gy; y < gy + th; y++) log(x, y, z, 'oak_log');
        canopy(x, gy + th, z, 2, kind, rng() > 0.5 ? 'flowering_azalea_leaves' : 'azalea_leaves');
        break;
      }
      default: {
        const th = 4;
        for (let y = gy; y < gy + th; y++) log(x, y, z);
        canopy(x, gy + th, z, 2, kind);
      }
    }
  }

  // Houses in a few zones (find spots near zone centres)
  const houseStyles = ['oak', 'spruce', 'birch'];
  zones.forEach((zn, zi) => {
    if (!['plains', 'forest', 'taiga', 'savanna', 'birch_forest', 'meadow'].includes(zn.key)) return;
    if (zi % 3 !== 0) return;
    for (let attempt = 0; attempt < 12; attempt++) {
      const x = Math.round(zn.x + (rng() * 24 - 12)), z = Math.round(zn.z + (rng() * 24 - 12));
      if (!inWorld(x, z)) continue;
      const h = heightAt(x, z);
      if (h < SEA_LEVEL + 1) continue;
      let slope = 0;
      for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) slope = Math.max(slope, Math.abs(h - heightAt(x + dx, z + dz)));
      if (slope > 3) continue;
      if (Math.abs(x) < 14 && Math.abs(z) < 14) continue;
      placeHouse(x, z, houseStyles[zi % 3]);
      break;
    }
  });

  // Portal structures
  {
    // End portal in mushroom fields
    const zn = zones.find(z => z.key === 'mushroom_fields');
    const x = Math.round(zn.x), z = Math.round(zn.z);
    const h = heightAt(x, z);
    flatten(x, z, 4, h);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const border = Math.max(Math.abs(dx), Math.abs(dz)) === 1;
      setVoxel(x + dx, h + 1, z + dz, border ? 'obsidian' : 'end_portal');
    }
    for (const [dx, dz] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) setVoxel(x + dx, h + 1, z + dz, 'glowstone');
    setVoxel(x, h + 2, z, 'sea_lantern');
  }
  {
    // Nether portal in badlands
    const zn = zones.find(z => z.key === 'badlands');
    const x = Math.round(zn.x), z = Math.round(zn.z);
    const h = heightAt(x, z);
    flatten(x, z, 4, h);
    for (let i = 0; i <= 4; i++) { setVoxel(x - 2 + i, h + 1, z, 'obsidian'); setVoxel(x - 2 + i, h + 5, z, 'obsidian'); }
    for (let i = 1; i <= 4; i++) { setVoxel(x - 2, h + 1 + i, z, 'obsidian'); setVoxel(x + 2, h + 1 + i, z, 'obsidian'); }
    for (let i = 0; i < 3; i++) for (let j = 1; j <= 4; j++) setVoxel(x - 1 + i, h + 1 + j, z, 'nether_portal');
  }

  // Trees scatter
  const candidates = [];
  for (let z = -HALF_D + 4; z < HALF_D - 4; z++) for (let x = -HALF_W + 4; x < HALF_W - 4; x++) candidates.push([x, z]);
  for (let i = candidates.length - 1; i > 0; i--) { const j = (rng() * (i + 1)) | 0; [candidates[i], candidates[j]] = [candidates[j], candidates[i]]; }
  for (const [x, z] of candidates) {
    const b = biomeAt(x, z);
    if (!b.tree || !b.treeDensity) continue;
    if (colRand(x, z, 3) > b.treeDensity) continue;
    const h = heightAt(x, z);
    if (h < SEA_LEVEL - 1) continue;
    if (Math.abs(x) < 16 && Math.abs(z) < 16) continue;
    if (houseCenters.some(([hx, hz]) => Math.abs(hx - x) < 7 && Math.abs(hz - z) < 7)) continue;
    if (treeNear(x, z, b.key === 'dark_oak' || b.tree === 'dark_oak' ? 5 : 3)) continue;
    let slope = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) slope = Math.max(slope, Math.abs(h - heightAt(x + dx, z + dz)));
    if (slope > 3) continue;
    placeTree(x, z, b.tree);
  }

  // Plants, cacti, spikes, coral, ice, etc.
  for (let z = -HALF_D + 2; z < HALF_D - 2; z++) for (let x = -HALF_W + 2; x < HALF_W - 2; x++) {
    const h = heightAt(x, z);
    const b = biomeAt(x, z);
    const r = colRand(x, z, 17);
    if (getVoxel(x, h + 1, z)) continue;
    if (h < SEA_LEVEL - 2) {
      // underwater decoration
      if (b.key === 'warm_ocean' || b.key === 'lukewarm_ocean') {
        if (r < 0.012) setVoxel(x, h + 1, z, 'coral_block');
        else if (r < 0.03) setVoxel(x, h + 1, z, 'coral_fan');
        else if (r < 0.06) setVoxel(x, h + 1, z, 'kelp');
        else if (r < 0.12) setVoxel(x, h + 1, z, 'seagrass');
      } else if (r < 0.02) setVoxel(x, h + 1, z, 'seagrass');
      else if (r < 0.03) setVoxel(x, h + 1, z, 'kelp');
      continue;
    }
    if (h < SEA_LEVEL + 0) {
      // shallow shore plants / lily pads in swamps & rivers
      if ((b.key === 'swamp' || b.key === 'mangrove_swamp' || b.key === 'river') && r < 0.02) setVoxel(x, SEA_LEVEL - 1, z, 'lily_pad');
      if (b.key === 'bamboo_jungle' && r < 0.05) { setVoxel(x, h + 1, z, 'bamboo'); setVoxel(x, h + 2, z, 'bamboo'); }
      continue;
    }
    if (b.key === 'ice_spikes' && r < 0.006) {
      const spikeH = 3 + ((colRand(x, z, 31) * 5) | 0);
      for (let y = h + 1; y <= h + spikeH; y++) {
        const rad = y >= h + spikeH - 1 ? 0 : 1;
        for (let dx = -rad; dx <= rad; dx++) for (let dz = -rad; dz <= rad; dz++) {
          if (rad === 1 && Math.abs(dx) === 1 && Math.abs(dz) === 1 && colRand(x + dx, z + dz, y) > 0.4) continue;
          setVoxel(x + dx, y, z + dz, y > h + 2 ? 'packed_ice' : 'ice');
        }
      }
      continue;
    }
    if ((b.key === 'desert' || b.key.startsWith('badlands') || b.key === 'eroded_badlands') && r < 0.008) {
      const ch = 2 + ((colRand(x, z, 23) * 3) | 0);
      for (let y = h + 1; y <= h + ch; y++) setVoxel(x, y, z, 'cactus');
      if (ch >= 3 && colRand(x, z, 29) > 0.4) { setVoxel(x + 1, h + 2, z, 'cactus'); setVoxel(x + 1, h + 3, z, 'cactus'); }
      continue;
    }
    if (b.precip === 0 && (b.key === 'desert') && r < 0.02) { setVoxel(x, h + 1, z, 'dead_bush'); continue; }
    if (r < (b.plantChance || 0)) {
      const pick = colRand(x, z, 41);
      if (b.key === 'sunflower_plains' && pick < 0.22) {
        setVoxel(x, h + 1, z, 'sunflower_lower'); setVoxel(x, h + 2, z, 'sunflower_upper');
      } else if (b.key === 'flower_forest' && pick < 0.3) {
        const flowers = ['poppy', 'dandelion', 'azure_bluet', 'lilac_lower'];
        const f = flowers[(colRand(x, z, 43) * flowers.length) | 0];
        setVoxel(x, h + 1, z, f);
        if (f === 'lilac_lower') setVoxel(x, h + 2, z, 'lilac_upper');
      } else if (pick < 0.12) {
        const two = ['lilac_lower', 'rose_bush_lower', 'peony_lower', 'pitcher_lower', 'tall_grass_lower'];
        const f = two[(colRand(x, z, 47) * two.length) | 0];
        setVoxel(x, h + 1, z, f);
        setVoxel(x, h + 2, z, f.replace('_lower', '_upper'));
      } else if (pick < 0.2) {
        setVoxel(x, h + 1, z, ['poppy', 'dandelion', 'azure_bluet'][(colRand(x, z, 53) * 3) | 0]);
      } else if (b.key === 'mushroom_fields' && pick < 0.45) {
        setVoxel(x, h + 1, z, colRand(x, z, 59) > 0.5 ? 'red_mushroom' : 'brown_mushroom');
      } else if (b.key === 'jungle' || b.key === 'sparse_jungle' || b.key === 'bamboo_jungle') {
        setVoxel(x, h + 1, z, colRand(x, z, 61) > 0.45 ? 'fern' : 'short_grass');
        if (b.key === 'bamboo_jungle' && colRand(x, z, 67) > 0.75) { setVoxel(x, h + 2, z, 'bamboo'); setVoxel(x, h + 3, z, 'bamboo'); }
      } else {
        setVoxel(x, h + 1, z, colRand(x, z, 71) > 0.3 ? 'short_grass' : 'fern');
      }
    }
    // Sugar cane by water
    if (h === SEA_LEVEL - 1 || h === SEA_LEVEL) {
      if (colRand(x, z, 73) < 0.05) { setVoxel(x, h + 1, z, 'sugar_cane'); setVoxel(x, h + 2, z, 'sugar_cane'); }
    }
  }

  // Giant mushrooms in mushroom fields
  zones.filter(z => z.key === 'mushroom_fields').forEach(zn => {
    for (let i = 0; i < 5; i++) {
      const x = Math.round(zn.x + (rng() * 30 - 15)), z = Math.round(zn.z + (rng() * 30 - 15));
      const h = heightAt(x, z);
      if (h < SEA_LEVEL) continue;
      const red = rng() > 0.4;
      const stem = red ? 'melon' : 'brown_mushroom';
      for (let y = h + 1; y <= h + 3; y++) setVoxel(x, y, z, stem === 'melon' ? 'oak_planks' : 'brown_mushroom');
      void stem;
      for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
        if (Math.abs(dx) === 2 && Math.abs(dz) === 2 && rng() > 0.4) continue;
        setVoxel(x + dx, h + 4, z + dz, red ? 'red_mushroom' : 'brown_mushroom');
        if (Math.abs(dx) <= 1 && Math.abs(dz) <= 1) setVoxel(x + dx, h + 5, z + dz, red ? 'red_mushroom' : 'brown_mushroom');
      }
    }
  });

  // Emitters list (for block light)
  const emitters = [];
  for (const [k, type] of voxels) {
    const lvl = EMITTER_LEVEL[type];
    if (!lvl) continue;
    const [x, y, z] = k.split(',').map(Number);
    emitters.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, level: lvl / 15 });
  }

  // ---------------------------------------------------------------------------
  // Meshing
  // ---------------------------------------------------------------------------
  await tick(0.35);
  const meshes = await buildMeshes({ heights, biomeAt, zoneAt, columnBlocks, topOverride, voxels, getVoxel, heightAt, emitters, inWorld, tick });

  const biomeList = [];
  const seen = new Set();
  for (const zn of zones) {
    if (seen.has(zn.key)) continue;
    seen.add(zn.key);
    biomeList.push({ key: zn.key, name: zn.biome.name, x: Math.round(zn.x), z: Math.round(zn.z) });
  }

  return {
    W, D, SEA_LEVEL, heights, zones, biomeList,
    voxels, emitters, meshes,
    heightAt, biomeAt, zoneAt, columnBlocks,
    spawn: { x: 0, z: 0, y: heightAt(0, 0) + 1.62, yaw: Math.PI * 0.78, pitch: -0.08 },
    inWorld, idx,
  };
}

// ---------------------------------------------------------------------------
// Mesh building
// ---------------------------------------------------------------------------
const FACES = [
  { dir: 'px', n: [1, 0, 0], corners: [[1, 0, 1, 0, 0], [1, 0, 0, 1, 0], [1, 1, 0, 1, 1], [1, 1, 1, 0, 1]], uDir: [0, 0, -1], vDir: [0, 1, 0] },
  { dir: 'nx', n: [-1, 0, 0], corners: [[0, 0, 0, 0, 0], [0, 0, 1, 1, 0], [0, 1, 1, 1, 1], [0, 1, 0, 0, 1]], uDir: [0, 0, 1], vDir: [0, 1, 0] },
  { dir: 'py', n: [0, 1, 0], corners: [[0, 1, 1, 0, 0], [1, 1, 1, 1, 0], [1, 1, 0, 1, 1], [0, 1, 0, 0, 1]], uDir: [1, 0, 0], vDir: [0, 0, -1] },
  { dir: 'ny', n: [0, -1, 0], corners: [[0, 0, 0, 0, 0], [1, 0, 0, 1, 0], [1, 0, 1, 1, 1], [0, 0, 1, 0, 1]], uDir: [1, 0, 0], vDir: [0, 0, 1] },
  { dir: 'pz', n: [0, 0, 1], corners: [[0, 0, 1, 0, 0], [1, 0, 1, 1, 0], [1, 1, 1, 1, 1], [0, 1, 1, 0, 1]], uDir: [1, 0, 0], vDir: [0, 1, 0] },
  { dir: 'nz', n: [0, 0, -1], corners: [[1, 0, 0, 0, 0], [0, 0, 0, 1, 0], [0, 1, 0, 1, 1], [1, 1, 0, 0, 1]], uDir: [-1, 0, 0], vDir: [0, 1, 0] },
];
const FACE_BY_DIR = Object.fromEntries(FACES.map(f => [f.dir, f]));

function blockTile(type, faceDir) {
  const b = BLOCKS[type] || BLOCKS.stone;
  if (b.shape) return b.tile;
  if (b.all) return b.all;
  if (faceDir === 'py') return b.top || b.side;
  if (faceDir === 'ny') return b.bottom || b.top || b.side;
  return b.side || b.top;
}

class MeshBuilder {
  constructor() {
    this.position = []; this.normal = []; this.color = []; this.uv = []; this.uv1 = [];
    this.entity = []; this.midTex = []; this.midBlock = []; this.tangent = [];
    this.indices = [];
    this.vcount = 0;
    this.min = [Infinity, Infinity, Infinity];
    this.max = [-Infinity, -Infinity, -Infinity];
  }
  addQuad(verts) {
    // verts: 4 x {p:[x,y,z], n:[..], uv:[u,v], tint:[r,g,b,a], lm:[block,sky], mat, blockPos:[x,y,z], tangent:[x,y,z,w]}
    let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
    for (const v of verts) {
      uMin = Math.min(uMin, v.uv[0]); uMax = Math.max(uMax, v.uv[0]);
      vMin = Math.min(vMin, v.uv[1]); vMax = Math.max(vMax, v.uv[1]);
    }
    const midU = (uMin + uMax) / 2, midV = (vMin + vMax) / 2;
    for (const v of verts) {
      this.position.push(v.p[0], v.p[1], v.p[2], 1);
      this.normal.push(v.n[0], v.n[1], v.n[2]);
      this.color.push(v.tint[0], v.tint[1], v.tint[2], v.tint[3] ?? 1);
      this.uv.push(v.uv[0], v.uv[1], 0, 1);
      const lmB = clamp(v.lm[0], 0, 1) * (15 / 16) + 1 / 32;
      const lmS = clamp(v.lm[1], 0, 1) * (15 / 16) + 1 / 32;
      this.uv1.push(lmB, lmS, 0, 1);
      this.entity.push(10000 + (v.mat || 0), 0, 0, 0);
      this.midTex.push(midU, midV, 0, 0);
      const cx = v.blockPos[0] + 0.5, cy = v.blockPos[1] + 0.5, cz = v.blockPos[2] + 0.5;
      this.midBlock.push((cx - v.p[0]) * 64, (cy - v.p[1]) * 64, (cz - v.p[2]) * 64, 0);
      this.tangent.push(v.tangent[0], v.tangent[1], v.tangent[2], v.tangent[3] ?? 1);
      for (let i = 0; i < 3; i++) {
        this.min[i] = Math.min(this.min[i], v.p[i]);
        this.max[i] = Math.max(this.max[i], v.p[i]);
      }
    }
    const b = this.vcount;
    this.indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.vcount += 4;
  }
  get empty() { return this.vcount === 0; }
  finalize(layer, cx, cz, id) {
    const toF32 = (a) => Float32Array.from(a);
    const center = [(this.min[0] + this.max[0]) / 2, (this.min[1] + this.max[1]) / 2, (this.min[2] + this.max[2]) / 2];
    const radius = 0.5 * Math.hypot(this.max[0] - this.min[0], this.max[1] - this.min[1], this.max[2] - this.min[2]) + 1;
    return {
      id, layer, cx, cz,
      attributes: {
        position: toF32(this.position), normal: toF32(this.normal), color: toF32(this.color),
        uv: toF32(this.uv), uv1: toF32(this.uv1), entity: toF32(this.entity),
        midTex: toF32(this.midTex), midBlock: toF32(this.midBlock), tangent: toF32(this.tangent),
      },
      indices: new Uint32Array(this.indices),
      indexCount: this.indices.length,
      bounds: { center, radius },
      buffers: {},
    };
  }
}

async function buildMeshes(ctx) {
  const { columnBlocks, topOverride, voxels, getVoxel, heightAt, emitters, inWorld } = ctx;
  const chunkBuilders = new Map(); // `${layer}|${cx},${cz}` -> builder
  let meshId = 0;
  const builderFor = (layer, x, z) => {
    const cx = Math.floor((x + HALF_W) / CHUNK), cz = Math.floor((z + HALF_D) / CHUNK);
    const key = `${layer}|${cx},${cz}`;
    let b = chunkBuilders.get(key);
    if (!b) { b = new MeshBuilder(); chunkBuilders.set(key, b); b._cx = cx; b._cz = cz; b._layer = layer; }
    return b;
  };

  // Emitter spatial hash (16-block cells)
  const emitterHash = new Map();
  for (const e of emitters) {
    const k = `${Math.floor(e.x / 16)},${Math.floor(e.y / 16)},${Math.floor(e.z / 16)}`;
    if (!emitterHash.has(k)) emitterHash.set(k, []);
    emitterHash.get(k).push(e);
  }
  const blockLightCache = new Map();
  function blockLightAt(x, y, z) {
    const key = `${x},${y},${z}`;
    const cached = blockLightCache.get(key);
    if (cached !== undefined) return cached;
    let best = 0;
    const fx = x + 0.5, fy = y + 0.5, fz = z + 0.5;
    const cx = Math.floor(fx / 16), cy = Math.floor(fy / 16), cz = Math.floor(fz / 16);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const list = emitterHash.get(`${cx + i},${cy + j},${cz + k}`);
      if (!list) continue;
      for (const e of list) {
        const d = Math.hypot(fx - e.x, fy - e.y, fz - e.z);
        const reach = e.level * 15 + 1;
        if (d < reach) {
          const v = e.level * Math.pow(1 - d / (reach + 1), 1.4);
          if (v > best) best = v;
        }
      }
    }
    const out = clamp(best, 0, 1);
    blockLightCache.set(key, out);
    return out;
  }

  function isOpaqueSolid(x, y, z) {
    if (!inWorld(x, z)) return y <= 40;
    const v = getVoxel(x, y, z);
    if (v) {
      const def = BLOCKS[v];
      if (def && def.shape) return false;
      if (v === 'glass' || v === 'ice') return false;
      return true;
    }
    return y <= heightAt(x, z);
  }
  function skyLightAt(x, y, z) {
    if (!inWorld(x, z)) return y > 40 ? 1 : 0.4;
    // under leaf canopy?
    let canopy = 0;
    for (let yy = y + 1; yy <= Math.min(y + 5, 180); yy++) {
      const v = getVoxel(x, yy, z);
      if (v && v.endsWith('_leaves')) { canopy = 1; break; }
      if (v && BLOCKS[v] && !BLOCKS[v].shape) break;
    }
    const groundY = heightAt(x, z);
    if (y > groundY) return canopy ? 0.8 : 1;
    // inside terrain: depth below surface
    const depth = groundY - y;
    return clamp(1 - depth * 0.35, 0.12, 1) * (canopy ? 0.8 : 1);
  }

  function vertexAO(x, y, z, face, corner) {
    const [bx, by, bz] = [x + face.n[0], y + face.n[1], z + face.n[2]];
    const su = corner[3] > 0.5 ? 1 : -1;
    const sv = corner[4] > 0.5 ? 1 : -1;
    const o1 = isOpaqueSolid(bx + face.uDir[0] * su, by + face.uDir[1] * su, bz + face.uDir[2] * su);
    const o2 = isOpaqueSolid(bx + face.vDir[0] * sv, by + face.vDir[1] * sv, bz + face.vDir[2] * sv);
    const oc = isOpaqueSolid(bx + face.uDir[0] * su + face.vDir[0] * sv, by + face.uDir[1] * su + face.vDir[1] * sv, bz + face.uDir[2] * su + face.vDir[2] * sv);
    const lvl = (o1 && o2) ? 0 : 3 - ((o1 ? 1 : 0) + (o2 ? 1 : 0) + (oc ? 1 : 0));
    return [0.55, 0.72, 0.86, 1][lvl];
  }

  function addCubeFace(builder, x, y, z, type, face, tint, ao = true) {
    const def = BLOCKS[type];
    const tile = tileUV(blockTile(type, face.dir));
    const lmCell = [x + face.n[0], y + face.n[1], z + face.n[2]];
    const lm = [blockLightAt(lmCell[0], lmCell[1], lmCell[2]), skyLightAt(lmCell[0], lmCell[1], lmCell[2])];
    const tan = [...face.uDir, 1];
    const verts = face.corners.map((c) => {
      const aoMul = ao ? vertexAO(x, y, z, face, c) : 1;
      return {
        p: [x + c[0], y + c[1], z + c[2]],
        n: face.n,
        uv: [tile[0] + (tile[2] - tile[0]) * c[3], tile[1] + (tile[3] - tile[1]) * c[4]],
        tint: [tint[0], tint[1], tint[2], aoMul],
        lm, mat: def.mat, blockPos: [x, y, z], tangent: tan,
      };
    });
    builder.addQuad(verts);
  }

  function addCross(builder, x, y, z, type, tint, heightScale = 1) {
    const def = BLOCKS[type];
    const tile = tileUV(def.tile);
    const lm = [blockLightAt(x, y + 1, z), skyLightAt(x, y + 1, z)];
    const planes = [
      { from: [x, y, z], to: [x + 1, y, z + 1], n: [Math.SQRT1_2, 0, -Math.SQRT1_2], tan: [Math.SQRT1_2, 0, Math.SQRT1_2, 1] },
      { from: [x + 1, y, z], to: [x, y, z + 1], n: [Math.SQRT1_2, 0, Math.SQRT1_2], tan: [-Math.SQRT1_2, 0, Math.SQRT1_2, 1] },
    ];
    for (const pl of planes) {
      const mk = (p, u, v) => ({
        p, n: pl.n,
        uv: [tile[0] + (tile[2] - tile[0]) * u, tile[1] + (tile[3] - tile[1]) * v],
        tint: [tint[0], tint[1], tint[2], 1],
        lm, mat: def.mat, blockPos: [x, y, z], tangent: pl.tan,
      });
      builder.addQuad([
        mk(pl.from, 0, 0),
        mk(pl.to, 1, 0),
        mk([pl.to[0], pl.to[1] + heightScale, pl.to[2]], 1, 1),
        mk([pl.from[0], pl.from[1] + heightScale, pl.from[2]], 0, 1),
      ]);
    }
  }

  const WHITE = [1, 1, 1];
  // Terrain columns ------------------------------------------------------------
  for (let z = -HALF_D; z < HALF_D; z++) for (let x = -HALF_W; x < HALF_W; x++) {
    if (ctx.tick && x === -HALF_W && (z & 7) === 0) await ctx.tick(0.35 + 0.65 * (z + HALF_D) / (2 * HALF_D));
    const info = columnBlocks(x, z);
    const h = info.h;
    const overrideTop = topOverride.get(`${x},${z}`);
    const topType = overrideTop || info.top;
    const b = info.biome;
    const grassTint = topType === 'grass' || topType === 'snow_grass' ? (b.grassTint || WHITE) : WHITE;
    const subType = info.sub;
    // Top face (skip if voxel directly above is opaque cube — handled by voxel face culling anyway,
    // but a plant above shouldn't hide the ground)
    {
      const above = getVoxel(x, h + 1, z);
      const aboveDef = above ? BLOCKS[above] : null;
      if (!aboveDef || aboveDef.shape || above === 'glass') {
        const builder = builderFor('opaque', x, z);
        addCubeFace(builder, x, h, z, topType, FACE_BY_DIR.py, grassTint);
      }
    }
    // Side faces
    const dirs = [
      ['px', 1, 0], ['nx', -1, 0], ['pz', 0, 1], ['nz', 0, -1],
    ];
    for (const [dir, dx, dz] of dirs) {
      const nh = heightAt(x + dx, z + dz);
      if (nh >= h) continue;
      const builder = builderFor('opaque', x, z);
      const face = FACE_BY_DIR[dir];
      for (let y = nh + 1; y <= h; y++) {
        const depthBelowTop = h - y;
        let type;
        if (depthBelowTop === 0) type = topType;
        else if (depthBelowTop <= 2) type = subType;
        else if (y < 36) type = 'deepslate';
        else type = 'stone';
        // Badlands banding by absolute height
        if ((b.key === 'badlands' || b.key === 'eroded_badlands' || b.key === 'wooded_badlands') && depthBelowTop > 0) {
          const bands = ['terracotta_white', 'terracotta_orange', 'terracotta_yellow', 'terracotta_red', 'terracotta_brown'];
          type = bands[((Math.floor((y - 56) / 5) % 5) + 5) % 5];
        }
        const tint = depthBelowTop === 0 && topType === 'grass' ? grassTint : WHITE;
        addCubeFace(builder, x, y, z, type, face, tint);
      }
    }
    // Water surface + sides
    if (h < SEA_LEVEL - 0) {
      const builder = builderFor('water', x, z);
      const wTint = b.waterTint || WHITE;
      const tile = tileUV('water');
      const lm = [blockLightAt(x, SEA_LEVEL, z), skyLightAt(x, SEA_LEVEL, z)];
      const wy = SEA_LEVEL - 0.12;
      const vy = h + 1;
      const quad = (corners, n, tan) => builder.addQuad(corners.map(([px, py, pz, u, v]) => ({
        p: [px, py, pz], n,
        uv: [tile[0] + (tile[2] - tile[0]) * u, tile[1] + (tile[3] - tile[1]) * v],
        tint: [wTint[0], wTint[1], wTint[2], 1], lm, mat: 1, blockPos: [x, h + 1, z], tangent: tan,
      })));
      quad([[x, wy, z + 1, 0, 0], [x + 1, wy, z + 1, 1, 0], [x + 1, wy, z, 1, 1], [x, wy, z, 0, 1]], [0, 1, 0], [1, 0, 0, 1]);
      // sides against non-water neighbours
      const eDirs = [['px', 1, 0], ['nx', -1, 0], ['pz', 0, 1], ['nz', 0, -1]];
      for (const [dir, dx, dz] of eDirs) {
        const nh = heightAt(x + dx, z + dz);
        if (nh >= SEA_LEVEL - 1) continue;              // land/shore hides the side
        if (nh >= h && nh < SEA_LEVEL - 1) continue;    // water continues
        const face = FACE_BY_DIR[dir];
        const verts = face.corners.map((c) => {
          const py = c[1] === 1 ? wy : vy;
          return [x + c[0], py, z + c[2], c[3], c[4]];
        });
        quad(verts, face.n, [...face.uDir, 1]);
      }
    }
  }

  // Feature voxels -------------------------------------------------------------
  for (const [key, type] of voxels) {
    const [x, y, z] = key.split(',').map(Number);
    const def = BLOCKS[type];
    if (!def) continue;
    const layer = def.layer || 'opaque';
    const builder = builderFor(layer === 'water' ? 'water' : layer, x, z);
    const tint = def.tint || WHITE;
    if (def.shape === 'cross') {
      addCross(builder, x, y, z, type, tint);
      continue;
    }
    if (def.shape === 'flat') {
      const tile = tileUV(def.tile);
      const lm = [blockLightAt(x, y + 1, z), 1];
      const inset = 0.03, yy = y + 1.02;
      builder.addQuad([
        [x + inset, yy, z + 1 - inset], [x + 1 - inset, yy, z + 1 - inset], [x + 1 - inset, yy, z + inset], [x + inset, yy, z + inset],
      ].map(([px, py, pz], i) => ({
        p: [px, py, pz], n: [0, 1, 0],
        uv: [tile[0] + (tile[2] - tile[0]) * [0, 1, 1, 0][i], tile[1] + (tile[3] - tile[1]) * [0, 0, 1, 1][i]],
        tint: [1, 1, 1, 1], lm, mat: def.mat, blockPos: [x, y, z], tangent: [1, 0, 0, 1],
      })));
      continue;
    }
    // Cube: visible faces against non-occluding neighbours
    for (const face of FACES) {
      const nx = x + face.n[0], ny = y + face.n[1], nz = z + face.n[2];
      const nType = getVoxel(nx, ny, nz);
      const nGround = inWorld(nx, nz) && ny <= heightAt(nx, nz);
      if (nGround) continue;
      if (nType) {
        const nDef = BLOCKS[nType];
        if (nDef && !nDef.shape) {
          if (nType === type && (type.endsWith('_leaves') || type === 'glass' || type === 'ice')) continue;
          if (type.endsWith('_leaves') && nType.endsWith('_leaves')) continue;
          if (nType !== 'glass') continue; // solid neighbour hides face
        }
      }
      addCubeFace(builder, x, y, z, type, face, tint);
    }
  }

  const meshes = [];
  for (const b of chunkBuilders.values()) {
    if (b.empty) continue;
    meshes.push(b.finalize(b._layer, b._cx, b._cz, meshId++));
  }
  return meshes;
}

// Raycast against terrain/features (for block outline / teleport clicks).
export function raycastVoxel(world, origin, dir, maxDist = 160) {
  const step = 0.25;
  let prev = null;
  for (let d = 0; d <= maxDist; d += step) {
    const x = origin[0] + dir[0] * d, y = origin[1] + dir[1] * d, z = origin[2] + dir[2] * d;
    const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
    const solid = world.inWorld(bx, bz)
      ? (world.voxels.has(`${bx},${by},${bz}`) || by <= world.heightAt(bx, bz))
      : false;
    if (solid) {
      const prevKey = prev ? `${prev[0]},${prev[1]},${prev[2]}` : null;
      return {
        block: [bx, by, bz],
        type: world.voxels.get(`${bx},${by},${bz}`) || 'terrain',
        dist: d,
        prev: prevKey,
        point: [x, y, z],
      };
    }
    prev = [bx, by, bz];
  }
  return null;
}
