// Realis Lite — Minecraft Shader Lab.
// Loads Iris/OptiFine shaderpacks in the browser (WebGL2), compiles them
// with a compatibility translator, and renders a compact explorable
// all-biomes voxel world.

import * as M from './mat4.js';
import { readZip } from './zip.js';
import { ShaderPack, computeEffectiveSettings } from './pack.js';
import { Renderer } from './renderer.js';
import { SoftRenderer } from './softgl.js';
import { generateWorld, raycastVoxel, SEA_LEVEL } from './world.js';
import { tileUV } from './textures.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');

const state = {
  world: null,
  renderer: null,
  pack: null,
  packName: '',
  profile: '',
  overrides: {},
  renderScale: 0.8,
  renderDistance: 192,
  fov: 72,
  timeOfDay: 3000,       // ticks; 0 sunrise, 6000 noon, 12000 sunset
  totalTicks: 3000,
  dayCycle: false,
  weather: 'rain',
  rainStrength: 0.85,
  wetness: 0,
  thunder: 0,
  skyFlash: 0,
  frameCounter: 0,
  time: 0,
  cam: { pos: [0, 80, 0], yaw: 0.8, pitch: -0.1, velY: 0 },
  prevCam: null,
  mode: 'fly',
  speed: 24,
  tour: null,
  autoQuality: true,
  handOn: false,
  outlineOn: true,
  target: null,
  loading: true,
};

function setLoading(text) {
  const el = $('loadingText');
  if (el) el.textContent = text;
}
function hideLoading() {
  $('loading')?.classList.add('hidden');
  state.loading = false;
  clearTimeout(state._skipTimer);
  const b = $('skipShadersBtn');
  if (b) b.hidden = true;
}
let toastTimer = null;
function toast(msg, ms = 3200) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
const nextFrame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 10)));

// ---------------------------------------------------------------------------
// Dynamic geometry helper (entities, weather, outline, hand)
// ---------------------------------------------------------------------------
const BOX_FACES = [
  { n: [1, 0, 0], corners: [[1, 0, 1, 0, 0], [1, 0, 0, 1, 0], [1, 1, 0, 1, 1], [1, 1, 1, 0, 1]] },
  { n: [-1, 0, 0], corners: [[0, 0, 0, 0, 0], [0, 0, 1, 1, 0], [0, 1, 1, 1, 1], [0, 1, 0, 0, 1]] },
  { n: [0, 1, 0], corners: [[0, 1, 1, 0, 0], [1, 1, 1, 1, 0], [1, 1, 0, 1, 1], [0, 1, 0, 0, 1]] },
  { n: [0, -1, 0], corners: [[0, 0, 0, 0, 0], [1, 0, 0, 1, 0], [1, 0, 1, 1, 1], [0, 0, 1, 0, 1]] },
  { n: [0, 0, 1], corners: [[0, 0, 1, 0, 0], [1, 0, 1, 1, 0], [1, 1, 1, 1, 1], [0, 1, 1, 0, 1]] },
  { n: [0, 0, -1], corners: [[1, 0, 0, 0, 0], [0, 0, 0, 1, 0], [0, 1, 0, 1, 1], [1, 1, 0, 0, 1]] },
];
function rotY(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; }
function rotX(v, a) { const c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; }
function rotP(v, yaw, pitch) { return rotX(rotY(v, yaw), pitch); }

class DynBuilder {
  constructor(id) {
    this.mesh = {
      id, dynamic: true, version: 0, bounds: null,
      attributes: {}, indices: new Uint32Array(0), indexCount: 0,
    };
    this.reset();
  }
  reset() {
    this.position = []; this.normal = []; this.color = []; this.uv = []; this.uv1 = [];
    this.entity = []; this.midTex = []; this.midBlock = []; this.tangent = [];
    this.indices = []; this.vcount = 0;
  }
  quad(verts) {
    letu(verts);
    const b = this.vcount;
    for (const v of verts) {
      this.position.push(...v.p, 1);
      this.normal.push(...v.n);
      this.color.push(...(v.tint || [1, 1, 1, 1]));
      const uv = v.uv;
      this.uv.push(uv[0], uv[1], 0, 1);
      const lm = v.lm || [0, 1];
      this.uv1.push(lm[0] * (15 / 16) + 1 / 32, lm[1] * (15 / 16) + 1 / 32, 0, 1);
      this.entity.push(10000 + (v.mat || 0), 0, 0, 0);
      this.midTex.push(v.midUV ? v.midUV[0] : uv[0], v.midUV ? v.midUV[1] : uv[1], 0, 0);
      const bp = v.blockPos || [0, 0, 0];
      this.midBlock.push((bp[0] + 0.5 - v.p[0]) * 64, (bp[1] + 0.5 - v.p[1]) * 64, (bp[2] + 0.5 - v.p[2]) * 64, 0);
      this.tangent.push(...(v.tangent || [1, 0, 0, 1]));
    }
    this.indices.push(b, b + 1, b + 2, b, b + 2, b + 3);
    this.vcount += 4;
  }
  // Box centred at c with size s; tiles: string or {px,nx,py,ny,pz,nz}
  box(c, s, tiles, opts = {}) {
    const yaw = opts.yaw || 0, pitch = opts.pitch || 0;
    const tint = opts.tint || [1, 1, 1, 1];
    const lm = opts.lm || [0.15, 1];
    const mat = opts.mat || 0;
    const tileFor = (n) => typeof tiles === 'string' ? tiles : (tiles[n] || tiles.px || tiles.py);
    const dirs = { px: [1, 0, 0], nx: [-1, 0, 0], py: [0, 1, 0], ny: [0, -1, 0], pz: [0, 0, 1], nz: [0, 0, -1] };
    const names = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
    BOX_FACES.forEach((face, fi) => {
      const tile = tileUV(tileFor(names[fi]));
      const tan = [...rotP(dirs[names[fi]] && face.corners ? uDirOf(face) : [1, 0, 0], yaw, pitch), 1];
      const verts = face.corners.map((cn) => {
        const local = [(cn[0] - 0.5) * s[0], (cn[1] - 0.5) * s[1], (cn[2] - 0.5) * s[2]];
        const rp = rotP(local, yaw, pitch);
        const rn = rotP(face.n, yaw, pitch);
        return {
          p: [c[0] + rp[0], c[1] + rp[1], c[2] + rp[2]],
          n: rn,
          uv: [tile[0] + (tile[2] - tile[0]) * cn[3], tile[1] + (tile[3] - tile[1]) * cn[4]],
          tint, lm, mat, blockPos: [Math.floor(c[0]), Math.floor(c[1]), Math.floor(c[2])], tangent: tan,
        };
      });
      this.quad(verts);
    });
  }
  build() {
    const m = this.mesh;
    m.attributes = {
      position: Float32Array.from(this.position),
      normal: Float32Array.from(this.normal),
      color: Float32Array.from(this.color),
      uv: Float32Array.from(this.uv),
      uv1: Float32Array.from(this.uv1),
      entity: Float32Array.from(this.entity),
      midTex: Float32Array.from(this.midTex),
      midBlock: Float32Array.from(this.midBlock),
      tangent: Float32Array.from(this.tangent),
    };
    m.indices = new Uint32Array(this.indices);
    m.indexCount = this.indices.length;
    m.version++;
    m._vaoVersion = -1;
    return m;
  }
}
function uDirOf(face) {
  const a = face.corners[0], b = face.corners[1];
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = Math.hypot(...d) || 1;
  return d.map(v => v / l);
}
function letu() { /* midTex computed by caller defaults */ }

const entityBuilder = new DynBuilder('entities');
const weatherBuilder = new DynBuilder('weather');
const outlineBuilder = new DynBuilder('outline');
const handBuilder = new DynBuilder('hand');

const MOBS = [
  { type: 'pig', home: [6, 5], phase: 0.0 },
  { type: 'pig', home: [-7, 8], phase: 2.1 },
  { type: 'cow', home: [-5, -6], phase: 1.2 },
  { type: 'sheep', home: [9, -4], phase: 3.4 },
  { type: 'sheep', home: [3, 11], phase: 5.0 },
  { type: 'creeper', home: [-11, 2], phase: 0.7 },
  { type: 'zombie', home: [12, 9], phase: 4.2 },
  { type: 'steve', home: [2, -3], phase: 1.0 },
];

