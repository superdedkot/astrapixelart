// Run: node tests/test_restore_canvas_size.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const text = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = text.indexOf("function restoreSnapshot(snapshot, reuseLayers = false) {");
const end = text.indexOf("function undoAction() {", start);
assert.ok(start >= 0 && end > start);
let canvasResets = 0;
let overlayResets = 0;
function sizedCanvas(size, count) {
  let width = size;
  let height = size;
  return {
    get width() { return width; }, set width(value) { width = value; count(); },
    get height() { return height; }, set height(value) { height = value; count(); }
  };
}
const canvas = sizedCanvas(64, () => canvasResets++);
const overlay = sizedCanvas(64, () => overlayResets++);
const image = {};
const snapshot = {size: 64, selectedIndex: 0, nextLayerNumber: 2,
  usedColors: [], selectionMask: null,
  layers: [{name: "Слой 1", canvas: image, visible: true, opacity: 100}]};
const scope = {canvas, overlay, sizeSelect: {}, usedColors: [],
  layers: [], selectedLayer: null, nextLayerNumber: 0, selectionMask: null,
  stopDrawing() {}, redraw() {}, drawSelectionOutline() {},
  renderLayers() {}, renderUsedColors() {}, updateGrid() {},
  updateHistoryButtons() {}, scheduleSave() {}, Uint8Array};
vm.createContext(scope);
vm.runInContext(text.slice(start, end), scope);
scope.restoreSnapshot(snapshot, true);
assert.equal(canvasResets, 0);
assert.equal(overlayResets, 0);
assert.equal(scope.layers[0].canvas, image);
snapshot.size = 128;
scope.restoreSnapshot(snapshot, true);
assert.equal(canvasResets, 2);
assert.equal(overlayResets, 2);
console.log("PASS: unchanged canvas dimensions are not reset on restore");