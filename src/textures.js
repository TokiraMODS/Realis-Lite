// Procedural Minecraft-style texture atlas (generated, no external assets)
// plus helpers for noise / fallback textures.

export const ATLAS_COLS = 16;
export const ATLAS_ROWS = 16;
const RES = 16;       // pattern resolution per tile
const SCALE = 2;      // drawn at 32px per tile in the atlas

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function tileRng(name) { return mulberry32(hashStr(name)); }

const C = (hex) => {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255];
};
function shade(c, f) {
  return [clamp255(c[0] * f), clamp255(c[1] * f), clamp255(c[2] * f), c[3] ?? 255];
}
function clamp255(v) { return Math.max(0, Math.min(255, Math.round(v))); }
function css(c) { return `rgba(${c[0]},${c[1]},${c[2]},${(c[3] ?? 255) / 255})`; }

class Painter {
  constructor(name) {
    this.rng = tileRng(name);
    this.px = new Array(RES * RES).fill(null);
  }
  set(x, y, c) { if (x >= 0 && y >= 0 && x < RES && y < RES) this.px[y * RES + x] = c; }
  get(x, y) { return this.px[y * RES + x]; }
  fill(c) { this.px.fill(c); }
  noiseFill(base, vary = 0.16) {
    for (let y = 0; y < RES; y++) for (let x = 0; x < RES; x++) {
      const f = 1 + (this.rng() * 2 - 1) * vary;
      this.set(x, y, shade(base, f));
    }
  }
  speckle(count, colors, alpha = 1) {
    for (let i = 0; i < count; i++) {
      const x = (this.rng() * RES) | 0, y = (this.rng() * RES) | 0;
      const c = colors[(this.rng() * colors.length) | 0];
      this.set(x, y, alpha < 1 ? [c[0], c[1], c[2], clamp255((c[3] ?? 255) * alpha)] : c);
    }
  }
  blotches(count, colors, w = 2, h = 2) {
    for (let i = 0; i < count; i++) {
      const x = (this.rng() * (RES - w)) | 0, y = (this.rng() * (RES - h)) | 0;
      const c = colors[(this.rng() * colors.length) | 0];
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) this.set(x + dx, y + dy, shade(c, 0.9 + this.rng() * 0.2));
    }
  }
  rows(y0, y1, fn) { for (let y = y0; y <= y1; y++) for (let x = 0; x < RES; x++) fn(x, y); }
  rect(x0, y0, w, h, c) { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) this.set(x, y, c); }
  frame(c, inset = 0) {
    for (let i = inset; i < RES - inset; i++) {
      this.set(i, inset, c); this.set(i, RES - 1 - inset, c);
      this.set(inset, i, c); this.set(RES - 1 - inset, i, c);
    }
  }
}

function pattern(name, draw) {
  const p = new Painter(name);
  p.fill([0, 0, 0, 0]);
  draw(p);
  return p;
}

function dirtPattern(p, base = C('79553a')) {
  p.noiseFill(base, 0.18);
  p.blotches(7, [C('6b4a2f'), C('8a6242'), C('5d4028')], 2, 2);
  p.speckle(26, [C('97755a'), C('54382a')]);
}
function grassStrip(p, topColor, depth = 4) {
  p.rows(0, RES - 1, (x, y) => {
    const jag = depth + ((x * 7) % 3) - 1;
    if (y < jag && p.rng() > 0.12) p.set(x, y, shade(topColor, 0.85 + p.rng() * 0.3));
  });
}
function planks(p, base) {
  p.noiseFill(base, 0.1);
  for (let y = 0; y < RES; y += 4) {
    for (let x = 0; x < RES; x++) p.set(x, y, shade(base, 0.62));
  }
  // board joints + nails
  const joints = [3, 10, 6, 13];
  joints.forEach((jx, i) => { for (let y = i * 4; y < i * 4 + 4; y++) p.set(jx, y, shade(base, 0.7)); });
  p.speckle(14, [shade(base, 1.18), shade(base, 0.8)]);
}
function logSide(p, bark) {
  p.noiseFill(bark, 0.14);
  for (let x = 0; x < RES; x += 4) {
    for (let y = 0; y < RES; y++) if (p.rng() > 0.25) p.set(x, y, shade(bark, 0.68));
  }
  p.speckle(16, [shade(bark, 1.2)]);
}
function logTop(p, bark, ring) {
  p.noiseFill(ring, 0.08);
  for (let r = 7; r > 0; r -= 2) {
    for (let y = 0; y < RES; y++) for (let x = 0; x < RES; x++) {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      if (Math.abs(d - r) < 0.6) p.set(x, y, shade(bark, 0.85));
    }
  }
  p.frame(shade(bark, 0.7));
}
function leaves(p, base, dark) {
  p.noiseFill(base, 0.22);
  p.blotches(20, [dark, shade(base, 0.55), shade(base, 1.25)], 2, 2);
  p.speckle(40, [dark, shade(base, 1.3)]);
}
function stonePattern(p, base = C('7d7d7d')) {
  p.noiseFill(base, 0.1);
  p.blotches(5, [shade(base, 0.88), shade(base, 1.1)], 3, 3);
  p.speckle(18, [shade(base, 0.8), shade(base, 1.12)]);
}
function orePattern(p, gem, base = C('7d7d7d')) {
  stonePattern(p, base);
  p.blotches(5, [gem, shade(gem, 1.25)], 2, 2);
}
function metalBlock(p, base, line) {
  p.noiseFill(base, 0.05);
  p.frame(shade(line, 0.8));
  p.rect(2, 2, 12, 1, shade(line, 1.05));
  p.speckle(8, [shade(base, 1.08)]);
}
function plant(p, drawBlade, flowerColor) {
  for (let i = 0; i < 9; i++) {
    const x = 2 + ((i * 37) % 12);
    const hgt = 6 + ((i * 13) % 8);
    drawBlade(p, x, hgt, i);
  }
  if (flowerColor) {
    p.speckle(10, [flowerColor, shade(flowerColor, 1.2)]);
    for (let i = 0; i < 6; i++) {
      const x = 3 + ((i * 29) % 11), y = 2 + ((i * 7) % 4);
      p.set(x, y, flowerColor); p.set(x + 1, y, shade(flowerColor, 1.15)); p.set(x, y + 1, shade(flowerColor, 0.9));
    }
  }
}

