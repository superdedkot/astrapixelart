// Run: node tests/test_visibility_history.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const main = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
function part(start, end) {
  const first = main.indexOf(start), last = main.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return main.slice(first, last);
}
function makeCanvas(width = 0, height = 0) {
  const image = {width, height, pixels: new Map()};
  image.getContext = () => ({
    clearRect(x, y, w, h) {
      for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++)
        image.pixels.delete(`${col},${row}`);
    },
    drawImage(source, ...args) {
      const [sx, sy, w, h, dx, dy] = args.length === 8 ? args :
        [0, 0, source.width, source.height, args[0], args[1]];
      const values = [];
      for (let row = 0; row < h; row++) for (let col = 0; col < w; col++)
        values.push(source.pixels.get(`${sx + col},${sy + row}`));
      let i = 0;
      for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
        const value = values[i++];
        if (value) image.pixels.set(`${dx + col},${dy + row}`, value);
      }
    }
  });
  return image;
}
const first = {canvas: makeCanvas(24, 24), visible: true};
const second = {canvas: makeCanvas(24, 24), visible: true};
first.canvas.pixels.set("10,10", 255);
const scope = {
  canvas: makeCanvas(8, 8), layers: [first, second], selectedLayer: first,
  selectionMask: null, selectionBounds: null, selectionMove: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, strokeHistory: null,
  paintDiagnostic: null, usedColors: [], status: {},
  selectedIndex: () => 0, document: {createElement: () => makeCanvas()},
  stopDrawing() {}, redraw() {}, drawSelectionOutline() {}, renderUsedColors() {},
  renderLayers() {}, scheduleSave() {}, updateHistoryButtons() {},
  takeSnapshot() {throw new Error("Visibility must not copy layers");}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", 'undoButton.addEventListener("click", undoAction);'), scope);

scope.rememberLayerVisibility(second);
second.visible = false;
assert.equal(scope.undoHistory.at(-1).kind, "visibility");
assert.equal(scope.undoHistory.at(-1).layers, undefined);
scope.undoAction();
assert.equal(second.visible, true);
assert.equal(first.canvas.pixels.get("10,10"), 255);
scope.redoAction();
assert.equal(second.visible, false);

// A tile edit after visibility toggling remains independently undoable.
scope.beginStrokeHistory();
scope.rememberStrokeTile(2, 2);
first.canvas.pixels.set("10,10", 120);
scope.finishStrokeHistory();
scope.undoAction();
assert.equal(first.canvas.pixels.get("10,10"), 255);
assert.equal(second.visible, false);
scope.undoAction();
assert.equal(second.visible, true);
scope.redoAction();
scope.redoAction();
assert.equal(second.visible, false);
assert.equal(first.canvas.pixels.get("10,10"), 120);
console.log("PASS: visibility history avoids full snapshots and interleaves with tile undo");