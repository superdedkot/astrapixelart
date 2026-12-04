// Run: node tests/test_stroke_history.js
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

const copies = [];
function makeCanvas(width = 0, height = 0) {
  const pixels = new Map();
  const image = { width, height, pixels };
  const context = {
    fillStyle: "",
    fillRect(x, y, w, h) {
      for (let row = y; row < y + h; row++) {
        for (let col = x; col < x + w; col++) pixels.set(`${col},${row}`, this.fillStyle);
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
      copies.push({source, target: image, sx, sy, sw, sh});
      for (let row = 0; row < sh; row++) {
        for (let col = 0; col < sw; col++) {
          const value = source.pixels.get(`${sx + col},${sy + row}`);
          if (value) pixels.set(`${dx + col},${dy + row}`, value);
        }
      }
    }
  };
  image.getContext = () => context;
  return image;
}

const canvas = makeCanvas(256, 256);
const original = makeCanvas(768, 768);
const untouched = makeCanvas(768, 768);
const layer = { canvas: original };
let redraws = 0;
const regions = [];
const scope = {
  canvas, layers: [layer, { canvas: untouched }], selectedLayer: layer, ready: true,
  document: { createElement: () => makeCanvas() },
  selectedIndex: () => 0, usedColors: [], undoHistory: [], redoHistory: [],
  strokeHistory: null, activePaintContext: null, paintDiagnostic: null,
  tool: "pen", brushSize: 1,
  selectedColor: "red", selectionMask: null,
  isSelected(x, y) { return x === 10 && y === 10; },
  status: {}, stopDrawing() {}, updateHistoryButtons() {},
  redraw(region) { redraws++; regions.push(region); },
  renderUsedColors() {}, rememberUsedColor() {}, scheduleSave() {},
  takeSnapshot() { throw new Error("Full canvas copied during stroke"); }
};
vm.createContext(scope);
vm.runInContext(part("const HISTORY_LIMIT =", "let strokeHistory =") +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", "undoButton.addEventListener(") +
  part("function createPaintContext() {", "function walkLine("), scope);

function pixel(x, y) { return original.pixels.get(`${x + 256},${y + 256}`); }
const beforeCopies = copies.length;
scope.beginStrokeHistory();
scope.paintCell(127, 7);
scope.paintCell(126, 7);
scope.paintCell(128, 7);
scope.paintCell(127, 7);
scope.finishStrokeHistory();
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].tiles.length, 2);
assert.deepEqual(copies.slice(beforeCopies).map(({source, sx, sy, sw, sh}) => {
  assert.equal(source, original);
  return [sx, sy, sw, sh];
}), [[256, 256, 128, 128], [384, 256, 128, 128]], "one bounded copy per touched tile per stroke");
assert.equal(pixel(127, 7), "red");
scope.undoAction();
assert.equal(pixel(127, 7), undefined);
assert.equal(pixel(126, 7), undefined);
assert.equal(pixel(128, 7), undefined);
assert.deepEqual(JSON.parse(JSON.stringify(regions.at(-1))),
  { x: 0, y: 0, width: 256, height: 128 });
scope.redoAction();
assert.equal(pixel(127, 7), "red");
assert.equal(pixel(128, 7), "red");
assert.equal(untouched.pixels.size, 0);

scope.selectedColor = "blue";
scope.beginStrokeHistory();
scope.paintCell(127, 7);
scope.finishStrokeHistory();
scope.undoAction();
assert.equal(pixel(127, 7), "red");
scope.undoAction();
assert.equal(pixel(127, 7), undefined);
scope.redoAction();
scope.redoAction();
assert.equal(pixel(127, 7), "blue");
assert.ok(redraws > 0);

scope.tool = "eraser";
scope.beginStrokeHistory();
scope.paintCell(127, 7);
scope.finishStrokeHistory();
assert.equal(pixel(127, 7), undefined);
scope.undoAction();
assert.equal(pixel(127, 7), "blue");
scope.redoAction();
assert.equal(pixel(127, 7), undefined);

scope.tool = "pen";
scope.brushSize = 260;
scope.beginStrokeHistory();
scope.paintCell(127, 127);
scope.finishStrokeHistory();
assert.equal(scope.undoHistory.at(-1).tiles.length, 4);
assert.equal(pixel(0, 0), "blue");
assert.equal(pixel(256 - 1, 256 - 1), "blue");
scope.undoAction();
assert.equal(pixel(0, 0), undefined);
assert.equal(pixel(256 - 1, 256 - 1), undefined);

