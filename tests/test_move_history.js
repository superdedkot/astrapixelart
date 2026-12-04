// Run: node tests/test_move_history.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const text = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
function part(start, end) {
  const first = text.indexOf(start);
  const last = text.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return text.slice(first, last);
}
function makeCanvas(width = 0, height = 0) {
  const pixels = new Map();
  const image = {width, height, pixels};
  image.getContext = () => ({
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          data[(row * w + col) * 4 + 3] = pixels.get(`${x + col},${y + row}`) || 0;
        }
      }
      return {data, width: w, height: h};
    },
    putImageData(data, x, y) {
      for (let row = 0; row < data.height; row++) {
        for (let col = 0; col < data.width; col++) {
          const key = `${x + col},${y + row}`;
          const value = data.data[(row * data.width + col) * 4 + 3];
          if (value) pixels.set(key, value);
          else pixels.delete(key);
        }
      }
    },
    clearRect(x, y, w, h) {
      for (let row = y; row < y + h; row++) {
        for (let col = x; col < x + w; col++) pixels.delete(`${col},${row}`);
      }
    },
    drawImage(source, ...args) {
      const [sx, sy, sw, sh, dx, dy] = args.length === 8
        ? args : [0, 0, source.width, source.height, args[0], args[1]];
      const values = [];
      for (let row = 0; row < sh; row++) {
        for (let col = 0; col < sw; col++) {
          values.push(source.pixels.get(`${sx + col},${sy + row}`));
        }
      }
      let i = 0;
      for (let row = 0; row < sh; row++) {
        for (let col = 0; col < sw; col++) {
          const value = values[i++];
          if (value && dx + col >= 0 && dy + row >= 0 &&
              dx + col < image.width && dy + row < image.height) {
            pixels.set(`${dx + col},${dy + row}`, value);
          }
        }
      }
    }
  });
  return image;
}

