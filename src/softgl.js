// Software (Canvas2D) fallback renderer.
//
// Used when WebGL2 context creation fails (old browsers, some mobile
// webviews with the GPU path disabled, ...). It flattens the same mesh /
// frame contract as the WebGL2 renderer into depth-sorted, flat-shaded
// triangles with simple sun + hemisphere lighting and distance fog, so the
// world stays fully explorable. Shaderpack stages are not executed — every
// stage is reported as a fallback in the diagnostics log.

import * as M from './mat4.js';
import { PROGRAM_STAGES, computeEffectiveSettings } from './pack.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

function rgbStr(r, g, b, a = 1) {
  const ci = (v) => Math.round(clamp(v, 0, 1) * 255);
  return a >= 0.999 ? `rgb(${ci(r)},${ci(g)},${ci(b)})` : `rgba(${ci(r)},${ci(g)},${ci(b)},${clamp(a, 0, 1).toFixed(3)})`;
}
function mix3(c1, c2, t) {
  return [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];
}

export class SoftRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.kind = 'software';
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Neither WebGL2 nor a 2D canvas context is available.');
    this.ctx2d = ctx;
    this.programs = new Map();
    this.diagnostics = [];
    this.effectiveSettings = new Map();
    this.stats = { drawCalls: 0, triangles: 0, programsOk: 0, programsFallback: 0 };
    this.pack = null;
    this._slow = false;
    // The software renderer never runs pack programs; keep simpleMode pinned
    // so status/diagnostics messaging stays truthful.
    Object.defineProperty(this, 'simpleMode', {
      get: () => true,
      set: () => {},
      enumerable: true,
      configurable: true,
    });
  }

  async loadPack(pack, dimension, profileName, overrides) {
    this.pack = pack;
    this.effectiveSettings = computeEffectiveSettings(pack, profileName, overrides || {});
    const note = 'Software (Canvas2D) renderer: shader stages are not executed; a flat-shaded fallback view is used instead. Open this page in a WebGL2-capable browser for full shader effects.';
    this.diagnostics = PROGRAM_STAGES.map((stage) => ({ stage, ok: false, fallback: true, log: note }));
    this.stats.programsOk = 0;
    this.stats.programsFallback = PROGRAM_STAGES.length;
    return this.diagnostics;
  }

  _settingNumber(name, fallback) {
    const v = this.effectiveSettings.get(name);
    if (v === undefined || v === null) return fallback;
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }

  render(f) {
    try {
      this._renderInner(f);
    } catch (e) {
      this.lastError = e;
      console.error('software render error', e);
      try {
        const ctx = this.ctx2d;
        ctx.fillStyle = '#3a0d0d';
        ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
        ctx.fillStyle = '#ffd7d7';
        ctx.font = '16px monospace';
        ctx.fillText(`Software renderer error: ${e.message}`, 16, 32);
        ctx.fillText('Please report this message. See browser console (F12) for details.', 16, 54);
      } catch { /* ignore */ }
    }
  }

  _renderInner(f) {
    const ctx = this.ctx2d;
    const canvas = this.canvas;
    const W = canvas.width, H = canvas.height;
    if (W < 2 || H < 2) return;
    // Adaptive skip: if the CPU rasteriser is struggling, draw every other
    // frame (controls still update smoothly in main.js).
    if (this._slow && ((f.frameCounter || 0) & 1)) return;
    const t0 = performance.now();

    const cam = f.cameraPos;
    const sun = f.lightDir || [0, 1, 0];
    const dayF = clamp(sun[1] * 1.6 + 0.35, 0.06, 1);
    const fog = f.fogColor || [0.6, 0.7, 0.9];
    const RD = f.renderDistance || 192;

    // --- sky background -----------------------------------------------------
    if (f.isEyeInWater === 1) {
      ctx.fillStyle = '#14425e';
      ctx.fillRect(0, 0, W, H);
    } else if (f.isEyeInWater === 2) {
      ctx.fillStyle = '#5e2408';
      ctx.fillRect(0, 0, W, H);
    } else {
      const top = mix3(mix3(fog, [1, 1, 1], 0.08), [0.35, 0.55, 0.95], dayF * 0.45);
      const grad = ctx.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, rgbStr(top[0], top[1], top[2]));
      grad.addColorStop(1, rgbStr(fog[0], fog[1], fog[2]));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      this._drawSunDisc(f, sun, dayF, W, H);
    }

    // --- gather triangles ---------------------------------------------------
    const mvp = M.multiply(f.proj, f.modelView);
    const mv = f.modelView;
    const opaque = [];
    const weather = [];
    const flat = [];
    let calls = 0;

    const pushMesh = (mesh, out, opts = {}) => {
      if (!mesh || !mesh.attributes) return;
      const pos = mesh.attributes.position;
      const nor = mesh.attributes.normal;
      const col = mesh.attributes.color;
      const idx = mesh.indices;
      const count = mesh.indexCount ?? (idx ? idx.length : 0);
      if (!pos || !nor || !count) return;
      const vcount = Math.floor(nor.length / 3);
      if (!vcount) return;
      const pStride = pos.length / vcount;
      const cStride = col ? col.length / vcount : 0;

      if (mesh.bounds && !opts.noCull) {
        const c = mesh.bounds.center;
        const d = Math.hypot(c[0] - cam[0], c[1] - cam[1], c[2] - cam[2]);
        if (d - (mesh.bounds.radius || 0) > RD) return;
      }

      let contributed = false;
      for (let i = 0; i + 2 < count; i += 3) {
        const vi0 = idx ? idx[i] : i;
        const vi1 = idx ? idx[i + 1] : i + 1;
        const vi2 = idx ? idx[i + 2] : i + 2;
        const idxs = [vi0, vi1, vi2];
        const sx = [0, 0, 0], sy = [0, 0, 0];
        let depth = 0;
        let r = 0, g = 0, b = 0, ao = 0;
        let nx = 0, ny = 0, nz = 0;
        let ok = true;
        for (let k = 0; k < 3; k++) {
          const v = idxs[k];
          const o = v * pStride;
          const x = pos[o], y = pos[o + 1], z = pos[o + 2];
          const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
          const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
          const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
          if (!(cw > 0.08)) { ok = false; break; }
          const vz = mv[2] * x + mv[6] * y + mv[10] * z + mv[14];
          depth += -vz / 3;
          sx[k] = (cx / cw * 0.5 + 0.5) * W;
          sy[k] = (1 - (cy / cw * 0.5 + 0.5)) * H;
          if (col && cStride >= 3) {
            const co = v * cStride;
            r += col[co]; g += col[co + 1]; b += col[co + 2];
            ao += cStride >= 4 ? col[co + 3] : 1;
          } else { r += 1; g += 1; b += 1; ao += 1; }
          const no = v * 3;
          nx += nor[no]; ny += nor[no + 1]; nz += nor[no + 2];
        }
        if (!ok) continue;
        r /= 3; g /= 3; b /= 3; ao = ao / 3;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;

        let fill;
        if (opts.flat) {
          fill = opts.flat;
        } else if (opts.weather) {
          const tint = 0.35 + 0.65 * dayF;
          fill = rgbStr(r * tint, g * tint, b * tint);
        } else {
          const diff = Math.max(0, nx * sun[0] + ny * sun[1] + nz * sun[2]);
          const hemi = 0.5 + 0.5 * ny;
          let light = 0.16 + 0.84 * dayF * (0.38 * hemi + 0.62 * diff);
          light *= 0.45 + 0.55 * clamp(ao, 0, 1);
          const fogF = clamp((depth - RD * 0.45) / Math.max(1, RD * 0.55), 0, 1) * 0.92;
          fill = rgbStr(
            lerp(r * light, fog[0], fogF),
            lerp(g * light, fog[1], fogF),
            lerp(b * light, fog[2], fogF),
          );
        }
        out.push({ d: depth, x0: sx[0], y0: sy[0], x1: sx[1], y1: sy[1], x2: sx[2], y2: sy[2], fill });
        contributed = true;
      }
      if (contributed) calls++;
    };

    const worldMeshes = (f.world && f.world.meshes) || [];
    for (const m of worldMeshes) pushMesh(m, opaque);
    if (f.entityMeshes) for (const m of f.entityMeshes) pushMesh(m, opaque);
    if (f.dynamicMeshes && f.dynamicMeshes !== f.entityMeshes) {
      for (const m of f.dynamicMeshes) pushMesh(m, opaque);
    }
    if (f.weatherMesh) pushMesh(f.weatherMesh, weather, { weather: true, noCull: true });
    if (f.overlayMeshes) {
      for (const list of Object.values(f.overlayMeshes)) {
        if (Array.isArray(list)) for (const m of list) pushMesh(m, flat, { flat: 'rgba(255,255,255,0.92)', noCull: true });
      }
    }

    // --- paint (far to near) ------------------------------------------------
    const paint = (list) => {
      list.sort((a, b) => b.d - a.d);
      for (const t of list) {
        ctx.fillStyle = t.fill;
        ctx.beginPath();
        ctx.moveTo(t.x0, t.y0);
        ctx.lineTo(t.x1, t.y1);
        ctx.lineTo(t.x2, t.y2);
        ctx.closePath();
        ctx.fill();
      }
      return list.length;
    };
    let tris = paint(opaque);
    if (weather.length) {
      ctx.globalAlpha = clamp(f.weatherLevel || 0, 0, 1) * 0.85;
      tris += paint(weather);
      ctx.globalAlpha = 1;
    }
    paint(flat);

    this.stats.drawCalls = calls;
    this.stats.triangles = tris;
    this._slow = (performance.now() - t0) > 45;
  }

  _drawSunDisc(f, sun, dayF, W, H) {
    if (sun[1] < -0.08 || !f.viewRot || !f.proj) return;
    const ctx = this.ctx2d;
    const vs = M.transformDir(f.viewRot, sun[0] * 100, sun[1] * 100, sun[2] * 100);
    const p = f.proj;
    const cx = p[0] * vs[0] + p[4] * vs[1] + p[8] * vs[2] + p[12];
    const cy = p[1] * vs[0] + p[5] * vs[1] + p[9] * vs[2] + p[13];
    const cw = p[3] * vs[0] + p[7] * vs[1] + p[11] * vs[2] + p[15];
    if (!(cw > 0)) return;
    const nx = cx / cw, ny = cy / cw;
    if (Math.abs(nx) > 1.3 || Math.abs(ny) > 1.3) return;
    const x = (nx * 0.5 + 0.5) * W;
    const y = (1 - (ny * 0.5 + 0.5)) * H;
    const R = Math.max(10, H * 0.045);
    const glow = ctx.createRadialGradient(x, y, 0, x, y, R * 3.2);
    glow.addColorStop(0, `rgba(255,244,200,${0.85 * dayF})`);
    glow.addColorStop(0.25, `rgba(255,230,160,${0.35 * dayF})`);
    glow.addColorStop(1, 'rgba(255,230,160,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, R * 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = rgbStr(1, 0.97, 0.85);
    ctx.beginPath();
    ctx.arc(x, y, R * 0.55, 0, Math.PI * 2);
    ctx.fill();
  }
}