export const TILE_BUILDERS = {
  grass_top: () => pattern('grass_top', p => { p.noiseFill(C('6fae3f'), 0.2); p.blotches(8, [C('5d9c34'), C('85bd58')], 2, 2); p.speckle(20, [C('a5d67e')]); }),
  grass_side: () => pattern('grass_side', p => { dirtPattern(p); grassStrip(p, C('6fae3f'), 4); }),
  dirt: () => pattern('dirt', p => dirtPattern(p)),
  coarse_dirt: () => pattern('coarse_dirt', p => { dirtPattern(p, C('866043')); p.blotches(10, [C('6e5136'), C('9c7a56'), C('7a7a7a')], 3, 2); }),
  rooted_dirt: () => pattern('rooted_dirt', p => { dirtPattern(p); p.speckle(30, [C('9c7a52'), C('b08a5e')]); }),
  podzol_top: () => pattern('podzol_top', p => { p.noiseFill(C('6b4a2f'), 0.2); p.blotches(8, [C('54382a'), C('7d5a3c')], 2, 2); }),
  podzol_side: () => pattern('podzol_side', p => { dirtPattern(p); p.rows(0, 3, (x, y) => { if (p.rng() > 0.3) p.set(x, y, C('54382a')); }); }),
  mycelium_top: () => pattern('mycelium_top', p => { p.noiseFill(C('8d817f'), 0.14); p.speckle(26, [C('a89a96'), C('6f625f'), C('cbb9b4')]); }),
  mycelium_side: () => pattern('mycelium_side', p => { dirtPattern(p, C('6f625f')); p.rows(0, 3, (x, y) => { if (p.rng() > 0.35) p.set(x, y, C('8d817f')); }); }),
  moss_block: () => pattern('moss_block', p => { p.noiseFill(C('5a7038'), 0.25); p.blotches(9, [C('4a5f2e'), C('6d8a46')], 2, 2); }),
  sand: () => pattern('sand', p => { p.noiseFill(C('dcd29b'), 0.08); p.speckle(24, [C('c9bd83'), C('eae2b8')]); }),
  red_sand: () => pattern('red_sand', p => { p.noiseFill(C('c86a3e'), 0.1); p.speckle(20, [C('a95230'), C('de8a5a')]); }),
  gravel: () => pattern('gravel', p => { p.noiseFill(C('857d78'), 0.16); p.blotches(12, [C('6e6660'), C('9c948e'), C('7a6a58'), C('b5aca2')], 2, 2); }),
  stone: () => pattern('stone', p => stonePattern(p)),
  cobblestone: () => pattern('cobblestone', p => {
    p.noiseFill(C('555555'), 0.1);
    const cells = [[0, 0], [5, 0], [10, 0], [2, 5], [8, 5], [13, 5], [0, 10], [6, 10], [11, 10], [3, 13], [9, 13]];
    for (const [cx, cy] of cells) {
      const c = shade(C('828282'), 0.85 + p.rng() * 0.4);
      for (let y = cy; y < Math.min(16, cy + 5); y++) for (let x = cx; x < Math.min(16, cx + 5); x++) {
        if (x === cx || y === cy) continue;
        p.set(x, y, shade(c, 0.9 + p.rng() * 0.2));
      }
    }
  }),
  deepslate: () => pattern('deepslate', p => { p.noiseFill(C('4c4c52'), 0.14); for (let y = 0; y < RES; y += 3) p.rows(y, y, (x) => p.set(x, y, C('3c3c42'))); }),
  sandstone: () => pattern('sandstone', p => { p.noiseFill(C('d8cfa0'), 0.07); p.frame(C('b8aa7c')); p.rect(2, 7, 12, 1, C('c4b586')); }),
  sandstone_top: () => pattern('sandstone_top', p => { p.noiseFill(C('ddd3a4'), 0.06); p.frame(C('bfb184')); }),
  terracotta_white: () => pattern('terracotta_white', p => { p.noiseFill(C('d2c2ae'), 0.1); p.blotches(4, [C('bfae97')], 3, 2); }),
  terracotta_orange: () => pattern('terracotta_orange', p => { p.noiseFill(C('c96a3c'), 0.1); p.blotches(4, [C('ad552e')], 3, 2); }),
  terracotta_yellow: () => pattern('terracotta_yellow', p => { p.noiseFill(C('d0a84e'), 0.1); p.blotches(4, [C('ba9238')], 3, 2); }),
  terracotta_red: () => pattern('terracotta_red', p => { p.noiseFill(C('a85638'), 0.1); p.blotches(4, [C('8f4630')], 3, 2); }),
  terracotta_brown: () => pattern('terracotta_brown', p => { p.noiseFill(C('8a6248'), 0.1); p.blotches(4, [C('75523c')], 3, 2); }),
  clay: () => pattern('clay', p => { p.noiseFill(C('9fa4b1'), 0.08); p.speckle(10, [C('8d94a2')]); }),
  mud: () => pattern('mud', p => { p.noiseFill(C('5b4636'), 0.14); p.blotches(6, [C('4c3a2e'), C('6b5442')], 3, 2); }),
  mud_bricks: () => pattern('mud_bricks', p => { p.noiseFill(C('6e5646'), 0.1); for (let y = 0; y < RES; y += 4) p.rows(y, y, (x) => p.set(x, y, C('4e3c30'))); }),
  snow: () => pattern('snow', p => { p.noiseFill(C('f2fbfb'), 0.03); p.speckle(12, [C('dceeed')]); }),
  snow_side: () => pattern('snow_side', p => { dirtPattern(p); grassStrip(p, C('ffffff'), 5); }),
  ice: () => pattern('ice', p => { p.noiseFill([165, 205, 240, 205], 0.06); p.speckle(16, [[220, 240, 255, 220], [190, 220, 250, 215]]); p.rect(0, 0, 16, 1, [200, 230, 250, 255]); }),
  packed_ice: () => pattern('packed_ice', p => { p.noiseFill(C('7ea8d8'), 0.08); p.speckle(18, [C('a9c8ee'), C('6b97c9')]); }),
  blue_ice: () => pattern('blue_ice', p => { p.noiseFill(C('4a6fc4'), 0.08); p.blotches(5, [C('5d80d4'), C('3f61b0')], 3, 2); }),
  water: () => pattern('water', p => { p.noiseFill([52, 95, 220, 195], 0.1); p.blotches(6, [[70, 120, 235, 195], [40, 80, 205, 195]], 3, 2); }),
  lava: () => pattern('lava', p => { p.noiseFill(C('e05e00'), 0.25); p.blotches(9, [C('f5820d'), C('ffb03a'), C('c24e00')], 3, 2); p.speckle(14, [C('ffd23e')]); }),
  glowstone: () => pattern('glowstone', p => { p.noiseFill(C('b8924e'), 0.16); p.blotches(10, [C('e8c56a'), C('f7e39a'), C('9c7434')], 2, 2); }),
  sea_lantern: () => pattern('sea_lantern', p => { p.noiseFill(C('b8d8ce'), 0.08); p.frame(C('7fa89c')); p.blotches(5, [C('d7efe6'), C('9cc4b4')], 3, 3); }),
  lantern: () => pattern('lantern', p => { p.fill(C('3a3a3a')); p.rect(3, 3, 10, 10, C('f7c95e')); p.rect(5, 5, 6, 6, C('ffe9a8')); p.frame(C('222222')); p.rect(0, 0, 16, 2, C('555555')); p.rect(0, 14, 16, 2, C('555555')); }),
  soul_lantern: () => pattern('soul_lantern', p => { p.fill(C('3a3a3a')); p.rect(3, 3, 10, 10, C('4fd8e8')); p.rect(5, 5, 6, 6, C('b8f4ff')); p.frame(C('222222')); p.rect(0, 0, 16, 2, C('555555')); p.rect(0, 14, 16, 2, C('555555')); }),
  torch: () => pattern('torch', p => {
    for (let y = 8; y < 16; y++) { p.set(7, y, C('7a5a34')); p.set(8, y, C('644624')); }
    p.rect(6, 2, 4, 6, C('f7b733')); p.rect(7, 0, 2, 3, C('ffe27a'));
  }),
  soul_torch: () => pattern('soul_torch', p => {
    for (let y = 8; y < 16; y++) { p.set(7, y, C('7a5a34')); p.set(8, y, C('644624')); }
    p.rect(6, 2, 4, 6, C('3fb9d8')); p.rect(7, 0, 2, 3, C('a8ecff'));
  }),
  oak_log: () => pattern('oak_log', p => logSide(p, C('6b5232'))),
  oak_log_top: () => pattern('oak_log_top', p => logTop(p, C('6b5232'), C('b0965a'))),
  birch_log: () => pattern('birch_log', p => { p.noiseFill(C('e8e4da'), 0.06); p.speckle(12, [C('3a3a3a'), C('555555')]); for (let x = 0; x < RES; x += 5) p.rows(0, RES - 1, (xx, y) => { if (p.rng() > 0.8) p.set(xx, y, C('444444')); }); }),
  birch_log_top: () => pattern('birch_log_top', p => logTop(p, C('d8d2c4'), C('cbb489'))),
  spruce_log: () => pattern('spruce_log', p => logSide(p, C('4a3826'))),
  spruce_log_top: () => pattern('spruce_log_top', p => logTop(p, C('4a3826'), C('8a6f4c'))),
  jungle_log: () => pattern('jungle_log', p => logSide(p, C('5a4630'))),
  jungle_log_top: () => pattern('jungle_log_top', p => logTop(p, C('5a4630'), C('a08a5e'))),
  acacia_log: () => pattern('acacia_log', p => logSide(p, C('6e5a42'))),
  acacia_log_top: () => pattern('acacia_log_top', p => logTop(p, C('6e5a42'), C('b09a72'))),
  dark_oak_log: () => pattern('dark_oak_log', p => logSide(p, C('3d2f22'))),
  dark_oak_log_top: () => pattern('dark_oak_log_top', p => logTop(p, C('3d2f22'), C('7a6547'))),
  mangrove_log: () => pattern('mangrove_log', p => logSide(p, C('5c4a38'))),
  mangrove_log_top: () => pattern('mangrove_log_top', p => logTop(p, C('5c4a38'), C('9a8266'))),
  cherry_log: () => pattern('cherry_log', p => logSide(p, C('7a5a44'))),
  cherry_log_top: () => pattern('cherry_log_top', p => logTop(p, C('7a5a44'), C('c09a8a'))),
  pale_oak_log: () => pattern('pale_oak_log', p => logSide(p, C('8a8378'))),
  pale_oak_log_top: () => pattern('pale_oak_log_top', p => logTop(p, C('8a8378'), C('b8b0a0'))),
  oak_planks: () => pattern('oak_planks', p => planks(p, C('a0824e'))),
  spruce_planks: () => pattern('spruce_planks', p => planks(p, C('6e5638'))),
  birch_planks: () => pattern('birch_planks', p => planks(p, C('c9b183'))),
  jungle_planks: () => pattern('jungle_planks', p => planks(p, C('9c7350'))),
  acacia_planks: () => pattern('acacia_planks', p => planks(p, C('b06a48'))),
  dark_oak_planks: () => pattern('dark_oak_planks', p => planks(p, C('5a4632'))),
  cherry_planks: () => pattern('cherry_planks', p => planks(p, C('c49a86'))),
  pale_oak_planks: () => pattern('pale_oak_planks', p => planks(p, C('a8a294'))),
  crimson_planks: () => pattern('crimson_planks', p => planks(p, C('7a3a4e'))),
  warped_planks: () => pattern('warped_planks', p => planks(p, C('3f7a7a'))),
  oak_leaves: () => pattern('oak_leaves', p => leaves(p, C('3f7a26'), C('2c571b'))),
  spruce_leaves: () => pattern('spruce_leaves', p => leaves(p, C('2e5a34'), C('1e4024'))),
  birch_leaves: () => pattern('birch_leaves', p => leaves(p, C('5d8a3c'), C('43662a'))),
  jungle_leaves: () => pattern('jungle_leaves', p => leaves(p, C('2f6e2a'), C('1f4d1c'))),
  acacia_leaves: () => pattern('acacia_leaves', p => leaves(p, C('6d7d38'), C('4d5a26'))),
  dark_oak_leaves: () => pattern('dark_oak_leaves', p => leaves(p, C('2c5222'), C('1a3814'))),
  mangrove_leaves: () => pattern('mangrove_leaves', p => leaves(p, C('3a6e3e'), C('26502c'))),
  cherry_leaves: () => pattern('cherry_leaves', p => { leaves(p, C('e8a8bc'), C('d18aa6')); p.speckle(14, [C('f7c8d8')]); }),
  pale_oak_leaves: () => pattern('pale_oak_leaves', p => leaves(p, C('9aa08e'), C('767d68'))),
  azalea_leaves: () => pattern('azalea_leaves', p => leaves(p, C('4a7d3a'), C('33602a'))),
  flowering_azalea_leaves: () => pattern('flowering_azalea_leaves', p => { leaves(p, C('4a7d3a'), C('33602a')); p.speckle(14, [C('e88ab8'), C('f7c8e0')]); }),
  glass: () => pattern('glass', p => {
    p.fill([210, 235, 245, 26]);
    p.frame([235, 250, 255, 255]);
    p.set(3, 11, [255, 255, 255, 255]); p.set(4, 10, [255, 255, 255, 255]); p.set(5, 9, [255, 255, 255, 255]);
  }),
  iron_block: () => pattern('iron_block', p => metalBlock(p, C('d8d8d8'), C('a8a8a8'))),
  gold_block: () => pattern('gold_block', p => metalBlock(p, C('fcee4b'), C('d8c02e'))),
  copper_block: () => pattern('copper_block', p => metalBlock(p, C('c47b5a'), C('9c5f43'))),
  diamond_block: () => pattern('diamond_block', p => { p.noiseFill(C('8fe8e2'), 0.06); p.frame(C('5fc4bc')); p.blotches(4, [C('b8f8f2')], 3, 3); }),
  emerald_block: () => pattern('emerald_block', p => { p.noiseFill(C('2fae4e'), 0.08); p.frame(C('1f7a36')); }),
  lapis_block: () => pattern('lapis_block', p => { p.noiseFill(C('2a3fd8'), 0.08); p.frame(C('1d2c9c')); p.speckle(8, [C('6a86f7')]); }),
  redstone_block: () => pattern('redstone_block', p => { p.noiseFill(C('b02020'), 0.1); p.frame(C('7d1414')); }),
  amethyst_block: () => pattern('amethyst_block', p => { p.noiseFill(C('9a76c8'), 0.14); p.blotches(7, [C('b89ae0'), C('7d5cae')], 2, 2); }),
  obsidian: () => pattern('obsidian', p => { p.noiseFill(C('1a0f2e'), 0.2); p.blotches(5, [C('2c1c4a'), C('120a20')], 3, 2); }),
  polished_andesite: () => pattern('polished_andesite', p => { p.noiseFill(C('8a8a8a'), 0.05); p.speckle(8, [C('9a9a9a')]); }),
  polished_diorite: () => pattern('polished_diorite', p => { p.noiseFill(C('c8c8c8'), 0.05); p.speckle(12, [C('a8a8a8'), C('e0e0e0')]); }),
  polished_granite: () => pattern('polished_granite', p => { p.noiseFill(C('9a6a5a'), 0.07); p.speckle(10, [C('b0806a')]); }),
  smooth_stone: () => pattern('smooth_stone', p => { p.noiseFill(C('8a8a8a'), 0.04); }),
  quartz_block: () => pattern('quartz_block', p => { p.noiseFill(C('f2ede4'), 0.03); p.frame(C('d8d0bc')); }),
  magma_block: () => pattern('magma_block', p => { p.noiseFill(C('6e2820'), 0.2); p.blotches(8, [C('e05e00'), C('f5820d')], 2, 2); }),
  basalt: () => pattern('basalt', p => { p.noiseFill(C('54545c'), 0.1); for (let x = 0; x < RES; x += 3) p.rows(0, RES - 1, (xx, y) => { if (xx === x) p.set(xx, y, C('3e3e46')); }); }),
  blackstone: () => pattern('blackstone', p => { p.noiseFill(C('3a3438'), 0.14); p.blotches(5, [C('4a444a'), C('2c282c')], 3, 2); }),
  soul_sand: () => pattern('soul_sand', p => { p.noiseFill(C('544032'), 0.14); p.speckle(16, [C('3a2a20'), C('6a5240')]); }),
  netherrack: () => pattern('netherrack', p => { p.noiseFill(C('6e3230'), 0.18); p.blotches(8, [C('8a4440'), C('542422')], 2, 2); }),
  end_stone: () => pattern('end_stone', p => { p.noiseFill(C('dde08a'), 0.14); p.blotches(8, [C('c9c66e'), C('f0edb0')], 2, 2); }),
  purpur: () => pattern('purpur', p => { p.noiseFill(C('a87ab8'), 0.1); p.frame(C('8a619c')); }),
  end_portal: () => pattern('end_portal', p => { p.noiseFill(C('18222e'), 0.3); p.speckle(30, [C('9fd8e8'), C('c8a8f7'), C('5a7aa8')]); }),
  bricks: () => pattern('bricks', p => {
    p.noiseFill(C('9c6a5a'), 0.08);
    for (let y = 0; y < RES; y += 4) {
      p.rows(y, y, (x) => p.set(x, y, C('c8beb2')));
      const off = ((y / 4) % 2) * 4;
      for (let x = off; x < RES; x += 8) for (let dy = 1; dy < 4; dy++) p.set(x % RES, y + dy, C('c8beb2'));
    }
  }),
  stone_bricks: () => pattern('stone_bricks', p => {
    stonePattern(p, C('7f7f7f'));
    for (let y = 0; y < RES; y += 4) p.rows(y, y, (x) => p.set(x, y, C('5f5f5f')));
    for (let x = 0; x < RES; x += 8) p.rows(0, RES - 1, (xx, y) => { if (xx === x) p.set(xx, y, C('5f5f5f')); });
  }),
  cobblestone_mossy: () => pattern('cobblestone_mossy', p => { TILE_BUILDERS.cobblestone().px.forEach((c, i) => {}); const q = TILE_BUILDERS.cobblestone(); p.px = q.px; p.blotches(6, [C('5a7038')], 2, 2); }),
  bookshelf: () => pattern('bookshelf', p => { planks(p, C('a0824e')); for (let i = 0; i < 12; i++) p.rect(1 + (i % 4) * 4, 1 + ((i / 4) | 0) * 5, 3, 4, [C('b03a3a'), C('3a6ab0'), C('3aa04e'), C('c8a83a')][i % 4]); }),
  crafting_table: () => pattern('crafting_table', p => { planks(p, C('a0824e')); p.frame(C('7a6238')); p.rect(5, 5, 6, 6, C('c8b083')); }),
  furnace: () => pattern('furnace', p => { stonePattern(p, C('6e6e6e')); p.rect(3, 5, 10, 7, C('2c2c2c')); p.rect(5, 7, 6, 3, C('4a4a4a')); }),
  chest: () => pattern('chest', p => { p.noiseFill(C('a07838'), 0.1); p.rect(0, 7, 16, 1, C('6e5226')); p.rect(7, 5, 2, 5, C('8a8a8a')); p.frame(C('7a5c2a')); }),
  bed_red: () => pattern('bed_red', p => { p.noiseFill(C('c83a3a'), 0.08); p.rect(0, 0, 16, 4, C('f0e8e8')); }),
  wool_white: () => pattern('wool_white', p => { p.noiseFill(C('e8e8e8'), 0.06); }),
  wool_red: () => pattern('wool_red', p => { p.noiseFill(C('b02e2e'), 0.08); }),
  hay_block: () => pattern('hay_block', p => { p.noiseFill(C('c8a83c'), 0.14); for (let x = 0; x < RES; x += 3) p.rows(0, RES - 1, (xx, y) => { if (xx === x) p.set(xx, y, C('a8892c')); }); p.frame(C('8a7426')); }),
  pumpkin: () => pattern('pumpkin', p => { p.noiseFill(C('d8821e'), 0.1); for (let x = 2; x < RES; x += 4) p.rows(0, RES - 1, (xx, y) => { if (xx === x) p.set(xx, y, C('b06a14')); }); }),
  melon: () => pattern('melon', p => { p.noiseFill(C('8aa83a'), 0.1); for (let x = 2; x < RES; x += 4) p.rows(0, RES - 1, (xx, y) => { if (xx === x) p.set(xx, y, C('688228')); }); }),
  cactus: () => pattern('cactus', p => { p.noiseFill(C('2e7a2e'), 0.1); p.frame(C('1e571e')); p.speckle(16, [C('9fd89f')]); for (let x = 4; x < RES; x += 5) p.rows(0, RES - 1, (xx, y) => { if (xx === x || xx === x + 1) p.set(xx, y, C('256325')); }); }),
  sugar_cane: () => pattern('sugar_cane', p => {
    for (let y = 0; y < RES; y++) {
      const c = C(y % 4 === 3 ? '6a9a4e' : '8aba62');
      p.set(7, y, c); p.set(8, y, shade(c, 0.9)); p.set(6, y, shade(c, 0.8));
    }
  }),
  bamboo: () => pattern('bamboo', p => {
    for (let y = 0; y < RES; y++) {
      const c = C(y % 4 === 3 ? '7d9a4e' : 'a8bc68');
      p.set(7, y, c); p.set(8, y, shade(c, 0.92));
    }
    p.set(9, 7, C('a8bc68')); p.set(9, 8, C('a8bc68'));
  }),
  short_grass: () => pattern('short_grass', p => plant(p, (q, x, h, i) => {
    for (let y = RES - 1; y > RES - 1 - h; y--) { q.set(x, y, shade(C('6fae3f'), 0.8 + (RES - y) * 0.03)); if (i % 3 === 0) q.set(x + 1, y, C('5d9c34')); }
  })),
  tall_grass: () => pattern('tall_grass', p => plant(p, (q, x, h, i) => {
    for (let y = RES - 1; y > 1; y--) { q.set(x, y, shade(C('6fae3f'), 0.85)); if (y % 5 === 0) q.set(x + 1, y, C('7fbd4a')); }
  })),
  fern: () => pattern('fern', p => plant(p, (q, x, h, i) => {
    for (let y = RES - 1; y > 3; y--) { q.set(x, y, C('4a7d3a')); if ((RES - y) % 3 === 0) { q.set(x - 1, y, C('5d9c4a')); q.set(x + 1, y, C('3d6b2e')); } }
  })),
  dead_bush: () => pattern('dead_bush', p => { for (let i = 0; i < 8; i++) { const x = 2 + ((i * 31) % 12); for (let y = RES - 1; y > 6; y -= 2) { p.set(x, y, C('9a8a68')); p.set(x + 1, y - 1, C('857452')); } } }),
  poppy: () => pattern('poppy', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > RES - 1 - h; y--) q.set(x, y, C('4a7d3a')); }, C('d83a2e'))),
  dandelion: () => pattern('dandelion', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > RES - 1 - h; y--) q.set(x, y, C('4a7d3a')); }, C('f2d23e'))),
  azure_bluet: () => pattern('azure_bluet', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > RES - 1 - h; y--) q.set(x, y, C('4a7d3a')); }, C('d8e4f7'))),
  sunflower: () => pattern('sunflower', p => {
    for (let y = 6; y < RES; y++) p.set(8, y, C('4a7d3a'));
    p.rect(4, 0, 8, 6, C('f2c23e')); p.rect(6, 2, 4, 3, C('6e4a26'));
  }),
  lilac: () => pattern('lilac', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > 4; y--) q.set(x, y, C('4a7d3a')); }, C('b18ae0'))),
  rose_bush: () => pattern('rose_bush', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > 4; y--) q.set(x, y, C('4a7d3a')); }, C('e05a7a'))),
  peony: () => pattern('peony', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > 4; y--) q.set(x, y, C('4a7d3a')); }, C('f7b8c8'))),
  pitcher_plant: () => pattern('pitcher_plant', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > 3; y--) q.set(x, y, C('4a7d3a')); }, C('c85ab0'))),
  sweet_berry_bush: () => pattern('sweet_berry_bush', p => { leaves(p, C('3f7a3a'), C('2c5a28')); p.speckle(16, [C('d83a3a')]); }),
  melon_stem: () => pattern('melon_stem', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > RES - 4; y--) q.set(x, y, C('6d9a4e')); })),
  brown_mushroom: () => pattern('brown_mushroom', p => { p.rect(7, 8, 3, 8, C('d8cbb8')); p.rect(4, 4, 9, 4, C('9a7a5a')); p.rect(3, 7, 11, 1, C('86664a')); }),
  red_mushroom: () => pattern('red_mushroom', p => { p.rect(7, 8, 3, 8, C('e8e0d0')); p.rect(4, 4, 9, 4, C('c83a2e')); p.rect(3, 7, 11, 1, C('a82e24')); p.speckle(6, [C('f7f0e8')]); }),
  vine: () => pattern('vine', p => {
    for (let i = 0; i < 5; i++) { const x = 1 + ((i * 29) % 14); for (let y = 0; y < 10 + ((i * 7) % 5); y++) { p.set(x, y, C('3f6e2e')); if (y % 3 === 0) p.set(x + 1, y, C('527f3a')); } }
  }),
  weeping_vines: () => pattern('weeping_vines', p => {
    for (let i = 0; i < 5; i++) { const x = 1 + ((i * 31) % 14); for (let y = 0; y < 12; y++) { p.set(x, y, C('5a8a8a')); if (y % 4 === 0) p.set(x + 1, y, C('6fa8a8')); } }
  }),
  twisting_vines: () => pattern('twisting_vines', p => {
    for (let i = 0; i < 5; i++) { const x = 1 + ((i * 31) % 14); for (let y = 0; y < 12; y++) { p.set(x, y, C('3a9a7a')); if (y % 3 === 0) p.set(x + 1, y, C('4fb894')); } }
  }),
  kelp: () => pattern('kelp', p => { for (let y = 0; y < RES; y++) { const x = 7 + Math.round(Math.sin(y * 0.7)); p.set(x, y, C('3a7a4a')); p.set(x + 1, y, C('4a8a5a')); if (y % 4 === 0) p.set(x - 1, y, C('2e6b3e')); } }),
  seagrass: () => pattern('seagrass', p => plant(p, (q, x, h) => { for (let y = RES - 1; y > 7; y--) q.set(x, y, C('4a9a6a')); })),
  lily_pad: () => pattern('lily_pad', p => { for (let y = 3; y < 13; y++) for (let x = 2; x < 14; x++) { const dx = x - 8, dy = y - 8; if (dx * dx + dy * dy < 30 && !(dx > 0 && dy > -2 && dy < 1)) p.set(x, y, shade(C('3a7a34'), 0.85 + p.rng() * 0.3)); } }),
  coral: () => pattern('coral', p => { p.noiseFill(C('e87a4e'), 0.2); p.blotches(8, [C('f49a6e'), C('d86a3e')], 2, 2); }),
  coral_fan: () => pattern('coral_fan', p => { for (let i = 0; i < 9; i++) { const x = 2 + i; for (let y = 4; y < 15; y++) if ((x + y) % 2 === 0) p.set(x, y, C('c86ac8')); } }),
  sponge: () => pattern('sponge', p => { p.noiseFill(C('c8b84e'), 0.14); p.speckle(18, [C('a89a3c')]); }),
  prismarine: () => pattern('prismarine', p => { p.noiseFill(C('5a9a8a'), 0.12); p.blotches(8, [C('6ca89c'), C('4a8074')], 3, 2); }),
  dark_prismarine: () => pattern('dark_prismarine', p => { p.noiseFill(C('3a5a52'), 0.14); p.blotches(8, [C('2e4a44'), C('4a6a62')], 3, 2); }),
  crack: () => pattern('crack', p => {
    let x = 8, y = 0;
    const rng = p.rng;
    for (let i = 0; i < 40; i++) {
      p.set(x, y, [20, 20, 20, 220]); p.set(x + 1, y, [20, 20, 20, 220]);
      if (rng() > 0.5) x = Math.max(0, Math.min(15, x + (rng() > 0.5 ? 1 : -1)));
      if (rng() > 0.4) y = Math.min(15, y + 1);
    }
  }),
  rain: () => pattern('rain', p => { for (let x = 1; x < RES; x += 4) for (let y = 0; y < RES; y++) if (y % 5 !== 4) p.set(x, y, [170, 200, 240, 150]); }),
  snowflake: () => pattern('snowflake', p => { p.speckle(26, [[255, 255, 255, 255], [240, 248, 255, 255]]); }),
  cloud: () => pattern('cloud', p => { p.blotches(10, [[255, 255, 255, 200], [240, 246, 252, 180]], 4, 3); }),
  pig_face: () => pattern('pig_face', p => { p.noiseFill(C('e8a8bc'), 0.08); p.rect(5, 7, 6, 4, C('d88aa4')); p.set(3, 5, C('2c2c2c')); p.set(4, 5, C('2c2c2c')); p.set(11, 5, C('2c2c2c')); p.set(12, 5, C('2c2c2c')); p.set(6, 8, C('b87a94')); p.set(9, 8, C('b87a94')); }),
  cow_face: () => pattern('cow_face', p => { p.noiseFill(C('8a6a52'), 0.1); p.rect(4, 10, 8, 5, C('c8a0a8')); p.set(3, 6, [255, 255, 255, 255]); p.set(4, 6, [255, 255, 255, 255]); p.set(11, 6, [255, 255, 255, 255]); p.set(12, 6, [255, 255, 255, 255]); p.set(3, 6, C('2c1c14')); p.set(12, 6, C('2c1c14')); p.speckle(8, [C('5a4438')]); }),
  sheep_face: () => pattern('sheep_face', p => { p.noiseFill(C('c8b8a8'), 0.1); p.set(4, 7, C('2c2c2c')); p.set(5, 7, C('2c2c2c')); p.set(10, 7, C('2c2c2c')); p.set(11, 7, C('2c2c2c')); }),
  creeper_face: () => pattern('creeper_face', p => { p.noiseFill(C('4a8a3a'), 0.16); p.rect(3, 3, 3, 3, [0, 0, 0, 255]); p.rect(10, 3, 3, 3, [0, 0, 0, 255]); p.rect(7, 6, 2, 3, [0, 0, 0, 255]); p.rect(5, 9, 2, 4, [0, 0, 0, 255]); p.rect(9, 9, 2, 4, [0, 0, 0, 255]); p.rect(7, 8, 2, 2, [0, 0, 0, 255]); }),
  zombie_face: () => pattern('zombie_face', p => { p.noiseFill(C('3f7a4a'), 0.12); p.set(4, 7, [10, 10, 10, 255]); p.set(5, 7, [10, 10, 10, 255]); p.set(10, 7, [10, 10, 10, 255]); p.set(11, 7, [10, 10, 10, 255]); p.rect(6, 12, 4, 1, C('2c5a36')); }),
  steve_face: () => pattern('steve_face', p => { p.noiseFill(C('c89878'), 0.06); p.rect(0, 0, 16, 4, C('4a3826')); p.rect(0, 4, 16, 1, C('3a2c1e')); p.set(4, 8, [255, 255, 255, 255]); p.set(5, 8, C('3a3a8a')); p.set(10, 8, [255, 255, 255, 255]); p.set(11, 8, C('3a3a8a')); p.rect(6, 12, 4, 1, C('8a5a44')); }),
  dirt_entity: () => pattern('dirt_entity', p => dirtPattern(p)),
  pig_body: () => pattern('pig_body', p => { p.noiseFill(C('e09ab2'), 0.08); }),
  cow_body: () => pattern('cow_body', p => { p.noiseFill(C('8a6a52'), 0.08); p.blotches(7, [C('5a4438'), C('a88468')], 3, 2); }),
  sheep_wool: () => pattern('sheep_wool', p => { p.noiseFill(C('e4e0d8'), 0.1); p.blotches(8, [C('c8c0b0'), C('f2eee4')], 3, 2); }),
  creeper_body: () => pattern('creeper_body', p => { p.noiseFill(C('4a8a3a'), 0.18); p.blotches(10, [C('3a6e2c'), C('5da04a')], 2, 2); }),
  zombie_body: () => pattern('zombie_body', p => { p.noiseFill(C('2e6b6b'), 0.1); }),
  steve_top: () => pattern('steve_top', p => { p.noiseFill(C('0e8a8a'), 0.06); }),
  villager_body: () => pattern('villager_body', p => { p.noiseFill(C('6e5638'), 0.1); p.blotches(5, [C('5c4630')], 3, 2); }),
};

