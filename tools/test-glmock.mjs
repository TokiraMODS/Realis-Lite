// Headless WebGL regression test: drives the real app (main.js) with a mock
// WebGL2 context whose reflection objects mimic Chrome's WebGLActiveInfo
// (name/type/size on the prototype, NOT own-enumerable — spreading them with
// {...info} silently drops `name`, which previously crashed every frame).
// Asserts: pack compiles, frames render with draw calls, zero render errors.
//
//   node tools/test-glmock.mjs     (takes ~15s: generates/compiles everything)
import { readFileSync } from 'node:fs';

const errors = [];
const origErr = console.error;
console.error = (...a) => { errors.push(a.map((x) => (x && x.stack ? x.stack : String(x))).join(' ')); };

const grad = { addColorStop() {} };
const ctx2d = new Proxy({}, {
  get(t, p) {
    if (p === 'createLinearGradient' || p === 'createRadialGradient') return () => grad;
    if (p === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
    if (p === 'createPattern') return () => ({});
    if (p === 'measureText') return () => ({ width: 0 });
    if (typeof p === 'string') return t[p] !== undefined ? t[p] : (() => {});
    return undefined;
  },
  set(t, p, v) { t[p] = v; return true; },
});

class ActiveInfo {
  constructor(name, type, size) { this._n = name; this._t = type; this._s = size; }
  get name() { return this._n; } get type() { return this._t; } get size() { return this._s; }
}
const C = {}; let nextConst = 1000;
const U = [
  ['gbufferModelView', 'FLOAT_MAT4'], ['gbufferModelViewInverse', 'FLOAT_MAT4'], ['gbufferProjection', 'FLOAT_MAT4'],
  ['gbufferProjectionInverse', 'FLOAT_MAT4'], ['shadowModelView', 'FLOAT_MAT4'], ['shadowModelViewInverse', 'FLOAT_MAT4'],
  ['shadowProjection', 'FLOAT_MAT4'], ['shadowProjectionInverse', 'FLOAT_MAT4'],
  ['gbufferPreviousModelView', 'FLOAT_MAT4'], ['gbufferPreviousProjection', 'FLOAT_MAT4'],
  ['cameraPosition', 'FLOAT_VEC3'], ['sunPosition', 'FLOAT_VEC3'], ['moonPosition', 'FLOAT_VEC3'],
  ['shadowLightPosition', 'FLOAT_VEC3'], ['fogColor', 'FLOAT_VEC3'], ['previousCameraPosition', 'FLOAT_VEC3'],
  ['viewWidth', 'FLOAT'], ['viewHeight', 'FLOAT'], ['frameTimeCounter', 'FLOAT'], ['frameTime', 'FLOAT'],
  ['sunAngle', 'FLOAT'], ['rainStrength', 'FLOAT'], ['wetness', 'FLOAT'], ['near', 'FLOAT'], ['far', 'FLOAT'],
  ['aspectRatio', 'FLOAT'], ['alphaTestRef', 'FLOAT'], ['centerDepthSmooth', 'FLOAT'],
  ['frameCounter', 'INT'], ['worldTime', 'INT'], ['isEyeInWater', 'INT'], ['moonPhase', 'INT'],
  ['colortex0', 'SAMPLER_2D'], ['colortex1', 'SAMPLER_2D'], ['colortex2', 'SAMPLER_2D'], ['colortex3', 'SAMPLER_2D'],
  ['colortex4', 'SAMPLER_2D'], ['colortex5', 'SAMPLER_2D'], ['colortex6', 'SAMPLER_2D'], ['colortex7', 'SAMPLER_2D'],
  ['colortex8', 'SAMPLER_2D'], ['colortex9', 'SAMPLER_2D'], ['colortex10', 'SAMPLER_2D'],
  ['depthtex0', 'SAMPLER_2D'], ['depthtex1', 'SAMPLER_2D'], ['shadowtex0', 'SAMPLER_2D'],
  ['shadowcolor0', 'SAMPLER_2D'], ['gtexture', 'SAMPLER_2D'], ['noisetex', 'SAMPLER_2D'],
].map(([name, type]) => ({ name, type }));
const A = [
  ['_ivertex', 'FLOAT_VEC4'], ['_inormal', 'FLOAT_VEC3'], ['_icolor', 'FLOAT_VEC4'],
  ['_itexcoord0', 'FLOAT_VEC4'], ['_itexcoord1', 'FLOAT_VEC4'], ['_ient', 'FLOAT_VEC4'],
  ['_imidtex', 'FLOAT_VEC4'], ['_imidblock', 'FLOAT_VEC4'], ['at_tangent', 'FLOAT_VEC4'], ['mc_Entity', 'FLOAT_VEC4'],
].map(([name, type]) => ({ name, type }));
const GLBUF = new Set(), GLTEX = new Set(), GLFBO = new Set(), GLVAO = new Set(), GLRB = new Set();
const glTarget = {
  canvas: null,
  getParameter(p) {
    if (p === C.MAX_VIEWPORT_DIMENSIONS) return [4096, 4096];
    if (p === C.MAX_COLOR_ATTACHMENTS) return 8;
    if (p === C.MAX_DRAW_BUFFERS) return 8;
    return 4096;
  },
  getExtension() { return {}; },
  getContextAttributes() { return {}; },
  getSupportedExtensions() { return []; },
  getShaderPrecisionFormat() { return { rangeMin: 1, rangeMax: 1, precision: 127 }; },
  createShader() { return {}; }, createProgram() { return { __ul: new Map(), __al: new Map() }; },
  createBuffer() { const b = {}; GLBUF.add(b); return b; },
  createTexture() { const t = {}; GLTEX.add(t); return t; },
  createFramebuffer() { const f = {}; GLFBO.add(f); return f; },
  createVertexArray() { const v = {}; GLVAO.add(v); return v; },
  createRenderbuffer() { const r = {}; GLRB.add(r); return r; },
  // Chrome-style type validation on binds (catches record-vs-buffer bugs):
  bindBuffer(t, b) { if (b != null && !GLBUF.has(b)) throw new TypeError("Failed to execute 'bindBuffer' on 'WebGLRenderingContext': parameter 2 is not of type 'WebGLBuffer'."); },
  bindTexture(t, tx) { if (tx != null && !GLTEX.has(tx)) throw new TypeError("Failed to execute 'bindTexture' on 'WebGLRenderingContext': parameter 2 is not of type 'WebGLTexture'."); },
  bindFramebuffer(t, f) { if (f != null && !GLFBO.has(f)) throw new TypeError("Failed to execute 'bindFramebuffer' on 'WebGLRenderingContext': parameter 2 is not of type 'WebGLFramebuffer'."); },
  bindVertexArray(v) { if (v != null && !GLVAO.has(v)) throw new TypeError("Failed to execute 'bindVertexArray' on 'WebGLRenderingContext': parameter 1 is not of type 'WebGLVertexArrayObject'."); },
  bindRenderbuffer(t, r) { if (r != null && !GLRB.has(r)) throw new TypeError("Failed to execute 'bindRenderbuffer' on 'WebGLRenderingContext': parameter 2 is not of type 'WebGLRenderbuffer'."); },
  getShaderParameter() { return true; },
  getProgramParameter(pr, p) {
    if (p === C.ACTIVE_UNIFORMS) return U.length;
    if (p === C.ACTIVE_ATTRIBUTES) return A.length;
    return true;
  },
  getActiveUniform(pr, i) { const u = U[i]; return u ? new ActiveInfo(u.name, C[u.type], 1) : null; },
  getActiveAttrib(pr, i) { const a = A[i]; return a ? new ActiveInfo(a.name, C[a.type], 1) : null; },
  getUniformLocation(pr, name) { if (!pr.__ul.has(name)) pr.__ul.set(name, { name }); return pr.__ul.get(name); },
  getAttribLocation(pr, name) { if (!pr.__al.has(name)) pr.__al.set(name, pr.__al.size); return pr.__al.get(name); },
  getShaderInfoLog() { return ''; }, getProgramInfoLog() { return ''; },
  checkFramebufferStatus() { return C.FRAMEBUFFER_COMPLETE; },
};
const mockGL = new Proxy(glTarget, {
  get(t, p) {
    if (p in t) return t[p];
    if (typeof p !== 'string') return undefined;
    if (/^[A-Z0-9_]+$/.test(p)) { if (!(p in C)) C[p] = nextConst++; return C[p]; }
    return () => {};
  },
  set() { return true; },
});

function makeEl(tag = 'div') {
  return {
    tagName: tag.toUpperCase(), children: [], dataset: {}, style: {}, textContent: '', innerHTML: '',
    value: '', hidden: false, checked: false, selectedIndex: 0, title: '',
    classList: {
      _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, f) { f ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); },
    },
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { this.children.push(c); if (this.tagName === 'SELECT') this.options.push(c); },
    append(...cs) { for (const c of cs) this.appendChild(c); },
    setPointerCapture() {}, releasePointerCapture() {},
    querySelectorAll: () => [], querySelector: () => null,
    getContext: (t) => (t === 'webgl2' ? mockGL : ctx2d),
    clientWidth: 800, clientHeight: 600, width: 300, height: 150, options: [],
    requestFullscreen: async () => {},
  };
}
const elems = new Map();
const canvasEl = makeEl('canvas');
mockGL.canvas = canvasEl;
globalThis.document = {
  getElementById: (id) => { if (id === 'gl') return canvasEl; if (!elems.has(id)) elems.set(id, makeEl('div')); return elems.get(id); },
  createElement: (t) => makeEl(t),
  querySelectorAll: () => [], addEventListener() {}, body: makeEl('body'), activeElement: null,
};
let rafQueue = [];
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.location = { search: '', href: 'http://localhost:5173/' };
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
globalThis.requestAnimationFrame = (cb) => { rafQueue.push(cb); return rafQueue.length; };
const zipBuf = readFileSync(new URL('../Realis_v1.2.zip', import.meta.url));
globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => zipBuf.buffer.slice(zipBuf.byteOffset, zipBuf.byteOffset + zipBuf.byteLength) });
if (typeof globalThis.createImageBitmap !== 'function') globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

