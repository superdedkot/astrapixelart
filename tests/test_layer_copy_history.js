// Run: node tests/test_layer_copy_history.js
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
function image(width = 0, height = 0) {
  const result = {width, height, pixel: 0};
  result.getContext = () => ({drawImage(source) {result.pixel = source.pixel;}});
  return result;
}
const original = {name: "Первый", canvas: image(12288, 12288),
  visible: false, opacity: 43};
original.canvas.pixel = 81;
const other = {name: "Второй", canvas: image(12288, 12288),
  visible: true, opacity: 100};
const add = {insertAdjacentElement(type, button) {this.copyButton = button;}};
const scope = {
  canvas: {width: 4096}, document: {createElement() {
    const element = image();
    element.addEventListener = function(type, callback) {this[type] = callback;};
    return element;
  }},
  addLayerButton: add, layers: [other, original], selectedLayer: original,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, nextLayerNumber: 3,
  status: {}, selectionMove: null, selectionMask: null, selectionBounds: null,
  usedColors: [], selectedIndex: () => scope.layers.indexOf(scope.selectedLayer),
  stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
  updateHistoryButtons() {}, takeSnapshot() {throw new Error("Full snapshot");}
};
vm.createContext(scope);
vm.runInContext(part("function copyCanvas(", "function selectedIndex(") +
  "const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part('const copyLayerButton = document.createElement("button");',
    "function mirrorStoredLayer(layer) {"), scope);
const click = add.copyButton.click;
click();
const firstCopy = scope.layers[1];
assert.equal(scope.undoHistory[0].kind, "layer-copy");
assert.equal(scope.undoHistory[0].canvas, undefined);
assert.equal(scope.undoHistory[0].layers, undefined);
assert.equal(scope.undoHistory[0].index, 1);
assert.notEqual(firstCopy.canvas, original.canvas);
assert.equal(firstCopy.canvas.pixel, 81);
assert.equal(firstCopy.visible, false);
assert.equal(firstCopy.opacity, 43);
scope.undoAction();
assert.deepEqual(scope.layers, [other, original]);
assert.equal(scope.selectedLayer, original);
assert.equal(scope.redoHistory[0].canvas, undefined);
scope.redoAction();
assert.equal(scope.layers[1].canvas.pixel, 81);
assert.equal(scope.layers[1].name, "Первый (копия)");
assert.equal(scope.nextLayerNumber, 3);
// Two successive 4K copies remain undoable; Redo reconstructs each in order.
click();
assert.equal(scope.undoHistory.length, 2);
scope.undoAction();
scope.undoAction();
assert.deepEqual(scope.layers, [other, original]);
scope.redoAction();
scope.redoAction();
assert.equal(scope.layers[1].canvas.pixel, 81);
assert.equal(scope.layers[2].canvas.pixel, 81);
assert.equal(scope.undoHistory.length, 2);
const changed = scope.layers[1];
scope.rememberLayerVisibility(changed);
changed.visible = true;
scope.undoAction();
assert.equal(scope.layers[1].visible, false);
scope.undoAction();
scope.undoAction();
scope.redoAction();
scope.redoAction();
scope.redoAction();
assert.equal(scope.layers[1].visible, true);
assert.equal(scope.layers[1].canvas.pixel, 81);
console.log("PASS: two 4K layer copies undo/redo without project snapshots");