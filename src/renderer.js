// WebGL2 renderer implementing the Iris/OptiFine shaderpack pipeline:
//   shadow -> prepare -> gbuffers (sky/terrain/weather/overlay)
//   -> deferred (clouds/GI/lighting/reflections)
//   -> gbuffers translucent (water/glass)
//   -> composite (fog/TAA/bloom) -> final to screen.
// Anything that fails to compile is replaced by a small built-in fallback
// program for its role so the world always stays explorable.

import * as M from './mat4.js';
import { expandIncludes, translateShader, formatGlslLog } from './glsl.js';
import {
  PROGRAM_STAGES, computeEffectiveSettings, effectiveSettingNumber,
  isStageEnabled, evaluateExpression, parseSettingValue,
} from './pack.js';
import { createAtlasTexture, createSolidTexture, createNoiseTexture, textureFromBytes } from './textures.js';

const FLOAT_FORMATS = new Set(['RGBA16F', 'RGBA32F', 'RGB16F', 'RG16F', 'R16F', 'R11F_G11F_B10F']);
const TYPE_COMPONENTS = new Map();
function typeComponents(gl) {
  if (TYPE_COMPONENTS.size) return TYPE_COMPONENTS;
  const defs = [
    ['FLOAT', 1], ['FLOAT_VEC2', 2], ['FLOAT_VEC3', 3], ['FLOAT_VEC4', 4],
    ['INT', 1], ['INT_VEC2', 2], ['INT_VEC3', 3], ['INT_VEC4', 4],
    ['UNSIGNED_INT', 1], ['UNSIGNED_INT_VEC2', 2], ['UNSIGNED_INT_VEC3', 3], ['UNSIGNED_INT_VEC4', 4],
    ['BOOL', 1], ['BOOL_VEC2', 2], ['BOOL_VEC3', 3], ['BOOL_VEC4', 4],
    ['SAMPLER_2D', 1], ['SAMPLER_CUBE', 1], ['SAMPLER_2D_SHADOW', 1], ['SAMPLER_2D_ARRAY', 1],
  ];
  for (const [n, c] of defs) if (gl[n] !== undefined) TYPE_COMPONENTS.set(gl[n], c);
  return TYPE_COMPONENTS;
}
function isSamplerType(type, gl) {
  return type === gl.SAMPLER_2D || type === gl.SAMPLER_CUBE || type === gl.SAMPLER_2D_SHADOW ||
    type === gl.SAMPLER_2D_ARRAY || type === gl.SAMPLER_2D_MULTISAMPLE || type === gl.INT_SAMPLER_2D || type === gl.UNSIGNED_INT_SAMPLER_2D;
}

function stageClass(stage) {
  if (stage === 'shadow') return 'shadow';
  if (stage === 'prepare') return 'prepare';
  if (stage.startsWith('gbuffers_terrain') || stage === 'gbuffers_block' || stage === 'gbuffers_entities' || stage === 'gbuffers_hand') return 'solid';
  if (stage.includes('translucent') || stage === 'gbuffers_water' || stage === 'gbuffers_hand_water') return 'translucent';
  if (stage === 'gbuffers_weather') return 'weather';
  if (stage === 'gbuffers_skybasic' || stage === 'gbuffers_skytextured' || stage === 'gbuffers_clouds') return 'sky';
  if (stage.startsWith('gbuffers_')) return 'overlay';
  if (stage === 'final') return 'final';
  return 'fullscreen';
}

// --- Built-in fallback shaders -------------------------------------------------
const SIMPLE_VSH = `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 _ivertex;
layout(location = 1) in vec3 _inormal;
layout(location = 2) in vec4 _icolor;
layout(location = 3) in vec4 _itexcoord0;
layout(location = 4) in vec4 _itexcoord1;
layout(location = 9) in vec4 _ient;
layout(location = 10) in vec4 _imidTex;
uniform mat4 _imvMatrix;
uniform mat4 _iprojMatrix;
uniform mat4 _imvpMatrix;
uniform mat3 _inormalMatrix;
uniform mat4 gbufferModelViewInverse;
uniform vec3 cameraPosition;
out vec2 vUv;
out vec2 vLm;
out vec4 vTint;
out vec3 vNormal;
out vec3 vWorld;
out float vMat;
out vec2 vMid;
void main() {
  vec4 vp = _imvMatrix * _ivertex;
  gl_Position = _iprojMatrix * vp;
  vUv = _itexcoord0.xy;
  vLm = _itexcoord1.xy * 1.06667 - 0.03333;
  vTint = _icolor;
  vNormal = mat3(gbufferModelViewInverse) * (_inormalMatrix * _inormal);
  vWorld = (gbufferModelViewInverse * vp).xyz + cameraPosition;
  vMat = _ient.x - 10000.0;
  vMid = _imidTex.xy;
}
`;

const SIMPLE_FS_HEAD = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
in vec2 vLm;
in vec4 vTint;
in vec3 vNormal;
in vec3 vWorld;
in float vMat;
in vec2 vMid;
uniform sampler2D gtexture;
uniform sampler2D colortex0;
uniform sampler2D colortex4;
uniform vec3 _sunDirW;
uniform vec3 _sunColorW;
uniform vec3 _skyColorW;
uniform vec3 _fogColorW;
uniform float _fogDensityW;
vec3 encodeN(vec3 n) {
  n = normalize(n);
  vec3 a = abs(n);
  vec3 p = a;
  if (a.x >= a.y && a.x >= a.z) p = vec3(n.x, n.y, n.z);
  else if (a.y >= a.z) p = vec3(n.x, n.y, n.z);
  float l = abs(n.x) + abs(n.y) + abs(n.z);
  vec3 q = n / max(l, 1e-5);
  vec2 wrapped = (1.0 - abs(q.yx)) * vec2(q.x >= 0.0 ? 1.0 : -1.0, q.y >= 0.0 ? -1.0 : -1.0);
  vec2 e = q.z >= 0.0 ? q.xy : wrapped;
  return e * 0.5 + 0.5;
}
`;

function fallbackFragment(stage, targets) {
  const cls = stageClass(stage);
  const outs = targets.map((t, i) => `layout(location = ${i}) out vec4 _o${i}; /* colortex${t} */`);
  const assignFor = (t, i) => {
    switch (t) {
      case 0:
        if (cls === 'final') return `_o${i} = vec4(pow(c / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722))), vec3(1.0 / 2.2)), 1.0);`;
        if (cls === 'overlay' || cls === 'weather' || cls === 'sky') return `_o${i} = vec4(c, tex.a * vTint.a);`;
        if (cls === 'translucent') return `_o${i} = vec4(c, tex.a);`;
        if (cls === 'fullscreen' || cls === 'prepare') return `_o${i} = vec4(c, tex.a);`;
        return `_o${i} = vec4(c, 1.0);`;
      case 1: return `_o${i} = vec4(encodeN(vNormal), clamp((vMat + 0.5) / 255.0, 0.0, 1.0), 1.0);`;
      case 2: return `_o${i} = vec4(clamp(vLm, 0.0, 1.0), vTint.a, 1.0);`;
      case 3: return `_o${i} = vec4(0.0, 0.0, 0.0, 1.0);`;
      case 4: return `_o${i} = vec4(tex.rgb * vTint.rgb, 1.0);`;
      case 5: return `_o${i} = vec4(c, tex.a);`;
      case 6: return `_o${i} = vec4(skyApprox(), 1.0);`;
      case 7: return `_o${i} = vec4(0.0, 0.0, 0.0, 1.0);`;
      case 8: return `_o${i} = vec4(0.0, 0.0, 0.0, 1.0);`;
      case 9: return `_o${i} = vec4(0.0, 0.0, 0.0, 1.0);`;
      case 10: return `_o${i} = vec4(0.0, 0.0, 0.0, 1.0);`;
      default:
        if (cls === 'shadow') return `_o${i} = vec4(tex.rgb * vTint.rgb, 1.0);`;
        return `_o${i} = vec4(c, 1.0);`;
    }
  };
  const head = SIMPLE_FS_HEAD + `
