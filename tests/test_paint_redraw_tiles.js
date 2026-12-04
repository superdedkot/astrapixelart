// Run: node tests/test_paint_redraw_tiles.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = source.indexOf("let paintRedrawPending = false;");
const end = source.indexOf("function fillAt(", start);
assert.ok(start >= 0 && end > start);
const calls = [];
let callback;
const scope = {
  canvas: {width: 4096, height: 4096},
  paintDiagnostic: null,
  redraw(region) { calls.push({...region}); },
  requestAnimationFrame(fn) { callback = fn; }
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;\n" + source.slice(start, end), scope);
scope.markPaintRegion(1, 1, 1, 1);
scope.markPaintRegion(4094, 4094, 1, 1);
scope.schedulePaintRedraw();
scope.schedulePaintRedraw();
assert.equal(typeof callback, "function");
callback();
assert.deepEqual(calls, [
  {x: 1, y: 1, width: 1, height: 1},
  {x: 4094, y: 4094, width: 1, height: 1}
]);
calls.length = 0;
scope.markPaintRegion(126, 127, 4, 3);
scope.markPaintRegion(127, 127, 1, 1);
scope.flushPaintRedraw();
assert.deepEqual(calls, [
  {x: 126, y: 127, width: 2, height: 1},
  {x: 128, y: 127, width: 2, height: 1},
  {x: 126, y: 128, width: 2, height: 2},
  {x: 128, y: 128, width: 2, height: 2}
]);
calls.length = 0;
scope.markPaintRegion(-100, -100, 101, 101);
scope.markPaintRegion(4095, 4095, 10, 10);
scope.flushPaintRedraw();
assert.deepEqual(calls, [
  {x: 0, y: 0, width: 1, height: 1},
  {x: 4095, y: 4095, width: 1, height: 1}
]);
assert.ok(!source.slice(source.indexOf("function updateGrid() {"),
  source.indexOf('$("grid-toggle").addEventListener')).includes("clientWidth"));
console.log("PASS: painting redraws separate bounded regions without forced zoom layout reads");