function mobTiles(type) {
  switch (type) {
    case 'pig': return { side: 'pig_body', front: 'pig_face' };
    case 'cow': return { side: 'cow_body', front: 'cow_face' };
    case 'sheep': return { side: 'sheep_wool', front: 'sheep_face' };
    case 'creeper': return { side: 'creeper_body', front: 'creeper_face' };
    case 'zombie': return { side: 'zombie_body', front: 'zombie_face' };
    case 'steve': return { side: 'steve_top', front: 'steve_face' };
    default: return { side: 'dirt_entity', front: 'dirt_entity' };
  }
}

function buildEntities(world, time) {
  entityBuilder.reset();
  const lm = [0.1, 1];
  for (const mob of MOBS) {
    const [hx, hz] = mob.home;
    const wanderR = 1.6;
    const x = hx + Math.cos(time * 0.11 + mob.phase) * wanderR;
    const z = hz + Math.sin(time * 0.09 + mob.phase * 1.7) * wanderR;
    const ground = world.heightAt(Math.round(x), Math.round(z));
    const yaw = Math.sin(time * 0.13 + mob.phase) * 1.4 + mob.phase;
    const bob = Math.sin(time * 2 + mob.phase) * 0.02;
    const gy = ground + 1;
    const t = mobTiles(mob.type);
    const fwd = rotY([0, 0, 1], yaw);
    const right = rotY([1, 0, 0], yaw);
    const at = (ox, oy, oz) => {
      const p = [x + right[0] * ox + fwd[0] * oz, gy + oy + bob, z + right[2] * ox + fwd[2] * oz];
      return p;
    };
    const bodyTiles = { px: t.side, nx: t.side, py: t.side, ny: t.side, pz: t.side, nz: t.front };
    if (mob.type === 'creeper') {
      entityBuilder.box(at(0, 0.75, 0), [0.7, 1.0, 0.5], bodyTiles, { yaw, lm });
      entityBuilder.box(at(0, 1.5, 0.08), [0.62, 0.62, 0.62], { side: t.side, front: t.front, px: t.side, nx: t.side, py: t.side, ny: t.side, pz: t.front, nz: t.side }, { yaw, lm });
      for (const [lx, lz] of [[-0.22, -0.15], [0.22, -0.15], [-0.22, 0.2], [0.22, 0.2]]) {
        entityBuilder.box(at(lx, 0.18, lz), [0.22, 0.36, 0.22], t.side, { yaw, lm });
      }
    } else if (mob.type === 'zombie' || mob.type === 'steve') {
      entityBuilder.box(at(0, 0.85, 0), [0.62, 0.9, 0.34], { px: t.side, nx: t.side, py: t.side, ny: t.side, pz: t.side, nz: t.side }, { yaw, lm });
      entityBuilder.box(at(0, 1.55, 0), [0.52, 0.52, 0.52], { px: t.side, nx: t.side, py: t.side, ny: t.side, pz: t.side, nz: t.front }, { yaw, lm });
      for (const s of [-1, 1]) {
        entityBuilder.box(at(s * 0.42, 0.5, 0), [0.2, 0.8, 0.2], t.side, { yaw, lm });
        entityBuilder.box(at(s * 0.45, 0.95, mob.type === 'zombie' ? 0.35 : 0), [0.2, 0.75, 0.2], t.side, { yaw, lm, pitch: mob.type === 'zombie' ? -1.2 : 0 });
      }
    } else {
      entityBuilder.box(at(0, 0.62, 0), [0.95, 0.62, 1.3], bodyTiles, { yaw, lm });
      entityBuilder.box(at(0, 0.82, 0.85), [0.58, 0.58, 0.55], { px: t.side, nx: t.side, py: t.side, ny: t.side, pz: t.front, nz: t.side }, { yaw, lm });
      for (const [lx, lz] of [[-0.3, -0.45], [0.3, -0.45], [-0.3, 0.45], [0.3, 0.45]]) {
        entityBuilder.box(at(lx, 0.2, lz), [0.2, 0.42, 0.2], t.side, { yaw, lm });
      }
    }
  }
  // Floating showcase items over the plaza pillars
  const items = ['glowstone', 'diamond_block', 'lantern', 'iron_block'];
  items.forEach((tile, i) => {
    const a = (i / items.length) * Math.PI * 2 + 0.4;
    const x = Math.cos(a) * 11, z = Math.sin(a) * 11;
    const g = world.heightAt(Math.round(x), Math.round(z));
    entityBuilder.box([x, g + 3.9 + Math.sin(time * 1.6 + i * 1.7) * 0.12, z], [0.42, 0.42, 0.42], tile, {
      yaw: time * 0.9 + i, pitch: 0.4, lm: [0.6, 1], mat: tile === 'glowstone' ? 30 : tile === 'diamond_block' ? 42 : 0,
    });
  });
  return entityBuilder.build();
}

function buildWeather(world, cam, yaw, pitch, time, level, precip) {
  weatherBuilder.reset();
  if (level <= 0.01) return weatherBuilder.build();
  const fx = Math.sin(yaw) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(yaw) * Math.cos(pitch);
  const forward = [fx, fy, fz];
  let right = M.VEC.cross(forward, [0, 1, 0]);
  const rl = Math.hypot(...right);
  right = rl > 1e-4 ? right.map(v => v / rl) : [1, 0, 0];
  const trueUp = M.VEC.cross(right, forward);
  const isSnow = precip === 2;
  const tile = tileUV(isSnow ? 'snowflake' : 'rain');
  const count = isSnow ? 220 : 130;
  const hash = (i, s) => {
    let h = Math.sin(i * 127.1 + s * 311.7) * 43758.5453;
    return h - Math.floor(h);
  };
  for (let i = 0; i < count; i++) {
    const ox = (hash(i, 1) - 0.5) * 52;
    const oz = (hash(i, 2) - 0.5) * 52;
    const fallSpeed = isSnow ? 1.6 : 15;
    const cyc = ((time * fallSpeed * 0.05 + hash(i, 3) * 7) % 1 + 1) % 1;
    const y = cam.pos[1] + 14 - cyc * 28;
    const sway = isSnow ? Math.sin(time * 1.3 + i) * 0.6 : cyc * 3.0;
    const cx = cam.pos[0] + ox + right[0] * sway * 0.3;
    const cz = cam.pos[2] + oz + right[2] * sway * 0.3;
    const halfW = isSnow ? 0.09 : 0.045;
    const halfH = isSnow ? 0.09 : 0.7;
    const upVec = isSnow ? trueUp : [0, 1, 0];
    const slant = isSnow ? 0 : [right[0] * 0.25, 0, right[2] * 0.25];
    const center = [cx, y, cz];
    const corner = (su, sv) => [
      center[0] + right[0] * halfW * su + upVec[0] * halfH * sv + (sv > 0 ? slant[0] : 0),
      center[1] + right[1] * halfW * su + upVec[1] * halfH * sv,
      center[2] + right[2] * halfW * su + upVec[2] * halfH * sv + (sv > 0 ? slant[2] : 0),
    ];
    const nrm = [-forward[0], -forward[1], -forward[2]];
    const alpha = (isSnow ? 0.95 : 0.5) * level;
    const mk = (p, u, v) => ({
      p, n: nrm,
      uv: [tile[0] + (tile[2] - tile[0]) * u, tile[1] + (tile[3] - tile[1]) * v],
      tint: [1, 1, 1, alpha], lm: [0, 1], mat: 0, blockPos: [Math.floor(cx), Math.floor(y), Math.floor(cz)], tangent: [right[0], right[1], right[2], 1],
    });
    weatherBuilder.quad([
      mk(corner(-1, -1), 0, 0), mk(corner(1, -1), 1, 0), mk(corner(1, 1), 1, 1), mk(corner(-1, 1), 0, 1),
    ]);
  }
  void world;
  return weatherBuilder.build();
}

function buildOutline(target) {
  outlineBuilder.reset();
  if (!target) return outlineBuilder.build();
  const [x, y, z] = target.block;
  const e = 0.502; // half extent slightly beyond block
  const t = 0.008;
  const c = [x + 0.5, y + 0.5, z + 0.5];
  const edges = [];
  for (const sy of [-1, 1]) for (const sz of [-1, 1]) edges.push({ c: [c[0], c[1] + sy * e, c[2] + sz * e], s: [2 * e, t, t] });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) edges.push({ c: [c[0] + sx * e, c[1], c[2] + sz * e], s: [t, 2 * e, t] });
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) edges.push({ c: [c[0] + sx * e, c[1] + sy * e, c[2]], s: [t, t, 2 * e] });
  for (const ed of edges) outlineBuilder.box(ed.c, ed.s, 'snow', { tint: [1, 1, 1, 0.9], lm: [0, 1] });
  return outlineBuilder.build();
}

