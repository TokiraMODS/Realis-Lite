// Shader pack container + OptiFine/Iris metadata parsing
// (shaders.properties, lang files, settings, profiles, blend states,
// render-target formats, custom uniform expressions).

import { normalizePath } from './zip.js';

export const PROGRAM_STAGES = [
  'shadow', 'prepare',
  'gbuffers_skybasic', 'gbuffers_skytextured', 'gbuffers_clouds',
  'gbuffers_terrain', 'gbuffers_damagedblock', 'gbuffers_block', 'gbuffers_entities',
  'gbuffers_block_translucent', 'gbuffers_entities_translucent',
  'gbuffers_weather', 'gbuffers_hand_water', 'gbuffers_hand',
  'gbuffers_basic', 'gbuffers_textured', 'gbuffers_textured_lit',
  'gbuffers_beaconbeam', 'gbuffers_armor_glint', 'gbuffers_spidereyes', 'gbuffers_lightning', 'gbuffers_line',
  'deferred', 'deferred1', 'deferred2', 'deferred3',
  'composite', 'composite1', 'composite2', 'composite3', 'final',
];
const STAGE_SET = new Set(PROGRAM_STAGES);
const VEXTS = ['vsh', 'vert', 'vs'];
const FEXTS = ['fsh', 'frag', 'fs'];

export class ShaderPack {
  /**
   * @param {Array<{name:string, data:Uint8Array}>} entries  files of the pack (any nesting)
   * @param {string} displayName
   */
  constructor(entries, displayName = 'Shader pack') {
    this.name = displayName;
    this.files = new Map();       // normalized path -> Uint8Array
    this.lowerIndex = new Map();  // lowercase path -> actual path
    for (const e of entries) {
      const p = normalizePath(e.name);
      if (!p) continue;
      this.files.set(p, e.data);
      this.lowerIndex.set(p.toLowerCase(), p);
    }
    this.textCache = new Map();
    this.root = this._findRoot();
    this.properties = this._parseProperties();
    this.lang = this._parseLang();
    this.settings = this._extractSettings();
    this.formats = this._extractFormats();
    this.profiles = this._parseProfiles();
    this.blend = this._parseBlend();
    this.customUniforms = this._parseCustomUniforms();
    this.textureProps = this._parseTextureProps();
    this.enabledExprs = this._parseEnabledExprs();
    this.customState = new Map(); // name -> smoothed value (for smooth()/pickup())
  }

  _findRoot() {
    // Prefer the shortest prefix ending in /shaders which contains shaders.properties.
    let best = null;
    for (const p of this.files.keys()) {
      if (p === 'shaders/shaders.properties' || p.endsWith('/shaders/shaders.properties')) {
        const root = p.slice(0, p.length - 'shaders/shaders.properties'.length).replace(/\/$/, '');
        if (best === null || root.length < best.length) best = root;
      }
    }
    if (best !== null) return best === '' ? 'shaders' : `${best}/shaders`;
    // No properties file: look for any shaders/ folder.
    for (const p of this.files.keys()) {
      const i = p.indexOf('/shaders/');
      if (i >= 0) return p.slice(0, i) + '/shaders';
      if (p.startsWith('shaders/')) return 'shaders';
    }
    return 'shaders';
  }

