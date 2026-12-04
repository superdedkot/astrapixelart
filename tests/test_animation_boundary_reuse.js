// Run: node tests/test_animation_boundary_reuse.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const text = fs.readFileSync(path.join(__dirname, "../ui/animation-boundary.js"), "utf8");
const start = text.indexOf("  function captureEditor() {");
const end = text.indexOf("  function forwardClick(tab) {", start);
assert.ok(start >= 0 && end > start);
const artCanvas = { pixels: "art" };
const animationCanvas = { pixels: "animation" };
const restores = [];
const clears = [];
const scope = {
  canvas: { width: 64, height: 64 },
  layers: [{ name: "Art", canvas: artCanvas, visible: true, opacity: 100 }],
  selectedLayer: null, nextLayerNumber: 2, usedColors: [], selectionMask: null,
  undoHistory: [], redoHistory: [], selectedColor: "#ff0000", tool: "pen",
  projectNameElement: { textContent: "Art" },
  newProject: { disabled: false }, saveProject: { disabled: false },
  status: {}, overlay: { width: 64, height: 64 },
  overlayCtx: { clearRect() {} }, ctx: { clearRect(...args) { clears.push(args); } },
  ready: true, saveTimer: null,
  artState: null, animationState: null,
  stopDrawing() {}, selectedIndex: () => 0,
  clearTimeout() {},
  restoreSnapshot(snapshot, reuse) {
    restores.push(reuse);
    scope.layers = snapshot.layers.map(layer => ({ ...layer,
      canvas: reuse ? layer.canvas : { pixels: layer.canvas.pixels }
    }));
    scope.selectedLayer = scope.layers[snapshot.selectedIndex];
  },
  setSelectedColor() {}, chooseTool() {}, updateHistoryButtons() {},
  makeLayer() { return { name: "Animation", canvas: animationCanvas }; },
  redraw() {}, renderLayers() {}
};
scope.selectedLayer = scope.layers[0];
vm.createContext(scope);
vm.runInContext(text.slice(start, end), scope);
scope.enterAnimation();
assert.equal(scope.layers[0].canvas, animationCanvas);
assert.deepEqual(clears, [[0, 0, 64, 64]]);
scope.leaveAnimation();
assert.equal(scope.layers[0].canvas, artCanvas);
scope.enterAnimation();
assert.equal(scope.layers[0].canvas, animationCanvas);
assert.deepEqual(restores, [true, true]);
assert.equal(artCanvas.pixels, "art");
assert.equal(animationCanvas.pixels, "animation");
console.log("PASS: tab switches preserve independent Art/animation canvases without copies");