uniform vec3 cameraPositionW;
vec3 skyApprox() {
  float h = clamp(normalize(vWorld - cameraPositionW).y * 0.5 + 0.5, 0.0, 1.0);
  return mix(_fogColorW, _skyColorW, smoothstep(0.45, 0.75, h));
}
`;
  let mainBody;
  if (cls === 'final') {
    mainBody = `
      vec3 c = texture(colortex0, vUv).rgb;
      ${targets.map(assignFor).join('\n      ')}
    `;
  } else if (cls === 'solid' || cls === 'translucent' || cls === 'overlay' || cls === 'weather' || cls === 'sky') {
    mainBody = `
      vec4 tex = texture(gtexture, vUv) * vTint;
      if (tex.a < 0.02) discard;
      vec3 alb = pow(max(tex.rgb, vec3(0.0)), vec3(2.2));
      float ndl = max(dot(normalize(vNormal), _sunDirW), 0.0);
      vec3 c = alb * (_skyColorW * (0.25 + 0.75 * clamp(vLm.y, 0.0, 1.0)) + _sunColorW * ndl * clamp(vLm.y, 0.0, 1.0));
      if (${cls === 'translucent' ? 'tex.a < 0.99' : 'false'}) c = alb * _skyColorW;
      ${targets.map(assignFor).join('\n      ')}
    `;
  } else if (cls === 'shadow') {
    mainBody = `
      vec4 tex = texture(gtexture, vUv);
      ${targets.map((t, i) => t === 1
        ? `_o${i} = vec4(vMat > 0.5 && vMat < 1.5 ? 1.0 : 0.0, vMat > 12.5 && vMat < 13.5 ? 1.0 : 0.0, 0.0, 1.0);`
        : `_o${i} = vec4(tex.rgb * vTint.rgb, 1.0);`).join('\n      ')}
    `;
  } else if (cls === 'prepare') {
    mainBody = `
      vec4 tex = vec4(1.0);
      vec3 c = skyApprox();
      ${targets.map(assignFor).join('\n      ')}
    `;
  } else { // fullscreen copy-ish
    mainBody = `
      vec4 tex = texture(colortex0, vUv);
      vec3 c = tex.rgb;
      if (c == vec3(0.0)) c = texture(colortex4, vUv).rgb;
      ${targets.map(assignFor).join('\n      ')}
    `;
  }
  // For mask target 1 of translucent: B channel flags water (mat 1).
  return `${head}\n${outs.join('\n')}\nvoid main() {\n${mainBody}\n}\n`;
}

const SIMPLE_DIRECT_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
in vec2 vLm;
in vec4 vTint;
in vec3 vNormal;
in vec3 vWorld;
in float vMat;
in vec2 vMid;
uniform sampler2D gtexture;
uniform vec3 _sunDirW;
uniform vec3 _sunColorW;
uniform vec3 _skyColorW;
uniform vec3 _fogColorW;
uniform float _fogDensityW;
uniform vec3 cameraPositionW;
out vec4 pc;
void main() {
  vec4 tex = texture(gtexture, vUv);
  float alpha = tex.a;
  if (alpha < 0.05) discard;
  vec3 alb = pow(max(tex.rgb * vTint.rgb, vec3(0.0)), vec3(2.2));
  vec3 N = normalize(vNormal);
  float ndl = max(dot(N, _sunDirW), 0.0);
  float skyA = clamp(vLm.y, 0.0, 1.0);
  float ao = vTint.a;
  vec3 col = alb * ((_skyColorW * (0.3 + 0.7 * skyA) + _sunColorW * ndl) * skyA * ao + vec3(0.02));
  float dist = length(vWorld - cameraPositionW);
  float f = 1.0 - exp(-_fogDensityW * dist);
  col = mix(col, _fogColorW, clamp(f, 0.0, 1.0));
  col = col / (1.0 + col);
  pc = vec4(pow(col, vec3(1.0 / 2.2)), alpha);
}
`;

