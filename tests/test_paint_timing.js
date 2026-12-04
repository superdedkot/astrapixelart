// Run: node tests/test_paint_timing.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = source.indexOf("function walkLine(a, b, callback) {");
const end = source.indexOf("function fillAt(", start);
assert.ok(start >= 0 && end > start);
let clock = 0;
const calls = [];
const diagnostic = {stepMs: 0, maxStepMs: 0, steps: 0,
  redrawMs: 0, maxRedrawMs: 0, redraws: 0, tileMs: 0, maxEventMs: 0, maxFrameMs: 0,
  pointerStarted: 0};
const editedLayer = {};
let invalidations = 0;
const scope = {
  canvas: {width: 4096, height: 4096},
  selectedLayer: {canvas: editedLayer},
  invalidateArtPng(layerCanvas) {assert.equal(layerCanvas, editedLayer); invalidations++;},
  lastCell: null, paintDiagnostic: diagnostic,
  performance: {now: () => clock},
  paintCell(x, y) {clock += x === 2 ? 12 : 3;},
  redraw(region) {calls.push(region); clock += region.x === 2 ? 9 : 4;},
  requestAnimationFrame() {}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;\n" + source.slice(start, end), scope);
const paint = {size: 1, offset: 0};
scope.paintSamples([{x: 1, y: 1}, {x: 2, y: 1}], paint);
assert.equal(invalidations, 2);
assert.equal(diagnostic.steps, 2);
assert.equal(diagnostic.stepMs, 18);
assert.equal(diagnostic.maxStepMs, 15);
assert.equal(diagnostic.maxEventMs, 18);
scope.flushPaintRedraw();
assert.equal(calls.length, 1);
assert.equal(diagnostic.redraws, 1);
assert.equal(diagnostic.redrawMs, 4);
assert.equal(diagnostic.maxRedrawMs, 4);
assert.equal(diagnostic.maxFrameMs, 4);
assert.equal(diagnostic.firstRedraw, 22);
scope.paintSamples([{x: 3, y: 1}], paint);
scope.flushPaintRedraw();
assert.equal(diagnostic.firstRedraw, 22, "later redraws do not overwrite the first sample");
console.log("PASS: paint timing separates max step and redraw from stroke duration");