const before = scope.undoHistory.length;
scope.beginStrokeHistory();
scope.finishStrokeHistory();
assert.equal(scope.undoHistory.length, before);

scope.selectionMask = new Uint8Array(256 * 256 * 9);
scope.selectionMask[(10 + 256) * (256 * 3) + 10 + 256] = 1;
scope.brushSize = 3;
scope.beginStrokeHistory();
scope.paintCell(10, 10);
scope.finishStrokeHistory();
assert.equal(pixel(10, 10), "blue");
assert.equal(pixel(9, 10), undefined);
scope.undoAction();
assert.equal(pixel(10, 10), undefined);
assert.deepEqual(JSON.parse(JSON.stringify(regions.at(-1))),
  { x: 0, y: 0, width: 128, height: 128 });
scope.redoAction();
assert.equal(pixel(10, 10), "blue");
assert.match(text, /if \(tool === "pen" \|\| tool === "eraser"\) \{\s*beginBrushStroke\(event, cell, canvas, pointerStarted\);/);
// The backing context is obtained once per stroke, not once per paintCell.
const getContext = original.getContext;
let contextRequests = 0;
original.getContext = (...args) => {
  contextRequests++;
  return getContext(...args);
};
scope.selectionMask = null;
scope.brushSize = 1;
scope.tool = "pen";
const penStroke = scope.createPaintContext();
assert.equal(contextRequests, 1);
scope.beginStrokeHistory();
scope.paintCell(11, 11, penStroke);
scope.paintCell(12, 11, penStroke);
scope.finishStrokeHistory();
assert.equal(contextRequests, 1);
assert.equal(pixel(11, 11), "blue");
scope.undoAction();
assert.equal(pixel(11, 11), undefined);
scope.redoAction();
assert.equal(pixel(11, 11), "blue");
scope.tool = "eraser";
const beforeEraser = contextRequests;
const eraserStroke = scope.createPaintContext();
assert.equal(contextRequests, beforeEraser + 1);
scope.beginStrokeHistory();
scope.paintCell(11, 11, eraserStroke);
scope.finishStrokeHistory();
assert.equal(contextRequests, beforeEraser + 1);
assert.equal(pixel(11, 11), undefined);
scope.undoAction();
assert.equal(pixel(11, 11), "blue");
// Unselected fill stores only changed tiles and remains undoable.
const imageContext = original.getContext("2d");
imageContext.getImageData = (x, y, width, height) => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const value = original.pixels.get(`${x + col},${y + row}`);
      const rgba = Array.isArray(value) ? value : fillTestColors[value];
      if (rgba) data.set(rgba, (row * width + col) * 4);
    }
  }
  return {data, width, height};
};
const fillTestColors = {
  red: [255, 0, 0, 255], blue: [0, 0, 255, 255], green: [0, 255, 0, 255],
  "#ff0000": [255, 0, 0, 255], "#0000ff": [0, 0, 255, 255], "#00ff00": [0, 255, 0, 255]
};
let dirtyWrite;
imageContext.putImageData = (image, x, y, dx, dy, dw, dh) => {
  dirtyWrite = [x, y, dx, dy, dw, dh];
  for (let row = dy; row < dy + dh; row++) {
    for (let col = dx; col < dx + dw; col++) {
      const i = (row * image.width + col) * 4;
      const key = `${x + col},${y + row}`;
      const color = image.data[i + 3] && (image.data[i + 1] ? "green" :
        image.data[i] ? "red" : "blue");
      if (color) original.pixels.set(key, color);
      else original.pixels.delete(key);
    }
  }
};
vm.runInContext(part("function fillAt(", "function insidePolygon("), scope);
scope.selectedColor = "#00ff00";
scope.isSelected = () => true;
imageContext.fillStyle = "red";
imageContext.fillRect(256 + 20, 256 + 20, 1, 1);
const historyBeforeFill = scope.undoHistory.length;
let fillClock = 0;
let fillReport;
const originalRead = imageContext.getImageData;
const originalWrite = imageContext.putImageData;
const originalRedraw = scope.redraw;
const originalCreate = scope.document.createElement;
const fillDiagnostic = {};
scope.performance = {now: () => fillClock};
scope.apaDiagnostics = {report(token, timings) {
  assert.equal(token, fillDiagnostic);
  fillReport = {...timings};
}};
imageContext.getImageData = (...args) => {fillClock += 30; return originalRead(...args);};
imageContext.putImageData = (...args) => {fillClock += 10; originalWrite(...args);};
scope.redraw = region => {fillClock += 50; originalRedraw(region);};
scope.document.createElement = (...args) => {fillClock += 20; return originalCreate(...args);};
scope.beginStrokeHistory();
assert.equal(scope.fillAt({x: 20, y: 20}, fillDiagnostic), true);
assert.deepEqual([fillReport.read, fillReport.compute, fillReport.write, fillReport.redraw],
  [30, 20, 10, 50]);