  _parseProperties() {
    const text = this.getText(`${this.root}/shaders.properties`);
    const props = new Map();
    if (!text) return props;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || line.startsWith('//')) continue;
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      const key = line.slice(0, eq).trim();
      const val = line.slice(eq + 1).trim();
      props.set(key, val);
    }
    return props;
  }

  _parseLang() {
    const lang = new Map();
    const preferred = [`${this.root}/lang/en_US.lang`, `${this.root}/lang/en_us.lang`];
    let loaded = false;
    for (const p of preferred) {
      const t = this.getText(p);
      if (t) { this._parseLangInto(t, lang); loaded = true; break; }
    }
    if (!loaded) {
      for (const p of this.files.keys()) {
        if (/\/lang\/[^/]+\.lang$/i.test(p) && p.startsWith(this.root)) {
          const t = this.getText(p);
          if (t) this._parseLangInto(t, lang);
        }
      }
    }
    return lang;
  }

  _parseLangInto(text, lang) {
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq > 0) lang.set(line.slice(0, eq).trim(), line.slice(eq + 1).trim());
    }
  }

  _extractSettings() {
    // name -> {kind:'define'|'const', type?, value:string|null, choices?:string[]}
    const settings = new Map();
    const files = [...this.files.keys()]
      .filter(p => p.startsWith(this.root) && /\.(glsl|vsh|fsh|vert|frag)$/i.test(p))
      .sort((a, b) => {
        const rank = (p) => (/settings/i.test(p) ? 0 : (/lib\//i.test(p) ? 1 : 2));
        return rank(a) - rank(b) || a.localeCompare(b);
      });
    const defineRe = /^\s*#define\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+([^\s/]+(?:\.[^\s/]+)?))?\s*(?:\/\/\s*\[([^\]]*)\])?/;
    const constRe = /^\s*const\s+(int|float|bool)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*([^;]+);(?:\s*\/\/\s*\[([^\]]*)\])?/;
    for (const p of files) {
      const text = this.getText(p);
      if (!text) continue;
      for (const line of text.split(/\r?\n/)) {
        let m = line.match(defineRe);
        if (m) {
          if (!settings.has(m[1])) {
            settings.set(m[1], {
              kind: 'define', type: m[2] === undefined ? 'bool' : inferType(m[2]),
              value: m[2] === undefined ? null : m[2],
              choices: m[3] ? m[3].trim().split(/\s+/) : undefined,
            });
          }
          continue;
        }
        m = line.match(constRe);
        if (m) {
          if (!settings.has(m[2])) {
            settings.set(m[2], {
              kind: 'const', type: m[1], value: m[3].trim(),
              choices: m[4] ? m[4].trim().split(/\s+/) : undefined,
            });
          }
        }
      }
      // Settings are conventionally all in one file; stop after the first file
      // that defines a lot of them to avoid picking up incidental defines later.
      if (settings.size >= 8) break;
    }
    return settings;
  }

  _extractFormats() {
    const formats = new Map(); // colortexN -> format token
    const clearColors = new Map();
    const clearFlags = new Map();
    const reFmt = /const\s+int\s+colortex(\d+)Format\s*=\s*([A-Za-z0-9_]+)\s*;/g;
    const reShadowFmt = /const\s+int\s+shadowcolor(\d+)Format\s*=\s*([A-Za-z0-9_]+)\s*;/g;
    const reClear = /const\s+vec4\s+colortex(\d+)ClearColor\s*=\s*vec4\(([^)]*)\)\s*;/g;
    const reClearF = /const\s+bool\s+colortex(\d+)Clear\s*=\s*(true|false)\s*;/g;
    const texts = [];
    const propsText = this.getText(`${this.root}/shaders.properties`);
    if (propsText) texts.push(propsText);
    for (const p of this.files.keys()) {
      if (p.startsWith(this.root) && /\.glsl$/i.test(p)) texts.push(this.getText(p) || '');
    }
    for (const t of texts) {
      for (const m of t.matchAll(reFmt)) formats.set(`colortex${m[1]}`, m[2]);
      for (const m of t.matchAll(reShadowFmt)) formats.set(`shadowcolor${m[1]}`, m[2]);
      for (const m of t.matchAll(reClear)) {
        const nums = m[2].split(',').map(s => parseFloat(s));
        if (nums.length === 4 && nums.every(n => Number.isFinite(n))) clearColors.set(`colortex${m[1]}`, nums);
      }
      for (const m of t.matchAll(reClearF)) clearFlags.set(`colortex${m[1]}`, m[2] === 'true');
    }
    return { formats, clearColors, clearFlags };
  }

  _parseProfiles() {
    const profiles = new Map(); // profileName -> Map(token -> valueString|null)
    for (const [key, val] of this.properties) {
      if (!key.startsWith('profile.')) continue;
      const name = key.slice('profile.'.length);
      const map = new Map();
      for (const tok of val.split(/\s+/).filter(Boolean)) {
        if (tok.startsWith('<')) continue;
        if (tok.startsWith('!')) { map.set(tok.slice(1), null); continue; }
        const eq = tok.indexOf('=');
        if (eq > 0) { map.set(tok.slice(0, eq), tok.slice(eq + 1)); continue; }
        map.set(tok, 'true');
      }
      profiles.set(name, map);
    }
    return profiles;
  }

  _parseBlend() {
    const blend = new Map(); // stage -> array of token groups [ [srcRgb,dstRgb,srcA,dstA], ... ]
    for (const [key, val] of this.properties) {
      if (!key.startsWith('blend.')) continue;
      const stage = key.slice('blend.'.length);
      const toks = val.trim().split(/\s+/).filter(Boolean);
      const groups = [];
      if (toks.length === 4) groups.push(toks);
      else if (toks.length === 8) { groups.push(toks.slice(0, 4)); groups.push(toks.slice(4)); }
      else if (toks.length > 0) {
        // e.g. "off" or single-factor forms
        if (toks[0].toLowerCase() === 'off') groups.push(null);
        else groups.push(toks);
      }
      blend.set(stage, groups);
    }
    return blend;
  }

  _parseCustomUniforms() {
    const list = []; // {kind:'uniform'|'variable', type, name, expr}
    for (const [key, val] of this.properties) {
      const m = key.match(/^(uniform|variable)\.([A-Za-z0-9_]+)\.([A-Za-z_][A-Za-z0-9_]*)$/);
      if (m) list.push({ kind: m[1], type: m[2], name: m[3], expr: val });
    }
    return list;
  }

  _parseTextureProps() {
    const map = new Map(); // sampler name -> path relative to shaders root
    for (const [key, val] of this.properties) {
      if (key.startsWith('texture.')) map.set(key.slice('texture.'.length), val);
    }
    return map;
  }

  _parseEnabledExprs() {
    const map = new Map(); // stage -> expression string
    for (const [key, val] of this.properties) {
      const m = key.match(/^program\.([A-Za-z0-9_]+)\.enabled$/);
      if (m) map.set(m[1], val);
    }
    return map;
  }

  // ---- file access ----------------------------------------------------------

  getBinary(path) {
    const p = normalizePath(path);
    if (this.files.has(p)) return this.files.get(p);
    const alt = this.lowerIndex.get(p.toLowerCase());
    return alt ? this.files.get(alt) : null;
  }

  getText(path) {
    const p = normalizePath(path);
    if (this.textCache.has(p)) return this.textCache.get(p);
    const bin = this.getBinary(p);
    let text = null;
    if (bin) {
      text = new TextDecoder('utf-8').decode(bin);
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    this.textCache.set(p, text);
    return text;
  }

  has(path) { return this.getBinary(path) !== null; }

  /** Dimension folder candidates, best first (folder that holds most programs wins). */
  programDir(dimension) {
    const candidates = [];
    if (dimension === 'world-1') candidates.push(`${this.root}/world-1`);
    else if (dimension === 'world1') candidates.push(`${this.root}/world1`);
    else if (dimension === 'world0') candidates.push(`${this.root}/world0`);
    candidates.push(this.root);
    let best = candidates[candidates.length - 1], bestCount = -1;
    for (const dir of candidates) {
      let count = 0;
      for (const p of this.files.keys()) {
        if (!p.startsWith(dir + '/')) continue;
        const base = p.slice(dir.length + 1);
        if (base.includes('/')) continue;
        const s = stageOfFile(base);
        if (s) count++;
      }
      if (count > bestCount) { bestCount = count; best = dir; }
    }
    return best;
  }

  /** Entry files for a stage: {vsh, fsh} actual paths or nulls. */
  getProgramFiles(stage, dimension = 'overworld') {
    const dir = this.programDir(dimension);
    const rootDir = this.root;
    const find = (exts) => {
      for (const e of exts) {
        const cand = `${dir}/${stage}.${e}`;
        if (this.has(cand)) return cand;
      }
      if (dir !== rootDir) {
        for (const e of exts) {
          const cand = `${rootDir}/${stage}.${e}`;
          if (this.has(cand)) return cand;
        }
      }
      return null;
    };
    return { vsh: find(VEXTS), fsh: find(FEXTS), dir };
  }

  /** Resolve an #include target to an actual pack path (or null). */
  resolveInclude(includePath, fromFile, dimension = 'overworld') {
    const fromDir = fromFile.includes('/') ? fromFile.slice(0, fromFile.lastIndexOf('/')) : '';
    const clean = includePath.replace(/^\//, '');
    const candidates = [];
    const push = (p) => { if (p && !candidates.includes(p)) candidates.push(p); };
    if (includePath.startsWith('/')) {
      push(`${this.root}/${clean}`);
      // Dimension fallback: /program/x.glsl may live in world1/program/x.glsl
      const dimDir = this.programDir(dimension);
      if (dimDir !== this.root) push(`${dimDir}/${clean}`);
      if (fromDir) push(`${fromDir}/${clean}`);
    } else {
      if (fromDir) push(`${fromDir}/${clean}`);
      push(`${this.root}/${clean}`);
      const dimDir = this.programDir(dimension);
      if (dimDir !== this.root) push(`${dimDir}/${clean}`);
    }
    for (const c of candidates) {
      const p = this.getBinary(c) ? c : null;
      if (p) return p;
      const alt = this.lowerIndex.get(normalizePath(c).toLowerCase());
      if (alt) return alt;
    }
    return null;
  }

  listProgramStages(dimension = 'overworld') {
    const dir = this.programDir(dimension);
    const stages = new Set();
    for (const p of this.files.keys()) {
      if (!p.startsWith(dir + '/')) continue;
      const base = p.slice(dir.length + 1);
      if (base.includes('/')) continue;
      const s = stageOfFile(base);
      if (s) stages.add(s);
    }
    return [...stages];
  }

  noiseTexturePath() {
    const mapped = this.textureProps.get('noise');
    if (mapped && this.has(`${this.root}/${mapped.replace(/^\//, '')}`)) return `${this.root}/${mapped.replace(/^\//, '')}`;
    for (const cand of ['textures/noise.png', 'textures/noise/blue_noise.png']) {
      if (this.has(`${this.root}/${cand}`)) return `${this.root}/${cand}`;
    }
    return null;
  }

  labelFor(option) {
    return this.lang.get(`option.${option}`) || prettifyOption(option);
  }

  groupLabelFor(group) {
    return this.lang.get(`screen.${group}`)
      || this.lang.get(`screen.${group.toLowerCase()}`)
      || this.lang.get(`option.screen.${group}`)
      || prettifyOption(group);
  }
}

export function stageOfFile(base) {
  const m = base.match(/^([A-Za-z0-9_]+)\.(vsh|fsh|vert|frag|vs|fs)$/i);
  if (!m) return null;
  return STAGE_SET.has(m[1]) ? m[1] : null;
}

export function prettifyOption(name) {
  return name.replace(/_/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, c => c.toUpperCase());
}

function inferType(v) {
  if (/^-?\d+$/.test(v)) return 'int';
  if (/^-?(\d+\.\d*|\.\d+)([eE][+-]?\d+)?$/.test(v)) return 'float';
  return 'float';
}

// ---------------------------------------------------------------------------
// Effective settings: pack defaults <- profile <- user overrides.
// Returns Map name -> string value ('true' for valueless defines, null = disabled).
// ---------------------------------------------------------------------------
export function computeEffectiveSettings(pack, profileName, overrides) {
  const eff = new Map();
  for (const [name, s] of pack.settings) eff.set(name, s.value === null ? 'true' : s.value);
  if (profileName && pack.profiles.has(profileName)) {
    for (const [k, v] of pack.profiles.get(profileName)) eff.set(k, v);
  }
  if (overrides) {
    const entries = overrides instanceof Map ? overrides.entries() : Object.entries(overrides);
    for (const [k, v] of entries) eff.set(k, v);
  }
  return eff;
}

export function effectiveSettingNumber(pack, profileName, overrides, name, fallback) {
  const eff = computeEffectiveSettings(pack, profileName, overrides);
  const v = eff.get(name);
  if (v === undefined || v === null) return fallback;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------------------
// Tiny expression evaluator (OptiFine custom-uniform & program-enabled syntax).
// ctx: { values: Map|object, hasDefine(name), state: Map, stateKey, dt }
// ---------------------------------------------------------------------------
export function evaluateExpression(expr, ctx) {
  const tokens = tokenizeExpr(expr);
  const parser = { tokens, pos: 0, ctx };
  const v = parseTernary(parser);
  return v;
}

function tokenizeExpr(expr) {
  const toks = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(expr[i+1] || ''))) {
      let j = i;
      while (j < expr.length && /[0-9.]/.test(expr[j])) j++;
      toks.push({ t: 'num', v: parseFloat(expr.slice(i, j)) });
      i = j; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < expr.length && /[A-Za-z0-9_.]/.test(expr[j])) j++;
      toks.push({ t: 'id', v: expr.slice(i, j) });
      i = j; continue;
    }
    const two = expr.substr(i, 2);
    if (['&&', '||', '==', '!=', '<=', '>='].includes(two)) { toks.push({ t: 'op', v: two }); i += 2; continue; }
    if ('!<>+-*/%?:(),'.includes(c)) { toks.push({ t: 'op', v: c }); i++; continue; }
    i++;
  }
  toks.push({ t: 'eof', v: null });
  return toks;
}

