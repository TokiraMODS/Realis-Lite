// GLSL pipeline: #include expansion, settings/profile substitution and
// translation of Iris/OptiFine desktop GLSL ("#version 330 compatibility"
// style) into WebGL2 GLSL ES 3.00, with a source map back to pack files.

const SYSTEM_ATTRS = [
  ['_ivertex', 'vec4'],
  ['_inormal', 'vec3'],
  ['_icolor', 'vec4'],
  ['_itexcoord0', 'vec4'],
  ['_itexcoord1', 'vec4'],
  ['_itexcoord2', 'vec4'],
  ['_itexcoord3', 'vec4'],
  ['_isecondaryColor', 'vec4'],
  ['_ifogCoord', 'float'],
];

const REPLACEMENTS = [
  [/gl_ModelViewProjectionMatrix/g, '_imvpMatrix'],
  [/gl_ModelViewMatrix/g, '_imvMatrix'],
  [/gl_ProjectionMatrix/g, '_iprojMatrix'],
  [/gl_NormalMatrix/g, '_inormalMatrix'],
  [/gl_TextureMatrix/g, '_itextureMatrix'],
  [/gl_FragDepthEXT/g, 'gl_FragDepth'],
  [/gl_FragColor/g, '_irisFragColor'],
  [/gl_FragData/g, '_irisFragData'],
  [/gl_Vertex/g, '_ivertex'],
  [/gl_Normal/g, '_inormal'],
  [/gl_Color/g, '_icolor'],
  [/gl_MultiTexCoord0/g, '_itexcoord0'],
  [/gl_MultiTexCoord1/g, '_itexcoord1'],
  [/gl_MultiTexCoord2/g, '_itexcoord2'],
  [/gl_MultiTexCoord3/g, '_itexcoord3'],
  [/gl_MultiTexCoord4/g, '_itexcoord4'],
  [/gl_MultiTexCoord5/g, '_itexcoord5'],
  [/gl_MultiTexCoord6/g, '_itexcoord6'],
  [/gl_MultiTexCoord7/g, '_itexcoord7'],
  [/gl_SecondaryColor/g, '_isecondaryColor'],
  [/gl_FogCoord/g, '_ifogCoord'],
  [/gl_Fog\.color/g, '_ifogColor'],
  [/gl_Fog\.density/g, '_ifogDensity'],
  [/gl_Fog\.start/g, '_ifogStart'],
  [/gl_Fog\.end/g, '_ifogEnd'],
  [/gl_Fog\.mode/g, '_ifogMode'],
  [/\bftransform\s*\(\s*\)/g, '(_imvpMatrix * _ivertex)'],
  [/texture2DProj/g, 'textureProj'],
  [/texture2DLodEXT/g, 'textureLod'],
  [/texture2DLod/g, 'textureLod'],
  [/texture2DGradEXT/g, 'textureGrad'],
  [/texture2DGrad/g, 'textureGrad'],
  [/textureCubeLodEXT/g, 'textureLod'],
  [/textureCubeLod/g, 'textureLod'],
  [/textureCube/g, 'texture'],
  [/texture2D/g, 'texture'],
  [/shadow2DProj/g, 'textureProj'],
  [/shadow2D/g, 'texture'],
];

const BUILTIN_DECL_RE = /^\s*(?:layout\s*\([^)]*\)\s*)?(?:uniform|attribute|in|out|varying)\s+(?:vec[234]|mat[234](?:x[234])?|float|int|bool|uint)\s+(?:gl_ModelViewProjectionMatrix|gl_ModelViewMatrix|gl_ProjectionMatrix|gl_NormalMatrix|gl_TextureMatrix|gl_Vertex|gl_Normal|gl_Color|gl_MultiTexCoord[0-7]|gl_SecondaryColor|gl_FogCoord)\s*(?:\[[^\]]*\])?\s*;/;

