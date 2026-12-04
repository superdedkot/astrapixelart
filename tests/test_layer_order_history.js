// Run: node tests/test_layer_order_history.js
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
const first = {canvas: {width: 24, height: 24}, visible: true};
const second = {canvas: {width: 24, height: 24}, visible: true};
const third = {canvas: {width: 24, height: 24}, visible: true};
const scope = {
  canvas: {width: 8}, layers: [first, second, third], selectedLayer: second,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, strokeHistory: null,
  status: {}, usedColors: [], selectionMask: null, selectionBounds: null,
  stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
  updateHistoryButtons() {}, takeSnapshot() {throw new Error("Full project copy");}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);'), scope);
scope.rememberLayerOrder(0); // move selected layer up
scope.layers.splice(0, 2, second, first);
assert.equal(scope.undoHistory.at(-1).kind, "layer-order");
assert.equal(scope.undoHistory.at(-1).layers, undefined);
scope.undoAction();
assert.deepEqual(scope.layers, [first, second, third]);
assert.equal(scope.selectedLayer, second);
scope.redoAction();
assert.deepEqual(scope.layers, [second, first, third]);
scope.rememberLayerVisibility(first);
first.visible = false;
scope.undoAction();
assert.equal(first.visible, true);
scope.undoAction();
assert.deepEqual(scope.layers, [first, second, third]);
scope.redoAction();
scope.redoAction();
assert.deepEqual(scope.layers, [second, first, third]);
assert.equal(first.visible, false);
// Downward swaps and interleaving two swaps must preserve identity.
scope.rememberLayerOrder(1);
[scope.layers[1], scope.layers[2]] = [scope.layers[2], scope.layers[1]];
scope.undoAction();
assert.deepEqual(scope.layers, [second, first, third]);
scope.redoAction();
assert.deepEqual(scope.layers, [second, third, first]);
// Undo of a full snapshot reconstructs layers; the earlier swap must still
// apply to the reconstructed objects rather than stale layer references.
scope.undoAction();
const rebuilt = scope.layers.map(layer => ({...layer}));
scope.layers.splice(0, scope.layers.length, ...rebuilt);
scope.undoAction(); // undo the visibility change
scope.undoAction(); // undo the first layer swap
assert.deepEqual(scope.layers, [rebuilt[1], rebuilt[0], rebuilt[2]]);
assert.equal(scope.layers[0].visible, true);
scope.redoAction();
assert.deepEqual(scope.layers, rebuilt);
console.log("PASS: layer order history swaps references without copying canvases");