function peek(p) { return p.tokens[p.pos]; }
function next(p) { return p.tokens[p.pos++]; }
function expectOp(p, op) { const t = next(p); if (!t || t.v !== op) throw new Error(`expected ${op}`); }

function parseTernary(p) {
  const cond = parseOr(p);
  if (peek(p).v === '?') {
    next(p);
    const a = parseTernary(p);
    expectOp(p, ':');
    const b = parseTernary(p);
    return truthy(cond) ? a : b;
  }
  return cond;
}
function parseOr(p) {
  let l = parseAnd(p);
  while (peek(p).v === '||') { next(p); const r = parseAnd(p); l = truthy(l) || truthy(r); }
  return l;
}
function parseAnd(p) {
  let l = parseEq(p);
  while (peek(p).v === '&&') { next(p); const r = parseEq(p); l = truthy(l) && truthy(r); }
  return l;
}
function parseEq(p) {
  let l = parseCmp(p);
  while (peek(p).v === '==' || peek(p).v === '!=') {
    const op = next(p).v; const r = parseCmp(p);
    l = op === '==' ? numVal(l) === numVal(r) : numVal(l) !== numVal(r);
  }
  return l;
}
function parseCmp(p) {
  let l = parseAdd(p);
  while (['<', '>', '<=', '>='].includes(peek(p).v)) {
    const op = next(p).v; const r = parseAdd(p);
    const a = numVal(l), b = numVal(r);
    l = op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b;
  }
  return l;
}
function parseAdd(p) {
  let l = parseMul(p);
  while (peek(p).v === '+' || peek(p).v === '-') {
    const op = next(p).v; const r = parseMul(p);
    l = arith(l, r, op);
  }
  return l;
}
function parseMul(p) {
  let l = parseUnary(p);
  while (['*', '/', '%'].includes(peek(p).v)) {
    const op = next(p).v; const r = parseUnary(p);
    l = arith(l, r, op);
  }
  return l;
}
function parseUnary(p) {
  if (peek(p).v === '!') { next(p); return !truthy(parseUnary(p)); }
  if (peek(p).v === '-') { next(p); return negate(parseUnary(p)); }
  if (peek(p).v === '+') { next(p); return parseUnary(p); }
  return parsePrimary(p);
}