export function expandIncludes(pack, entryPath, dimension) {
  const lines = []; // {text, file, line}
  const errors = [];
  const stack = [];
  function visit(path) {
    if (stack.includes(path)) {
      errors.push(`include cycle skipped: ${path}`);
      return;
    }
    const text = pack.getText(path);
    if (text === null) { errors.push(`missing file: ${path}`); return; }
    stack.push(path);
    const srcLines = text.split(/\r?\n/);
    for (let i = 0; i < srcLines.length; i++) {
      const line = srcLines[i];
      const m = line.match(/^\s*#\s*include\s+(?:"([^"]+)"|<([^>]+)>)/);
      if (m) {
        const inc = m[1] || m[2];
        const resolved = pack.resolveInclude(inc, path, dimension);
        if (resolved) {
          lines.push({ text: `// [include ${inc} -> ${resolved}]`, file: path, line: i + 1 });
          visit(resolved);
        } else {
          errors.push(`${path}:${i + 1} include not found: ${inc}`);
          lines.push({ text: `// [missing include ${inc}]`, file: path, line: i + 1 });
        }
      } else {
        lines.push({ text: line, file: path, line: i + 1 });
      }
    }
    stack.pop();
  }
  visit(entryPath);
  return { lines, errors };
}

function applyOverrides(lines, effectiveSettings) {
  const applied = new Set();
  const defineRe = /^(\s*#\s*define\s+)([A-Za-z_][A-Za-z0-9_]*)(\s+([^\s/]+))?/;
  const constRe = /^(\s*const\s+(int|float|bool)\s+)([A-Za-z_][A-Za-z0-9_]*)(\s*=\s*)([^;]+)(;.*)$/;
  const out = lines.map((l) => {
    let text = l.text;
    let m = text.match(defineRe);
    if (m && effectiveSettings.has(m[2])) {
      const name = m[2];
      const val = effectiveSettings.get(name);
      applied.add(name);
      if (val === null) return { ...l, text: `// [web: disabled ${name}]` };
      if (val === 'true') return { ...l, text: `${m[1]}${name}` };
      if (/^-?[\w.]+$/.test(String(val)) && !String(val).includes(' ')) {
        return { ...l, text: `${m[1]}${name} ${val}` };
      }
      return l;
    }
    m = text.match(constRe);
    if (m && effectiveSettings.has(m[3]) && effectiveSettings.get(m[3]) !== null) {
      const name = m[3];
      const val = String(effectiveSettings.get(name));
      applied.add(name);
      let lit = val;
      if (m[2] === 'bool') lit = (val === 'true' || val === '1') ? 'true' : 'false';
      else if (m[2] === 'int') lit = String(Math.trunc(parseFloat(val) || 0));
      else if (!/^-?\d+\.\d*$/.test(val) && /^-?\d+$/.test(val)) lit = val + '.0';
      return { ...l, text: `${m[1]}${name}${m[4]}${lit}${m[6]}` };
    }
    return l;
  });
  return { lines: out, applied };
}

function entryDefines(pack, entryPath) {
  const defs = new Set();
  const text = pack.getText(entryPath) || '';
  for (const line of text.split(/\r?\n/).slice(0, 30)) {
    const m = line.match(/^\s*#\s*define\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (m) defs.add(m[1]);
  }
  return defs;
}

function parseRenderTargets(lines) {
  for (const l of lines) {
    const m = l.text.match(/RENDERTARGETS\s*:\s*([0-9,\s]+)/);
    if (m) {
      const nums = m[1].split(',').map(s => parseInt(s.trim(), 10)).filter(n => Number.isFinite(n));
      if (nums.length) return nums;
    }
  }
  return null;
}

export function translateShader(lines, kind, opts) {
  // kind: 'vsh' | 'fsh'
  const { effectiveSettings, entryPath, dimension } = opts;
  const { lines: overridden, applied } = applyOverrides(lines, effectiveSettings);
  const renderTargets = parseRenderTargets(overridden);

  // Token-level translation, line preserving.
  let translated = overridden.map((l) => {
    let text = l.text;
    if (/^\s*#\s*version\b/.test(text)) return { ...l, text: '' };
    if (/^\s*#\s*extension\b/.test(text)) return { ...l, text: '' };
    if (BUILTIN_DECL_RE.test(text)) return { ...l, text: '' };
    if (!/^\s*#\s*(define|undef|ifdef|ifndef|if|elif|else|endif|error|pragma|line)\b/.test(text)) {
      for (const [re, rep] of REPLACEMENTS) text = text.replace(re, rep);
      text = text.replace(/\battribute\b/g, 'in');
      text = text.replace(/\bvarying\b/g, kind === 'vsh' ? 'out' : 'in');
    }
    return { ...l, text };
  });

  // Fragment outputs: assign missing locations in declaration order.
  const outputs = []; // {name, location|null, lineIndex}
  let usesFragData = false;
  let usesFragColor = false;
  if (kind === 'fsh') {
    const all = translated.map(l => l.text).join('\n');
    usesFragData = /_irisFragData\s*\[/.test(all);
    usesFragColor = /\b_irisFragColor\b/.test(all) && !/out\s+vec4\s+_irisFragColor/.test(all);
    const usedLocs = new Set();
    const outRe = /^(\s*)(layout\s*\(\s*location\s*=\s*)?(\d+)?(\s*\)\s*)?out\s+(?:vec[234]|float|int|uint|bool)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\[[^\]]*\])?\s*;/;
    translated.forEach((l, idx) => {
      const m = l.text.match(outRe);
      if (m && !/^\s*\/\//.test(l.text)) {
        const explicit = m[3] !== undefined ? parseInt(m[3], 10) : null;
        outputs.push({ name: m[5], location: explicit, lineIndex: idx });
        if (explicit !== null) usedLocs.add(explicit);
      }
    });
    let nextLoc = 0;
    for (const o of outputs) {
      if (o.location === null) {
        while (usedLocs.has(nextLoc)) nextLoc++;
        o.location = nextLoc;
        usedLocs.add(nextLoc);
        const l = translated[o.lineIndex];
        l.text = l.text.replace(/^(\s*)out\s+/, `$1layout(location = ${o.location}) out `);
      }
    }
  }

  // Prelude.
  const prelude = ['#version 300 es'];
  const defs = entryDefines(opts.pack, entryPath);
  const addDefine = (name, val) => {
    if (!defs.has(name)) prelude.push(val !== undefined ? `#define ${name} ${val}` : `#define ${name}`);
  };
  addDefine('IS_IRIS', '1');
  addDefine('MC_VERSION', '12111');
  addDefine('MC_HAND_DEPTH', '0.125');
  addDefine(kind === 'vsh' ? 'VSH' : 'FSH');
  if (dimension === 'world-1' && !defs.has('NETHER') && !defs.has('OVERWORLD') && !defs.has('END')) addDefine('NETHER');
  else if (dimension === 'world1' && !defs.has('NETHER') && !defs.has('OVERWORLD') && !defs.has('END')) addDefine('END');
  else if (!defs.has('NETHER') && !defs.has('OVERWORLD') && !defs.has('END')) addDefine('OVERWORLD');

  // Inject override defines that had no declaration site to patch.
  for (const [name, val] of effectiveSettings) {
    if (applied.has(name)) continue;
    if (val === null || val === 'false') continue;
    if (val === 'true') addDefine(name);
    else if (/^-?[\w.]+$/.test(String(val))) {
      // Only inject when the pack does not define it somewhere inactive-looking:
      // if it appears as a #define anywhere we already patched real sites; a
      // leftover means guarded/commented definitions — injecting is the intent.
      addDefine(name, String(val));
    }
  }

  prelude.push('precision highp float;', 'precision highp int;');

  if (kind === 'vsh') {
    const used = new Set();
    const locRe = /layout\s*\(\s*location\s*=\s*(\d+)\s*\)\s*in\b/g;
    const all = translated.map(l => l.text).join('\n');
    for (const m of all.matchAll(locRe)) used.add(parseInt(m[1], 10));
    let ptr = 0;
    const decls = [];
    for (const [name, type] of SYSTEM_ATTRS) {
      while (used.has(ptr)) ptr++;
      decls.push(`layout(location = ${ptr}) in ${type} ${name};`);
      used.add(ptr);
      ptr++;
    }
    // Include the extra texcoord units if referenced.
    const extraTex = ['_itexcoord4', '_itexcoord5', '_itexcoord6', '_itexcoord7'];
    for (const name of extraTex) {
      if (new RegExp(`\\b${name}\\b`).test(all)) {
        while (used.has(ptr)) ptr++;
        decls.push(`layout(location = ${ptr}) in vec4 ${name};`);
        used.add(ptr); ptr++;
      }
    }
    prelude.push(...decls);
    prelude.push(
      'uniform mat4 _imvMatrix;',
      'uniform mat4 _iprojMatrix;',
      'uniform mat4 _imvpMatrix;',
      'uniform mat3 _inormalMatrix;',
      'uniform mat4 _itextureMatrix[4];',
    );
  } else {
    prelude.push(
      'uniform vec3 _ifogColor;',
      'uniform float _ifogStart;',
      'uniform float _ifogEnd;',
      'uniform float _ifogDensity;',
      'uniform int _ifogMode;',
    );
    const fragLocs = new Set(outputs.map(o => o.location));
    let fl = 0;
    const freeLoc = () => { while (fragLocs.has(fl)) fl++; const r = fl; fragLocs.add(r); fl++; return r; };
    if (usesFragColor) prelude.push(`layout(location = ${freeLoc()}) out vec4 _irisFragColor;`);
    if (usesFragData) prelude.push(`layout(location = ${freeLoc()}) out vec4 _irisFragData[8];`);
  }

  const sourceLines = [...prelude, ...translated.map(l => l.text)];
  const lineMap = [
    ...prelude.map(() => null),
    ...translated.map(l => ({ file: l.file, line: l.line })),
  ];

  // Infer targets when no RENDERTARGETS comment exists.
  let targets = renderTargets;
  if (!targets && kind === 'fsh') {
    if (usesFragData) {
      const idxs = new Set([0]);
      const all = translated.map(l => l.text).join('\n');
      for (const m of all.matchAll(/_irisFragData\[\s*(\d+)\s*\]/g)) idxs.add(parseInt(m[1], 10));
      targets = [...idxs].sort((a, b) => a - b);
    } else if (outputs.length > 1) {
      targets = outputs.map((_, i) => i);
      // If outputs are explicitly located, map by location order.
      const sorted = [...outputs].sort((a, b) => a.location - b.location);
      targets = sorted.map((_, i) => i);
    } else {
      targets = [0];
    }
  }
  if (!targets) targets = [0];

  return {
    source: sourceLines.join('\n'),
    lineMap,
    renderTargets: targets,
    outputs: kind === 'fsh' ? outputs.map(o => ({ name: o.name, location: o.location })) : [],
  };
}

export function mapGlslErrorLine(lineMap, glslLine) {
  const idx = glslLine - 1;
  if (idx < 0 || idx >= lineMap.length) return null;
  return lineMap[idx];
}

export function formatGlslLog(log, lineMap) {
  const lines = String(log).split('\n');
  return lines.map((line) => {
    const m = line.match(/ERROR:\s*0:(\d+):\s*(.*)/) || line.match(/^(?:ERROR\s*)?(\d+):(\d+):\s*(.*)/);
    if (m) {
      const glLine = parseInt(m[1], 10);
      const msg = m[m.length - 1];
      const mapped = mapGlslErrorLine(lineMap, glLine);
      const where = mapped ? `${mapped.file}:${mapped.line}` : `generated:${glLine}`;
      return `${where}: ${msg}`;
    }
    return line;
  }).join('\n');
}
