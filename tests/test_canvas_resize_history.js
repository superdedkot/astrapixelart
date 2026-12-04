// Run: node tests/test_canvas_resize_history.js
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
  const result = {width, height, pixels: new Map()};
  result.getContext = () => ({
    drawImage(source, x, y, targetWidth, targetHeight) {
      for (const [key, value] of source.pixels) {
        const [px, py] = key.split(",").map(Number);
        const nx = Math.floor(px * targetWidth / source.width);
        const ny = Math.floor(py * targetHeight / source.height);
        result.pixels.set(`${nx},${ny}`, value);
      }
    }
  });
  return result;
}
const first = {name: "first", canvas: image(24, 24), visible: true, opacity: 100};
const second = {name: "second", canvas: image(24, 24), visible: false, opacity: 45};
first.canvas.pixels.set("20,20", 123);
second.canvas.pixels.set("5,5", 45);
const oldFirst = first.canvas, oldSecond = second.canvas;
const mask = new Uint8Array(24 * 24);
mask[10 * 24 + 10] = 1;
const sizeSelect = {value: "4", addEventListener(type, callback) {this[type] = callback;}};
const scope = {
  canvas: {width: 8, height: 8}, overlay: {width: 8, height: 8}, sizeSelect,
  document: {createElement: () => image()}, layers: [first, second], selectedLayer: second,
  selectionMask: mask, selectionBounds: {left: 2, top: 2, right: 2, bottom: 2},
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, usedColors: [], status: {},
  selectionMove: null, nextLayerNumber: 3,
  stopDrawing() {}, redraw() {}, drawSelectionOutline() {}, updateGrid() {},
  scheduleSave() {}, updateHistoryButtons() {},
  takeSnapshot() {throw new Error("Full snapshot during resize");}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part('sizeSelect.addEventListener("change",', "function moveLayerPixels(dx, dy) {"), scope);
sizeSelect.change();
assert.equal(scope.canvas.width, 4);
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "canvas-resize");
assert.equal(scope.undoHistory[0].layers, undefined);
assert.equal(scope.undoHistory[0].layerCanvases[0], oldFirst);
assert.equal(scope.undoHistory[0].layerCanvases[1], oldSecond);
assert.equal(first.canvas.pixels.has("20,20"), false);
assert.equal(scope.selectionMask, null);
scope.undoAction();
assert.equal(scope.canvas.width, 8);
assert.equal(sizeSelect.value, "8");
assert.equal(first.canvas, oldFirst);
assert.equal(second.canvas, oldSecond);
assert.equal(first.canvas.pixels.get("20,20"), 123);
assert.deepEqual([...scope.selectionMask], [...mask]);
assert.equal(scope.selectedLayer, second);
scope.redoAction();
assert.equal(scope.canvas.width, 4);
assert.equal(first.canvas.pixels.has("20,20"), false);
assert.equal(second.canvas.pixels.get("2,2"), 45);
scope.undoAction();
assert.equal(first.canvas.pixels.get("20,20"), 123);
assert.equal(scope.undoHistory.length, 0);
sizeSelect.value = "16";
sizeSelect.change();
sizeSelect.value = "4";
sizeSelect.change();
assert.equal(scope.undoHistory.length, 2);
scope.undoAction();
assert.equal(scope.canvas.width, 16);
scope.undoAction();
assert.equal(scope.canvas.width, 8);
assert.equal(first.canvas.pixels.get("20,20"), 123);
scope.redoAction();
scope.redoAction();
assert.equal(scope.canvas.width, 4);
assert.equal(scope.undoHistory.length, 2);
// The real 4K -> 2K -> 1K sequence with two 3x3 layers must retain both steps.
scope.undoHistory.splice(0);
scope.redoHistory.splice(0);
scope.canvas.width = scope.canvas.height = 4096;
scope.overlay.width = scope.overlay.height = 4096;
first.canvas = image(12288, 12288);
second.canvas = image(12288, 12288);
first.canvas.pixels.set("9000,9000", 191);
second.canvas.pixels.set("6000,6000", 82);
scope.selectionMask = null;
scope.selectionBounds = null;
sizeSelect.value = "2048";
sizeSelect.change();
sizeSelect.value = "1024";
sizeSelect.change();
assert.equal(scope.undoHistory.length, 2);
scope.undoAction();
assert.equal(scope.canvas.width, 2048);
scope.undoAction();
assert.equal(scope.canvas.width, 4096);
assert.equal(first.canvas.pixels.get("9000,9000"), 191);
assert.equal(second.canvas.pixels.get("6000,6000"), 82);
scope.redoAction();
scope.redoAction();
assert.equal(scope.canvas.width, 1024);
assert.equal(scope.undoHistory.length, 2);
console.log("PASS: resize reuses original layer canvases and restores cropped pixels");