const canvas = makeCanvas(8, 8);
const layerCanvas = makeCanvas(24, 24);
const otherCanvas = makeCanvas(24, 24);
const layer = {canvas: layerCanvas};
layerCanvas.pixels.set("10,10", 255);
layerCanvas.pixels.set("11,10", 120); // covered by first step
layerCanvas.pixels.set("8,8", 90); // unrelated pixel
otherCanvas.pixels.set("8,8", 60);
const mask = new Uint8Array(24 * 24);
mask[10 * 24 + 10] = 1;
const scope = {
  canvas, layers: [layer, {canvas: otherCanvas}], selectedLayer: layer,
  selectionMask: mask, selectionBounds: {left: 2, top: 2, right: 2, bottom: 2},
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
  strokeHistory: null, paintDiagnostic: null, usedColors: [], status: {},
  selectedIndex: () => 0, stopDrawing() {}, renderUsedColors() {},
  redraw() {}, drawSelectionOutline() {}, scheduleSave() {}, updateHistoryButtons() {},
  takeSnapshot() { throw new Error("Full project snapshot during bounded move"); },
  document: {createElement: () => makeCanvas()},
  ImageData: class { constructor(data, width, height) { Object.assign(this, {data, width, height}); } }
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", "undoButton.addEventListener(") +
  part("let selectionMove = null;", "function movePointerCell("), scope);

scope.beginMoveHistory();
scope.moveActivePixels(1, 0);
scope.moveActivePixels(1, 0);
scope.finishStrokeHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "stroke");
assert.equal(scope.undoHistory[0].tiles.length, 1);
assert.equal(layerCanvas.pixels.get("12,10"), 255);
assert.equal(layerCanvas.pixels.get("11,10"), 120);
assert.equal(scope.selectionMask[10 * 24 + 12], 1);
assert.equal(scope.selectionBounds.left, 4);
scope.undoAction();
assert.equal(layerCanvas.pixels.get("10,10"), 255);
assert.equal(layerCanvas.pixels.get("12,10"), undefined);
assert.equal(layerCanvas.pixels.get("11,10"), 120);
assert.equal(layerCanvas.pixels.get("8,8"), 90);
assert.equal(otherCanvas.pixels.get("8,8"), 60);
assert.equal(scope.selectionMask[10 * 24 + 10], 1);
assert.equal(scope.selectionBounds.left, 2);
scope.redoAction();
assert.equal(layerCanvas.pixels.get("12,10"), 255);
assert.equal(scope.selectionMask[10 * 24 + 12], 1);
assert.equal(scope.selectionBounds.left, 4);
// A second move followed by Undo must not reuse the previous drag's cache.
scope.beginMoveHistory();
scope.moveActivePixels(1, 0);
scope.finishStrokeHistory();
assert.equal(layerCanvas.pixels.get("13,10"), 255);
scope.undoAction();
assert.equal(layerCanvas.pixels.get("12,10"), 255);
assert.equal(layerCanvas.pixels.get("13,10"), undefined);
assert.equal(scope.selectionBounds.left, 4);
scope.redoAction();
assert.equal(layerCanvas.pixels.get("13,10"), 255);
assert.equal(scope.selectionBounds.left, 5);
// Undo while dragging must finish the pending action and release its pointer.
scope.tool = "move";
scope.drawing = false;
scope.movePointer = 7;
scope.moveCell = {x: 5, y: 2};
scope.moveStarted = true;
scope.outsidePaintPointer = null;
scope.freePath = [];
scope.paintRegions = new Map();
scope.moveDiagnostic = null;
scope.paintDiagnostic = null;
scope.finishLayerMove = () => {};
vm.runInContext(part("function stopDrawing() {", 'canvas.addEventListener("pointercancel", stopDrawing);'), scope);
scope.beginMoveHistory();
scope.moveActivePixels(1, 0);
assert.equal(layerCanvas.pixels.get("14,10"), 255);
scope.undoAction();
assert.equal(scope.movePointer, null);
assert.equal(scope.strokeHistory, null);
assert.equal(layerCanvas.pixels.get("13,10"), 255);
assert.equal(layerCanvas.pixels.get("14,10"), undefined);
assert.equal(scope.selectionBounds.left, 5);
// Moving into a new storage tile must snapshot its original contents, too.
const wideCanvas = makeCanvas(128, 128);
const wideLayer = {canvas: makeCanvas(384, 384)};
const wideMask = new Uint8Array(384 * 384);
wideMask[140 * 384 + 255] = 1;
wideLayer.canvas.pixels.set("255,140", 255);
wideLayer.canvas.pixels.set("256,140", 120);
const wide = {
  canvas: wideCanvas, layers: [wideLayer], selectedLayer: wideLayer,
  selectionMask: wideMask,
  selectionBounds: {left: 127, top: 12, right: 127, bottom: 12},
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
  strokeHistory: null, paintDiagnostic: null, usedColors: [], status: {},
  selectedIndex: () => 0, stopDrawing() {}, renderUsedColors() {},
  redraw() {}, drawSelectionOutline() {}, scheduleSave() {}, updateHistoryButtons() {},
  takeSnapshot() { throw new Error("Full snapshot across tile boundary"); },
  document: {createElement: () => makeCanvas()},
  ImageData: scope.ImageData
};
vm.createContext(wide);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", "undoButton.addEventListener(") +
  part("function moveLayerPixels(dx, dy) {", "function movePointerCell("), wide);
wide.beginMoveHistory();
wide.moveActivePixels(1, 0);
wide.finishStrokeHistory();
assert.equal(wide.undoHistory[0].tiles.length, 2);
wide.undoAction();
assert.equal(wideLayer.canvas.pixels.get("255,140"), 255);
assert.equal(wideLayer.canvas.pixels.get("256,140"), 120);
wide.redoAction();
assert.equal(wideLayer.canvas.pixels.get("256,140"), 255);
assert.equal(wide.selectionBounds.left, 127 + 1);

wide.selectionMask = null;
wide.takeSnapshot = () => { throw new Error("Full snapshot during whole-layer move"); };
wide.beginMoveHistory();
assert.equal(wide.undoHistory.at(-1).kind, "layer-move");
assert.equal(wide.undoHistory.at(-1).canvas.width, 384);
assert.equal(wide.undoHistory.at(-1).layers, undefined);
wide.moveActivePixels(1, 0);
wide.finishLayerMove();
wide.undoAction();
assert.equal(wideLayer.canvas.pixels.get("256,140"), 255);
wide.redoAction();
assert.equal(wideLayer.canvas.pixels.get("257,140"), 255);