function parsePrimary(p) {
  const tok = next(p);
  if (!tok) throw new Error('unexpected end of expression');
  if (tok.t === 'num') return tok.v;
  if (tok.v === '(') { const v = parseTernary(p); expectOp(p, ')'); return v; }
  if (tok.t === 'id') {
    const name = tok.v;
    if (name === 'defined' && peek(p).v === '(') {
      next(p);
      const argTok = next(p);
      expectOp(p, ')');
      return p.ctx.hasDefine ? p.ctx.hasDefine(argTok.v) : false;
    }
    if (peek(p).v === '(') {
      next(p);
      const args = [];
      if (peek(p).v !== ')') {
        args.push(parseTernary(p));
        while (peek(p).v === ',') { next(p); args.push(parseTernary(p)); }
      }
      expectOp(p, ')');
      return callFunction(p, name, args);
    }
    if (name === 'true') return true;
    if (name === 'false') return false;
    return resolveIdent(p.ctx, name);
  }
  throw new Error(`unexpected token ${tok.v}`);
}

function resolveIdent(ctx, name) {
  // Support swizzle-like trailing .x/.y/.z/.w on values stored as arrays.
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const sw = dot > 0 ? name.slice(dot + 1) : null;
  let v;
  if (ctx.values instanceof Map) v = ctx.values.get(base);
  else v = ctx.values ? ctx.values[base] : undefined;
  if (v === undefined && ctx.hasDefine) v = ctx.hasDefine(base) ? 1 : 0;
  if (v === undefined) v = 0;
  if (sw && /^[xyzw]$/i.test(sw) && Array.isArray(v)) {
    const idx = 'xyzw'.indexOf(sw.toLowerCase());
    return v[idx] ?? 0;
  }
  return v;
}

