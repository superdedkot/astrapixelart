// Run: node tests/test_opacity_history.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const main = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
function part(start, end) {
  const a = main.indexOf(start), b = main.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return main.slice(a, b);
}
function control() {
  return {value: "100", handlers: {}, addEventListener(type, handler) {
    (this.handlers[type] ||= []).push(handler);
  }};
}
const opacityInput = control(), opacityValue = {textContent: "100%"};
const firstCanvas = {width: 24, height: 24};
const first = {canvas: firstCanvas, opacity: 100};
const second = {canvas: {width: 24, height: 24}, opacity: 75};
let redraws = 0, saves = 0;
const scope = {
  canvas: {width: 8}, layers: [first, second], selectedLayer: first,
  selectedIndex: () => scope.layers.indexOf(scope.selectedLayer),
  opacityInput, opacityValue, changingOpacity: false, opacityLayer: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, strokeHistory: null,
  usedColors: [], selectionMask: null, selectionBounds: null, status: {},
  stopDrawing() {}, redraw() {redraws++;}, scheduleSave() {saves++;},
  renderLayers() {}, updateHistoryButtons() {},
  takeSnapshot() {throw new Error("Full project copy for opacity change");}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part('opacityInput.addEventListener("input",', "function clamp("), scope);
function dispatch(type, value) {
  if (value !== undefined) opacityInput.value = String(value);
  for (const handler of opacityInput.handlers[type]) handler();
}
dispatch("input", 80);
dispatch("input", 45);
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "opacity");
assert.equal(scope.undoHistory[0].layers, undefined);
assert.equal(first.opacity, 45);
scope.undoAction();
assert.equal(first.opacity, 100);
assert.equal(opacityInput.value, "100");
scope.redoAction();
assert.equal(first.opacity, 45);
assert.equal(opacityInput.value, "45");
dispatch("change");
dispatch("input", 35);
assert.equal(scope.undoHistory.length, 2);
scope.selectedLayer = second;
dispatch("input", 50);
assert.equal(scope.undoHistory.length, 3);
assert.equal(first.opacity, 35);
scope.undoAction();
assert.equal(second.opacity, 75);
assert.equal(opacityInput.value, "75");
scope.undoAction();
assert.equal(first.opacity, 45);
assert.equal(second.opacity, 75);
scope.redoAction();
scope.redoAction();
assert.equal(first.opacity, 35);
assert.equal(second.opacity, 50);
// An unrelated history entry during a drag must start a new opacity action.
scope.rememberLayerVisibility(first);
dispatch("input", 40);
assert.equal(scope.undoHistory.at(-1).kind, "opacity");
assert.equal(scope.undoHistory.at(-1).opacity, 50);
scope.undoAction();
assert.equal(second.opacity, 50);
assert.equal(first.canvas, firstCanvas);
assert.ok(redraws >= 6 && saves >= 6);
console.log("PASS: opacity drag uses one compact undo and restores slider on undo/redo");