// Headless checks: parse the bundled pack zip and run the GLSL translator
// (include expansion + ES 3.00 translation) over every program, without WebGL.
import { readFileSync } from 'node:fs';
import { readZip } from '../src/zip.js';
import { ShaderPack, PROGRAM_STAGES, computeEffectiveSettings, effectiveSettingNumber, evaluateExpression } from '../src/pack.js';
import { expandIncludes, translateShader } from '../src/glsl.js';

const buf = readFileSync(new URL('../Realis_v1.2.zip', import.meta.url));
const entries = await readZip(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const pack = new ShaderPack(entries, 'Realis v1.2 (test)');
console.log(`pack root: ${pack.root}`);
console.log(`profiles: ${[...pack.profiles.keys()].join(', ')}`);
console.log(`settings extracted: ${pack.settings.size}`);
console.log(`shadowMapResolution (default): ${effectiveSettingNumber(pack, null, {}, 'shadowMapResolution', -1)}`);
console.log(`shadowMapResolution (LOW): ${effectiveSettingNumber(pack, 'LOW', {}, 'shadowMapResolution', -1)}`);

const eff = computeEffectiveSettings(pack, null, {});
let failures = 0;
for (const stage of PROGRAM_STAGES) {
  const files = pack.getProgramFiles(stage, 'overworld');
  if (!files.vsh && !files.fsh) continue;
  for (const [kind, path] of [['vsh', files.vsh], ['fsh', files.fsh]]) {
    if (!path) { console.log(`  ${stage}.${kind}: MISSING`); failures++; continue; }
    const { lines, errors } = expandIncludes(pack, path, 'overworld');
    const t = translateShader(lines, kind, { pack, entryPath: path, dimension: 'overworld', effectiveSettings: eff });
    const problems = [];
    if (!t.source.startsWith('#version 300 es')) problems.push('bad first line');
    if (/#include/.test(t.source)) problems.push('unexpanded #include');
    if (/\bgl_FragColor\b/.test(t.source)) problems.push('gl_FragColor left');
    if (/\btexture2D\b/.test(t.source)) problems.push('texture2D left');
    if (/\bvarying\b/.test(t.source)) problems.push('varying left');
    if (/\battribute\b/.test(t.source)) problems.push('attribute left');
    if (errors.length) problems.push(`include errors: ${errors.slice(0, 2).join('; ')}`);
    console.log(`  ${stage}.${kind}: ${lines.length} lines -> ${t.source.split('\n').length} lines, targets=[${t.renderTargets.join(',')}]${problems.length ? '  ' + problems.join(' | ') : '  OK'}`);
    if (problems.length) failures++;
  }
}

// Custom-uniform expression sanity (biomeNoRain from shaders.properties)
const cu = pack.customUniforms.find(c => c.name === 'biomeNoRain');
if (cu) {
  const ctxRain = { values: new Map([['biome_precipitation', 1], ['rainfall', 0.8]]), hasDefine: () => false, state: new Map(), stateKey: 'biomeNoRain', dt: 0.016 };
  const v = evaluateExpression(cu.expr, ctxRain);
  console.log(`biomeNoRain expression "${cu.expr}" -> ${v} (expected ~0 in rain biome)`);
  if (Math.abs(v) > 0.05) { console.log('  FAIL'); failures++; }
}
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
