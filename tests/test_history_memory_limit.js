// Run: node tests/test_history_memory_limit.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const main = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = main.indexOf("// Cleanup only discarded actions");
const end = main.indexOf("function rememberStrokeTile(", start);
assert.ok(start >= 0 && end > start);
const historyLimit = main.match(/^const HISTORY_LIMIT = \d+;$/m);
assert.ok(historyLimit);
const scope = {undoHistory: [], redoHistory: []};
vm.createContext(scope);
vm.runInContext(`${historyLimit[0]}\n${main.slice(start, end)}`, scope);

function snapshot(size, mask = null) {
  return {layers: [{canvas: {width: size, height: size}}], selectionMask: mask};
}
// Cheap steps are capped at 64 on either stack, dropping the oldest first.
for (const stack of [scope.undoHistory, scope.redoHistory]) {
  const actions = Array.from({length: 65}, () => snapshot(128));
  stack.push(...actions);
  scope.trimHistory(stack);
  assert.deepEqual(stack, actions.slice(1));
  stack.length = 0;
}
// The unchanged 512 MiB budget can still trim a stack before 64 steps.
const medium = Array.from({length: 40}, () => snapshot(2048)); // 16 MiB each
scope.undoHistory.push(...medium);
scope.trimHistory();
assert.deepEqual(scope.undoHistory, medium.slice(-32));
scope.undoHistory.length = 0;

// Large snapshots are removed oldest first, but a single huge action stays.
scope.undoHistory.push(snapshot(10000)); // 400 MB
scope.undoHistory.push(snapshot(10000));
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].layers[0].canvas.width, 10000);
scope.undoHistory.push(snapshot(13000)); // > 512 MB alone
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].layers[0].canvas.width, 13000);

// Redo's latest action is protected when Undo and Redo together exceed budget.
scope.undoHistory.splice(0, scope.undoHistory.length, snapshot(10000));
scope.redoHistory.push(snapshot(10000));
scope.trimHistory(scope.redoHistory);
assert.equal(scope.undoHistory.length, 0);
assert.equal(scope.redoHistory.length, 1);

// A shared canvas is counted only once; masks and tile canvases are included.
const shared = {width: 9000, height: 9000};
scope.undoHistory.push({kind: "stroke", tiles: [{canvas: shared}]});
scope.redoHistory.splice(0, scope.redoHistory.length,
  {kind: "stroke", tiles: [{canvas: shared}]});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.redoHistory.length, 1);
scope.undoHistory.splice(0, scope.undoHistory.length);
scope.redoHistory.splice(0, scope.redoHistory.length);
scope.undoHistory.push({kind: "stroke", tiles: [{canvas: shared}]});
scope.redoHistory.push({kind: "stroke", tiles: [{canvas: shared}]});
scope.undoHistory.push(snapshot(8000, new Uint8Array(8000 * 8000)));
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].selectionMask.length, 8000 * 8000);
assert.equal(scope.redoHistory.length, 0);
scope.undoHistory.splice(0, scope.undoHistory.length);
scope.redoHistory.push(snapshot(13000));
scope.trimHistory(scope.undoHistory);
assert.equal(scope.redoHistory.length, 1);
// Whole-layer moves retain a canvas without a layers/tiles array: count it.
scope.redoHistory.splice(0, scope.redoHistory.length);
scope.undoHistory.push({kind: "layer-move", canvas: {width: 10000, height: 10000}});
scope.undoHistory.push({kind: "layer-move", canvas: {width: 10000, height: 10000}});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "layer-move");
// A 4K 3x3 backing canvas (~576 MiB) must not discard earlier small Undo
// actions; a second large move must still evict the oldest large canvas.
scope.undoHistory.splice(0, scope.undoHistory.length);
const small = {kind: "stroke", tiles: [{canvas: {width: 128, height: 128}}]};
scope.undoHistory.push(small);
scope.undoHistory.push({kind: "layer-move", canvas: {width: 12288, height: 12288}});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 2);
assert.equal(scope.undoHistory[0], small);
scope.undoHistory.push({kind: "layer-move", canvas: {width: 12288, height: 12288}});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "layer-move");
// Two successive moves sharing a base consume only one 4K canvas in history.
scope.undoHistory.splice(0, scope.undoHistory.length);
const base = {width: 12288, height: 12288};
scope.undoHistory.push({kind: "layer-move", canvas: base});
scope.undoHistory.push({kind: "layer-translation", base});
scope.undoHistory.push({kind: "layer-translation", base});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 3);
// After undoing later translations, the same base is visited in Undo before
// its original move in Redo. The budget must still recognise the 4K move.
scope.undoHistory.splice(0, scope.undoHistory.length);
scope.redoHistory.splice(0, scope.redoHistory.length);
const oldStroke = {kind: "stroke", tiles: [{canvas: {width: 4096, height: 4096}}]};
const move = {kind: "layer-move", canvas: base};
const translation = {kind: "layer-translation", base};
scope.undoHistory.push(oldStroke, translation);
scope.redoHistory.push(move);
scope.trimHistory(scope.redoHistory);
assert.equal(scope.undoHistory.length, 2);
assert.equal(scope.redoHistory.length, 1);
assert.equal(scope.undoHistory[0], oldStroke);
assert.equal(scope.redoHistory[0], move);
// A genuinely different large backing canvas must still be charged separately.
scope.undoHistory.splice(0, scope.undoHistory.length);
scope.redoHistory.splice(0, scope.redoHistory.length);
const otherBase = {width: 12288, height: 12288};
scope.undoHistory.push({kind: "layer-translation", base: otherBase}, move);
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0], move);
// A full-layer mirror is reversible and stores no extra canvas in history.
scope.undoHistory.splice(0, scope.undoHistory.length);
scope.redoHistory.splice(0, scope.redoHistory.length);
const mirror = {kind: "layer-mirror", size: 4096, layerIndex: 0};
scope.undoHistory.push({kind: "stroke", tiles: [{canvas: {width: 128, height: 128}}]},
  mirror, {kind: "layer-mirror", size: 4096, layerIndex: 0});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 3);
