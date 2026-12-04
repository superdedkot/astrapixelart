// Run: node tests/test_layer_add_history.js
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
const original = {canvas: {width: 24, height: 24}, name: "Слой 1"};
const buttons = {add: {handlers: {}, addEventListener(name, callback) {
  this.handlers[name] = callback;
}}, delete: {addEventListener() {}}};
const scope = {
  canvas: {width: 8}, layers: [original], selectedLayer: original,
  nextLayerNumber: 2, selectionMask: null, selectionBounds: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, strokeHistory: null,
  usedColors: [], status: {}, selectionMove: null,
  addLayerButton: buttons.add, deleteLayerButton: buttons.delete,
  selectedIndex: () => scope.layers.indexOf(scope.selectedLayer),
  makeLayer: () => ({canvas: {width: 24, height: 24}, name: `Слой ${scope.nextLayerNumber++}`}),
  stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
  updateHistoryButtons() {}, takeSnapshot() {throw new Error("Full snapshot on add");}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part('addLayerButton.addEventListener("click",', 'deleteLayerButton.addEventListener("click",'), scope);
buttons.add.handlers.click();
const added = scope.layers[0];
assert.equal(added.name, "Слой 2");
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "layer-add");
assert.equal(scope.undoHistory[0].layers, undefined);
assert.equal(scope.layers[1], original);
scope.undoAction();
assert.equal(scope.layers.length, 1);
assert.equal(scope.selectedLayer, original);
assert.equal(scope.nextLayerNumber, 2);
assert.equal(scope.redoHistory[0].layer.name, "Слой 2");
assert.equal(scope.redoHistory[0].layer.canvas, undefined);
scope.redoAction();
const restored = scope.layers[0];
assert.notEqual(restored, added);
assert.equal(restored.name, added.name);
assert.equal(scope.selectedLayer, restored);
assert.equal(scope.nextLayerNumber, 3);
// A later change of the new layer is undone before removing the layer.
scope.rememberLayerVisibility(restored);
restored.visible = false;
scope.undoAction();
assert.equal(restored.visible, undefined);
scope.undoAction();
assert.equal(scope.selectedLayer, original);
scope.redoAction();
scope.redoAction();
assert.equal(scope.layers[0].name, added.name);
assert.equal(scope.layers[0].visible, false);
console.log("PASS: adding a layer retains prior canvases and supports undo/redo");
// A detached empty 4K layer must not consume ~576 MiB of Redo storage.
function largeCanvas(width = 0, height = 0) {
  const image = {width, height, pixel: 0};
  image.getContext = () => ({
    drawImage(source, ...args) {
      const sx = args.length === 8 ? args[0] : 0;
      const sy = args.length === 8 ? args[1] : 0;
      const dx = args.length === 8 ? args[4] : args[0];
      const dy = args.length === 8 ? args[5] : args[1];
      if (sx === 0 && sy === 0 && dx === 0 && dy === 0) image.pixel = source.pixel;
    },
    clearRect(x, y, width, height) {
      if (x <= 0 && y <= 0 && x + width > 0 && y + height > 0) image.pixel = 0;
    }
  });
  return image;
}
const largeOriginal = {canvas: largeCanvas(12288, 12288), name: "Слой 1"};
const large = {
  canvas: {width: 4096, height: 4096}, layers: [largeOriginal], selectedLayer: largeOriginal,
  nextLayerNumber: 2, selectionMask: null, selectionBounds: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, strokeHistory: null,
  usedColors: [], status: {}, selectionMove: null,
  selectedIndex: () => large.layers.indexOf(large.selectedLayer),
  stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
  renderUsedColors() {}, drawSelectionOutline() {}, paintDiagnostic: null,
  document: {createElement: () => largeCanvas()},
  updateHistoryButtons() {}, takeSnapshot() {throw new Error("Full 4K snapshot");},
  makeLayer(name) {return {name: name || `Слой ${large.nextLayerNumber++}`,
    canvas: largeCanvas(12288, 12288), visible: true, opacity: 100};}
};
vm.createContext(large);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);'), large);
for (let i = 0; i < 2; i++) {
  const before = large.nextLayerNumber;
  const layer = large.makeLayer();
  large.rememberLayerAddition(0, before);
  large.layers.unshift(layer);
  large.selectedLayer = layer;
}
large.undoAction();
large.undoAction();
assert.equal(large.layers.length, 1);
assert.equal(large.redoHistory.length, 2);
large.redoAction();
large.redoAction();
assert.deepEqual(large.layers.map(layer => layer.name),
  ["Слой 3", "Слой 2", "Слой 1"]);
assert.deepEqual(large.undoHistory.map(action => action.kind),
  ["layer-add", "layer-add"]);
// A later stroke must be replayed after the empty layer is reconstructed.
const painted = large.layers[0];
painted.canvas.pixel = 0;
large.beginStrokeHistory();
large.rememberStrokeTile(-4096, -4096);
assert.equal(large.strokeHistory.tiles.length, 1);
assert.equal(large.strokeHistory.tiles[0].canvas.pixel, 0);
painted.canvas.pixel = 255;
large.finishStrokeHistory();
assert.equal(large.undoHistory.at(-1).kind, "stroke");
assert.equal(large.undoHistory.length, 3);
large.undoAction();
assert.equal(large.layers[0].canvas.pixel, 0);
large.undoAction();
large.undoAction();
assert.equal(large.redoHistory.length, 3);
large.redoAction();
large.redoAction();
large.redoAction();
assert.equal(large.layers[0].canvas.pixel, 255);