function callFunction(p, name, args) {
  const ctx = p.ctx;
  switch (name) {
    case 'defined': return ctx.hasDefine ? ctx.hasDefine(String(args[0])) : false;
    case 'if': return truthy(args[0]) ? args[1] : args[2];
    case 'clamp': return Math.min(Math.max(numVal(args[0]), numVal(args[1])), numVal(args[2]));
    case 'min': return Math.min(numVal(args[0]), numVal(args[1]));
    case 'max': return Math.max(numVal(args[0]), numVal(args[1]));
    case 'abs': return Math.abs(numVal(args[0]));
    case 'mix': return numVal(args[0]) + (numVal(args[1]) - numVal(args[0])) * numVal(args[2]);
    case 'smoothstep': {
      const t = Math.min(1, Math.max(0, (numVal(args[0]) - numVal(args[1])) / (numVal(args[2]) - numVal(args[1]) || 1e-9)));
      return t * t * (3 - 2 * t);
    }
    case 'smooth': {
      const x = numVal(args[0]);
      const upHalf = Math.max(numVal(args[1]) ?? 0, 1e-4);
      const downHalf = Math.max(numVal(args[2] ?? args[1]) ?? 0, 1e-4);
      const key = ctx.stateKey || 'smooth';
      const cur = ctx.state && ctx.state.has(key) ? ctx.state.get(key) : x;
      const half = x > cur ? upHalf : downHalf;
      const dt = Math.max(ctx.dt ?? 0.016, 0);
      const k = 1 - Math.exp(-Math.LN2 * dt / half);
      const out = cur + (x - cur) * k;
      if (ctx.state) ctx.state.set(key, out);
      return out;
    }
    case 'pickup': {
      const x = numVal(args[0]);
      const key = (ctx.stateKey || 'pickup') + ':pickup';
      const prev = ctx.state && ctx.state.has(key) ? ctx.state.get(key) : x;
      // Fast smoothing towards the latest value (approximation of OptiFine pickup).
      const out = prev + (x - prev) * Math.min(1, (ctx.dt ?? 0.016) * 8);
      if (ctx.state) ctx.state.set(key, out);
      return out;
    }
    case 'vec2': return [numVal(args[0]), numVal(args[1])];
    case 'vec3': return [numVal(args[0]), numVal(args[1]), numVal(args[2])];
    case 'vec4': return [numVal(args[0]), numVal(args[1]), numVal(args[2]), numVal(args[3])];
    default: {
      // Unknown function: return first argument rather than fail outright.
      return args.length ? args[0] : 0;
    }
  }
}

