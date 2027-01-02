// Headless boot regression test: stubs the DOM/canvas, imports the real
// src/main.js, pumps requestAnimationFrame callbacks, and asserts that
// frames actually render (fills > 0) without throwing.
// Catches runtime errors that `node --check` cannot (e.g. calling a
// missing mat4 helper), which previously caused a silent black screen.
//
//   node tools/test-boot.mjs     (takes ~15s: generates the real world)
const grad = { addColorStop() {} };
let fills = 0;
const ctx2d = {
  fillRect() { fills++; }, createLinearGradient: () => grad, createRadialGradient: () => grad,
  beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, arc() {}, fill() { fills++; },
  fillText() {}, globalAlpha: 1, fillStyle: '', font: '',
};
function makeEl(tag = 'div') {
  return {
    tagName: tag.toUpperCase(), children: [], dataset: {}, style: {}, textContent: '', innerHTML: '',
    value: '', hidden: false, checked: false, selectedIndex: 0, title: '',
    classList: {
      _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); },
      toggle(c, f) { f ? this._s.add(c) : this._s.delete(c); }, contains(c) { return this._s.has(c); },
    },
    addEventListener() {}, removeEventListener() {}, appendChild(c) { this.children.push(c); },
    setPointerCapture() {}, releasePointerCapture() {},
    querySelectorAll: () => [], querySelector: () => null,
    getContext: (t) => (t === '2d' ? ctx2d : null), // no WebGL2 in Node -> software path
    clientWidth: 800, clientHeight: 600, width: 300, height: 150,
    options: [],
  };
}
const elems = new Map();
globalThis.document = {
  getElementById: (id) => { if (!elems.has(id)) elems.set(id, makeEl(id === 'gl' ? 'canvas' : 'div')); return elems.get(id); },
  createElement: (t) => makeEl(t),
  querySelectorAll: () => [],
  addEventListener() {}, body: makeEl('body'), activeElement: null,
};
let rafCb = null;
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.location = { search: '', href: 'http://localhost/' };
globalThis.devicePixelRatio = 1;
globalThis.innerWidth = 1280; globalThis.innerHeight = 800;
globalThis.requestAnimationFrame = (cb) => { rafCb = cb; return 1; };

const t0 = Date.now();
await import(new URL('../src/main.js', import.meta.url).href);
let ts = 1000, frames = 0;
const deadline = Date.now() + 120000;
while (Date.now() < deadline && fills === 0) {
  if (rafCb) {
    const cb = rafCb; rafCb = null; ts += 16;
    try { cb(ts); frames++; } catch (e) {
      console.log(`FAIL: frame threw after ${frames} callbacks (${Date.now() - t0}ms):`);
      console.log(e.stack.split('\n').slice(0, 8).join('\n'));
      process.exit(1);
    }
  } else await new Promise((r) => setTimeout(r, 150));
}
console.log(`boot test: ${fills} fills after ${frames} callbacks in ${Date.now() - t0}ms`);
console.log(fills > 0 ? 'BOOT TEST PASSED' : 'BOOT TEST FAILED: nothing rendered');
process.exit(fills > 0 ? 0 : 1);