const t0 = Date.now();
await import(new URL('../src/main.js', import.meta.url).href);
let ts = 1000, frames = 0;
const deadline = Date.now() + 150000;
const callsNow = () => parseInt(elems.get('statCalls')?.textContent || '', 10) || 0;
while (Date.now() < deadline && !(frames >= 15 && callsNow() > 0)) {
  if (rafQueue.length) {
    const cbs = rafQueue; rafQueue = []; ts += 33;
    for (const cb of cbs) {
      try { cb(ts); frames++; } catch (e) { errors.push('HARNESS-CAUGHT: ' + e.stack); }
    }
    if (errors.some((e) => e.includes('HARNESS-CAUGHT'))) break;
    // Pace frames in real time so async pack compilation can progress.
    await new Promise((r) => setTimeout(r, 30));
  } else await new Promise((r) => setTimeout(r, 60));
}
if (errors.length && !errors.some((e) => e.includes('render error') || e.includes('frame error'))) {
  console.log('first captured console.error:\n' + errors[0].split('\n').slice(0, 6).join('\n'));
}
console.error = origErr;
const statCalls = elems.get('statCalls')?.textContent || '';
const statPack = elems.get('statPack')?.textContent || '';
console.log(`glmock test: ${frames} frames in ${Date.now() - t0}ms | statCalls="${statCalls}" statPack="${statPack}"`);
const renderErrs = errors.filter((e) => e.includes('render error') || e.includes('frame error') || e.includes('HARNESS-CAUGHT'));
console.log(`render/frame errors captured: ${renderErrs.length}`);
for (const e of renderErrs.slice(0, 2)) console.log('---\n' + e.split('\n').slice(0, 8).join('\n'));
const calls = parseInt(statCalls, 10) || 0;
const ok = calls > 0 && renderErrs.length === 0;
console.log(ok ? 'GL MOCK TEST PASSED' : 'GL MOCK TEST FAILED');
process.exit(ok ? 0 : 1);
