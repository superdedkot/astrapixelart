// Run: node tests/test_animation_tab_reentry.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "../ui/animation-panels.js"), "utf8"
);
const frameStart = source.indexOf("  function emptyFrame() {");
const frameEnd = source.indexOf("  function openFrame(index, fromPlayback = false) {", frameStart);
const panelStart = source.indexOf("  function syncPanels() {");
const panelEnd = source.indexOf("  // Запоминаем текущий кадр", panelStart);
assert.ok(frameStart >= 0 && frameEnd > frameStart);
assert.ok(panelStart >= 0 && panelEnd > panelStart);

const editorCanvas = { width: 64, height: 64 };
const activeLayer = { name: "Слой 1", canvas: editorCanvas, visible: true, opacity: 100 };
const thumbnail = {};
let frameCards = [];
let renders = 0;
let thumbnailDraws = 0;
let onionUpdates = 0;
let active = true;
const scope = {
  canvas: editorCanvas,
  document: {
    createElement: () => ({ width: 0, height: 0 }),
    body: { classList: { toggle() {} } }
  },
  chosenFormat: { count: 6 },
  chosenFrame: 0,
  frames: null,
  layers: [activeLayer],
  nextLayerNumber: 2,
  usedColors: [],
  selectionMask: null,
  selectedIndex: () => 0,
  tabAnimation: { classList: { contains: () => active } },
  stopDrawing() {},
  syncBottomPanels() {},
  frameList: { querySelectorAll: () => frameCards, querySelector: () => thumbnail },
  renderFrames() { renders++; frameCards = Array(6).fill({}); },
  drawFrameThumbnail(frame, target) {
    thumbnailDraws++;
    assert.equal(target, thumbnail);
    assert.equal(frame.layers[0].canvas, editorCanvas);
  },
  updateOnionSkin() { onionUpdates++; }
};
vm.createContext(scope);
vm.runInContext(source.slice(frameStart, frameEnd) + source.slice(panelStart, panelEnd), scope);
scope.syncPanels();
assert.equal(renders, 1);
assert.equal(scope.frames.length, 6);
assert.equal(scope.frames[0].layers[0].canvas, editorCanvas);
assert.ok(scope.frames.slice(1).every(frame => frame.layers[0].canvas === null));
active = false;
scope.syncPanels();
active = true;
scope.syncPanels();
assert.equal(renders, 1);
assert.equal(thumbnailDraws, 1);
assert.equal(onionUpdates, 1);
console.log("PASS: first frame reuses editor canvas and returning to animation reuses cards");