// Run: node tests/test_layer_mirror_history.js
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
function makeCanvas(width = 0, height = 0) {
  const canvas = {width, height, pixels: new Map()};
  const context = {
    mirrored: false,
    save() {this.previousMirrored = this.mirrored;},
    restore() {this.mirrored = this.previousMirrored;},
    translate() {}, scale() {this.mirrored = true;},
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
        const pixel = canvas.pixels.get(`${x + col},${y + row}`);
        if (pixel) data.set(pixel, (row * w + col) * 4);
      }
      return {data, width: w, height: h};
    },
    putImageData(image, x, y) {
      for (let row = 0; row < image.height; row++) for (let col = 0; col < image.width; col++) {
        const pixel = [...image.data.subarray((row * image.width + col) * 4,
          (row * image.width + col + 1) * 4)];
        const key = `${x + col},${y + row}`;
        if (pixel[3]) canvas.pixels.set(key, pixel);
        else canvas.pixels.delete(key);
      }
    },
    drawImage(source, ...args) {
      const [sx, sy, w, h, dx, dy] = args.length === 8 ? args :
        [0, 0, source.width, source.height, args[0], args[1]];
      for (const [key, value] of source.pixels) {
        const [x, y] = key.split(",").map(Number);
        if (x < sx || y < sy || x >= sx + w || y >= sy + h) continue;
        const destX = this.mirrored ? canvas.width - 1 - x : dx + x - sx;
        canvas.pixels.set(`${destX},${dy + y - sy}`, value);
      }
    },
    clearRect(x, y, w, h) {
      for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++)
        canvas.pixels.delete(`${col},${row}`);
    }
  };
  canvas.getContext = () => context;
  return canvas;
}
const original = makeCanvas(24, 24), other = makeCanvas(24, 24);
original.pixels.set("10,12", [255, 0, 0, 255]);
other.pixels.set("7,7", [0, 255, 0, 80]);
const first = {canvas: original}, second = {canvas: other};
const mask = new Uint8Array(24 * 24);
mask[12 * 24 + 10] = 1;
const scope = {
  canvas: {width: 8, height: 8}, overlay: {width: 8, height: 8},
  overlayCtx: {clearRect() {}}, layers: [first, second], selectedLayer: first,
  selectedIndex: () => 0, selectionMask: null,
  selectionBounds: {left: 2, top: 4, right: 2, bottom: 4}, selectionMove: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, strokeHistory: null,
  paintDiagnostic: null,
  usedColors: [], status: {}, document: {createElement: () => makeCanvas()},
  ImageData: class {constructor(data, width, height) {Object.assign(this, {data, width, height});}},
  stopDrawing() {}, redraw() {}, drawSelectionOutline() {}, renderUsedColors() {},
  scheduleSave() {},
  updateHistoryButtons() {},
  takeSnapshot() {throw new Error("Full snapshot of other layers");}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part("function rememberMoveRegion(", "function beginDeformationHistory(") +
  part("function mirrorStoredLayer(layer) {", "const mirrorLayerButton"), scope);
scope.mirrorLayers(false);
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "layer-mirror");
assert.equal(scope.undoHistory[0].layers, undefined);
assert.notEqual(first.canvas, original);
assert.deepEqual(first.canvas.pixels.get("13,12"), [255, 0, 0, 255]);
assert.equal(scope.selectionMask, null);
scope.undoAction();
assert.deepEqual(first.canvas.pixels.get("10,12"), [255, 0, 0, 255]);
assert.equal(scope.selectionMask, null);
assert.equal(second.canvas, other);
scope.redoAction();
assert.deepEqual(first.canvas.pixels.get("13,12"), [255, 0, 0, 255]);
assert.equal(scope.selectionMask, null);
assert.deepEqual(second.canvas.pixels.get("7,7"), [0, 255, 0, 80]);
// Repeated full-layer mirrors must preserve earlier compact history steps.
scope.mirrorLayers(false);
scope.mirrorLayers(false);
assert.equal(scope.undoHistory.length, 3);
scope.undoAction();
scope.undoAction();
scope.undoAction();
assert.equal(scope.redoHistory.length, 3);
scope.redoAction();
scope.redoAction();
scope.redoAction();
assert.equal(scope.redoHistory.length, 0);
// Selection mirror changes only selected pixels, not the entire layer.
scope.selectionMask = mask;
mask[12 * 24 + 11] = 1;
scope.selectionBounds = {left: 2, top: 4, right: 4, bottom: 4};
first.canvas.pixels.set("12,12", [0, 0, 255, 255]); // unselected background
const beforeSelected = first.canvas;
first.canvas.pixels.set("10,12", [255, 0, 0, 255]);
scope.mirrorLayers(false);
assert.equal(first.canvas, beforeSelected);
assert.deepEqual(first.canvas.pixels.get("10,12"), undefined);
assert.deepEqual(first.canvas.pixels.get("12,12"), [255, 0, 0, 255]);
assert.equal(scope.selectionMask[12 * 24 + 12], 1);
assert.equal(scope.selectionMask[12 * 24 + 10], 0);
assert.deepEqual(scope.undoHistory.at(-1).tiles[0].canvas.pixels.get("12,12"),
  [0, 0, 255, 255]);
scope.undoAction();
assert.deepEqual(first.canvas.pixels.get("12,12"), [0, 0, 255, 255]);
assert.equal(scope.selectionMask[12 * 24 + 10], 1);
scope.redoAction();
assert.deepEqual(first.canvas.pixels.get("12,12"), [255, 0, 0, 255]);
// Mirroring the entire project must not snapshot any of its layers.
const beforeProjectMask = new Uint8Array(scope.selectionMask);
const beforeProjectBounds = {...scope.selectionBounds};
const beforeFirstPixels = [...first.canvas.pixels].sort();
const beforeSecondPixels = [...second.canvas.pixels].sort();
scope.mirrorLayers(true);
assert.equal(scope.undoHistory.at(-1).kind, "project-mirror");
assert.equal(scope.undoHistory.at(-1).layers, undefined);
assert.equal(scope.selectionMask, null);
assert.equal(scope.selectionBounds, null);
const mirroredFirstPixels = [...first.canvas.pixels].sort();
const mirroredSecondPixels = [...second.canvas.pixels].sort();
scope.undoAction();
assert.deepEqual([...first.canvas.pixels].sort(), beforeFirstPixels);
assert.deepEqual([...second.canvas.pixels].sort(), beforeSecondPixels);
assert.deepEqual([...scope.selectionMask], [...beforeProjectMask]);
assert.deepEqual({...scope.selectionBounds}, beforeProjectBounds);
assert.equal(scope.redoHistory.at(-1).layers, undefined);
scope.redoAction();
assert.deepEqual([...first.canvas.pixels].sort(), mirroredFirstPixels);
assert.deepEqual([...second.canvas.pixels].sort(), mirroredSecondPixels);
assert.equal(scope.selectionMask, null);
assert.equal(scope.selectionBounds, null);
// Multiple consecutive project mirrors must remain individually undoable.
scope.mirrorLayers(true);
scope.mirrorLayers(true);
for (let i = 0; i < 3; i++) scope.undoAction();
assert.deepEqual([...first.canvas.pixels].sort(), beforeFirstPixels);
assert.deepEqual([...scope.selectionMask], [...beforeProjectMask]);
for (let i = 0; i < 3; i++) scope.redoAction();
assert.deepEqual([...first.canvas.pixels].sort(), mirroredFirstPixels);
console.log("PASS: mirror one layer keeps other canvases and restores selection");