assert.equal(fillReport.changedPixels, 1);
assert.equal(fillReport.canvasReplaced, false);
delete scope.apaDiagnostics;
imageContext.getImageData = originalRead;
imageContext.putImageData = originalWrite;
scope.redraw = originalRedraw;
scope.document.createElement = originalCreate;
assert.deepEqual(dirtyWrite, [256, 256, 20, 20, 1, 1]);
assert.deepEqual({...regions.at(-1)}, {x: 20, y: 20, width: 1, height: 1});
assert.equal(scope.undoHistory.length, historyBeforeFill + 1);
assert.equal(scope.undoHistory.at(-1).tiles.length, 1);
assert.equal(pixel(20, 20), "green");
assert.equal(pixel(11, 11), "blue");
scope.undoAction();
assert.equal(pixel(20, 20), "red");
scope.redoAction();
assert.equal(pixel(20, 20), "green");
const beforeNoop = scope.undoHistory.length;
scope.beginStrokeHistory();
assert.equal(scope.fillAt({x: 20, y: 20}), false);
assert.equal(scope.undoHistory.length, beforeNoop);
// A fill crossing the stored-layer tile boundary must save both tiles.
imageContext.fillStyle = "red";
imageContext.fillRect(256 + 127, 256 + 30, 2, 1);
scope.beginStrokeHistory();
assert.equal(scope.fillAt({x: 127, y: 30}), true);
assert.deepEqual(dirtyWrite, [256, 256, 127, 30, 2, 1]);
assert.equal(scope.undoHistory.at(-1).tiles.length, 2);
scope.undoAction();
assert.equal(pixel(127, 30), "red");
assert.equal(pixel(128, 30), "red");
// Selected fill coordinates are relative to the selection image, not the canvas.
scope.selectionBounds = {left: 10, top: 10, right: 30, bottom: 40};
scope.selectionMask = new Uint8Array(768 * 768);
scope.selectionMask[(256 + 30) * 768 + 256 + 12] = 1;
scope.beginStrokeHistory();
assert.equal(scope.fillAt({x: 12, y: 30}), true);
assert.deepEqual(dirtyWrite, [266, 266, 2, 20, 1, 1]);
assert.deepEqual({...regions.at(-1)}, {x: 12, y: 30, width: 1, height: 1});
scope.undoAction();
assert.equal(pixel(12, 30), undefined);
scope.redoAction();
assert.equal(pixel(12, 30), "green");
scope.selectionMask = null;
scope.selectionBounds = null;
// A completely transparent visible region needs no history tiles. Keep the
// off-canvas pixels and the following brush stroke independently undoable.
original.pixels.clear();
original.pixels.set("255,256", "blue");
scope.undoHistory.length = 0;
scope.redoHistory.length = 0;
scope.selectedColor = "#00ff00";
scope.beginStrokeHistory();
assert.equal(scope.fillAt({x: 0, y: 0}), true);
assert.equal(scope.undoHistory.at(-1).kind, "uniform-fill");
assert.equal(scope.undoHistory.at(-1).previousColor, null);
assert.equal(scope.undoHistory.at(-1).tiles, undefined);
assert.equal(scope.strokeHistory, null);
assert.equal(pixel(255, 255), "#00ff00");
scope.tool = "pen";
scope.selectedColor = "red";
scope.beginStrokeHistory();
scope.paintCell(128, 7);
scope.finishStrokeHistory();
assert.equal(pixel(128, 7), "red");
scope.undoAction();
assert.equal(pixel(128, 7), "#00ff00");
scope.undoAction();
assert.equal(pixel(128, 7), undefined);
assert.equal(pixel(255, 255), undefined);
assert.equal(original.pixels.size, 1);
assert.equal(original.pixels.get("255,256"), "blue");
scope.redoAction();
assert.equal(pixel(128, 7), "#00ff00");
scope.redoAction();
assert.equal(pixel(128, 7), "red");
assert.equal(untouched.pixels.size, 0);