export const TILE_NAMES = Object.keys(TILE_BUILDERS);
export const TILE_INDEX = new Map(TILE_NAMES.map((n, i) => [n, i]));

export function tileUV(name) {
  const idx = TILE_INDEX.get(name);
  if (idx === undefined) return [0, 0, 1 / ATLAS_COLS, 1 / ATLAS_ROWS];
  const col = idx % ATLAS_COLS;
  const rowTop = Math.floor(idx / ATLAS_COLS);
  const tw = 1 / ATLAS_COLS, th = 1 / ATLAS_ROWS;
  const insetU = 0.6 / (ATLAS_COLS * RES * SCALE);
  const insetV = 0.6 / (ATLAS_ROWS * RES * SCALE);
  const u0 = col * tw + insetU, u1 = (col + 1) * tw - insetU;
  const v1 = 1 - rowTop * th - insetV;      // top (canvas top row after flipY = v1)
  const v0 = 1 - (rowTop + 1) * th + insetV;
  return [u0, v0, u1, v1];
}

export function buildAtlasCanvas() {
  if (TILE_NAMES.length > ATLAS_COLS * ATLAS_ROWS) {
    console.warn(`Too many tiles (${TILE_NAMES.length}) for atlas`);
  }
  const tilePx = RES * SCALE;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * tilePx;
  canvas.height = ATLAS_ROWS * tilePx;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  TILE_NAMES.forEach((name, i) => {
    const col = i % ATLAS_COLS;
    const rowTop = Math.floor(i / ATLAS_COLS);
    const p = TILE_BUILDERS[name]();
    const ox = col * tilePx, oy = rowTop * tilePx;
    for (let y = 0; y < RES; y++) {
      for (let x = 0; x < RES; x++) {
        const c = p.px[y * RES + x] || [0, 0, 0, 0];
        ctx.fillStyle = css(c);
        ctx.fillRect(ox + x * SCALE, oy + y * SCALE, SCALE, SCALE);
      }
    }
  });
  return canvas;
}

export function createAtlasTexture(gl) {
  const canvas = buildAtlasCanvas();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
  return tex;
}

export function createSolidTexture(gl, r, g, b, a) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, a]));
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return tex;
}

export async function textureFromBytes(gl, bytes, mime = 'image/png') {
  const blob = new Blob([bytes], { type: mime });
  let source;
  try {
    source = await createImageBitmap(blob);
  } catch (_) {
    const url = URL.createObjectURL(blob);
    try {
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = url;
      });
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  try { gl.generateMipmap(gl.TEXTURE_2D); } catch (_) {}
  if (source.close) source.close();
  return tex;
}

export function createNoiseTexture(gl) {
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  const rng = mulberry32(1337);
  for (let i = 0; i < S * S; i++) {
    data[i * 4] = (rng() * 256) | 0;
    data[i * 4 + 1] = (rng() * 256) | 0;
    data[i * 4 + 2] = (rng() * 256) | 0;
    data[i * 4 + 3] = 255;
  }
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, S, S, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
  return tex;
}