function truthy(v) { return Array.isArray(v) ? v.some(x => x !== 0) : !!v; }
function numVal(v) { return Array.isArray(v) ? (v[0] ?? 0) : (v === true ? 1 : v === false ? 0 : Number(v) || 0); }
function negate(v) { return Array.isArray(v) ? v.map(x => -x) : -numVal(v); }
function arith(a, b, op) {
  const f = (x, y) => op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x % y;
  if (Array.isArray(a) || Array.isArray(b)) {
    const aa = Array.isArray(a) ? a : [a], bb = Array.isArray(b) ? b : [b];
    const n = Math.max(aa.length, bb.length);
    const out = [];
    for (let i = 0; i < n; i++) out.push(f(numVal(aa[i] ?? aa[0]), numVal(bb[i] ?? bb[0])));
    return out;
  }
  return f(numVal(a), numVal(b));
}

export function isStageEnabled(pack, stage, dimension, effectiveSettings) {
  const expr = pack.enabledExprs.get(stage);
  if (expr !== undefined) {
    if (/^(false|0)$/i.test(expr.trim())) return false;
    if (/^(true|1)$/i.test(expr.trim())) return true;
    try {
      const values = new Map();
      for (const [k, v] of effectiveSettings) values.set(k, v === null ? 1 : parseSettingValue(v));
      const ctx = {
        values,
        hasDefine: (n) => effectiveSettings.has(n) && effectiveSettings.get(n) !== null,
        state: null, stateKey: stage, dt: 0,
      };
      return truthy(evaluateExpression(expr, ctx));
    } catch (e) {
      return true;
    }
  }
  return true;
}

export function parseSettingValue(v) {
  if (v === null || v === undefined) return 1;
  if (v === 'true') return 1;
  if (v === 'false') return 0;
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}
