// Run: node tests/test_layer_import_history.js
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
function backing() {
  const canvas = {width: 12288, height: 12288, pixel: 0};
  canvas.getContext = () => ({drawImage(image) {canvas.pixel = image.pixel;}});
  return canvas;
}
const first = {name: "Первый", canvas: backing()};
const second = {name: "Второй", canvas: backing()};
const scope = {
  canvas: {width: 4096, height: 4096}, layers: [first, second], selectedLayer: second,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, nextLayerNumber: 3,
  status: {}, selectionMove: null, selectionMask: null, selectionBounds: null,
  usedColors: [], selectedIndex: () => scope.layers.indexOf(scope.selectedLayer),
  stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
  updateHistoryButtons() {}, takeSnapshot() {throw new Error("Full snapshot");},
  makeLayer(name) {return {name, canvas: backing(), visible: true, opacity: 100};},
  allowedExtensions: /\.(png|jpe?g|webp|bmp)$/i,
  readFileAsDataUrl: async file => file.name,
  loadImage: async name => ({naturalWidth: 4096, naturalHeight: 4096,
    width: 4096, height: 4096, src: name, pixel: name === "a.png" ? 72 : 93})
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);') +
  part("async function importImage(file) {", "async function importWithMessage(file) {"), scope);
(async () => {
  await scope.importImage({name: "a.png", size: 100});
  await scope.importImage({name: "b.png", size: 100});
  assert.deepEqual(scope.layers.map(layer => layer.name),
    ["Импорт: b.png", "Импорт: a.png", "Первый", "Второй"]);
  assert.equal(scope.layers[0].canvas.pixel, 93);
  assert.equal(scope.layers[1].canvas.pixel, 72);
  assert.deepEqual(scope.undoHistory.map(action => action.kind),
    ["layer-import", "layer-import"]);
  assert.equal(scope.undoHistory[0].layers, undefined);
  assert.equal(scope.undoHistory[1].layer, undefined);
  scope.undoAction();
  scope.undoAction();
  assert.deepEqual(scope.layers, [first, second]);
  assert.equal(scope.selectedLayer, second);
  assert.equal(scope.redoHistory.length, 2);
  scope.redoAction();
  scope.redoAction();
  assert.equal(scope.layers[0].canvas.pixel, 93);
  assert.equal(scope.layers[1].canvas.pixel, 72);
  assert.equal(scope.undoHistory.length, 2);
  const imported = scope.layers[0];
  scope.rememberLayerVisibility(imported);
  imported.visible = false;
  scope.undoAction();
  scope.undoAction();
  scope.undoAction();
  scope.redoAction();
  scope.redoAction();
  scope.redoAction();
  assert.equal(scope.layers[0].visible, false);
  assert.equal(scope.layers[0].canvas.pixel, 93);
  await assert.rejects(scope.importImage({name: "broken.txt", size: 100}));
  assert.equal(scope.undoHistory.length, 3);
  console.log("PASS: two 4K imports undo/redo without project snapshots");
})().catch(error => {console.error(error); process.exitCode = 1;});