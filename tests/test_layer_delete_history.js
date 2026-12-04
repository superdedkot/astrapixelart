// Run: node tests/test_layer_delete_history.js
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
function layer(name, pixel, size = 24) {
  return {name, canvas: {width: size, height: size, pixel},
    visible: true, opacity: 100};
}
const first = layer("Первый", 42, 12288);
const second = layer("Второй", 75, 12288);
const third = layer("Третий", 99, 12288);
const button = {addEventListener(type, callback) {this[type] = callback;}};
const scope = {
  canvas: {width: 4096}, layers: [first, second, third], selectedLayer: second,
  deleteLayerButton: button, undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
  status: {}, selectionMove: null, usedColors: [], selectionMask: null,
  selectionBounds: null, nextLayerNumber: 4,
  selectedIndex: () => scope.layers.indexOf(scope.selectedLayer),
  stopDrawing() {}, redraw() {}, renderLayers() {},
  scheduleSave(changed, invalidateAll) {
    assert.equal(changed, true, "layer membership must be saved");
    assert.equal(invalidateAll, false, "unchanged layer PNGs must survive");
  },
  updateHistoryButtons() {}, takeSnapshot() {throw new Error("Full snapshot of layers");}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part('deleteLayerButton.addEventListener("click",', 'moveUpButton.addEventListener("click",'), scope);
button.click();
assert.deepEqual(scope.layers, [first, third]);
assert.equal(scope.selectedLayer, third);
assert.equal(scope.undoHistory[0].kind, "layer-delete");
assert.equal(scope.undoHistory[0].layers, undefined);
assert.equal(scope.undoHistory[0].layer, second);
assert.equal(scope.nextLayerNumber, 4);
scope.undoAction();
assert.deepEqual(scope.layers, [first, second, third]);
assert.equal(scope.selectedLayer, second);
assert.equal(scope.layers[1].canvas.pixel, 75);
assert.equal(scope.redoHistory[0].layer, null);
scope.redoAction();
assert.deepEqual(scope.layers, [first, third]);
assert.equal(scope.undoHistory[0].layer, second);
// A second deletion remains undoable independently without retaining other canvases.
scope.selectedLayer = third;
button.click();
assert.deepEqual(scope.layers, [first]);
assert.equal(scope.selectedLayer, first);
assert.equal(scope.undoHistory.length, 2);
scope.undoAction();
scope.undoAction();
assert.deepEqual(scope.layers, [first, second, third]);
assert.equal(scope.selectedLayer, second);
assert.equal(scope.layers[2].canvas.pixel, 99);
scope.redoAction();
scope.redoAction();
assert.deepEqual(scope.layers, [first]);
assert.equal(scope.undoHistory.length, 2);
assert.equal(scope.undoHistory[0].layer.canvas.pixel, 75);
assert.equal(scope.undoHistory[1].layer.canvas.pixel, 99);
button.click(); // The last layer cannot be removed.
assert.equal(scope.undoHistory.length, 2);
console.log("PASS: deleting painted layers preserves pixels and compact undo/redo");