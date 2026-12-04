// Run: node tests/test_selection_copy_history.js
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
  canvas.getContext = () => ({
    drawImage(source, sx, sy, sw, sh, dx, dy) {
      for (const [key, value] of source.pixels) {
        const [x, y] = key.split(",").map(Number);
        if (x >= sx && x < sx + sw && y >= sy && y < sy + sh)
          canvas.pixels.set(`${dx + x - sx},${dy + y - sy}`, value);
      }
    },
    getImageData(x, y, width, height) {
      assert.ok(width <= 2 && height <= 2, "only selection bounds may be read");
      const data = new Uint8ClampedArray(width * height * 4);
      for (let row = 0; row < height; row++) for (let col = 0; col < width; col++) {
        const pixel = canvas.pixels.get(`${x + col},${y + row}`);
        if (pixel) data.set(pixel, (row * width + col) * 4);
      }
      return {data, width, height};
    },
    putImageData(image, x, y) {
      for (let row = 0; row < image.height; row++) for (let col = 0; col < image.width; col++) {
        const pixel = [...image.data.subarray((row * image.width + col) * 4,
          (row * image.width + col + 1) * 4)];
        const key = `${x + col},${y + row}`;
        if (pixel[3]) canvas.pixels.set(key, pixel);
        else canvas.pixels.delete(key);
      }
    }
  });
  canvas.addEventListener = function(type, callback) {this[type] = callback;};
  return canvas;
}
const size = 4096, stride = size * 3;
const original = {name: "Оригинал", canvas: makeCanvas(stride, stride), opacity: 56, visible: true};
original.canvas.pixels.set(`${size + 5},${size + 6}`, [255, 0, 0, 255]);
original.canvas.pixels.set(`${size + 6},${size + 6}`, [0, 255, 0, 255]);
original.canvas.pixels.set(`${size + 5},${size + 7}`, [0, 0, 255, 255]);
const other = {name: "Другой", canvas: makeCanvas(stride, stride)};
const mask = new Uint8Array(stride * stride);
mask[(size + 6) * stride + size + 5] = 1;
const addButton = {insertAdjacentElement(type, button) {this.copySelection = button;}};
const scope = {
  canvas: {width: size, height: size}, document: {createElement: () => makeCanvas()},
  addLayerButton: addButton, layers: [other, original], selectedLayer: original,
  selectionMask: mask, selectionBounds: {left: 5, top: 6, right: 6, bottom: 7},
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, nextLayerNumber: 3,
  usedColors: [], status: {}, selectionMove: null,
  selectedIndex: () => scope.layers.indexOf(scope.selectedLayer),
  stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
  updateHistoryButtons() {}, takeSnapshot() {throw new Error("Full snapshot");},
  makeLayer(name) {return {name, canvas: makeCanvas(stride, stride), visible: true, opacity: 100};}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part('const copySelectionButton = document.createElement("button");',
    'const copyLayerButton = document.createElement("button");'), scope);
addButton.copySelection.click();
const first = scope.layers[1];
assert.equal(scope.undoHistory[0].kind, "selection-copy");
assert.equal(scope.undoHistory[0].layers, undefined);
assert.equal(scope.undoHistory[0].mask.length, 4);
assert.equal(first.opacity, 56);
assert.deepEqual(first.canvas.pixels.get(`${size + 5},${size + 6}`), [255, 0, 0, 255]);
assert.equal(first.canvas.pixels.has(`${size + 6},${size + 6}`), false);
assert.equal(first.canvas.pixels.has(`${size + 5},${size + 7}`), false);
addButton.copySelection.click();
assert.equal(scope.undoHistory.length, 2);
scope.undoAction();
scope.undoAction();
assert.deepEqual(scope.layers, [other, original]);
assert.equal(scope.selectedLayer, original);
mask.fill(0); // Redo must use the historical mask, not the current selection.
scope.redoAction();
scope.redoAction();
assert.equal(scope.layers[1].canvas.pixels.has(`${size + 5},${size + 6}`), true);
assert.equal(scope.layers[2].canvas.pixels.has(`${size + 5},${size + 6}`), true);
assert.equal(scope.layers[2].canvas.pixels.size, 1);
assert.equal(scope.undoHistory.length, 2);
console.log("PASS: 4K selection copies use bounded masks and replay without snapshots");