function buildHand() {
  handBuilder.reset();
  // Torch held in the lower-right of the view (view-space coordinates).
  handBuilder.box([0.58, -0.52, -0.82], [0.07, 0.3, 0.07], 'oak_planks', { yaw: -0.5, pitch: 0.65, lm: [0.5, 1] });
  handBuilder.box([0.68, -0.4, -0.9], [0.13, 0.15, 0.13], 'lantern', { yaw: -0.5, pitch: 0.65, lm: [1, 1], mat: 31 });
  return handBuilder.build();
}

// ---------------------------------------------------------------------------
// Camera / frame construction
// ---------------------------------------------------------------------------
function cameraBasis(yaw, pitch) {
  const cp = Math.cos(pitch);
  const forward = [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
  let right = M.VEC.cross(forward, [0, 1, 0]);
  const rl = Math.hypot(...right);
  right = rl > 1e-5 ? right.map(v => v / rl) : [1, 0, 0];
  const up = M.VEC.cross(right, forward);
  return { forward, right, up };
}

function lookAtYawPitch(from, to) {
  const d = M.VEC.sub(to, from);
  const len = Math.hypot(...d) || 1;
  return {
    yaw: Math.atan2(d[0], -d[2]),
    pitch: Math.asin(M.clamp(d[1] / len, -1, 1)),
  };
}

function sunPath(tDay, pathRotationDeg) {
  const th = tDay * Math.PI * 2;
  const gamma = pathRotationDeg * Math.PI / 180;
  const A = [1, 0, 0];
  const Bv = [0, Math.cos(gamma), Math.sin(gamma)];
  const dir = M.VEC.norm([
    A[0] * Math.cos(th) + Bv[0] * Math.sin(th),
    A[1] * Math.cos(th) + Bv[1] * Math.sin(th),
    A[2] * Math.cos(th) + Bv[2] * Math.sin(th),
  ]);
  return dir;
}

function smoothstep(a, b, x) {
  const t = M.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Minimal frame used only if buildFrame throws, so the world keeps rendering
// (and the failure stays visible via toast/console instead of a black screen).
function emergencyFrame(dt) {
  const world = state.world;
  const cam = state.cam;
  const { forward, right, up } = cameraBasis(cam.yaw, cam.pitch);
  const backward = [-forward[0], -forward[1], -forward[2]];
  const aspect = canvas.width / Math.max(1, canvas.height);
  const near = 0.1, far = 1200;
  const viewRot = M.basisView(right, up, backward);
  const proj = M.perspective(state.fov * Math.PI / 180, aspect, near, far);
  const tDay = (((state.totalTicks % 24000) + 24000) % 24000) / 24000;
  const sunDir = sunPath(tDay, -30);
  const moonDir = [-sunDir[0], -sunDir[1], -sunDir[2]];
  const lightDir = tDay < 0.5 ? sunDir : moonDir;
  const sRight0 = M.VEC.cross(lightDir, [0, 1, 0]);
  const sRight = Math.hypot(...sRight0) > 1e-4 ? M.VEC.norm(sRight0) : [1, 0, 0];
  const sUp = M.VEC.cross(sRight, lightDir);
  const shadowRot = M.basisView(sRight, sUp, [-lightDir[0], -lightDir[1], -lightDir[2]]);
  const shadowView = M.multiply(shadowRot, M.translation(lightDir[0] * 160, lightDir[1] * 160, lightDir[2] * 160));
  const shadowProj = M.ortho(-160, 160, 160, -160, 0.1, 320);
  const toView = (d) => { const v = M.transformDir(viewRot, d[0], d[1], d[2]); return [v[0] * 100, v[1] * 100, v[2] * 100]; };
  const biome = world.biomeAt(Math.floor(cam.pos[0]), Math.floor(cam.pos[2]));
  return {
    world, cameraPos: [...cam.pos], prevCameraPos: [...cam.pos],
    viewRot, viewRotInv: M.transpose(viewRot), proj, projInv: M.invert(proj),
    prevViewRot: viewRot, prevProj: proj,
    shadowView, shadowViewInv: M.invert(shadowView), shadowProj, shadowProjInv: M.invert(shadowProj),
    shadowDistance: 160,
    modelView: M.multiply(viewRot, M.translation(-cam.pos[0], -cam.pos[1], -cam.pos[2])),
    frustumPlanes: M.frustumPlanes(M.multiply(proj, M.multiply(viewRot, M.translation(-cam.pos[0], -cam.pos[1], -cam.pos[2])))),
    near, far,
    sunPosView: toView(sunDir), moonPosView: toView(moonDir), lightPosView: toView(lightDir),
    fogColor: [0.55, 0.65, 0.85], time: state.time, dt,
    frameCounter: state.frameCounter, worldTime: state.totalTicks % 24000, moonPhase: 0,
    sunAngle: tDay, lightDir, rainStrength: state.rainStrength, wetness: state.wetness,
    thunder: state.thunder, skyFlash: 0, lightningBolt: [0, 0, 0, 0], nightVision: false,
    centerDepth: 1, isEyeInWater: 0, eyeBrightness: [240, 240], heldLight: 0, biome,
    renderDistance: state.renderDistance, forceSimple: false,
    simpleSunColor: [1, 1, 1], simpleSkyColor: [0.3, 0.4, 0.6],
    simpleFogColor: [0.3, 0.4, 0.6], simpleFogDensity: 0.002,
    entityMeshes: [], dynamicMeshes: [], blockEntityMeshes: [], translucentEntityMeshes: [],
    handMeshes: [], handWaterMeshes: [], overlayMeshes: {}, weatherMesh: null, weatherLevel: 0, damagedMesh: null,
  };
}

function buildFrame(dt) {
  const world = state.world;
  const cam = state.cam;
  const { forward, right, up } = cameraBasis(cam.yaw, cam.pitch);
  const backward = [-forward[0], -forward[1], -forward[2]];

  const fovRad = state.fov * Math.PI / 180;
  const aspect = canvas.width / Math.max(1, canvas.height);
  const near = 0.1, far = 1200;
  const viewRot = M.basisView(right, up, backward);
  const proj = M.perspective(fovRad, aspect, near, far);
  const prev = state.prevCam || { pos: [...cam.pos], yaw: cam.yaw, pitch: cam.pitch, proj };
  const prevBasis = cameraBasis(prev.yaw, prev.pitch);
  const prevViewRot = M.basisView(prevBasis.right, prevBasis.up, [-prevBasis.forward[0], -prevBasis.forward[1], -prevBasis.forward[2]]);
  const teleported = Math.hypot(cam.pos[0] - prev.pos[0], cam.pos[1] - prev.pos[1], cam.pos[2] - prev.pos[2]) > 24;

  // Sun / moon
  let pathRot = -30;
  const intensity = state.renderer ? state.renderer._settingNumber('sunPathRotation', -30) : -30;
  if (Number.isFinite(intensity)) pathRot = intensity;
  const tDay = ((state.totalTicks % 24000) + 24000) % 24000 / 24000;
  const sunDir = sunPath(tDay, pathRot);
  const moonDir = [-sunDir[0], -sunDir[1], -sunDir[2]];
  const useSun = tDay < 0.5;
  let lightDir = useSun ? sunDir : moonDir;
  if (lightDir[1] < -0.9) lightDir = M.VEC.norm([lightDir[0] * 0.1, -0.9, lightDir[2] * 0.1]);

  // Shadow matrices
  const shadowDist = state.renderer ? state.renderer._settingNumber('shadowDistance', 160) : 160;
  let sRight = M.VEC.cross(lightDir, [0, 1, 0]);
  const srl = Math.hypot(...sRight);
  sRight = srl > 1e-4 ? sRight.map(v => v / srl) : [1, 0, 0];
  const sUp = M.VEC.cross(sRight, lightDir);
  const shadowRot = M.basisView(sRight, sUp, [-lightDir[0], -lightDir[1], -lightDir[2]]);
  const shadowView = M.multiply(shadowRot, M.translation(lightDir[0] * shadowDist, lightDir[1] * shadowDist, lightDir[2] * shadowDist));
  const shadowProj = M.ortho(-shadowDist, shadowDist, shadowDist, -shadowDist, 0.1, shadowDist * 2);
  const toViewPoint = (dir) => {
    const v = M.transformDir(viewRot, dir[0], dir[1], dir[2]);
    return [v[0] * 100, v[1] * 100, v[2] * 100];
  };

  // Biome & environment at camera
  const camB = [Math.floor(cam.pos[0]), Math.floor(cam.pos[1]), Math.floor(cam.pos[2])];
  const biome = world.biomeAt(camB[0], camB[2]);
  const groundH = world.heightAt(camB[0], camB[2]);
  const voxelAtCam = world.voxels.get(`${camB[0]},${camB[1]},${camB[2]}`) || null;
  let isEyeInWater = 0;
  if (voxelAtCam === 'lava') isEyeInWater = 2;
  else if (cam.pos[1] < SEA_LEVEL - 0.12 && groundH < SEA_LEVEL - 1) isEyeInWater = 1;

  // Weather smoothing
  const weatherTarget = state.weather === 'clear' ? 0 : state.weather === 'overcast' ? 0.45 : 0.85;
  state.rainStrength += (weatherTarget - state.rainStrength) * (1 - Math.exp(-dt / 2.5));
  const wetTarget = state.rainStrength * (biome.precip === 1 ? biome.rainfall : biome.precip === 2 ? 0.25 : 0.04);
  state.wetness += (wetTarget - state.wetness) * (1 - Math.exp(-Math.LN2 * dt / 24));
  if (state.rainStrength > 0.55 && Math.random() < dt * 0.04) triggerLightning();

  state.thunder *= Math.exp(-dt * 6);
  const flash = state.thunder > 0.55 ? 1 : 0;
  state.skyFlash = flash;

  const dayF = smoothstep(-0.1, 0.3, sunDir[1]);
  const rainDim = 1 - state.rainStrength * 0.55;
  const fogSrgb = [
    (0.03 + 0.68 * dayF) * (1 - state.rainStrength * 0.35),
    (0.04 + 0.74 * dayF) * (1 - state.rainStrength * 0.3),
    (0.07 + 0.82 * dayF) * (1 - state.rainStrength * 0.25),
  ];
  const sunI = M.clamp(sunDir[1] * 1.7, 0, 1) * (1 - state.rainStrength * 0.9);
  const simpleSun = [1.3 * sunI * 1.5, 1.16 * sunI * 1.5, 0.95 * sunI * 1.5];
  const simpleSky = [
    (0.012 + 0.34 * dayF) * rainDim,
    (0.02 + 0.52 * dayF) * rainDim,
    (0.05 + 0.88 * dayF) * rainDim,
  ];

  // Eye brightness (for droplets / exposure logic in packs)
  let blockLight = 0;
  for (const e of world.emitters) {
    const d = Math.hypot(e.x - cam.pos[0], e.y - cam.pos[1], e.z - cam.pos[2]);
    if (d < 16) blockLight = Math.max(blockLight, e.level * (1 - d / 16));
  }
  const skyLight = cam.pos[1] > groundH + 1 ? 1 : 0.3;

  // Center depth estimate for DOF/motion packs
  const hit = raycastVoxel(world, cam.pos, forward, 400);
  state.target = hit;
  let centerDepth = 1;
  if (hit) {
    const dist = Math.max(hit.dist, 0.11);
    const ndcZ = ((far + near) / (near - far)) + ((2 * far * near) / (near - far)) / (-dist);
    centerDepth = M.clamp(0.5 + 0.5 * ndcZ, 0, 1);
  }

  const f = {
    world,
    cameraPos: [...cam.pos],
    prevCameraPos: teleported ? [...cam.pos] : [...prev.pos],
    viewRot,
    viewRotInv: M.transpose(viewRot),
    proj,
    projInv: M.invert(proj),
    prevViewRot: teleported ? viewRot : prevViewRot,
    prevProj: teleported ? proj : (prev.proj || proj),
    shadowView, shadowViewInv: M.invert(shadowView),
    shadowProj, shadowProjInv: M.invert(shadowProj),
    shadowDistance: shadowDist,
    modelView: M.multiply(viewRot, M.translation(-cam.pos[0], -cam.pos[1], -cam.pos[2])),
    frustumPlanes: M.frustumPlanes(M.multiply(proj, M.multiply(viewRot, M.translation(-cam.pos[0], -cam.pos[1], -cam.pos[2])))),
    near, far,
    sunPosView: toViewPoint(sunDir),
    moonPosView: toViewPoint(moonDir),
    lightPosView: toViewPoint(lightDir),
    fogColor: fogSrgb,
    time: state.time,
    dt,
    frameCounter: state.frameCounter,
    worldTime: state.totalTicks % 24000,
    moonPhase: Math.floor(state.totalTicks / 24000) % 8,
    sunAngle: tDay,
    lightDir,
    rainStrength: state.rainStrength,
    wetness: state.wetness,
    thunder: state.thunder,
    skyFlash: flash,
    lightningBolt: [0, 0, 0, flash],
    nightVision: false,
    centerDepth,
    isEyeInWater,
    eyeBrightness: [Math.round(blockLight * 15) * 16, Math.round(skyLight * 15) * 16],
    heldLight: state.handOn ? 14 : 0,
    biome,
    renderDistance: state.renderDistance,
    forceSimple: false,
    simpleSunColor: simpleSun,
    simpleSkyColor: simpleSky,
    simpleFogColor: fogSrgb.map(v => Math.pow(v, 2.2)),
    simpleFogDensity: 0.0016 + state.rainStrength * 0.005,
  };

  // Dynamic geometry
  const entityMesh = buildEntities(world, state.time);
  f.entityMeshes = [entityMesh];
  f.dynamicMeshes = [entityMesh];
  const precip = biome.precip;
  const weatherLevel = precip === 1 ? state.rainStrength : precip === 2 ? (state.weather === 'snow' ? state.rainStrength : state.rainStrength * 0.7) : 0;
  f.weatherLevel = state.weather === 'snow' && precip !== 2 ? 0 : weatherLevel;
  if (f.weatherLevel > 0.01) f.weatherMesh = buildWeather(world, cam, cam.yaw, cam.pitch, state.time, f.weatherLevel, state.weather === 'snow' ? 2 : precip);
  else f.weatherMesh = null;

  const lineStage = state.renderer && state.renderer.programs.has('gbuffers_line') ? 'gbuffers_line' : 'gbuffers_basic';
  f.overlayMeshes = {};
  if (state.outlineOn && hit) {
    f.overlayMeshes[lineStage] = [buildOutline(hit)];
  }

  if (state.handOn) {
    f.handMeshes = [buildHand()];
    const I = M.identity();
    f.handView = I;
    const hp = M.perspective(fovRad, aspect, near, far);
    hp[10] *= 0.125;
    hp[14] = hp[14] * 0.125 - 0.875;
    f.handProj = hp;
  }
  f.blockEntityMeshes = [];
  f.translucentEntityMeshes = [];
  f.handWaterMeshes = [];
  f.damagedMesh = null;
  return f;
}

function triggerLightning() {
  state.thunder = 1;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------
const keys = new Set();
let pointerLocked = false;
let dragging = false;
let dragDist = 0;
let lastMouse = null;
let suppressClickLockUntil = 0;

function isTypingTarget(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
}

function setupInput() {
  window.addEventListener('keydown', (e) => {
    if (isTypingTarget(e) && !['Escape'].includes(e.key)) return;
    keys.add(e.code);
    if (e.code === 'Space') e.preventDefault();
    if (e.code === 'KeyV') toggleMode();
    if (e.code === 'KeyH') togglePanel();
    if (e.code === 'KeyR') resetView();
    if (e.code === 'KeyT') toggleTour();
    if (e.code === 'KeyL') triggerLightning();
    if (e.code === 'KeyF') teleportToTarget();
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) state.tour = null;
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => keys.clear());

  canvas.addEventListener('click', () => {
    if (pointerLocked) return;
    if (performance.now() < suppressClickLockUntil) return;
    canvas.requestPointerLock?.();
  });
  document.addEventListener('pointerlockchange', () => {
    pointerLocked = document.pointerLockElement === canvas;
    updateLockButton();
  });
  document.addEventListener('mousemove', (e) => {
    if (pointerLocked) {
      rotate(e.movementX, e.movementY);
    } else if (dragging && lastMouse) {
      const dx = e.clientX - lastMouse[0], dy = e.clientY - lastMouse[1];
      dragDist += Math.abs(dx) + Math.abs(dy);
      rotate(dx, dy);
      lastMouse = [e.clientX, e.clientY];
    }
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (pointerLocked) return;
    dragging = true;
    dragDist = 0;
    lastMouse = [e.clientX, e.clientY];
    canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointerup', () => {
    if (dragDist > 6) suppressClickLockUntil = performance.now() + 250;
    dragging = false;
    lastMouse = null;
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    state.speed = M.clamp(state.speed * Math.exp(-e.deltaY * 0.0012), 2, 90);
    toast(`Fly speed ${state.speed.toFixed(0)} blocks/s`, 900);
  }, { passive: false });
  canvas.addEventListener('dblclick', () => {
    const hit = state.target;
    if (hit) {
      const [bx, by, bz] = hit.block;
      teleportCamera(bx + 0.5, by + 2.6, bz + 0.5);
    }
  });
}

function rotate(dx, dy) {
  state.cam.yaw += dx * 0.0022;
  state.cam.pitch = M.clamp(state.cam.pitch - dy * 0.0022, -1.52, 1.52);
  state.tour = null;
}

function updateCamera(dt) {
  const cam = state.cam;
  const { forward, right } = cameraBasis(cam.yaw, cam.pitch);
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const mult = sprint ? 3 : 1;
  const speed = state.speed * mult * dt;
  const move = [0, 0, 0];
  const add = (v, s) => { move[0] += v[0] * s; move[1] += v[1] * s; move[2] += v[2] * s; };
  let fwdVec = forward;
  if (state.mode === 'walk') {
    fwdVec = [forward[0], 0, forward[2]];
    const l = Math.hypot(...fwdVec) || 1;
    fwdVec = fwdVec.map(v => v / l);
    if (keys.has('Space') && cam.velY === 0) cam.velY = 8.2;
  }
  if (keys.has('KeyW')) add(fwdVec, speed);
  if (keys.has('KeyS')) add(fwdVec, -speed);
  if (keys.has('KeyD')) add(right, speed);
  if (keys.has('KeyA')) add(right, -speed);
  if (state.mode === 'fly') {
    if (keys.has('Space')) cam.pos[1] += speed;
    if (keys.has('KeyC')) cam.pos[1] -= speed;
  }
  cam.pos[0] += move[0]; cam.pos[1] += move[1]; cam.pos[2] += move[2];

  if (state.mode === 'walk') {
    cam.velY -= 26 * dt;
    cam.pos[1] += cam.velY * dt;
    const ground = state.world.heightAt(Math.floor(cam.pos[0]), Math.floor(cam.pos[2])) + 1.62;
    if (cam.pos[1] <= ground) { cam.pos[1] = ground; cam.velY = 0; }
  }
  cam.pos[0] = M.clamp(cam.pos[0], -280, 280);
  cam.pos[2] = M.clamp(cam.pos[2], -280, 280);
  cam.pos[1] = M.clamp(cam.pos[1], 2, 260);
}

function toggleMode() {
  state.mode = state.mode === 'fly' ? 'walk' : 'fly';
  state.cam.velY = 0;
  $('modeBtn').textContent = `Mode: ${state.mode === 'fly' ? 'Fly' : 'Walk'}`;
  toast(state.mode === 'fly' ? 'Fly mode — Space up, C down' : 'Walk mode — Space to jump');
}

function togglePanel() {
  document.body.classList.toggle('panel-hidden');
  $('panel')?.classList.toggle('hidden', document.body.classList.contains('panel-hidden'));
}

function teleportCamera(x, y, z, yaw, pitch) {
  state.prevCam = null;
  state.cam.pos = [x, y, z];
  state.cam.velY = 0;
  if (yaw !== undefined) state.cam.yaw = yaw;
  if (pitch !== undefined) state.cam.pitch = pitch;
  state.tour = null;
}

function teleportToTarget() {
  const hit = state.target;
  if (!hit) { toast('Nothing targeted — aim at a block first'); return; }
  const [bx, by, bz] = hit.block;
  const ground = state.world.heightAt(bx, bz);
  teleportCamera(bx + 0.5, Math.max(by + 2.2, ground + 2.2), bz + 0.5);
  toast(`Teleported to ${bx}, ${by}, ${bz}`);
}

function resetView() {
  const s = state.world.spawn;
  teleportCamera(s.x + 0.5, s.y + 4, s.z + 0.5, s.yaw, s.pitch);
  toast('Back at spawn');
}

// Biome tour ---------------------------------------------------------------
function tourWaypoints() {
  const world = state.world;
  const wanted = ['plains', 'desert', 'jungle', 'jagged_peaks', 'snowy_plains', 'ocean', 'mushroom_fields', 'cherry_grove', 'badlands', 'savanna', 'taiga', 'swamp'];
  const pts = [];
  for (const key of wanted) {
    const zn = world.zones.find(z => z.key === key);
    if (!zn) continue;
    const h = world.heightAt(Math.round(zn.x), Math.round(zn.z));
    pts.push({ pos: [zn.x, h + 14, zn.z], look: [zn.x, h + 2, zn.z], name: zn.biome.name });
  }
  return pts;
}
function toggleTour() {
  if (state.tour) { state.tour = null; $('tourBtn').classList.remove('active'); $('tourBtn').textContent = '▶ Biome tour'; return; }
  const pts = tourWaypoints();
  if (!pts.length) return;
  const start = pts[0];
  const from = { pos: [...state.cam.pos], yaw: state.cam.yaw, pitch: state.cam.pitch };
  const look = lookAtYawPitch(start.pos, start.look);
  state.tour = { pts, index: 0, t: 0, dur: 7, from, toPos: start.pos, toYaw: look.yaw, toPitch: look.pitch, name: start.name };
  $('tourBtn').classList.add('active');
  $('tourBtn').textContent = '■ Stop tour';
  toast(`Tour: ${start.name}`);
}
function updateTour(dt) {
  const tour = state.tour;
  if (!tour) return;
  tour.t += dt / tour.dur;
  const t = Math.min(tour.t, 1);
  const e = t * t * (3 - 2 * t);
  const yawDelta = ((tour.toYaw - tour.from.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  state.cam.pos = [
    M.lerp(tour.from.pos[0], tour.toPos[0], e),
    M.lerp(tour.from.pos[1], tour.toPos[1], e),
    M.lerp(tour.from.pos[2], tour.toPos[2], e),
  ];
  state.cam.yaw = tour.from.yaw + yawDelta * e;
  state.cam.pitch = M.lerp(tour.from.pitch, tour.toPitch, e);
  if (t >= 1) {
    tour.index = (tour.index + 1) % tour.pts.length;
    const next = tour.pts[tour.index];
    const look = lookAtYawPitch(next.pos, next.look);
    tour.from = { pos: [...state.cam.pos], yaw: state.cam.yaw, pitch: state.cam.pitch };
    tour.toPos = next.pos; tour.toYaw = look.yaw; tour.toPitch = look.pitch; tour.t = 0;
    toast(`Tour: ${next.name}`, 1800);
  }
}

// ---------------------------------------------------------------------------
// Pack loading / UI
// ---------------------------------------------------------------------------
async function entriesFromFiles(files) {
  const entries = [];
  for (const f of files) {
    const name = (f.webkitRelativePath || f.name || '').replace(/\\/g, '/');
    if (!name || name.endsWith('/')) continue;
    const data = new Uint8Array(await f.arrayBuffer());
    entries.push({ name, data });
  }
  return entries;
}

function normalizeLooseEntries(entries) {
  const hasShadersDir = entries.some(e => e.name.includes('/shaders/') || e.name.startsWith('shaders/'));
  if (hasShadersDir) return entries;
  return entries.map(e => ({ name: `shaders/${e.name}`, data: e.data }));
}

async function walkDataTransfer(items) {
  const files = [];
  const walk = (entry, path) => new Promise((resolve) => {
    if (entry.isFile) {
      entry.file((f) => { f.webkitRelativePath = path ? `${path}/${f.name}` : f.name; files.push(f); resolve(); }, () => resolve());
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      const readAll = () => reader.readEntries((list) => {
        if (!list.length) { resolve(); return; }
        Promise.all(list.map(child => walk(child, path ? `${path}/${entry.name}` : entry.name))).then(readAll);
      }, () => resolve());
      readAll();
    } else resolve();
  });
  const entries = [];
  for (const item of items) {
    const entry = item.webkitGetAsEntry?.();
    if (entry) entries.push(walk(entry, ''));
    else if (item.kind === 'file') { const f = item.getAsFile?.(); if (f) files.push(f); }
  }
  await Promise.all(entries);
  return files;
}

let recompileTimer = null;
async function recompilePack() {
  if (!state.pack || !state.renderer) return;
  setStatus('recompiling shaders…', 'warn');
  try {
    await state.renderer.loadPack(state.pack, 'overworld', state.profile, state.overrides);
    updateDiagnostics();
    updateStatusPill();
  } catch (e) {
    console.error(e);
    toast(`Shader recompile failed: ${e.message}`, 5000);
  }
}
function debounceRecompile() {
  clearTimeout(recompileTimer);
  recompileTimer = setTimeout(recompilePack, 280);
}

async function loadPackFromEntries(entries, displayName) {
  setLoading('Parsing shaderpack…');
  $('loading')?.classList.remove('hidden');
  try {
    await nextFrame();
    const pack = new ShaderPack(normalizeLooseEntries(entries), displayName);
    state.pack = pack;
    state.packName = displayName;
    state.profile = '';
    state.overrides = {};
    $('profileSelect').value = '';
    populateProfiles(pack);
    setLoading('Compiling shaders for WebGL2…');
    await nextFrame();
    await state.renderer.loadPack(pack, 'overworld', '', {}, (stage, i, n) => {
      if (state.loading) setLoading(`Compiling shaders for WebGL2… ${stage} (${i}/${n})`);
    });
    state.renderer.simpleMode = false;
    $('simpleToggle').checked = false;
    buildSettingsUI();
    updateDiagnostics();
    updateStatusPill();
    hideLoading();
    const diags = state.renderer.diagnostics;
    const ok = diags.filter(d => d.ok).length;
    const fb = diags.filter(d => !d.ok && d.fallback).length;
    const bad = diags.filter(d => !d.ok && !d.fallback).length;
    toast(`Loaded ${displayName}: ${ok} programs compiled${fb ? `, ${fb} with fallback` : ''}${bad ? `, ${bad} failed (see diagnostics)` : ''}.`, 5200);
  } catch (e) {
    console.error(e);
    hideLoading();
    setStatus(`pack failed: ${e.message}`, '');
    toast(`Could not load pack: ${e.message}`, 6000);
    if (state.renderer) state.renderer.simpleMode = true;
  }
}

async function loadBundledPack() {
  setStatus('loading bundled pack…', 'warn');
  const url = new URL('Realis_v1.2.zip', window.location.href);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching bundled pack`);
  const buf = await res.arrayBuffer();
  const entries = await readZip(buf);
  await loadPackFromEntries(entries, 'Realis v1.2 (bundled)');
}

function populateProfiles(pack) {
  const sel = $('profileSelect');
  sel.innerHTML = '<option value="">Pack default</option>';
  for (const name of pack.profiles.keys()) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  }
  sel.value = state.profile || '';
}

function buildSettingsUI() {
  const root = $('settingsRoot');
  root.innerHTML = '';
  const pack = state.pack;
  if (!pack) {
    root.innerHTML = '<p class="hint">Settings from <code>shaders.properties</code> appear here once a pack is loaded.</p>';
    return;
  }
  const eff = state.renderer?.effectiveSettings || computeEffectiveSettings(pack, state.profile, state.overrides);
  const props = pack.properties;
  const sliders = new Set((props.get('sliders') || '').split(/\s+/).filter(Boolean));

  // Observed values per option across profiles (for select controls)
  const observed = new Map();
  for (const prof of pack.profiles.values()) {
    for (const [k, v] of prof) {
      if (!observed.has(k)) observed.set(k, new Set());
      if (v !== null) observed.get(k).add(v);
    }
  }

  const screenTop = (props.get('screen') || '');
  let groups = [];
  for (const tok of screenTop.split(/\s+/).filter(Boolean)) {
    const m = tok.match(/^\[([^\]]+)\]$/);
    if (m) groups.push(m[1]);
  }
  if (!groups.length) groups = ['OPTIONS'];
  const groupTokens = (g) => {
    const raw = props.get(`screen.${g}`) || '';
    const out = [];
    for (const tok of raw.split(/\s+/).filter(Boolean)) {
      if (tok.startsWith('<')) continue;
      const m = tok.match(/^\[([^\]]+)\]$/);
      if (m) out.push(...groupTokens(m[1]));
      else out.push(tok);
    }
    return out;
  };
  if (!props.get('screen.OPTIONS') && !screenTop) {
    // Fall back to sliders + known settings
    const all = [...sliders, ...pack.settings.keys()];
    groups = ['OPTIONS'];
    props.set('screen.OPTIONS', [...new Set(all)].join(' '));
  }

  const seenOptions = new Set();
  for (const group of groups) {
    const tokens = groupTokens(group).filter(t => !seenOptions.has(t));
    tokens.forEach(t => seenOptions.add(t));
    if (!tokens.length) continue;
    const wrap = document.createElement('div');
    wrap.className = 'settings-group';
    const h = document.createElement('h4');
    h.textContent = pack.groupLabelFor(group);
    wrap.appendChild(h);

    for (const token of tokens) {
      const setting = pack.settings.get(token);
      const row = document.createElement('div');
      row.className = 'setting-row';
      const cur = eff.get(token);
      const choices = (setting && setting.choices) || [...(observed.get(token) || [])];
      const isSlider = sliders.has(token);
      let control = null;

      if (choices.length >= 2 && choices.length <= 24 && !isSlider) {
        control = document.createElement('select');
        for (const ch of choices) {
          const opt = document.createElement('option');
          opt.value = ch;
          opt.textContent = ch;
          control.appendChild(opt);
        }
        const defVal = cur !== undefined && cur !== null ? String(cur) : (setting ? String(setting.value ?? 'true') : '');
        control.value = [...control.options].some(o => o.value === defVal) ? defVal : control.options[0].value;
        control.addEventListener('change', () => { state.overrides[token] = control.value; debounceRecompile(); });
      } else if (setting && setting.kind === 'define' && (setting.value === null || setting.type === 'bool') && !isSlider) {
        control = document.createElement('label');
        control.className = 'setting-check check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = cur !== undefined ? (cur === 'true' || cur === '1') : true;
        cb.addEventListener('change', () => { state.overrides[token] = cb.checked ? 'true' : null; debounceRecompile(); });
        const span = document.createElement('span');
        span.textContent = pack.labelFor(token);
        control.append(cb, span);
        row.appendChild(control);
        wrap.appendChild(row);
        continue;
      } else if (setting && (setting.type === 'int' || setting.type === 'float') && setting.kind === 'const' || isSlider) {
        const label = document.createElement('label');
        const span = document.createElement('span');
        span.textContent = pack.labelFor(token);
        const out = document.createElement('output');
        const defVal = cur !== undefined && cur !== null ? parseFloat(cur) : (setting ? parseFloat(setting.value) : 0);
        out.textContent = formatSettingValue(defVal, setting);
        label.append(span, out);
        row.appendChild(label);
        if (choices.length >= 2) {
          const nums = choices.map(c => parseFloat(c)).filter(Number.isFinite).sort((a, b) => a - b);
          control = document.createElement('input');
          control.type = 'range';
          control.min = nums[0]; control.max = nums[nums.length - 1];
          control.step = (nums[1] - nums[0]) || ((nums[nums.length - 1] - nums[0]) / 20 || 0.1);
          control.value = Number.isFinite(defVal) ? defVal : nums[0];
          control.addEventListener('input', () => {
            out.textContent = formatSettingValue(parseFloat(control.value), setting);
            state.overrides[token] = control.value;
            debounceRecompile();
          });
        } else {
          control = document.createElement('input');
          control.type = 'number';
          control.step = setting && setting.type === 'int' ? '1' : '0.05';
          control.value = Number.isFinite(defVal) ? defVal : 0;
          control.addEventListener('change', () => {
            const v = parseFloat(control.value);
            if (Number.isFinite(v)) { out.textContent = formatSettingValue(v, setting); state.overrides[token] = String(v); debounceRecompile(); }
          });
        }
      } else {
        // Unknown option: checkbox toggle by define presence.
        control = document.createElement('label');
        control.className = 'setting-check check';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = cur === 'true' || cur === '1';
        cb.addEventListener('change', () => { state.overrides[token] = cb.checked ? 'true' : null; debounceRecompile(); });
        const span = document.createElement('span');
        span.textContent = pack.labelFor(token);
        control.append(cb, span);
        row.appendChild(control);
        wrap.appendChild(row);
        continue;
      }
      if (control) {
        const labWrap = document.createElement('label');
        labWrap.className = 'field';
        labWrap.style.marginTop = '2px';
        const nameSpan = document.createElement('span');
        nameSpan.textContent = pack.labelFor(token);
        labWrap.append(nameSpan, control);
        row.appendChild(labWrap);
      }
      wrap.appendChild(row);
    }
    root.appendChild(wrap);
  }
}

function formatSettingValue(v, setting) {
  if (setting && setting.type === 'int') return String(Math.round(v));
  return Number.isInteger(v) ? v.toFixed(1) : String(Math.round(v * 100) / 100);
}

function setStatus(text, kind) {
  const pill = $('statusPill');
  pill.textContent = text;
  pill.className = `status-pill ${kind || ''}`;
}

function updateStatusPill() {
  const r = state.renderer;
  if (!r) return;
  $('statPack').textContent = r.simpleMode ? 'fallback renderer' : (state.packName || 'no pack');
  if (r.simpleMode) { setStatus('built-in fallback renderer', 'warn'); return; }
  const diags = r.diagnostics.filter(d => d.stage && PROGRAM_STAGE_SET.has(d.stage));
  const ok = diags.filter(d => d.ok).length;
  const fb = diags.filter(d => !d.ok && d.fallback).length;
  const bad = diags.filter(d => !d.ok && !d.fallback).length;
  const profileTxt = state.profile ? ` · ${state.profile}` : '';
  setStatus(`${state.packName || 'shaderpack'} · ${ok}/${diags.length} programs${fb ? ` (+${fb} fallback)` : ''}${bad ? ` · ${bad} failed` : ''}${profileTxt}`, bad ? 'warn' : 'ok');
}
const PROGRAM_STAGE_SET = new Set([
  'shadow', 'prepare', 'gbuffers_skybasic', 'gbuffers_skytextured', 'gbuffers_clouds',
  'gbuffers_terrain', 'gbuffers_damagedblock', 'gbuffers_block', 'gbuffers_entities',
  'gbuffers_block_translucent', 'gbuffers_entities_translucent', 'gbuffers_weather',
  'gbuffers_hand_water', 'gbuffers_hand', 'gbuffers_basic', 'gbuffers_textured',
  'gbuffers_textured_lit', 'gbuffers_beaconbeam', 'gbuffers_armor_glint',
  'gbuffers_spidereyes', 'gbuffers_lightning', 'gbuffers_line',
  'deferred', 'deferred1', 'deferred2', 'deferred3',
  'composite', 'composite1', 'composite2', 'composite3', 'final',
]);

function updateDiagnostics() {
  const r = state.renderer;
  if (!r) return;
  const diags = r.diagnostics;
  const progDiags = diags.filter(d => PROGRAM_STAGE_SET.has(d.stage));
  const ok = progDiags.filter(d => d.ok).length;
  const fb = progDiags.filter(d => !d.ok && d.fallback).length;
  const bad = progDiags.filter(d => !d.ok && !d.fallback).length;
  $('diagSummary').textContent = progDiags.length
    ? `${ok} compiled · ${fb} fallback · ${bad} failed (of ${progDiags.length} programs${r.simpleMode ? ', fallback renderer active' : ''})`
    : 'No shaderpack loaded yet (fallback renderer).';
  const lines = [];
  for (const d of diags) {
    const tag = d.ok ? 'OK' : (d.fallback ? 'FALLBACK' : 'FAILED');
    lines.push(`[${tag}] ${d.stage}${d.targets ? ` -> colortex${d.targets.join(',')}` : ''}`);
    if (d.log) lines.push(d.log.split('\n').map(s => `    ${s}`).join('\n'));
  }
  // Also list stages a pack might be missing
  $('diagLog').textContent = lines.join('\n');
}

function updateLockButton() {
  $('lockBtn').textContent = pointerLocked ? 'Mouse captured (Esc to release)' : '▶ Capture mouse';
}

function resizeCanvas() {
  const w = canvas.clientWidth || window.innerWidth;
  const h = canvas.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2) * state.renderScale;
  canvas.width = Math.max(64, Math.round(w * dpr));
  canvas.height = Math.max(64, Math.round(h * dpr));
}

function setupUI() {
  $('menuToggle').addEventListener('click', togglePanel);
  $('fullscreenBtn').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else $('app').requestFullscreen?.().catch(() => {});
  });
  $('tourBtn').addEventListener('click', toggleTour);
  $('resetViewBtn').addEventListener('click', resetView);
  $('modeBtn').addEventListener('click', toggleMode);
  $('lockBtn').addEventListener('click', () => canvas.requestPointerLock?.());
  $('lightningBtn').addEventListener('click', triggerLightning);

  $('zipInput').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const entries = await readZip(await f.arrayBuffer());
      await loadPackFromEntries(entries, f.name);
    } catch (err) {
      toast(`Could not read zip: ${err.message}`, 5000);
    }
    e.target.value = '';
  });
  $('folderInput').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    const entries = await entriesFromFiles(files);
    await loadPackFromEntries(entries, files[0].webkitRelativePath?.split('/')[0] || 'Shader folder');
    e.target.value = '';
  });
  $('skipShadersBtn')?.addEventListener('click', () => {
    const u = new URL(window.location.href);
    u.searchParams.set('soft', '1');
    u.searchParams.delete('gl');
    window.location.href = u.toString();
  });
  $('tryGlBtn')?.addEventListener('click', () => {
    const u = new URL(window.location.href);
    u.searchParams.set('gl', '1');
    u.searchParams.delete('soft');
    window.location.href = u.toString();
  });
  $('reloadPackBtn').addEventListener('click', async () => {
    try { await loadBundledPack(); } catch (err) { toast(`Bundled pack failed: ${err.message}`, 5000); }
  });

  // Drag & drop (self-healing: also hides on dragend / blur / timeout so a
  // missed dragleave can never leave the overlay stuck on screen)
  const overlay = $('dropOverlay');
  let dragDepth = 0;
  let overlayTimer = null;
  const hideOverlay = () => { dragDepth = 0; overlay.hidden = true; clearTimeout(overlayTimer); };
  const isFileDrag = (e) => {
    const t = e.dataTransfer?.types;
    return !!t && (typeof t.includes === 'function' ? t.includes('Files') : Array.from(t).includes('Files'));
  };
  window.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth++;
    overlay.hidden = false;
    clearTimeout(overlayTimer);
    overlayTimer = setTimeout(hideOverlay, 5000);
  });
  window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
  window.addEventListener('dragleave', (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) hideOverlay();
  });
  window.addEventListener('dragend', hideOverlay);
  window.addEventListener('blur', hideOverlay);
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    hideOverlay();
    const files = await walkDataTransfer(e.dataTransfer.items);
    if (!files.length) return;
    const zip = files.find(f => /\.zip$/i.test(f.name));
    try {
      if (zip && files.length === 1) {
        const entries = await readZip(await zip.arrayBuffer());
        await loadPackFromEntries(entries, zip.name);
      } else {
        const entries = await entriesFromFiles(files);
        await loadPackFromEntries(entries, 'Dropped pack');
      }
    } catch (err) {
      toast(`Drop failed: ${err.message}`, 5000);
    }
  });

  $('profileSelect').addEventListener('change', async (e) => {
    state.profile = e.target.value;
    state.overrides = {};
    await recompilePack();
    buildSettingsUI();
  });
  $('renderScaleSelect').addEventListener('change', (e) => {
    state.renderScale = parseFloat(e.target.value);
    resizeCanvas();
  });
  $('renderDistSelect').addEventListener('change', (e) => {
    state.renderDistance = parseFloat(e.target.value);
  });
  $('autoQualityToggle').addEventListener('change', (e) => { state.autoQuality = e.target.checked; });
  $('simpleToggle').addEventListener('change', (e) => {
    if (state.renderer) state.renderer.simpleMode = e.target.checked;
    updateStatusPill();
    toast(e.target.checked ? 'Built-in fallback renderer on' : 'Shaderpack pipeline on');
  });
  $('fovRange').addEventListener('input', (e) => { state.fov = parseFloat(e.target.value); });
  $('timeRange').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    state.totalTicks += (v - (state.totalTicks % 24000) + 24000) % 24000;
  });
  $('dayCycleToggle').addEventListener('change', (e) => { state.dayCycle = e.target.checked; });
  $('weatherSelect').addEventListener('change', (e) => { state.weather = e.target.value; });
  $('handToggle').addEventListener('change', (e) => { state.handOn = e.target.checked; });
  $('outlineToggle').addEventListener('change', (e) => { state.outlineOn = e.target.checked; });
  $('resetSettingsBtn').addEventListener('click', async () => {
    state.overrides = {};
    await recompilePack();
    buildSettingsUI();
    toast('Shader settings reset to pack defaults');
  });
  $('diagToggleBtn').addEventListener('click', () => {
    const el = $('diagLog');
    el.hidden = !el.hidden;
    $('diagToggleBtn').textContent = el.hidden ? 'Show compile log' : 'Hide compile log';
    if (!el.hidden) updateDiagnostics();
  });

  // Touch movement buttons (shown on coarse pointers via CSS)
  document.querySelectorAll('#touchControls [data-key]').forEach((btn) => {
    const code = btn.dataset.key;
    const press = (e) => { e.preventDefault(); keys.add(code); btn.classList.add('active'); };
    const release = () => { keys.delete(code); btn.classList.remove('active'); };
    btn.addEventListener('pointerdown', press);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });

  // On small screens start with the panel hidden so the world is visible
  if (window.matchMedia('(max-width: 760px)').matches) {
    document.body.classList.add('panel-hidden');
    $('panel')?.classList.add('hidden');
  }

  window.addEventListener('resize', resizeCanvas);
}

function buildBiomeChips() {
  const wrap = $('biomeChips');
  wrap.innerHTML = '';
  const world = state.world;
  const sorted = [...world.biomeList].sort((a, b) => a.name.localeCompare(b.name));
  for (const b of sorted) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    if (/peak|mountain|slope|plateau|badlands|mesa/i.test(b.key)) btn.classList.add('mountain');
    if (/ocean|river|beach/i.test(b.key)) btn.classList.add('ocean');
    btn.textContent = b.name;
    btn.title = `Teleport to ${b.name}`;
    btn.addEventListener('click', () => {
      const h = world.heightAt(b.x, b.z);
      const yaw = state.world.spawn.yaw;
      teleportCamera(b.x + 0.5, h + 6, b.z + 0.5, yaw, -0.22);
      toast(`${b.name} — ${b.x}, ${h}, ${b.z}`);
    });
    wrap.appendChild(btn);
  }
}

// ---------------------------------------------------------------------------
// Boot + main loop
// ---------------------------------------------------------------------------
let fpsEMA = 60;
let lastAutoQualityCheck = 0;
let lastStatsUpdate = 0;

function animate(nowMs) {
  requestAnimationFrame(animate);
  const now = nowMs / 1000;
  let dt = Math.min(now - (animate._last || now), 0.05);
  if (!Number.isFinite(dt) || dt < 0) dt = 0.016;
  animate._last = now;
  fpsEMA = fpsEMA * 0.95 + (1 / Math.max(dt, 1e-4)) * 0.05;

  if (!state.world || !state.renderer) return;

  state.time += dt;
  state.frameCounter++;
  if (state.dayCycle) {
    state.totalTicks += dt * 20;
    const slider = $('timeRange');
    const v = Math.floor(state.totalTicks % 24000);
    if (document.activeElement !== slider) slider.value = v;
  }

  const reportFrameError = (e) => {
    console.error('frame error', e);
    if (!animate._frameErrShown) {
      animate._frameErrShown = true;
      toast(`Frame error (fallback frame used so the world keeps rendering): ${e.message}`, 9000);
    }
  };
  try {
    if (state.tour) updateTour(dt);
    else updateCamera(dt);
  } catch (e) { reportFrameError(e); }

  let frame;
  try {
    frame = buildFrame(dt);
  } catch (e) {
    reportFrameError(e);
    frame = emergencyFrame(dt);
  }
  state.prevCam = { pos: [...state.cam.pos], yaw: state.cam.yaw, pitch: state.cam.pitch, proj: frame.proj };

  window.__realisBooted = true;
  try {
    state.renderer.render(frame);
  } catch (e) {
    console.error('render error', e);
    if (!animate._errShown) {
      animate._errShown = true;
      toast(`Render error: ${e.message} — switching to fallback renderer`, 6000);
      state.renderer.simpleMode = true;
      $('simpleToggle').checked = true;
      updateStatusPill();
    }
  }

  // HUD + stats (throttled)
  if (now - lastStatsUpdate > 0.25) {
    lastStatsUpdate = now;
    const cam = state.cam;
    const biome = frame.biome;
    $('hudBiome').textContent = biome.name;
    $('hudCoords').textContent = `${Math.floor(cam.pos[0])}, ${Math.floor(cam.pos[1])}, ${Math.floor(cam.pos[2])} · ${state.mode} · speed ${state.speed.toFixed(0)}`;
    $('statFps').textContent = `${Math.round(Math.min(fpsEMA, 999))} fps`;
    $('statCalls').textContent = `${state.renderer.stats.drawCalls} calls`;
    $('statTris').textContent = `${(state.renderer.stats.triangles / 1000).toFixed(0)}k tris`;
    const probeStr = state.renderer.stats.probe;
    $('statPack').textContent = (state.renderer.simpleMode ? 'fallback renderer' : (state.packName || 'no pack')) + (probeStr ? ' · ' + probeStr : '');
    const ticks = Math.floor(state.totalTicks % 24000);
    const hour = ((ticks + 6000) % 24000) / 1000;
    const hh = String(Math.floor(hour)).padStart(2, '0');
    const mm = String(Math.floor((hour % 1) * 60)).padStart(2, '0');
    $('timeLabel').textContent = `${hh}:${mm}`;
    if (!$('diagLog').hidden) updateDiagnostics();
  }

  // Auto quality: step render scale down if struggling.
  if (state.autoQuality && now - lastAutoQualityCheck > 3 && state.time > 6) {
    lastAutoQualityCheck = now;
    if (fpsEMA < 24) {
      const sel = $('renderScaleSelect');
      const idx = sel.selectedIndex;
      if (idx > 0) {
        sel.selectedIndex = idx - 1;
        state.renderScale = parseFloat(sel.value);
        resizeCanvas();
        toast(`Auto quality: render scale lowered to ${Math.round(state.renderScale * 100)}% (${Math.round(fpsEMA)} fps)`, 3500);
      }
    }
  }
}

async function boot() {
  setupUI();
  setupInput();
  $('renderScaleSelect').value = String(state.renderScale);

  setLoading('Generating biome world…');
  await nextFrame();
  state.world = await generateWorld(undefined, (frac) => {
    setLoading(`Generating island… ${Math.round(frac * 100)}% — first load can take ~30s on phones`);
  });
  buildBiomeChips();

  const s = state.world.spawn;
  state.cam.pos = [s.x + 0.5, s.y + 5, s.z + 0.5];
  state.cam.yaw = s.yaw;
  state.cam.pitch = s.pitch;

  const urlParams = new URLSearchParams(window.location.search);
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const forceSoft = urlParams.has('soft') || (coarsePointer && !urlParams.has('gl'));
  if (!forceSoft) {
    state._skipTimer = setTimeout(() => {
      const b = $('skipShadersBtn');
      if (b && state.loading) b.hidden = false;
    }, 6000);
  }
  setLoading('Initialising renderer…');
  await nextFrame();
  let glError = null;
  if (forceSoft) {
    try { state.renderer = new SoftRenderer(canvas); } catch (e) { glError = e; }
  } else {
    try {
      state.renderer = new Renderer(canvas);
    } catch (e) {
      glError = e;
      // WebGL2 unavailable (some mobile webviews / old browsers): fall back to
      // the built-in software renderer so the world stays explorable.
      try { state.renderer = new SoftRenderer(canvas); } catch { /* reported below */ }
    }
  }
  if (!state.renderer) {
    $('loading').classList.add('error');
    setLoading(`Renderer unavailable: ${(glError && glError.message) || glError}`);
    $('loadingNote').textContent = 'This app needs WebGL2 (or a 2D canvas). Please try a recent Chrome, Edge, Firefox or Safari — ideally on desktop. The panel on the left still describes the island.';
    setStatus('Renderer unavailable', 'warn');
    return;
  }
  if (state.renderer.kind === 'software') {
    setStatus('software renderer — WebGL2 unavailable', 'warn');
    // CPU rasterisation is much cheaper with a tighter view distance.
    state.renderDistance = 96;
    const rdSel = $('renderDistSelect');
    if (rdSel) rdSel.value = '96';
    const tryGlBtn = $('tryGlBtn');
    if (tryGlBtn) tryGlBtn.hidden = false;
  }
  resizeCanvas();
  requestAnimationFrame(animate);

  try {
    setLoading('Loading bundled Realis shaderpack…');
    await loadBundledPack();
    if (state.renderer.kind === 'software') {
      toast('WebGL2 is not available in this browser/webview, so a built-in software renderer is being used. The world is fully explorable, but shaderpack effects are simplified — open this page in desktop Chrome/Edge/Firefox for the full look.', 9000);
    }
  } catch (e) {
    console.error(e);
    hideLoading();
    state.renderer.simpleMode = true;
    setStatus('bundled pack failed — fallback renderer', 'warn');
    toast(`Bundled pack could not be loaded (${e.message}). Drop a shaderpack zip to try yours, or keep exploring with the built-in renderer.`, 7000);
  }
}

boot().catch((e) => {
  console.error(e);
  setLoading(`Failed to start: ${e.message}`);
  $('loadingNote').textContent = 'See the diagnostics panel / browser console for details.';
});