assert.equal(scope.undoHistory[1], mirror);
// An undone empty layer addition retains metadata, not a 4K canvas in Redo.
scope.undoHistory.splice(0, scope.undoHistory.length);
scope.redoHistory.splice(0, scope.redoHistory.length);
const prior = {kind: "stroke", tiles: [{canvas: {width: 128, height: 128}}]};
scope.undoHistory.push(prior);
const addition = {kind: "layer-add", layer: {name: "Слой 2", visible: true, opacity: 100}};
scope.redoHistory.push(addition);
scope.trimHistory(scope.redoHistory);
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0], prior);
assert.equal(scope.redoHistory.length, 1);
assert.equal(scope.redoHistory[0], addition);
// Several project mirrors of 4K layers store no canvas snapshots.
scope.undoHistory.splice(0, scope.undoHistory.length, prior);
scope.redoHistory.splice(0, scope.redoHistory.length);
for (let i = 0; i < 3; i++) {
  scope.undoHistory.push({kind: "project-mirror", size: 4096, layerCount: 2,
    selectionMask: null, selectionBounds: null});
}
scope.trimHistory();
assert.equal(scope.undoHistory.length, 4);
// A detached deleted layer has a backing store and must count toward the budget.
scope.undoHistory.splice(0, scope.undoHistory.length);
const deleted = {kind: "layer-delete", layer: {canvas: {width: 12288, height: 12288}}};
scope.undoHistory.push(prior, deleted);
scope.trimHistory();
assert.equal(scope.undoHistory.length, 2);
assert.equal(scope.undoHistory[1], deleted);
scope.undoHistory.push({kind: "layer-delete", layer: {canvas: {width: 12288, height: 12288}}});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 3);
scope.undoHistory.push({kind: "layer-delete", layer: {canvas: {width: 12288, height: 12288}}});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 2);
assert.notEqual(scope.undoHistory[0], deleted);
assert.equal(scope.undoHistory[0].kind, "layer-delete");
// After Undo the canvas is active again; Redo contains only the index.
scope.undoHistory.splice(0, scope.undoHistory.length, prior);
scope.redoHistory.push({kind: "layer-delete", size: 4096, index: 0, layer: null});
scope.trimHistory(scope.redoHistory);
assert.equal(scope.undoHistory[0], prior);
assert.equal(scope.redoHistory.length, 1);
// Two copies of a 4K layer carry only metadata; the canvas lives in the project.
scope.undoHistory.splice(0, scope.undoHistory.length, prior);
scope.redoHistory.splice(0, scope.redoHistory.length);
scope.undoHistory.push({kind: "layer-copy", size: 4096, index: 0},
  {kind: "layer-copy", size: 4096, index: 0});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 3);
// Decoded import sources and their data URLs count against the memory budget.
scope.undoHistory.splice(0, scope.undoHistory.length);
scope.redoHistory.splice(0, scope.redoHistory.length);
const imported = {kind: "layer-import", image: {naturalWidth: 10000,
  naturalHeight: 10000, src: "data:image/png;base64,"}};
scope.undoHistory.push(prior, imported, {kind: "layer-import",
  image: {naturalWidth: 10000, naturalHeight: 10000, src: "data:image/png;base64,"}});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "layer-import");
// Local selection-copy masks count toward history without charging a 3x3 canvas.
scope.undoHistory.splice(0, scope.undoHistory.length, prior);
scope.redoHistory.splice(0, scope.redoHistory.length);
scope.undoHistory.push({kind: "selection-copy", size: 4096, index: 0,
  mask: new Uint8Array(4)},
  {kind: "selection-copy", size: 4096, index: 0, mask: new Uint8Array(4)});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 3);
scope.undoHistory.push({kind: "selection-copy", mask: {byteLength: 400000000}},
  {kind: "selection-copy", mask: {byteLength: 400000000}});
scope.trimHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "selection-copy");
// Resize retains original canvases without cloning them; two 4K -> 2K -> 1K
// steps on two layers must remain undoable despite exceeding 512 MiB.
scope.undoHistory.splice(0, scope.undoHistory.length);
const resized = {kind: "canvas-resize", layerCanvases: [
  {width: 12288, height: 12288}, {width: 12288, height: 12288}]};
const resizedAgain = {kind: "canvas-resize", layerCanvases: [
  {width: 6144, height: 6144}, {width: 6144, height: 6144}]};
scope.undoHistory.push(prior, resized, resizedAgain);
scope.trimHistory();
assert.equal(scope.undoHistory.length, 3);
assert.equal(scope.undoHistory[1], resized);
scope.redoHistory.push(scope.undoHistory.pop());
scope.trimHistory(scope.redoHistory);
assert.equal(scope.undoHistory[1], resized);
scope.redoHistory.push(scope.undoHistory.pop());
scope.trimHistory(scope.redoHistory);
assert.equal(scope.redoHistory.length, 2);
scope.redoHistory.splice(0, scope.redoHistory.length);
scope.undoHistory.splice(0, scope.undoHistory.length);
const thirdResize = {kind: "canvas-resize", layerCanvases: [
  {width: 6144, height: 6144}, {width: 6144, height: 6144}]};
scope.undoHistory.push(resized, resizedAgain, thirdResize);
scope.trimHistory();
assert.equal(scope.undoHistory.length, 2);
assert.equal(scope.undoHistory[0], resizedAgain);
console.log("PASS: history trims old image data while retaining the latest action");