// A transparent starting pixel is not enough if other pixels are painted.
original.pixels.clear();
original.pixels.set("511,511", "blue");
scope.selectedColor = "#00ff00";
scope.beginStrokeHistory();
assert.equal(scope.fillAt({x: 0, y: 0}), true);
assert.equal(scope.undoHistory.at(-1).kind, "stroke");
assert.equal(pixel(255, 255), "blue");
scope.undoAction();
assert.equal(pixel(0, 0), undefined);
assert.equal(pixel(255, 255), "blue");

// A series of 40 small fills stays undoable and redoable in order.
{
  const colors = ["red", "green", "blue"];
  const hex = ["#ff0000", "#00ff00", "#0000ff"];
  original.pixels.clear();
  original.pixels.set("276,276", colors[0]);
  scope.undoHistory.length = 0;
  scope.redoHistory.length = 0;
  for (let step = 1; step <= 40; step++) {
    scope.selectedColor = hex[step % 3];
    scope.beginStrokeHistory();
    assert.equal(scope.fillAt({x: 20, y: 20}), true);
    assert.equal(pixel(20, 20), colors[step % 3]);
  }
  assert.equal(scope.undoHistory.length, 40);
  for (let step = 39; step >= 0; step--) {
    scope.undoAction();
    assert.equal(pixel(20, 20), colors[step % 3]);
  }
  assert.equal(scope.redoHistory.length, 40);
  for (let step = 1; step <= 40; step++) {
    scope.redoAction();
    assert.equal(pixel(20, 20), colors[step % 3]);
  }
  assert.equal(scope.undoHistory.length, 40);
  assert.equal(scope.redoHistory.length, 0);
}

// Full recolors keep only two colors, so 51 steps can fit within the history budget.
{
  scope.canvas = {width: 8, height: 8};
  original.pixels.clear();
  original.pixels.set("7,8", "blue"); // outside the visible region
  untouched.pixels.set("8,8", "red");
  scope.undoHistory.length = 0;
  scope.redoHistory.length = 0;
  const colors = [null, ...Array.from({length: 51}, (_, i) =>
    ["#ff0000", "#00ff00", "#0000ff"][i % 3])];
  const checkPixels = color => {
    for (let x = 8; x < 16; x++) for (let y = 8; y < 16; y++) {
      assert.equal(original.pixels.get(`${x},${y}`), color ?? undefined);
    }
    assert.equal(original.pixels.get("7,8"), "blue");
    assert.equal(untouched.pixels.get("8,8"), "red");
  };
  for (let step = 1; step < colors.length; step++) {
    scope.selectedColor = colors[step];
    scope.beginStrokeHistory();
    assert.equal(scope.fillAt({x: 4, y: 4}), true);
    const action = scope.undoHistory.at(-1);
    assert.equal(action.kind, "uniform-fill");
    assert.equal(action.previousColor, colors[step - 1]);
    assert.equal(action.tiles, undefined);
    checkPixels(colors[step]);
  }
  scope.beginStrokeHistory();
  assert.equal(scope.fillAt({x: 4, y: 4}), false);
  assert.equal(scope.undoHistory.length, 51);
  for (let step = 50; step >= 0; step--) {
    scope.undoAction();
    checkPixels(colors[step]);
  }
  assert.equal(scope.redoHistory.length, 51);
  for (let step = 1; step < colors.length; step++) {
    scope.redoAction();
    checkPixels(colors[step]);
  }

  // Even a uniform layer uses the selected path when a mask is active.
  scope.selectionBounds = {left: 0, top: 0, right: 0, bottom: 0};
  const maskWidth = scope.canvas.width * 3;
  scope.selectionMask = new Uint8Array(maskWidth ** 2);
  scope.selectionMask[8 * maskWidth + 8] = 1;
  scope.selectedColor = "#00ff00";
  scope.beginStrokeHistory();
  assert.equal(scope.fillAt({x: 0, y: 0}), true);
  assert.equal(scope.undoHistory.at(-1).kind, "stroke");
  assert.equal(original.pixels.get("9,8"), colors.at(-1));
  scope.selectionMask = null;
  scope.selectionBounds = null;

  // A uniform but translucent region needs exact pixel snapshots.
  const translucent = [255, 0, 0, 128];
  for (let x = 8; x < 16; x++) for (let y = 8; y < 16; y++) {
    original.pixels.set(`${x},${y}`, translucent);
  }
  scope.beginStrokeHistory();
  assert.equal(scope.fillAt({x: 0, y: 0}), true);
  assert.equal(scope.undoHistory.at(-1).kind, "stroke");
  scope.undoAction();
  assert.deepEqual(original.pixels.get("8,8"), translucent);
  untouched.pixels.clear();
  scope.canvas = canvas;
}