const SIMPLE_SKY_FS = `#version 300 es
precision highp float;
precision highp int;
in vec2 vUv;
in vec2 vLm;
in vec4 vTint;
in vec3 vNormal;
in vec3 vWorld;
in float vMat;
in vec2 vMid;
uniform vec3 _sunDirW;
uniform vec3 _skyColorW;
uniform vec3 _fogColorW;
uniform vec3 cameraPositionW;
out vec4 pc;
void main() {
  vec3 dir = normalize(vWorld - cameraPositionW);
  float h = clamp(dir.y, -1.0, 1.0);
  vec3 col = mix(_fogColorW, _skyColorW, smoothstep(-0.05, 0.45, h));
  float sunAmt = pow(max(dot(dir, _sunDirW), 0.0), 350.0);
  col += vec3(1.0, 0.95, 0.85) * sunAmt * 1.5;
  col = col / (1.0 + col);
  pc = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
}
`;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    // Some mobile webviews reject specific attribute sets (e.g. high-performance
    // power preference); retry with progressively plainer options before giving up.
    this.gl = null;
    const attempts = [
      { antialias: false, depth: true, stencil: false, alpha: false, powerPreference: 'high-performance', preserveDrawingBuffer: false },
      { antialias: false, depth: true, stencil: false, alpha: false, preserveDrawingBuffer: false },
      { antialias: true, depth: true, stencil: false, alpha: false, preserveDrawingBuffer: false },
      { depth: true, stencil: false, alpha: false },
      {},
    ];
    for (const attrs of attempts) {
      try { this.gl = canvas.getContext('webgl2', attrs); } catch { this.gl = null; }
      if (this.gl) break;
    }
    if (!this.gl) throw new Error('WebGL2 is not available in this browser.');
    const gl = this.gl;
    this.extFloat = !!gl.getExtension('EXT_color_buffer_float');
    this.extHalfLinear = !!gl.getExtension('OES_texture_half_float_linear');
    this.extFloatLinear = !!gl.getExtension('OES_texture_float_linear');
    this.maxColorAttachments = gl.getParameter(gl.MAX_COLOR_ATTACHMENTS);
    this.maxDrawBuffers = gl.getParameter(gl.MAX_DRAW_BUFFERS);

    this.atlas = createAtlasTexture(gl);
    this.flatNormal = createSolidTexture(gl, 128, 128, 255, 0);
    this.specularTex = createSolidTexture(gl, 0, 0, 0, 0);
    this.noiseTex = createNoiseTexture(gl);

    this.pack = null;
    this.dimension = 'overworld';
    this.effectiveSettings = new Map();
    this.programs = new Map(); // stage -> entry
    this.diagnostics = [];
    this.simpleMode = false;
    this._ready = false; // true once a pack has finished compiling
    this.simplePrograms = null;

    this.targets = new Map(); // logical name -> {tex, w, h, format, internal}
    this.maxColor = 0;
    this.shadowRes = 1024;
    this.shadowW = 0; this.shadowH = 0;
    this.shadowtex0 = null; this.shadowtex1 = null;
    this.shadowcolor = [null, null];
    this.targetsSize = { w: 0, h: 0 };
    this._targetsDirty = true;
    this.scratch = new Map();
    this.mainFBO = gl.createFramebuffer();
    this.shadowFBO = gl.createFramebuffer();
    this.tempFBO = gl.createFramebuffer();
    this.blitReadFBO = gl.createFramebuffer();
    this.blitDrawFBO = gl.createFramebuffer();
    this.vaoCache = new WeakMap();
    this.bufferCache = new WeakMap();
    this.programSeq = 0;
    this.stats = { drawCalls: 0, triangles: 0, programsOk: 0, programsFallback: 0 };
    this._zeroBuffer = null;

    this.fullscreenMesh = this._makeFullscreenMesh();
    this.skyMesh = this._makeSkyMesh();
    this._resetCustomUniformState();
  }

  _resetCustomUniformState() {
    this.customValues = new Map();
    this._customWarned = new Set();
  }

  // ---------------------------------------------------------------------------
  // Pack loading / program compilation
  // ---------------------------------------------------------------------------
  async loadPack(pack, dimension, profileName, overrides, onProgress = null) {
    this.pack = pack;
    this.dimension = dimension;
    this.profileName = profileName || null;
    this.overrides = overrides || {};
    this.effectiveSettings = computeEffectiveSettings(pack, profileName, overrides);
    this._ready = false;
    this.programs.clear();
    this.diagnostics = [];
    this._resetCustomUniformState();
    this.dirtyTargets();

    // Determine max colortex index referenced.
    let maxColor = 4;
    const scan = (text) => {
      if (!text) return;
      for (const m of text.matchAll(/colortex(\d+)/g)) maxColor = Math.max(maxColor, parseInt(m[1], 10));
    };
    for (const p of pack.files.keys()) if (/\.glsl$/i.test(p) && p.startsWith(pack.root)) scan(pack.getText(p));
    for (const k of pack.formats.formats.keys()) {
      const m = k.match(/colortex(\d+)/); if (m) maxColor = Math.max(maxColor, parseInt(m[1], 10));
    }
    this.maxColor = Math.min(maxColor, 15);

    // Shadow configuration from settings.
    this.shadowRes = Math.round(effectiveSettingNumber(pack, profileName, overrides, 'shadowMapResolution', 2048));
    this.shadowRes = Math.max(256, Math.min(4096, this.shadowRes || 2048));
    this._shadowDirty = true;

    // Noise texture from pack (if any).
    const noisePath = pack.noiseTexturePath();
    if (noisePath) {
      try {
        const bytes = pack.getBinary(noisePath);
        if (bytes) this.noiseTex = await textureFromBytes(this.gl, bytes);
      } catch (e) { /* keep generated noise */ }
    }
    // Custom named textures.
    this.customTextures = new Map();
    for (const [sampler, rel] of pack.textureProps) {
      if (sampler === 'noise') continue;
      const path = `${pack.root}/${rel.replace(/^\//, '')}`;
      const bytes = pack.getBinary(path);
      if (bytes) {
        try { this.customTextures.set(sampler, await textureFromBytes(this.gl, bytes)); } catch (_) {}
      }
    }

    const stages = pack.listProgramStages(dimension);
    const ordered = PROGRAM_STAGES.filter(s => stages.includes(s));
    const compileStart = performance.now();
    const COMPILE_BUDGET_MS = 45000;
    let stageIdx = 0;
    for (const stage of ordered) {
      stageIdx++;
      if (onProgress) onProgress(stage, stageIdx, ordered.length);
      if (performance.now() - compileStart > COMPILE_BUDGET_MS) {
        this._installFallback(stage, `Skipped: shader compilation exceeded the ${COMPILE_BUDGET_MS / 1000}s budget on this device; built-in fallback used for this stage.`);
        continue;
      }
      try {
        await this._compileStage(stage);
      } catch (e) {
        this.diagnostics.push({ stage, ok: false, fallback: false, log: `internal error: ${e.message}` });
      }
      // Yield so the loading UI can repaint progress between heavy compiles.
      await new Promise((r) => setTimeout(r, 0));
    }
    this._ready = true;
    this.stats.programsOk = [...this.programs.values()].filter(p => p.ok).length;
    this.stats.programsFallback = [...this.programs.values()].filter(p => !p.ok && p.program).length;
    return this.diagnostics;
  }

  dirtyTargets() { this._targetsDirty = true; this._shadowDirty = true; }

  // Installs only the built-in fallback program for a stage (no pack compile).
  _installFallback(stage, reason) {
    const pack = this.pack;
    let targets = [0];
    try {
      const files = pack.getProgramFiles(stage, this.dimension);
      if (files.fsh) {
        const { lines } = expandIncludes(pack, files.fsh, this.dimension);
        const text = lines.map((l) => l.text).join('\n');
        const m = text.match(/RENDERTARGETS:\s*([0-9,\s]+)/);
        if (m) targets = m[1].split(',').map((s) => parseInt(s.trim(), 10)).filter(Number.isFinite);
      }
    } catch { /* keep default target */ }
    const fbSrc = fallbackFragment(stage, targets);
    const fb = this._linkProgram(SIMPLE_VSH, fbSrc, null, null, true);
    const entry = {
      stage, id: ++this.programSeq, className: stageClass(stage),
      targets, program: fb.program, ok: false,
      fallback: !!fb.program, log: reason, vshSrc: SIMPLE_VSH, fshSrc: fbSrc,
      uniforms: new Map(), samplerUniforms: [], attribs: [],
    };
    if (fb.program) this._reflect(entry);
    this.programs.set(stage, entry);
    this.diagnostics.push({ stage, ok: false, fallback: !!fb.program, log: reason, targets });
    return entry;
  }

  async _compileStage(stage) {
    const gl = this.gl;
    const pack = this.pack;
    const files = pack.getProgramFiles(stage, this.dimension);
    const kind0 = files.vsh, kind1 = files.fsh;

    let vshSrc = null, fshSrc = null, vshMap = null, fshMap = null, targets = [0], incErrors = [];
    if (kind0) {
      const { lines, errors } = expandIncludes(pack, kind0, this.dimension);
      incErrors.push(...errors.map(e => `${stage}.vsh: ${e}`));
      const t = translateShader(lines, 'vsh', { pack, entryPath: kind0, dimension: this.dimension, effectiveSettings: this.effectiveSettings });
      vshSrc = t.source; vshMap = t.lineMap;
    }
    if (kind1) {
      const { lines, errors } = expandIncludes(pack, kind1, this.dimension);
      incErrors.push(...errors.map(e => `${stage}.fsh: ${e}`));
      const t = translateShader(lines, 'fsh', { pack, entryPath: kind1, dimension: this.dimension, effectiveSettings: this.effectiveSettings });
      fshSrc = t.source; fshMap = t.lineMap; targets = t.renderTargets;
    }
    if (!vshSrc) vshSrc = this._stubVertex(fshSrc || '', stage);
    if (!fshSrc) fshSrc = this._stubFragment(vshSrc, stage);

    const compiled = this._linkProgram(vshSrc, fshSrc, vshMap, fshMap);
    const entry = {
      stage, id: ++this.programSeq, className: stageClass(stage),
      targets, program: compiled.program, ok: !!compiled.program,
      fallback: false, log: '', vshSrc, fshSrc,
      uniforms: new Map(), samplerUniforms: [], attribs: [],
    };
    if (compiled.program) {
      this._reflect(entry);
      if (incErrors.length) entry.log = incErrors.join('\n');
      this.programs.set(stage, entry);
      this.diagnostics.push({ stage, ok: true, fallback: false, log: entry.log, targets });
      return entry;
    }
    // Fallback program for this role.
    const fbSrc = fallbackFragment(stage, targets);
    const fb = this._linkProgram(SIMPLE_VSH, fbSrc, null, null, true);
    entry.log = [...incErrors, compiled.log, fb.log].filter(Boolean).join('\n');
    if (fb.program) {
      entry.program = fb.program;
      entry.fallback = true;
      this._reflect(entry);
    } else {
      entry.program = null;
    }
    this.programs.set(stage, entry);
    this.diagnostics.push({ stage, ok: false, fallback: !!fb.program, log: entry.log, targets });
    return entry;
  }

  _stubVertex(fshSrc, stage) {
    // Declare the same varyings the fragment expects as inputs.
    const ins = [];
    if (fshSrc) {
      for (const m of fshSrc.matchAll(/^\s*(?:layout\s*\([^)]*\)\s*)?in\s+(vec[234]|float|int|uint|bool|mat[234])\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\])?\s*;/gm)) {
        ins.push({ type: m[1], name: m[2] });
      }
    }
    const cls = stageClass(stage);
    const decls = ins.map(i => `out ${i.type} ${i.name};`).join('\n');
    const assigns = ins.map(i => `${i.name} = ${defaultValue(i.type)};`).join('\n');
    return `#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 _ivertex;
layout(location = 3) in vec4 _itexcoord0;
uniform mat4 _imvpMatrix;
${decls}
void main() {
  gl_Position = ${cls === 'fullscreen' || cls === 'final' || cls === 'prepare' ? '_ivertex' : '(_imvpMatrix * _ivertex)'};
  ${assigns}
}
`;
  }

  _stubFragment(vshSrc, stage) {
    const outs = [];
    if (vshSrc) {
      for (const m of vshSrc.matchAll(/^\s*(?:layout\s*\([^)]*\)\s*)?out\s+(vec[234]|float|int|uint|bool|mat[234])\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:\[[^\]]*\])?\s*;/gm)) {
        outs.push({ type: m[1], name: m[2] });
      }
    }
    const decls = outs.map((o, i) => `layout(location = ${i}) out ${o.type} ${o.name};`).join('\n');
    const assigns = outs.map(o => `${o.name} = ${defaultValue(o.type)};`).join('\n');
    return `#version 300 es
precision highp float;
precision highp int;
${decls}
void main() {
  ${assigns}
}
`;
  }

  _compileShader(type, src, lineMap, quiet) {
    const gl = this.gl;
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    const ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS);
    let log = '';
    if (!ok) {
      const raw = gl.getShaderInfoLog(sh) || 'unknown compile error';
      log = quiet ? raw : formatGlslLog(raw, lineMap || []);
    }
    return { shader: sh, ok, log };
  }

  _linkProgram(vshSrc, fshSrc, vshMap, fshMap, quiet = false) {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, vshSrc, vshMap, quiet);
    if (!vs.ok) {
      gl.deleteShader(vs.shader);
      return { program: null, log: `vertex shader:\n${vs.log}` };
    }
    const fs = this._compileShader(gl.FRAGMENT_SHADER, fshSrc, fshMap, quiet);
    if (!fs.ok) {
      gl.deleteShader(vs.shader); gl.deleteShader(fs.shader);
      return { program: null, log: `fragment shader:\n${fs.log}` };
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vs.shader);
    gl.attachShader(prog, fs.shader);
    gl.linkProgram(prog);
    const ok = gl.getProgramParameter(prog, gl.LINK_STATUS);
    let log = '';
    if (!ok) log = gl.getProgramInfoLog(prog) || 'link error';
    gl.deleteShader(vs.shader); gl.deleteShader(fs.shader);
    return { program: ok ? prog : null, log };
  }

  _reflect(entry) {
    const gl = this.gl;
    const p = entry.program;
    const nU = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    entry.uniforms = new Map();
    entry.samplerUniforms = [];
    for (let i = 0; i < nU; i++) {
      const info = gl.getActiveUniform(p, i);
      if (!info) continue;
      const loc = gl.getUniformLocation(p, info.name);
      // NOTE: copy fields explicitly — WebGLActiveInfo properties live on the
      // prototype in Chrome, so {...info} would silently drop `name`.
      entry.uniforms.set(info.name, { name: info.name, type: info.type, size: info.size, location: loc });
      if (isSamplerType(info.type, gl)) entry.samplerUniforms.push({ name: info.name, type: info.type, size: info.size });
    }
    const nA = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    entry.attribs = [];
    for (let i = 0; i < nA; i++) {
      const info = gl.getActiveAttrib(p, i);
      if (!info) continue;
      entry.attribs.push({ name: info.name, type: info.type, size: info.size, location: gl.getAttribLocation(p, info.name) });
    }
  }

  // ---------------------------------------------------------------------------
  // Fallback (direct) pipeline programs
  // ---------------------------------------------------------------------------
  _ensureSimplePrograms() {
    if (this.simplePrograms) return this.simplePrograms;
    const mk = (fs) => {
      const r = this._linkProgram(SIMPLE_VSH, fs, null, null, true);
      if (!r.program) return null;
      const entry = { program: r.program, uniforms: new Map(), samplerUniforms: [], attribs: [], id: ++this.programSeq, targets: [0] };
      this._reflect(entry);
      return entry;
    };
    this.simplePrograms = {
      opaque: mk(SIMPLE_DIRECT_FS),
      water: mk(SIMPLE_DIRECT_FS),
      sky: mk(SIMPLE_SKY_FS),
    };
    return this.simplePrograms;
  }

  // ---------------------------------------------------------------------------
  // Render targets
  // ---------------------------------------------------------------------------
  _formatSpec(token) {
    const gl = this.gl;
    let tok = (token || 'RGBA8').toUpperCase();
    if (FLOAT_FORMATS.has(tok) && !this.extFloat) tok = 'RGBA8';
    switch (tok) {
      case 'RGBA16F': return { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT };
      case 'RGBA32F': return { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT };
      case 'RGB16F': case 'R11F_G11F_B10F': return { internal: gl.R11F_G11F_B10F, format: gl.RGB, type: gl.FLOAT };
      case 'RG16F': return { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT };
      case 'R16F': return { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT };
      case 'RGBA8': default: return { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE };
    }
  }

  _createColorTexture(w, h, token) {
    const gl = this.gl;
    const spec = this._formatSpec(token);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, spec.internal, w, h, 0, spec.format, spec.type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const isFloat = spec.type === gl.HALF_FLOAT || spec.type === gl.FLOAT;
    const canMip = !(isFloat && spec.type === gl.HALF_FLOAT && !this.extHalfLinear) && !(spec.type === gl.FLOAT && !this.extFloatLinear);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return { tex, spec, canMip };
  }

  _createDepthTexture(w, h, nearest = false) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.NONE);
    return tex;
  }

  ensureTargets(w, h) {
    const gl = this.gl;
    if (!this._targetsDirty && this.targetsSize.w === w && this.targetsSize.h === h) return;
    // dispose old
    for (const t of this.targets.values()) { if (t.tex) gl.deleteTexture(t.tex); }
    this.targets.clear();
    this.scratch.clear();
    const defaults = ['RGBA16F', 'RGBA16', 'RGBA8', 'RGBA8', 'RGBA16F', 'RGBA16F', 'RGBA16F', 'R11F_G11F_B10F', 'RGBA16F', 'RGBA16F', 'RGBA16F'];
    for (let i = 0; i <= this.maxColor; i++) {
      const name = `colortex${i}`;
      const token = (this.pack && this.pack.formats.formats.get(name)) || defaults[i] || 'RGBA8';
      const created = this._createColorTexture(w, h, token);
      // colortex0 needs mipmaps for several packs (bloom/TAA exposure)
      this.targets.set(name, { ...created, w, h, token });
    }
    this.depth0 = this._createDepthTexture(w, h, false);
    this.depth1 = this._createDepthTexture(w, h, false);
    this.targetsSize = { w, h };
    this._targetsDirty = false;
    // clear everything once
    const fbo = this.tempFBO;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    for (const [name, t] of this.targets) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.tex, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
      const cc = (this.pack && this.pack.formats.clearColors.get(name)) || [0, 0, 0, 0];
      gl.clearColor(cc[0], cc[1], cc[2], cc[3]);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(0, 0, 0, 0);
    this._persistentClearedFor = null;
  }

  ensureShadowTargets() {
    if (!this._shadowDirty && this.shadowW === this.shadowRes) return;
    const gl = this.gl;
    const res = this.shadowRes;
    if (this.shadowtex0) gl.deleteTexture(this.shadowtex0);
    if (this.shadowtex1) gl.deleteTexture(this.shadowtex1);
    for (const t of this.shadowcolor) if (t) gl.deleteTexture(t.tex || t);
    const nearestDepth = this._settingBool('shadowtex0Nearest', true);
    this.shadowtex0 = this._createDepthTexture(res, res, nearestDepth);
    this.shadowtex1 = this._createDepthTexture(res, res, this._settingBool('shadowtex1Nearest', true));
    this.shadowcolor = [0, 1].map(i => {
      const token = (this.pack && this.pack.formats.formats.get(`shadowcolor${i}`)) || 'RGBA8';
      const created = this._createColorTexture(res, res, token);
      const nm = nearestDepth;
      gl.bindTexture(gl.TEXTURE_2D, created.tex);
      const lin = i === 0 ? this._settingBool('shadowcolor0Nearest', false) : this._settingBool('shadowcolor1Nearest', true);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, lin ? gl.NEAREST : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, lin ? gl.NEAREST : gl.LINEAR);
      void nm;
      return created;
    });
    this.shadowW = this.shadowRes;
    this._shadowDirty = false;
  }

  _settingBool(name, fallback) {
    const v = this.effectiveSettings.get(name);
    if (v === undefined) return fallback;
    if (v === null) return false;
    return v === 'true' || v === '1';
  }

  _settingNumber(name, fallback) {
    const v = this.effectiveSettings.get(name);
    if (v === undefined || v === null) return fallback;
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }

  // ---------------------------------------------------------------------------
  // Buffer / VAO helpers
  // ---------------------------------------------------------------------------
  _bufferFor(mesh, key) {
    let perMesh = this.bufferCache.get(mesh);
    if (!perMesh) { perMesh = new Map(); this.bufferCache.set(mesh, perMesh); }
    const gl = this.gl;
    const data = mesh.attributes[key];
    if (!data) return null;
    const version = mesh.version || 0;
    let rec = perMesh.get(key);
    if (!rec) { rec = { buf: gl.createBuffer(), version: -1 }; perMesh.set(key, rec); }
    const buf = rec.buf;
    if (rec.version !== version || mesh.dynamic) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, data, mesh.dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      rec.version = version;
    }
    return buf;
  }

  _indexBufferFor(mesh) {
    let perMesh = this.bufferCache.get(mesh);
    if (!perMesh) { perMesh = new Map(); this.bufferCache.set(mesh, perMesh); }
    const gl = this.gl;
    let rec = perMesh.get('__indices');
    if (!rec) { rec = { buf: gl.createBuffer(), version: -1 }; perMesh.set('__indices', rec); }
    if (rec.version !== (mesh.version || 0)) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, rec.buf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, mesh.dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      rec.version = mesh.version || 0;
    }
    return rec.buf;
  }

  _aliasForAttrib(name) {
    if (typeof name !== 'string' || !name) return [null, 4];
    const n = name.toLowerCase().replace(/\[\d+\]$/, '');
    if (n === '_ivertex' || n === 'position' || n === 'pos' || n === 'vertex') return ['position', 4];
    if (n === '_inormal' || n === 'normal') return ['normal', 3];
    if (n === '_icolor' || n === 'color' || n === 'colour' || n === 'vertexcolor') return ['color', 4];
    if (n === '_itexcoord0' || n === 'texcoord0' || n === 'uv' || n === 'texcoord' || n === 'mcuv' || n === 'texturecoord') return ['uv', 4];
    if (n === '_itexcoord1' || n === 'texcoord1' || n === 'lmcoord' || n === 'lightmapcoord' || n === 'lightcoord') return ['uv1', 4];
    if (n === '_itexcoord2' || n === 'texcoord2') return ['uv', 4];
    if (n === '_itexcoord3' || n === 'texcoord3') return ['uv1', 4];
    if (n === '_isecondarycolor' || n === 'secondarycolor') return ['color', 4];
    if (n === '_ifogcoord' || n === 'fogcoord') return [null, 1];
    if (n === 'mc_entity' || n === '_ient') return ['entity', 4];
    if (n === 'mc_midtexcoord' || n === '_imidtex' || n === 'midtexcoord') return ['midTex', 4];
    if (n === 'at_midblock' || n === 'midblock') return ['midBlock', 4];
    if (n === 'at_tangent' || n === 'tangent') return ['tangent', 4];
    if (n.includes('midtex')) return ['midTex', 4];
    if (n.includes('midblock')) return ['midBlock', 4];
    if (n.includes('tangent')) return ['tangent', 4];
    if (n.includes('entity')) return ['entity', 4];
    if (n.includes('normal')) return ['normal', 3];
    if (n.includes('color') || n.includes('colour')) return ['color', 4];
    if (n.includes('uv') || n.includes('texcoord') || n.includes('tex')) return ['uv', 4];
    if (n.includes('lightmap') || n.includes('lmcoord')) return ['uv1', 4];
    if (n.includes('fog')) return [null, 1];
    return ['position', 4];
  }

  _vaoFor(mesh, entry) {
    let perMesh = this.vaoCache.get(mesh);
    if (!perMesh) { perMesh = new Map(); this.vaoCache.set(mesh, perMesh); }
    const key = entry.id;
    const cached = perMesh.get(key);
    if (cached && !mesh.dynamic) return cached;
    if (cached && mesh._vaoVersion === (mesh.version || 0)) return cached;
    const gl = this.gl;
    const vao = cached || gl.createVertexArray();
    gl.bindVertexArray(vao);
    const comps = typeComponents(gl);
    if (!this._zeroBuffer) {
      this._zeroBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this._zeroBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 0]), gl.STATIC_DRAW);
    }
    for (const attrib of entry.attribs) {
      const loc = attrib.location;
      if (loc < 0) continue;
      const [attrKey, maxComps] = this._aliasForAttrib(attrib.name);
      const declared = comps.get(attrib.type) || maxComps;
      const size = Math.min(declared, maxComps);
      gl.enableVertexAttribArray(loc);
      const attrBuf = attrKey ? this._bufferFor(mesh, attrKey) : null;
      if (attrBuf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, attrBuf);
        gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      } else {
        gl.bindBuffer(gl.ARRAY_BUFFER, this._zeroBuffer);
        gl.vertexAttribPointer(loc, Math.min(size, 4), gl.FLOAT, false, 0, 0);
      }
    }
    const ib = this._indexBufferFor(mesh);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
    gl.bindVertexArray(null);
    perMesh.set(key, vao);
    if (mesh.dynamic) mesh._vaoVersion = mesh.version || 0;
    return vao;
  }

  _makeFullscreenMesh() {
    const P = new Float32Array([
      -1, -1, 0, 1, 1, -1, 0, 1, 1, 1, 0, 1,
      -1, -1, 0, 1, 1, 1, 0, 1, -1, 1, 0, 1,
    ]);
    const UV = new Float32Array([0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1]);
    const Z3 = new Float32Array(6 * 3);
    const mesh = {
      id: 'fullscreen', dynamic: false, version: 1,
      attributes: {
        position: P, normal: Z3, color: new Float32Array(24).fill(0),
        uv: UV, uv1: UV, entity: new Float32Array(24), midTex: UV,
        midBlock: new Float32Array(24), tangent: new Float32Array(24),
      },
      indices: new Uint32Array(0), indexCount: 0, nonIndexed: 6, bounds: null,
    };
    mesh.attributes.color.fill(1);
    return mesh;
  }

  _makeSkyMesh() {
    // Inward-facing cube shell of directions (drawn depth-test off).
    const dirs = [];
    const face = (normal) => {
      const n = normal;
      const up = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const a = M.VEC.norm(M.VEC.cross(up, n));
      const b = M.VEC.cross(n, a);
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
      for (const [s, t] of corners) {
        const d = M.VEC.norm(M.VEC.add(M.VEC.add(M.VEC.scale(a, s), M.VEC.scale(b, t)), n));
        dirs.push(d);
      }
    };
    face([1, 0, 0]); face([-1, 0, 0]); face([0, 1, 0]); face([0, -1, 0]); face([0, 0, 1]); face([0, 0, -1]);
    const R = 900;
    const pos = new Float32Array(dirs.length * 4);
    const nor = new Float32Array(dirs.length * 3);
    const uv = new Float32Array(dirs.length * 4);
    dirs.forEach((d, i) => {
      pos.set([d[0] * R, d[1] * R, d[2] * R, 1], i * 4);
      nor.set([-d[0], -d[1], -d[2]], i * 3);
      const u = 0.5 + Math.atan2(d[2], d[0]) / (2 * Math.PI);
      const v = 0.5 + Math.asin(M.clamp(d[1], -1, 1)) / Math.PI;
      uv.set([u, v, 0, 1], i * 4);
    });
    return {
      id: 'skybox', dynamic: false, version: 1,
      attributes: {
        position: pos, normal: nor, color: new Float32Array(dirs.length * 4).fill(1),
        uv, uv1: uv, entity: new Float32Array(dirs.length * 4),
        midTex: uv, midBlock: new Float32Array(dirs.length * 4), tangent: new Float32Array(dirs.length * 4),
      },
      indices: new Uint32Array(0), indexCount: 0, nonIndexed: dirs.length, bounds: null,
    };
  }

  // ---------------------------------------------------------------------------
  // Uniform plumbing
  // ---------------------------------------------------------------------------
  _buildUniformValues(f) {
    const gl = this.gl;
    void gl;
    const w = this.targetsSize.w || 1, h = this.targetsSize.h || 1;
    const vals = new Map();
    vals.set('gbufferModelView', f.viewRot);
    vals.set('gbufferModelViewInverse', f.viewRotInv);
    vals.set('gbufferProjection', f.proj);
    vals.set('gbufferProjectionInverse', f.projInv);
    vals.set('gbufferPreviousModelView', f.prevViewRot);
    vals.set('gbufferPreviousProjection', f.prevProj);
    vals.set('shadowModelView', f.shadowView);
    vals.set('shadowModelViewInverse', f.shadowViewInv);
    vals.set('shadowProjection', f.shadowProj);
    vals.set('shadowProjectionInverse', f.shadowProjInv);
    vals.set('cameraPosition', f.cameraPos);
    vals.set('previousCameraPosition', f.prevCameraPos);
    vals.set('sunPosition', f.sunPosView);
    vals.set('moonPosition', f.moonPosView);
    vals.set('shadowLightPosition', f.lightPosView);
    vals.set('fogColor', f.fogColor);
    vals.set('skyColor', f.fogColor);
    vals.set('entityColor', [0, 0, 0, 0]);
    vals.set('lightningBoltPosition', f.lightningBolt || [0, 0, 0, 0]);
    vals.set('skyFlash', f.skyFlash || 0);
    vals.set('viewWidth', w); vals.set('viewHeight', h);
    vals.set('aspectRatio', w / h);
    vals.set('near', f.near); vals.set('far', f.far);
    vals.set('frameTimeCounter', f.time);
    vals.set('frameTime', f.dt);
    vals.set('sunAngle', f.sunAngle);
    vals.set('rainStrength', f.rainStrength);
    vals.set('wetness', f.wetness);
    vals.set('thunderStrength', f.thunder);
    vals.set('blindness', 0);
    vals.set('darknessFactor', 0);
    vals.set('nightVision', f.nightVision ? 1 : 0);
    vals.set('eyeAltitude', f.cameraPos[1]);
    vals.set('centerDepthSmooth', f.centerDepth);
    vals.set('frameCounter', f.frameCounter | 0);
    vals.set('worldTime', f.worldTime | 0);
    vals.set('moonPhase', f.moonPhase | 0);
    vals.set('isEyeInWater', f.isEyeInWater | 0);
    vals.set('heldBlockLightValue', f.heldLight | 0);
    vals.set('heldBlockLightValue2', 0);
    vals.set('heldItemId', 0);
    vals.set('currentRenderedItemId', 0);
    vals.set('entityId', 0);
    vals.set('blockEntityId', 0);
    vals.set('alphaTestRef', 0.5);
    vals.set('eyeBrightnessSmooth', f.eyeBrightness);
    vals.set('biome_precipitation', f.biome.precip | 0);
    vals.set('rainfall', f.biome.rainfall);
    vals.set('biome_name', f.biome.key);
    // Custom uniforms from shaders.properties (evaluated per frame).
    if (this.pack) {
      const ctxValues = new Map(vals);
      for (const [k, v] of this.effectiveSettings) {
        if (!ctxValues.has(k)) ctxValues.set(k, parseSettingValue(v));
      }
      ctxValues.set('is_in_water', f.isEyeInWater === 1 ? 1 : 0);
      ctxValues.set('worldTimeF', f.worldTime);
      const ctx = { values: ctxValues, hasDefine: (n) => this.effectiveSettings.has(n) && this.effectiveSettings.get(n) !== null, state: this.pack.customState, stateKey: '', dt: f.dt };
      for (const cu of this.pack.customUniforms) {
        if (cu.kind === 'uniform' && vals.has(cu.name) && !['biomeHumidity', 'biomeNoRain', 'biomeSnowy'].includes(cu.name)) continue;
        try {
          ctx.stateKey = cu.name;
          const v = evaluateExpression(cu.expr, ctx);
          if (cu.kind === 'variable') ctxValues.set(cu.name, v);
          else vals.set(cu.name, v);
        } catch (e) {
          if (!this._customWarned.has(cu.name)) {
            this._customWarned.add(cu.name);
            this.diagnostics.push({ stage: `uniform.${cu.name}`, ok: false, fallback: false, log: `custom uniform expression failed: ${e.message} (${cu.expr})` });
          }
        }
      }
      // Known biome helpers if the pack didn't define them
      if (this.pack.customUniforms.length === 0) {
        vals.set('biomeHumidity', f.biome.rainfall);
        vals.set('biomeNoRain', f.biome.precip === 1 ? 0 : 1);
        vals.set('biomeSnowy', f.biome.precip === 2 ? 1 : 0);
      }
    }
    return vals;
  }

  _setProgramUniforms(entry, values, compat, drawOverrides) {
    const gl = this.gl;
    gl.useProgram(entry.program);
    for (const [name, info] of entry.uniforms) {
      if (isSamplerType(info.type, gl)) continue;
      const base = name.replace(/\[\d+\]$/, '');
      let v;
      if (drawOverrides && Object.prototype.hasOwnProperty.call(drawOverrides, base)) v = drawOverrides[base];
      else if (compat && Object.prototype.hasOwnProperty.call(compat, base)) v = compat[base];
      else if (values.has(base)) v = values.get(base);
      else continue;
      const loc = info.location;
      if (!loc) continue;
      try {
        switch (info.type) {
          case gl.FLOAT: gl.uniform1f(loc, num(v)); break;
          case gl.FLOAT_VEC2: gl.uniform2f(loc, num(arr(v)[0]), num(arr(v)[1])); break;
          case gl.FLOAT_VEC3: gl.uniform3f(loc, num(arr(v)[0]), num(arr(v)[1]), num(arr(v)[2])); break;
          case gl.FLOAT_VEC4: gl.uniform4f(loc, num(arr(v)[0]), num(arr(v)[1]), num(arr(v)[2]), num(arr(v)[3])); break;
          case gl.INT: case gl.UNSIGNED_INT: case gl.BOOL: gl.uniform1i(loc, (v === true ? 1 : v === false ? 0 : Math.trunc(num(v)))); break;
          case gl.INT_VEC2: gl.uniform2i(loc, Math.trunc(num(arr(v)[0])), Math.trunc(num(arr(v)[1]))); break;
          case gl.INT_VEC3: gl.uniform3i(loc, Math.trunc(num(arr(v)[0])), Math.trunc(num(arr(v)[1])), Math.trunc(num(arr(v)[2]))); break;
          case gl.INT_VEC4: gl.uniform4i(loc, Math.trunc(num(arr(v)[0])), Math.trunc(num(arr(v)[1])), Math.trunc(num(arr(v)[2])), Math.trunc(num(arr(v)[3]))); break;
          case gl.BOOL_VEC2: gl.uniform2i(loc, ...boolArr(arr(v), 2)); break;
          case gl.BOOL_VEC3: gl.uniform3i(loc, ...boolArr(arr(v), 3)); break;
          case gl.BOOL_VEC4: gl.uniform4i(loc, ...boolArr(arr(v), 4)); break;
          case gl.FLOAT_MAT4: case gl.FLOAT_MAT3: case gl.FLOAT_MAT2: {
            // Compat values may be arrays of matrices (e.g. _itextureMatrix
            // is [I,I,I,I]); uniformMatrix*fv needs ONE flat sequence or the
            // call is INVALID_VALUE and the uniform stays zero -- which
            // collapsed every texture coordinate to (0,0) and made the whole
            // scene sample a single black texel.
            let flat = v;
            if (v && v.length && v[0] && typeof v[0] === 'object') {
              const tmp = [];
              for (const m of v) for (let i = 0; i < m.length; i++) tmp.push(m[i]);
              flat = new Float32Array(tmp);
            } else if (v && !ArrayBuffer.isView(v)) flat = new Float32Array(v);
            const fn = info.type === gl.FLOAT_MAT4 ? gl.uniformMatrix4fv : info.type === gl.FLOAT_MAT3 ? gl.uniformMatrix3fv : gl.uniformMatrix2fv;
            fn.call(gl, loc, false, flat);
            break;
          }
          default: break;
        }
      } catch (e) { /* wrong-shaped value; skip */ }
    }
  }

  _resolveSamplerTexture(name) {
    if (typeof name !== 'string' || !name) return this.atlas;
    const n = name.replace(/\[\d+\]$/, '');
    const lower = n.toLowerCase();
    if (/^colortex\d+$/.test(lower)) {
      const t = this.targets.get(lower);
      return t ? t.tex : this.atlas;
    }
    if (lower === 'depthtex0') return this.depth0;
    if (lower === 'depthtex1' || lower === 'depthtex2') return this.depth1;
    if (lower === 'shadowtex0') return this.shadowtex0;
    if (lower === 'shadowtex1') return this.shadowtex1;
    if (lower === 'shadowcolor0') return this.shadowcolor[0] ? this.shadowcolor[0].tex : this.atlas;
    if (lower === 'shadowcolor1') return this.shadowcolor[1] ? this.shadowcolor[1].tex : this.atlas;
    if (lower === 'gtexture' || lower === 'texture' || lower === 'sampler' || lower === 'blocktexture') return this.atlas;
    if (lower === 'noisetex' || lower === 'noise') return this.noiseTex;
    if (lower === 'normals' || lower === 'normaltex' || lower === 'normal') return this.flatNormal;
    if (lower === 'specular' || lower === 'spectex' || lower === 'materialtex') return this.specularTex;
    if (this.customTextures && this.customTextures.has(n)) return this.customTextures.get(n);
    // legacy OptiFine names
    const legacy = { gaux1: 'colortex1', gaux2: 'colortex2', gaux3: 'colortex3', gaux4: 'colortex4' };
    if (legacy[lower]) { const t = this.targets.get(legacy[lower]); return t ? t.tex : this.atlas; }
    return this.atlas;
  }

  _bindSamplers(entry, inputOverrides) {
    const gl = this.gl;
    let unit = 0;
    for (const info of entry.samplerUniforms) {
      const base = info.name.replace(/\[\d+\]$/, '');
      let tex;
      if (inputOverrides && Object.prototype.hasOwnProperty.call(inputOverrides, base)) tex = inputOverrides[base];
      else tex = this._resolveSamplerTexture(base);
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (info.location) gl.uniform1i(info.location, unit);
      unit++;
    }
    gl.activeTexture(gl.TEXTURE0);
    return unit;
  }

  // ---------------------------------------------------------------------------
  // Framebuffer binding helpers
  // ---------------------------------------------------------------------------
  _bindMainFBO(logicalTargets, useDepth) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.mainFBO);
    const drawBuffers = [];
    logicalTargets.forEach((name, i) => {
      const t = this.targets.get(name);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t ? t.tex : null, 0);
      drawBuffers.push(gl.COLOR_ATTACHMENT0 + i);
    });
    for (let i = logicalTargets.length; i < 8; i++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, null, 0);
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, useDepth ? this.depth0 : null, 0);
    gl.drawBuffers(drawBuffers.length ? drawBuffers : [gl.NONE]);
    return drawBuffers.length > 0 && drawBuffers[0] !== gl.NONE ? gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE : true;
  }

  _bindShadowFBO(withColor, depthTex) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFBO);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthTex, 0);
    if (withColor) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.shadowcolor[0].tex, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.shadowcolor[1].tex, 0);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    } else {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, null, 0);
      gl.drawBuffers([gl.NONE]);
    }
  }

  _blendFromProperty(stage, defaultMode) {
    // returns {enabled, groups} where groups[i] = [srcRgb,dstRgb,srcA,dstA]
    const groupsProp = this.pack ? this.pack.blend.get(stage) : null;
    if (groupsProp) {
      if (groupsProp[0] === null) return { enabled: false, groups: null };
      return { enabled: true, groups: groupsProp };
    }
    return { enabled: defaultMode === 'blend', groups: null };
  }

  _applyBlend(stage, defaultMode) {
    const gl = this.gl;
    const { enabled, groups } = this._blendFromProperty(stage, defaultMode);
    if (!enabled) { gl.disable(gl.BLEND); return; }
    gl.enable(gl.BLEND);
    if (groups) {
      const factor = (tok) => BLEND_FACTORS[tok.toUpperCase()] ?? gl.SRC_ALPHA;
      groups.forEach((g, i) => {
        if (!g) return;
        if (g.length >= 4) {
          if (this.maxDrawBuffers > 1 && gl.blendFunci) gl.blendFunci(i, factor(g[0]), factor(g[1]), factor(g[2]), factor(g[3]));
          else if (i === 0) gl.blendFuncSeparate(factor(g[0]), factor(g[1]), factor(g[2]), factor(g[3]));
        }
      });
    } else {
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    }
  }

  _copyColorToScratch(logicalName) {
    const gl = this.gl;
    const src = this.targets.get(logicalName);
    if (!src) return null;
    let scr = this.scratch.get(logicalName);
    if (!scr || scr.w !== src.w || scr.h !== src.h || scr.token !== src.token) {
      if (scr) gl.deleteTexture(scr.tex);
      const created = this._createColorTexture(src.w, src.h, src.token);
      gl.bindTexture(gl.TEXTURE_2D, created.tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      scr = { ...created, w: src.w, h: src.h, token: src.token };
      this.scratch.set(logicalName, scr);
    }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.blitReadFBO);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, src.tex, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.blitDrawFBO);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scr.tex, 0);
    gl.blitFramebuffer(0, 0, src.w, src.h, 0, 0, src.w, src.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return scr.tex;
  }

  _prepareInputOverrides(entry, outputLogical) {
    const overrides = {};
    const outputs = new Set(outputLogical);
    for (const info of entry.samplerUniforms) {
      const base = info.name.replace(/\[\d+\]$/, '');
      if (/^colortex\d+$/.test(base.toLowerCase()) && outputs.has(base.toLowerCase())) {
        if (!overrides[base]) {
          const scr = this._copyColorToScratch(base.toLowerCase());
          if (scr) overrides[base] = scr;
        }
      }
    }
    return Object.keys(overrides).length ? overrides : null;
  }

  // Diagnostic pixel probes: values x100 (HDR clamps at 999), 'X' = NaN/Inf.
  _fmtProbe(px) {
    const f = (v) => (Number.isFinite(v) ? String(Math.max(0, Math.min(999, Math.round(v * 100)))) : 'X');
    return `${f(px[0])},${f(px[1])},${f(px[2])}/${f(px[3])}`;
  }

  _readTexel(tex, x, y) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.tempFBO);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0]);
    const px = new Float32Array(4);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.FLOAT, px);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0);
    return this._fmtProbe(px);
  }

  _probeTexPx(logicalName, x, y) {
    const t = this.targets.get(logicalName);
    return (t && t.tex) ? this._readTexel(t.tex, x, y) : '-';
  }

  _probeTexF(logicalName, fx, fy) {
    const t = this.targets.get(logicalName);
    return (t && t.tex) ? this._readTexel(t.tex, (t.w * fx) | 0, (t.h * fy) | 0) : '-';
  }

  _probeGrid(logicalName) {
    const t = this.targets.get(logicalName);
    if (!t || !t.tex) return '-';
    let best = null, bestScore = -1, written = 0;
    for (const fy of [0.1, 0.3, 0.5, 0.7, 0.9]) {
      for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const s = this._readTexel(t.tex, (t.w * fx) | 0, (t.h * fy) | 0);
        const parts = s.split(/[,/]/).map(Number);
        if (parts.length === 4 && parts.every(Number.isFinite)) {
          if (parts[3] > 3) written++;
          const score = parts[0] + parts[1] + parts[2];
          if (score > bestScore) { bestScore = score; best = s; }
        }
      }
    }
    return `${best || '-'}#${written}`;
  }

  _probeScreen() {
    const gl = this.gl;
    const px = new Float32Array(4);
    gl.readPixels(this.canvas.width >> 1, this.canvas.height >> 1, 1, 1, gl.RGBA, gl.FLOAT, px);
    return this._fmtProbe(px);
  }

  _generateMipmaps(logicalName) {
    const t = this.targets.get(logicalName);
    if (!t || !t.canMip) return;
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    try { gl.generateMipmap(gl.TEXTURE_2D); } catch (_) {}
  }

  _copyDepth0To1() {
    const gl = this.gl;
    const { w, h } = this.targetsSize;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.blitReadFBO);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth0, 0);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.blitDrawFBO);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth1, 0);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
    gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, null, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ---------------------------------------------------------------------------
  // Drawing
  // ---------------------------------------------------------------------------
  _compatMatrices(f, kind) {
    if (kind === 'shadow') {
      const mv = M.multiply(f.shadowView, M.translation(-f.cameraPos[0], -f.cameraPos[1], -f.cameraPos[2]));
      return {
        _imvMatrix: mv, _iprojMatrix: f.shadowProj, _imvpMatrix: M.multiply(f.shadowProj, mv),
        _inormalMatrix: M.normalMatrix3(mv), _itextureMatrix: [M.identity(), M.identity(), M.identity(), M.identity()],
      };
    }
    if (kind === 'sky') {
      return {
        _imvMatrix: f.viewRot, _iprojMatrix: f.proj, _imvpMatrix: M.multiply(f.proj, f.viewRot),
        _inormalMatrix: M.normalMatrix3(f.viewRot), _itextureMatrix: [M.identity(), M.identity(), M.identity(), M.identity()],
      };
    }
    if (kind === 'identity') {
      const I = M.identity();
      return { _imvMatrix: I, _iprojMatrix: I, _imvpMatrix: I, _inormalMatrix: M.normalMatrix3(I), _itextureMatrix: [I, I, I, I] };
    }
    if (kind === 'hand') {
      const I = M.identity();
      return { _imvMatrix: f.handView || I, _iprojMatrix: f.handProj || f.proj, _imvpMatrix: M.multiply(f.handProj || f.proj, f.handView || I), _inormalMatrix: M.normalMatrix3(f.handView || I), _itextureMatrix: [I, I, I, I] };
    }
    const mv = f.modelView; // viewRot * translate(-cam)
    return {
      _imvMatrix: mv, _iprojMatrix: f.proj, _imvpMatrix: M.multiply(f.proj, mv),
      _inormalMatrix: M.normalMatrix3(mv), _itextureMatrix: [M.identity(), M.identity(), M.identity(), M.identity()],
    };
  }

  _drawMeshes(entry, meshes, f, values, opts = {}) {
    const gl = this.gl;
    if (!entry || !entry.program || !meshes) return 0;
    const kind = opts.kind || 'camera';
    const compat = this._compatMatrices(f, kind);
    const planes = opts.planes !== undefined ? opts.planes : f.frustumPlanes;
    const maxDist = opts.maxDist !== undefined ? opts.maxDist : Infinity;
    const cull = opts.cull !== false;
    gl.useProgram(entry.program);
    this._setProgramUniforms(entry, values, compat, opts.uniforms || {});
    this._bindSamplers(entry, opts.inputOverrides || null);
    let drawn = 0;
    for (const mesh of meshes) {
      if (!mesh) continue;
      if (cull && mesh.bounds && planes) {
        const c = mesh.bounds.center;
        if (!M.sphereVisible(planes, c[0], c[1], c[2], mesh.bounds.radius)) continue;
        const d = Math.hypot(c[0] - f.cameraPos[0], c[1] - f.cameraPos[1], c[2] - f.cameraPos[2]) - mesh.bounds.radius;
        if (d > maxDist) continue;
      }
      const vao = this._vaoFor(mesh, entry);
      gl.bindVertexArray(vao);
      if (mesh.nonIndexed) {
        gl.drawArrays(gl.TRIANGLES, 0, mesh.nonIndexed);
        this.stats.triangles += mesh.nonIndexed / 3;
      } else {
        gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0);
        this.stats.triangles += mesh.indexCount / 3;
      }
      this.stats.drawCalls++;
      drawn++;
    }
    gl.bindVertexArray(null);
    return drawn;
  }

  _runFullscreen(stage, f, values, opts = {}) {
    const gl = this.gl;
    const entry = this.programs.get(stage);
    if (!entry || !entry.program) return false;
    const targetsLogical = opts.targets || entry.targets.map(i => `colortex${i}`);
    const inputOverrides = this._prepareInputOverrides(entry, targetsLogical);
    if (opts.screen) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    } else {
      this._bindMainFBO(targetsLogical, false);
      gl.viewport(0, 0, this.targetsSize.w, this.targetsSize.h);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    const compat = this._compatMatrices(f, 'identity');
    gl.useProgram(entry.program);
    this._setProgramUniforms(entry, values, compat, opts.uniforms || {});
    this._bindSamplers(entry, inputOverrides);
    const vao = this._vaoFor(this.fullscreenMesh, entry);
    gl.bindVertexArray(vao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    this.stats.drawCalls++;
    this.stats.triangles += 2;
    gl.bindVertexArray(null);
    return true;
  }

  _stageEnabled(stage, f) {
    const entry = this.programs.get(stage);
    if (!entry) return false;
    if (!isStageEnabled(this.pack, stage, this.dimension, this.effectiveSettings)) return false;
    return true;
  }

  _clearMain() {
    const gl = this.gl;
    const targets = [];
    for (let i = 0; i <= Math.min(4, this.maxColor); i++) targets.push(`colortex${i}`);
    this._bindMainFBO(targets, true);
    gl.viewport(0, 0, this.targetsSize.w, this.targetsSize.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  _renderShadow(f, values, world) {
    const gl = this.gl;
    const entry = this.programs.get('shadow');
    if (!entry || !entry.program || !this._stageEnabled('shadow', f)) return;
    this.ensureShadowTargets();
    const D = f.shadowDistance;
    const shadowPlanes = M.frustumPlanes(M.multiply(f.shadowProj, M.multiply(f.shadowView, M.translation(-f.cameraPos[0], -f.cameraPos[1], -f.cameraPos[2]))));
    const byLayer = (layers) => world.meshes.filter(m => layers.includes(m.layer));
    gl.viewport(0, 0, this.shadowRes, this.shadowRes);
    gl.disable(gl.BLEND);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    // shadowtex0 (+ colors): all casters
    this._bindShadowFBO(true, this.shadowtex0);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    this._drawMeshes(entry, byLayer(['opaque', 'cutout', 'water', 'translucent']), f, values, {
      kind: 'shadow', planes: shadowPlanes, maxDist: D * 1.8, uniforms: { alphaTestRef: 0.1 },
    });
    if (f.dynamicMeshes) {
      for (const dm of f.dynamicMeshes) this._drawMeshes(entry, [dm], f, values, { kind: 'shadow', cull: false, uniforms: { alphaTestRef: 0.1 } });
    }
    // shadowtex1 (depth only): opaque casters
    this._bindShadowFBO(false, this.shadowtex1);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this._drawMeshes(entry, byLayer(['opaque', 'cutout']), f, values, {
      kind: 'shadow', planes: shadowPlanes, maxDist: D * 1.8, uniforms: { alphaTestRef: 0.1 },
    });
  }

  _drawSkyProgram(stage, f, values) {
    const gl = this.gl;
    if (!this._stageEnabled(stage, f)) return;
    const entry = this.programs.get(stage);
    if (!entry || !entry.program) return;
    this._bindMainFBO(entry.targets.map(i => `colortex${i}`), true);
    gl.viewport(0, 0, this.targetsSize.w, this.targetsSize.h);
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    this._drawMeshes(entry, [this.skyMesh], f, values, { kind: 'sky', cull: false, uniforms: { alphaTestRef: 0 } });
  }

  _drawLayer(stage, layerMeshes, f, values, opts = {}) {
    const gl = this.gl;
    if (!this._stageEnabled(stage, f)) return 0;
    const entry = this.programs.get(stage);
    if (!entry || !entry.program || !layerMeshes.length) return 0;
    const targetsLogical = entry.targets.map(i => `colortex${i}`);
    this._bindMainFBO(targetsLogical, true);
    gl.viewport(0, 0, this.targetsSize.w, this.targetsSize.h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(opts.depthWrite !== false);
    if (opts.cull === false) gl.disable(gl.CULL_FACE); else { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); }
    this._applyBlend(stage, opts.blend || 'off');
    const drawn = this._drawMeshes(entry, layerMeshes, f, values, {
      kind: opts.kind || 'camera',
      planes: opts.planes,
      maxDist: opts.maxDist,
      uniforms: opts.uniforms || {},
      cull: false, // already sphere-culled below by _drawMeshes planes default
    });
    gl.depthMask(true);
    return drawn;
  }

  // ---------------------------------------------------------------------------
  // Main render
  // ---------------------------------------------------------------------------
  render(f) {
    // Nothing to draw with until a pack has finished compiling (the app loop
    // runs concurrently with loadPack); simple mode compiles lazily instead.
    if (!this._ready && !this.simpleMode) return;
    const gl = this.gl;
    this.stats.drawCalls = 0;
    this.stats.triangles = 0;
    const w = this.canvas.width, h = this.canvas.height;
    this.ensureTargets(w, h);
    f.viewWidth = w; f.viewHeight = h;
    const values = this._buildUniformValues(f);
    const probe = ((f.frameCounter % 30) === 0) ? {} : null;

    if (this.simpleMode || !this.pack || this.programs.size === 0 || f.forceSimple) {
      this._renderSimple(f, values);
      return;
    }

    const world = f.world;
    const renderDist = f.renderDistance;

    // Shadow + prepare
    this._renderShadow(f, values, world);
    if (this._stageEnabled('prepare', f)) {
      this._runFullscreen('prepare', f, values, { targets: ['colortex6'] });
      if (probe) { probe.c6 = this._probeTexPx('colortex6', 128, 64); probe.c6L = this._probeTexPx('colortex6', 0, 130); probe.at = this._readTexel(this.atlas, 16, 496); }
    }

    // Clear gbuffer
    this._clearMain();

    // Sky
    this._drawSkyProgram('gbuffers_skybasic', f, values);
    this._drawSkyProgram('gbuffers_skytextured', f, values);
    const cloudsProp = this.pack.properties.get('clouds');
    if (cloudsProp && cloudsProp.toLowerCase() !== 'off') this._drawSkyProgram('gbuffers_clouds', f, values);

    const byLayer = (l) => world.meshes.filter(m => m.layer === l);
    const opaque = byLayer('opaque');
    const cutout = byLayer('cutout');
    const water = byLayer('water');
    const translucent = byLayer('translucent');

    // Opaque terrain (+ cutout plants/glass)
    this._drawLayer('gbuffers_terrain', opaque, f, values, { depthWrite: true, maxDist: renderDist, uniforms: { alphaTestRef: 0.5 } });
    this._drawLayer('gbuffers_terrain', cutout, f, values, { depthWrite: true, cull: false, maxDist: renderDist, uniforms: { alphaTestRef: 0.5 } });
    // Damaged block overlay
    if (f.damagedMesh) this._drawLayer('gbuffers_damagedblock', [f.damagedMesh], f, values, { depthWrite: false, cull: false, blend: 'blend', uniforms: { alphaTestRef: 0 } });
    // Block entities / portal frames (dynamic statics from main)
    if (f.blockEntityMeshes?.length) this._drawLayer('gbuffers_block', f.blockEntityMeshes, f, values, { depthWrite: true, maxDist: renderDist, uniforms: { alphaTestRef: 0.5, entityColor: [0, 0, 0, 0] } });
    // Entities (opaque)
    if (f.entityMeshes?.length) this._drawLayer('gbuffers_entities', f.entityMeshes, f, values, { depthWrite: true, cull: false, uniforms: { alphaTestRef: 0.1, entityColor: [0, 0, 0, 0] } });
    if (f.entityMeshes?.length) this._drawLayer('gbuffers_entities_translucent', [], f, values, {}); // ordering marker (no-op if none)
    // Basic/textured overlays (pre-deferred, premultiplied)
    const overlayStages = ['gbuffers_beaconbeam', 'gbuffers_armor_glint', 'gbuffers_spidereyes', 'gbuffers_lightning', 'gbuffers_textured', 'gbuffers_textured_lit', 'gbuffers_basic', 'gbuffers_line'];
    for (const st of overlayStages) {
      const meshes = f.overlayMeshes && f.overlayMeshes[st];
      if (meshes && meshes.length) this._drawLayer(st, meshes, f, values, { depthWrite: false, cull: false, blend: 'blend', uniforms: { alphaTestRef: 0 } });
    }
    // Hand (opaque, squeezed depth)
    if (f.handMeshes?.length) {
      this._drawLayer('gbuffers_hand', f.handMeshes, f, values, { depthWrite: true, cull: false, kind: 'hand', uniforms: { alphaTestRef: 0.1 } });
    }
    // Weather (pre-deferred overlay)
    if (f.weatherMesh && f.weatherLevel > 0.01) {
      this._drawLayer('gbuffers_weather', [f.weatherMesh], f, values, { depthWrite: false, cull: false, blend: 'blend', uniforms: { alphaTestRef: 0 } });
    }

    if (probe) probe.c4 = this._probeGrid('colortex4');
    // depthtex1 = opaque depth copy
    this._copyDepth0To1();

    // Deferred chain
    for (const st of ['deferred', 'deferred1', 'deferred2', 'deferred3']) {
      if (this._stageEnabled(st, f)) this._runFullscreen(st, f, values, {});
    }

    // Translucent (after deferred: samples lit opaque colortex4)
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(false);
    if (translucent.length) {
      this._drawLayer('gbuffers_block_translucent', translucent, f, values, { depthWrite: false, cull: false, blend: 'blend', maxDist: renderDist, uniforms: { alphaTestRef: 0.01 } });
    }
    if (f.translucentEntityMeshes?.length) {
      this._drawLayer('gbuffers_entities_translucent', f.translucentEntityMeshes, f, values, { depthWrite: false, cull: false, blend: 'blend', uniforms: { alphaTestRef: 0.01, entityColor: [0, 0, 0, 0] } });
    }
    if (water.length) {
      this._drawLayer('gbuffers_water', water, f, values, { depthWrite: false, cull: false, blend: 'blend', maxDist: renderDist, uniforms: { alphaTestRef: 0.01 } });
    }
    if (f.handWaterMeshes?.length) {
      this._drawLayer('gbuffers_hand_water', f.handWaterMeshes, f, values, { depthWrite: false, cull: false, planes: null, kind: 'hand', blend: 'blend', uniforms: { alphaTestRef: 0.01 } });
    }
    gl.depthMask(true);

    // Composite chain
    if (this._stageEnabled('composite', f)) this._runFullscreen('composite', f, values, {});
    this._generateMipmaps('colortex0');
    if (this._stageEnabled('composite1', f)) this._runFullscreen('composite1', f, values, {});
    this._generateMipmaps('colortex0');
    if (this._stageEnabled('composite2', f)) this._runFullscreen('composite2', f, values, {});
    if (this._stageEnabled('composite3', f)) this._runFullscreen('composite3', f, values, {});

    // Final to screen. A program-less 'final' stage (real + fallback both
    // failed to link) must never leave the canvas black: fall back to a
    // direct colortex0 blit.
    if (probe) probe.c0 = this._probeGrid('colortex0');
    let finalDrew = false;
    if (this._stageEnabled('final', f)) {
      finalDrew = this._runFullscreen('final', f, values, { screen: true });
    }
    if (!finalDrew) this._blitColortex0ToScreen(values);
    if (probe) {
      probe.scr = this._probeScreen();
      this.stats.probe = `OK${this.stats.programsOk ?? '?'} FB${this.stats.programsFallback ?? '?'} at:${probe.at || '-'} c6:${probe.c6 || '-'} L:${probe.c6L || '-'} c4g:${probe.c4 || '-'} c0g:${probe.c0 || '-'} scr:${probe.scr}`;
    }
    gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  _blitColortex0ToScreen(values) {
    const gl = this.gl;
    // Use a tiny built-in copy program via fullscreen fallback class 'final'
    if (!this._copyProgram) {
      const vs = `#version 300 es
precision highp float;
in vec4 _ivertex;
in vec4 _itexcoord0;
out vec2 vUv;
void main() { vUv = _itexcoord0.xy; gl_Position = _ivertex; }
`;
      const fs = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D colortex0;
layout(location = 0) out vec4 pc;
void main() { pc = texture(colortex0, vUv); }
`;
      const r = this._linkProgram(vs, fs, null, null, true);
      if (r.program) {
        this._copyProgram = { program: r.program, uniforms: new Map(), samplerUniforms: [], attribs: [], id: ++this.programSeq, targets: [0] };
        this._reflect(this._copyProgram);
      }
    }
    if (!this._copyProgram) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    const compat = this._compatMatrices({ viewRot: M.identity(), proj: M.identity(), cameraPos: [0, 0, 0] }, 'identity');
    gl.useProgram(this._copyProgram.program);
    this._setProgramUniforms(this._copyProgram, values, compat, {});
    this._bindSamplers(this._copyProgram, null);
    gl.bindVertexArray(this._vaoFor(this.fullscreenMesh, this._copyProgram));
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  _renderSimple(f, values) {
    const gl = this.gl;
    const simple = this._ensureSimplePrograms();
    if (!simple.opaque) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.clearColor(0.05, 0.08, 0.12, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      return;
    }
    const world = f.world;
    const sunCol = f.simpleSunColor || [1.2, 1.1, 0.95];
    const skyCol = f.simpleSkyColor || [0.35, 0.5, 0.75];
    const fogCol = f.simpleFogColor || [0.65, 0.75, 0.85];
    const extra = {
      _sunDirW: f.lightDir, _sunColorW: sunCol, _skyColorW: skyCol,
      _fogColorW: fogCol, _fogDensityW: f.simpleFogDensity ?? 0.0035,
      cameraPositionW: f.cameraPos,
      gbufferModelViewInverse: f.viewRotInv, cameraPosition: f.cameraPos,
    };
    const vals = new Map(values);
    for (const [k, v] of Object.entries(extra)) vals.set(k, v);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.disable(gl.BLEND);
    // sky
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.disable(gl.CULL_FACE);
    if (simple.sky) this._drawMeshes(simple.sky, [this.skyMesh], f, vals, { kind: 'sky', cull: false });
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.enable(gl.CULL_FACE);
    const compatVals = vals;
    void compatVals;
    const drawSimpleLayer = (entry, meshes, opts = {}) => {
      if (!entry || !meshes.length) return;
      const compat = this._compatMatrices(f, 'camera');
      gl.useProgram(entry.program);
      this._setProgramUniforms(entry, vals, compat, {});
      this._bindSamplers(entry, null);
      for (const mesh of meshes) {
        if (mesh.bounds && f.frustumPlanes) {
          const c = mesh.bounds.center;
          if (!M.sphereVisible(f.frustumPlanes, c[0], c[1], c[2], mesh.bounds.radius)) continue;
          const d = Math.hypot(c[0] - f.cameraPos[0], c[1] - f.cameraPos[1], c[2] - f.cameraPos[2]) - mesh.bounds.radius;
          if (d > (opts.maxDist ?? Infinity)) continue;
        }
        gl.bindVertexArray(this._vaoFor(mesh, entry));
        if (mesh.nonIndexed) { gl.drawArrays(gl.TRIANGLES, 0, mesh.nonIndexed); this.stats.triangles += mesh.nonIndexed / 3; }
        else { gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_INT, 0); this.stats.triangles += mesh.indexCount / 3; }
        this.stats.drawCalls++;
      }
      gl.bindVertexArray(null);
    };
    const byLayer = (l) => world.meshes.filter(m => m.layer === l);
    drawSimpleLayer(simple.opaque, byLayer('opaque'), { maxDist: f.renderDistance });
    drawSimpleLayer(simple.opaque, byLayer('cutout'), { maxDist: f.renderDistance });
    if (f.entityMeshes?.length) drawSimpleLayer(simple.opaque, f.entityMeshes, {});
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    drawSimpleLayer(simple.water, byLayer('water'), { maxDist: f.renderDistance });
    drawSimpleLayer(simple.water, byLayer('translucent'), { maxDist: f.renderDistance });
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  // Direct clear for when WebGL works but nothing else does.
  clearFallback(rgba) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.clearColor(rgba[0], rgba[1], rgba[2], rgba[3]);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }
}

function num(v) { return typeof v === 'number' ? v : (v === true ? 1 : v === false ? 0 : parseFloat(v) || 0); }
function arr(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object' && v.length !== undefined) return Array.from(v);
  return [num(v), 0, 0, 0];
}
function boolArr(a, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(a[i] ? 1 : 0);
  return out;
}
function defaultValue(type) {
  switch (type) {
    case 'float': case 'int': case 'uint': case 'bool': return '0';
    case 'vec2': return 'vec2(0.0)';
    case 'vec3': return 'vec3(0.0)';
    case 'vec4': return 'vec4(0.0)';
    case 'mat4': return 'mat4(1.0)';
    case 'mat3': return 'mat3(1.0)';
    case 'mat2': return 'mat2(1.0)';
    default: return '0.0';
  }
}

const BLEND_FACTORS = {}; // filled lazily in _applyBlend via closure? (populated below once)
function fillBlendFactors(gl) {
  const names = ['ZERO', 'ONE', 'SRC_COLOR', 'ONE_MINUS_SRC_COLOR', 'DST_COLOR', 'ONE_MINUS_DST_COLOR',
    'SRC_ALPHA', 'ONE_MINUS_SRC_ALPHA', 'DST_ALPHA', 'ONE_MINUS_DST_ALPHA', 'SRC_ALPHA_SATURATE',
    'CONSTANT_COLOR', 'ONE_MINUS_CONSTANT_COLOR', 'CONSTANT_ALPHA', 'ONE_MINUS_CONSTANT_ALPHA'];
  for (const n of names) if (gl[n] !== undefined) BLEND_FACTORS[n] = gl[n];
}
// Patch: ensure factors exist (called from Renderer constructor through prototype hack)
const _origApplyBlend = Renderer.prototype._applyBlend;
Renderer.prototype._applyBlend = function (stage, defaultMode) {
  if (!Object.keys(BLEND_FACTORS).length) fillBlendFactors(this.gl);
  return _origApplyBlend.call(this, stage, defaultMode);
};