// A filled layer can cross the backing canvas edge and come back during the
// same drag without losing pixels; each drag creates only one working canvas.
const edgeCanvas = makeCanvas(8, 8);
const edgeLayer = {canvas: makeCanvas(24, 24)};
const untouchedLayer = {canvas: makeCanvas(24, 24)};
edgeLayer.canvas.pixels.set("23,10", 255);
edgeLayer.canvas.pixels.set("10,10", 120);
untouchedLayer.canvas.pixels.set("12,10", 90);
let created = 0;
const edge = {
  canvas: edgeCanvas, layers: [edgeLayer, untouchedLayer], selectedLayer: edgeLayer,
  selectionMask: null, selectionBounds: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
  strokeHistory: null, paintDiagnostic: null, usedColors: [], status: {},
  selectedIndex: () => 0, stopDrawing() {}, updateHistoryButtons() {},
  redraw() {}, renderUsedColors() {}, scheduleSave() {},
  document: {createElement() { created++; return makeCanvas(); }},
  takeSnapshot() { throw new Error("Full project snapshot during layer drag"); }
};
vm.createContext(edge);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", "undoButton.addEventListener(") +
  part("function moveLayerPixels(dx, dy) {", "function movePointerCell("), edge);
edge.beginMoveHistory();
const source = edge.undoHistory[0].canvas;
assert.equal(created, 1);
assert.notEqual(edgeLayer.canvas, source);
edge.moveActivePixels(2, 0);
assert.equal(edgeLayer.canvas.pixels.get("23,10"), undefined);
edge.moveActivePixels(-2, 0);
assert.equal(created, 1);
assert.equal(edgeLayer.canvas.pixels.get("23,10"), 255);
assert.equal(edgeLayer.canvas.pixels.get("10,10"), 120);
assert.equal(untouchedLayer.canvas.pixels.get("12,10"), 90);
edge.moveActivePixels(1, 0);
edge.finishLayerMove();
edge.undoAction();
assert.notEqual(edgeLayer.canvas, source);
assert.equal(created, 1);
assert.equal(edgeLayer.canvas.pixels.get("23,10"), 255);
edge.redoAction();
assert.equal(edgeLayer.canvas.pixels.get("11,10"), 120);
assert.equal(untouchedLayer.canvas.pixels.get("12,10"), 90);
// Consecutive moves reuse one base image, but each has its own undo position.
edge.beginMoveHistory();
assert.equal(created, 1);
assert.equal(edge.undoHistory.length, 2);
assert.equal(edge.undoHistory[1].kind, "layer-translation");
assert.equal(edge.undoHistory[1].base, source);
edge.moveActivePixels(-2, 0);
edge.finishLayerMove();
assert.equal(edgeLayer.canvas.pixels.get("23,10"), undefined);
assert.equal(edgeLayer.canvas.pixels.get("9,10"), 120);
edge.undoAction();
assert.equal(edgeLayer.canvas.pixels.get("11,10"), 120);
edge.undoAction();
assert.equal(edgeLayer.canvas.pixels.get("23,10"), 255);
edge.redoAction();
edge.redoAction();
assert.equal(edgeLayer.canvas.pixels.get("23,10"), undefined);
assert.equal(edgeLayer.canvas.pixels.get("9,10"), 120);
assert.equal(untouchedLayer.canvas.pixels.get("12,10"), 90);
assert.equal(edge.redoHistory.length, 0);
for (let i = 0; i < 3; i++) {
  edge.beginMoveHistory();
  edge.moveActivePixels(i % 2 ? -1 : 1, 0);
  edge.finishLayerMove();
}
assert.equal(edge.undoHistory.length, 5);
assert.equal(created, 1);
for (let i = 0; i < 5; i++) edge.undoAction();
assert.equal(edge.undoHistory.length, 0);
assert.equal(edge.redoHistory.length, 5);
assert.equal(edgeLayer.canvas.pixels.get("23,10"), 255);
for (let i = 0; i < 5; i++) edge.redoAction();
assert.equal(edge.undoHistory.length, 5);
assert.equal(edge.redoHistory.length, 0);
assert.equal(edgeLayer.canvas.pixels.get("23,10"), undefined);
assert.equal(untouchedLayer.canvas.pixels.get("12,10"), 90);
// An intervening edit must prevent the next move from using the old base.
edge.beginStrokeHistory();
edge.rememberStrokeTile(1, 1);
edgeLayer.canvas.pixels.set("10,10", 77);
edge.finishStrokeHistory();
edge.beginMoveHistory();
assert.equal(edge.undoHistory.at(-1).kind, "layer-move");
assert.equal(created > 1, true);
// Interrupted drags must record the final offset before stopDrawing clears
// the active move, just as releasing the pointer does.
edge.moveActivePixels(1, 0);
edge.finishLayerMove();
edge.undoAction();
assert.equal(edgeLayer.canvas.pixels.get("10,10"), 77);
edge.redoAction();
assert.equal(edgeLayer.canvas.pixels.get("11,10"), 77);