// Fills in large Art projects replace only the selected backing canvas after copying
// the full backing area; allocation failure leaves the old path usable.
{
  const oldCanvas = makeCanvas(6144, 6144);
  const selected = {canvas: oldCanvas, opacity: 65};
  scope.canvas = {width: 2048, height: 2048};
  scope.layers = [selected, {canvas: untouched}];
  scope.selectedLayer = selected;
  const oldContext = oldCanvas.getContext("2d");
  const events = [];
  const freshContext = {drawImage(source, x, y) {
    assert.equal(source, oldCanvas);
    assert.deepEqual([x, y], [0, 0]);
    events.push("copy");
  }};
  const fresh = {getContext: () => freshContext};
  scope.document = {createElement: () => fresh};
  assert.equal(scope.commitFill(oldContext, context => {
    assert.equal(context, freshContext);
    assert.equal(selected.canvas, oldCanvas);
    events.push("fill");
  }), true);
  assert.deepEqual(events, ["copy", "fill"]);
  assert.deepEqual([fresh.width, fresh.height], [6144, 6144]);
  assert.equal(selected.canvas, fresh);
  assert.equal(selected.opacity, 65);
  assert.equal(scope.layers[1].canvas, untouched);
  selected.canvas = oldCanvas;
  let fallbackWrites = 0;
  const fallback = context => {assert.equal(context, oldContext); fallbackWrites++;};
  scope.canvas.width = 1024;
  assert.equal(scope.commitFill(oldContext, fallback), false);
  scope.canvas.width = 2048;
  scope.ready = false;
  assert.equal(scope.commitFill(oldContext, fallback), false);
  scope.ready = true;
  scope.document = {createElement() {throw Error("allocation failed");}};
  assert.equal(scope.commitFill(oldContext, fallback), false);
  assert.equal(fallbackWrites, 3);
  assert.equal(selected.canvas, oldCanvas);
  scope.document = {createElement: () => makeCanvas()};
}

// In a rapid series each successful fill copies the latest canvas once.
{
  const layerA = {canvas: makeCanvas(12288, 12288)};
  const layerB = {canvas: makeCanvas(12288, 12288)};
  scope.canvas = {width: 4096, height: 4096};
  scope.layers = [layerA, layerB];
  const copies = [];
  scope.document = {createElement() {
    const context = {drawImage(source) {copies.push(source);}};
    return {getContext: () => context};
  }};
  const write = layer => {
    scope.selectedLayer = layer;
    let writes = 0;
    const replaced = scope.commitFill(layer.canvas.getContext("2d"), () => writes++);
    assert.equal(writes, 1);
    return replaced;
  };
  const oldA = layerA.canvas;
  const oldB = layerB.canvas;
  assert.equal(write(layerA), true);
  assert.notEqual(layerA.canvas, oldA);
  assert.equal(layerB.canvas, oldB);
  const freshA = layerA.canvas;
  assert.equal(write(layerB), true);
  assert.equal(write(layerA), true);
  assert.deepEqual(copies, [oldA, oldB, freshA]);
  scope.document = {createElement: () => makeCanvas()};
}

// On 4K the brush must not force a synchronous pixel read for Undo.
{
  const layerCanvas = makeCanvas(12288, 12288);
  const context = layerCanvas.getContext("2d");
  context.getImageData = () => {throw Error("Unexpected synchronous history read");};
  layerCanvas.pixels.set("4096,4096", "blue");
  scope.canvas = {width: 4096, height: 4096};
  scope.layers = [{canvas: layerCanvas}];
  scope.selectedLayer = scope.layers[0];
  scope.undoHistory.length = scope.redoHistory.length = 0;
  scope.tool = "eraser";
  scope.beginStrokeHistory();
  scope.paintCell(0, 0);
  scope.paintCell(1, 0);
  scope.finishStrokeHistory();
  assert.equal(scope.undoHistory[0].tiles.length, 1);
  assert.equal(scope.undoHistory[0].tiles[0].canvas.width, 128);
  assert.equal(layerCanvas.pixels.has("4096,4096"), false);
  scope.undoAction();
  assert.equal(layerCanvas.pixels.get("4096,4096"), "blue");
  scope.redoAction();
  assert.equal(layerCanvas.pixels.has("4096,4096"), false);
}
console.log("PASS: stroke history saves changed tiles, supports undo/redo across tiles and strokes");