// Deformation uses the same tile history even without a selection.
const scaledCanvas = makeCanvas(8, 8);
const scaledLayer = {canvas: makeCanvas(24, 24)};
scaledLayer.canvas.pixels.set("10,10", 255);
scaledLayer.canvas.pixels.set("11,10", 255);
const deform = {
  canvas: scaledCanvas, layers: [scaledLayer], selectedLayer: scaledLayer,
  selectionMask: null, selectionBounds: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
  strokeHistory: null, paintDiagnostic: null, usedColors: [], status: {},
  selectedIndex: () => 0, stopDrawing() {}, renderUsedColors() {},
  redraw() {}, drawSelectionOutline() {}, scheduleSave() {}, updateHistoryButtons() {},
  takeSnapshot() { throw new Error("Full snapshot during deformation"); },
  document: {createElement: () => makeCanvas()}, ImageData: scope.ImageData
};
vm.createContext(deform);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", "undoButton.addEventListener(") +
  part("let selectionMove = null;", "function movePointerCell("), deform);
const deformationSource = fs.readFileSync(path.join(__dirname, "../ui/deformation.js"), "utf8");
vm.runInContext(deformationSource.slice(0, deformationSource.indexOf("(() => {")), deform);
const originalPixels = scaledLayer.canvas.getContext("2d").getImageData(0, 0, 24, 24);
const scaled = deform.scaleLayerPixels(originalPixels, 2, 1);
deform.beginDeformationHistory(scaled.sourceBounds, scaled.targetBounds);
scaledLayer.canvas.getContext("2d").putImageData(
  new deform.ImageData(scaled.data, 24, 24), 0, 0);
deform.finishStrokeHistory();
assert.equal(deform.undoHistory.length, 1);
assert.equal(deform.undoHistory[0].tiles.length, 1);
assert.equal(scaledLayer.canvas.pixels.get("9,10"), 255);
deform.undoAction();
assert.equal(scaledLayer.canvas.pixels.get("9,10"), undefined);
assert.equal(scaledLayer.canvas.pixels.get("10,10"), 255);
assert.equal(scaledLayer.canvas.pixels.get("11,10"), 255);
assert.equal(deform.selectionMask, null);
deform.redoAction();
assert.equal(scaledLayer.canvas.pixels.get("9,10"), 255);
assert.equal(deform.selectionMask, null);

// Deformation clears a selection; Undo must restore its mask and bounds.
deform.selectionMask = new Uint8Array(24 * 24);
deform.selectionMask[10 * 24 + 10] = 1;
deform.selectionBounds = {left: 2, top: 2, right: 2, bottom: 2};
const smaller = deform.scaleLayerPixels(
  scaledLayer.canvas.getContext("2d").getImageData(0, 0, 24, 24), .5, 1);
deform.beginDeformationHistory(smaller.sourceBounds, smaller.targetBounds);
scaledLayer.canvas.getContext("2d").putImageData(
  new deform.ImageData(smaller.data, 24, 24), 0, 0);
deform.selectionMask = null;
deform.selectionBounds = null;
deform.finishStrokeHistory();
deform.undoAction();
assert.equal(deform.selectionMask[10 * 24 + 10], 1);
assert.equal(deform.selectionBounds.left, 2);
deform.redoAction();
assert.equal(deform.selectionMask, null);
assert.equal(deform.selectionBounds, null);
console.log("PASS: bounded move uses local tiles, restores pixels and selection via Undo/Redo");