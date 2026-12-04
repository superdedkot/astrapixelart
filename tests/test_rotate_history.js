// Run: node tests/test_rotate_history.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const main = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const rotate = fs.readFileSync(path.join(__dirname, "../ui/rotate.js"), "utf8");
function part(start, end) {
  const a = main.indexOf(start), b = main.indexOf(end, a);
  assert.ok(a >= 0 && b > a);
  return main.slice(a, b);
}
function makeCanvas(width = 0, height = 0) {
  const image = {data: new Uint8ClampedArray(width * height * 4)};
  Object.defineProperties(image, {
    width: {get() { return width; }, set(value) {
      width = value; image.data = new Uint8ClampedArray(width * height * 4);
    }},
    height: {get() { return height; }, set(value) {
      height = value; image.data = new Uint8ClampedArray(width * height * 4);
    }}
  });
  const context = {
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
        if (x + col < 0 || y + row < 0 ||
            x + col >= image.width || y + row >= image.height) continue;
        data.set(image.data.subarray(((y + row) * image.width + x + col) * 4,
          ((y + row) * image.width + x + col) * 4 + 4), (row * w + col) * 4);
      }
      return {width: w, height: h, data};
    },
    putImageData(value, x, y) {
      for (let row = 0; row < value.height; row++) for (let col = 0; col < value.width; col++) {
        image.data.set(value.data.subarray((row * value.width + col) * 4,
          (row * value.width + col) * 4 + 4), ((y + row) * image.width + x + col) * 4);
      }
    },
    clearRect(x, y, w, h) {
      for (let row = y; row < y + h; row++) for (let col = x; col < x + w; col++) {
        image.data.fill(0, (row * image.width + col) * 4, (row * image.width + col) * 4 + 4);
      }
    },
    drawImage(source, ...args) {
      const [sx, sy, sw, sh, dx, dy] = args.length === 8 ? args :
        [0, 0, source.width, source.height, args[0], args[1]];
      const copy = new Uint8ClampedArray(sw * sh * 4);
      for (let row = 0; row < sh; row++) for (let col = 0; col < sw; col++) {
        if (sx + col < 0 || sy + row < 0 || sx + col >= source.width || sy + row >= source.height) continue;
        copy.set(source.data.subarray(((sy + row) * source.width + sx + col) * 4,
          ((sy + row) * source.width + sx + col) * 4 + 4), (row * sw + col) * 4);
      }
      for (let row = 0; row < sh; row++) for (let col = 0; col < sw; col++) {
        const xx = dx + col, yy = dy + row;
        if (xx < 0 || yy < 0 || xx >= image.width || yy >= image.height) continue;
        const offset = (row * sw + col) * 4;
        const alpha = copy[offset + 3] / 255;
        if (!alpha) continue;
        const to = (yy * image.width + xx) * 4;
        const backAlpha = image.data[to + 3] / 255;
        const total = alpha + backAlpha * (1 - alpha);
        for (let channel = 0; channel < 3; channel++) {
          image.data[to + channel] = Math.round((copy[offset + channel] * alpha +
            image.data[to + channel] * backAlpha * (1 - alpha)) / total);
        }
        image.data[to + 3] = Math.round(total * 255);
      }
    }
  };
  image.getContext = () => context;
  return image;
}
function element() {
  return {handlers: {}, style: {}, classList: {toggle() {}},
    addEventListener(name, handler) { (this.handlers[name] ||= []).push(handler); },
    children: [], appendChild(child) { this.children.push(child); },
    insertAdjacentElement(_where, child) { this.inserted = child; },
    setPointerCapture() {},
    querySelector() { return this.label ||= {textContent: ""}; },
    getBoundingClientRect() { return {left: 0, top: 0, width: 130, height: 130}; }};
}
const elems = {canvas: element(), tools: element(), status: {}, "canvas-wrap": element()};
elems.canvas.width = elems.canvas.height = 8;
const layerCanvas = makeCanvas(24, 24), other = makeCanvas(24, 24);
function pixel(x, y) { return layerCanvas.data[(y * 24 + x) * 4 + 3]; }
layerCanvas.data.set([255, 0, 0, 255], (10 * 24 + 11) * 4);
layerCanvas.data.set([0, 0, 255, 255], (13 * 24 + 13) * 4);
const mask = new Uint8Array(24 * 24);
mask[10 * 24 + 11] = 1;
const layer = {canvas: layerCanvas, visible: true};
const frames = new Map();
let frameId = 0;
const scope = {
  canvas: elems.canvas, document: {getElementById: id => elems[id],
    createElement: tag => tag === "canvas" ? makeCanvas() : element(),
    addEventListener() {}}, queueMicrotask() {}, tool: "rotate", selectedLayer: layer,
  layers: [layer, {canvas: other}], selectionMask: mask,
  selectionBounds: {left: 3, top: 2, right: 3, bottom: 2},
  selectionMove: null, undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
  strokeHistory: null, usedColors: [], status: elems.status,
  selectedIndex: () => 0, stopDrawing() {}, updateHistoryButtons() {},
  renderUsedColors() {}, redraw() {}, drawSelectionOutline() {}, scheduleSave() {},
  takeSnapshot() { throw new Error("Full snapshot during rotation"); },
  cellFromPointer: event => event.cell || {x: 4, y: 4}, chooseTool() {},
  requestAnimationFrame(callback) {frames.set(++frameId, callback); return frameId;},
  cancelAnimationFrame(id) {frames.delete(id);},
  ImageData: class {constructor(data, width, height) {Object.assign(this, {data, width, height});}}
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", "undoButton.addEventListener(") +
  part("let selectionMove = null;", "function moveActivePixels(dx, dy)"), scope);
vm.runInContext(rotate, scope);
// The dial belongs to the panel inserted after the tools element.
const panel = elems.tools.inserted;
assert.ok(panel);
const control = panel.children[0];
assert.ok(control);
function dispatch(name, clientX, clientY) {
  for (const handler of control.handlers[name] || []) {
    handler({type: name, pointerId: 1, clientX, clientY, button: 0,
      preventDefault() {}});
  }
}
// Center is initially the middle of the 8x8 visible canvas.
dispatch("pointerdown", 65, 0);
dispatch("pointermove", 130, 65);
dispatch("pointermove", 65, 130);
assert.equal(frames.size, 1);
dispatch("pointerup", 65, 130);
assert.equal(frames.size, 0);
assert.equal(scope.undoHistory.length, 1);
assert.equal(scope.undoHistory[0].kind, "stroke");
assert.equal(pixel(11, 10), 0);
assert.equal(pixel(13, 13), 255); // unselected pixel stays put
scope.undoAction();
assert.equal(pixel(11, 10), 255);
assert.equal(pixel(13, 13), 255);
assert.equal(scope.selectionMask[10 * 24 + 11], 1);
assert.equal(scope.selectionBounds.left, 3);
scope.redoAction();
assert.equal(pixel(11, 10), 0);
assert.equal(pixel(13, 13), 255);
assert.equal(scope.selectionBounds === null || scope.selectionBounds.left !== 3, true);
// Without selection, rotation still snapshots only changed layer tiles.
scope.selectionMask = null;
scope.selectionBounds = null;
dispatch("pointerdown", 65, 0);
dispatch("pointermove", 130, 65);
dispatch("pointerup", 130, 65);
assert.equal(scope.undoHistory.length, 2);
assert.equal(scope.undoHistory.at(-1).kind, "stroke");
assert.ok(scope.undoHistory.at(-1).tiles.length);
scope.undoAction();
assert.equal(scope.selectionMask, null);
scope.redoAction();
assert.equal(scope.selectionMask, null);
// Interrupting an active rotation must finalize the single pending action.
dispatch("pointerdown", 65, 0);
dispatch("pointermove", 65, 130);
for (const callback of frames.values()) callback();
frames.clear();
assert.ok(scope.strokeHistory?.rotation);
scope.finishStrokeHistory(); // same finalization path used by stopDrawing()
const committed = scope.undoHistory.length;
dispatch("pointermove", 130, 65); // stale dial must not restart rotation
dispatch("pointerup", 130, 65);
assert.equal(scope.undoHistory.length, committed);
// A tile first reached at a later angle must store the session's original
// pixels, not the intermediate rendering currently on the backing canvas.
const large = makeCanvas(384, 384);
large.data.set([255, 0, 0, 255], (130 * 384 + 256) * 4);
const original = large.getContext("2d").getImageData(0, 0, 384, 384);
const largeLayer = {canvas: large};
const later = {
  canvas: {width: 128, height: 128}, layers: [largeLayer], selectedLayer: largeLayer,
  selectionMask: null, selectionBounds: null, selectionMove: null,
  undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20, strokeHistory: null,
  usedColors: [], status: {}, selectedIndex: () => 0,
  document: {createElement: () => makeCanvas()}, ImageData: scope.ImageData,
  stopDrawing() {}, updateHistoryButtons() {}, renderUsedColors() {},
  redraw() {}, drawSelectionOutline() {}, scheduleSave() {},
  takeSnapshot() { throw new Error("Full snapshot during rotation"); }
};
vm.createContext(later);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("function undoAction() {", "undoButton.addEventListener(") +
  part("let selectionMove = null;", "function moveActivePixels(dx, dy)"), later);
later.beginRotationHistory({left: 130, top: 130, right: 131, bottom: 131}, original);
large.data.set([0, 0, 255, 255], (130 * 384 + 256) * 4);
later.rememberRotationRegion({left: 256, top: 130, right: 257, bottom: 131}, original);
assert.equal(later.strokeHistory.tiles.length, 2);
later.finishStrokeHistory();
later.undoAction();
assert.deepEqual([...large.data.subarray((130 * 384 + 256) * 4,
  (130 * 384 + 256) * 4 + 4)], [255, 0, 0, 255]);
// A 4K press defers reading storage until release and asks for confirmation.
const previousLayer = scope.selectedLayer;
let reads = 0;
scope.selectedLayer = {visible: true, canvas: {
  width: 4096 * 3, height: 4096 * 3,
  getContext() {reads++; throw new Error("4K storage must not be read");}
}};
dispatch("pointerdown", 65, 0);
assert.equal(reads, 0);
assert.match(elems.status.textContent, /4K/);
assert.equal(frames.size, 0);
dispatch("pointerup", 130, 65);
assert.equal(reads, 0);
scope.selectedLayer = previousLayer;
// Choosing a different center must affect the next rotation, not reuse the
// previous session's pivot.
const centerEvent = {pointerId: 2, pointerType: "mouse", button: 0,
  cell: {x: 1, y: 5}, preventDefault() {}, stopImmediatePropagation() {}};
for (const handler of elems.canvas.handlers.pointerdown || []) handler(centerEvent);
assert.match(elems.status.textContent, /Центр поворота установлен/);
const marker = elems["canvas-wrap"].children[0];
assert.equal(marker.style.left, "18.75%");
assert.equal(marker.style.top, "68.75%");
dispatch("pointerdown", 65, 0);
dispatch("pointermove", 130, 65);
dispatch("pointerup", 130, 65);
assert.equal(scope.undoHistory.length, committed + 1);
// Exercise the bounded 4K branch on small storage, without allocating 4K.
const bounded = makeCanvas(24, 24);
const diagnosticEvents = [];
scope.apaDiagnostics = {
  begin(operation, canvasSize) {
    diagnosticEvents.push(["start", operation, canvasSize]);
    return {operation, canvasSize};
  },
  checkpoint(_token, stage) { diagnosticEvents.push(["stage", stage]); },
  report(_token, timings) { diagnosticEvents.push(["report", Object.keys(timings)]); },
  finish(_token, event = "finish") { diagnosticEvents.push([event]); }
};
bounded.data.set([255, 0, 0, 255], (10 * 24 + 11) * 4);
bounded.data.set([0, 0, 255, 255], (10 * 24 + 12) * 4);
bounded.data.set([0, 255, 0, 120], (11 * 24 + 11) * 4);
let fullReads = 0;
let boundedReads = 0;
const readRegions = [];
const layerOperations = [];
const getContext = bounded.getContext;
bounded.getContext = (...args) => {
  const context = getContext(...args);
  return {...context, getImageData(x, y, w, h) {
    assert.notEqual(args[1]?.willReadFrequently, true);
    layerOperations.push("read");
    boundedReads++;
    readRegions.push([x, y, w, h]);
    if (args[1]?.willReadFrequently && w === 24 && h === 24) fullReads++;
    return context.getImageData(x, y, w, h);
  }, putImageData(...values) {
    layerOperations.push("write");
    return context.putImageData(...values);
  }};
};
scope.selectedLayer = {canvas: bounded, visible: true};
scope.layers = [scope.selectedLayer];
scope.selectionMask = new Uint8Array(24 * 24);
scope.selectionMask[10 * 24 + 11] = 1;
scope.selectionBounds = {left: 3, top: 2, right: 3, bottom: 2};
vm.runInContext(rotate.replace(
  "const MAX_ROTATION_STORAGE_PIXELS = 2048 * 2048 * 9;",
  "const MAX_ROTATION_STORAGE_PIXELS = 1;"), scope);
let previewTime = 1000;
scope.performance = {now: () => previewTime};
const boundedDial = elems.tools.inserted.children[0];
function turn(name, x, y) {
  for (const handler of boundedDial.handlers[name] || []) {
    handler({type: name, pointerId: 8, clientX: x, clientY: y, button: 0, preventDefault() {}});
  }
}
const beforeBounded = scope.undoHistory.length;
for (const handler of elems.canvas.handlers.pointerdown || []) {
  handler({...centerEvent, cell: {x: 4, y: 4}});
}
turn("pointerdown", 65, 0);
turn("pointermove", 130, 65);
for (const callback of [...frames.values()]) callback();
frames.clear();
assert.equal(boundedReads, 0);
assert.equal(bounded.data[(10 * 24 + 11) * 4 + 3], 0);
assert.equal(bounded.data[(10 * 24 + 12) * 4 + 3], 255);
assert.equal(bounded.data[(11 * 24 + 11) * 4 + 3], 120);
assert.equal(scope.undoHistory.length, beforeBounded);
assert.equal(scope.strokeHistory?.rotation, true);
const previewImage = new Uint8ClampedArray(bounded.data);
turn("pointermove", 65, 130);
assert.equal(frames.size, 1);
for (const callback of [...frames.values()]) callback();
frames.clear();
assert.deepEqual(bounded.data, previewImage); // rapid intermediate angle skipped
assert.equal(scope.undoHistory.length, beforeBounded);
turn("pointerup", 65, 130);
assert.deepEqual(diagnosticEvents.map(event => event[0]).filter(kind =>
  kind === "start" || kind === "report" || kind === "finish"),
  ["start", "report", "finish"]);
assert.ok(diagnosticEvents.some(event => event[0] === "stage" && event[1] === "compute"));
assert.match(elems.status.textContent, /Поворот: всего \d+ мс; подготовка \d+ \(копирование \d+, чтение \d+\), история \d+, чтение назначения \d+, расчёт \d+, запись \d+, контур\/экран \d+ мс\./);
assert.equal(fullReads, 0);
assert.equal(boundedReads, 0); // neither source nor destination is read from the large canvas
assert.equal(scope.undoHistory.length, beforeBounded + 1);
assert.equal(bounded.data[(10 * 24 + 11) * 4 + 3], 0);
assert.equal(bounded.data[(14 * 24 + 13) * 4], 255);
assert.equal(bounded.data[(10 * 24 + 12) * 4 + 3], 255);
assert.equal(bounded.data[(11 * 24 + 11) * 4 + 3], 120);
const historyEventsBeforeUndo = diagnosticEvents.length;
scope.undoAction();
assert.deepEqual(diagnosticEvents.slice(historyEventsBeforeUndo)
  .filter(event => event[0] === "stage").map(event => event[1]),
  ["copy", "history", "display", "write"]);
assert.equal(bounded.data[(10 * 24 + 11) * 4 + 3], 255);
assert.equal(bounded.data[(14 * 24 + 13) * 4 + 3], 0);
assert.equal(bounded.data[(10 * 24 + 12) * 4 + 3], 255);
assert.equal(bounded.data[(11 * 24 + 11) * 4 + 3], 120);
const historyEventsBeforeRedo = diagnosticEvents.length;
scope.redoAction();
assert.deepEqual(diagnosticEvents.slice(historyEventsBeforeRedo)
  .filter(event => event[0] === "stage").map(event => event[1]),
  ["copy", "history", "display", "write"]);
assert.equal(bounded.data[(10 * 24 + 12) * 4 + 3], 255);
assert.equal(bounded.data[(14 * 24 + 13) * 4], 255);
// Alpha of a rotated fragment must blend over an occupied destination.
const from = (10 * 24 + 11) * 4, destination = (14 * 24 + 13) * 4;
bounded.data.set([255, 0, 0, 128], from);
bounded.data.set([0, 0, 255, 255], destination);
scope.selectionMask = new Uint8Array(24 * 24);
scope.selectionMask[10 * 24 + 11] = 1;
scope.selectionBounds = {left: 3, top: 2, right: 3, bottom: 2};
const readsBeforeBlend = boundedReads;
const historyBeforeBlend = scope.undoHistory.length;
turn("pointerdown", 65, 0);
turn("pointerup", 65, 130);
assert.equal(boundedReads - readsBeforeBlend, 0);
assert.equal(scope.undoHistory.length, historyBeforeBlend + 1);
assert.deepEqual([...bounded.data.subarray(destination, destination + 4)],
  [128, 0, 127, 255]);
scope.undoAction();
assert.deepEqual([...bounded.data.subarray(destination, destination + 4)],
  [0, 0, 255, 255]);
assert.deepEqual([...bounded.data.subarray(from, from + 4)],
  [255, 0, 0, 128]);
scope.redoAction();
assert.deepEqual([...bounded.data.subarray(destination, destination + 4)],
  [128, 0, 127, 255]);
// Reject invalid selection bounds before reading the backing canvas.
const originalMask = scope.selectionMask;
const originalBounds = scope.selectionBounds;
scope.selectionMask = new Uint8Array(24 * 24);
scope.selectionMask[8 * 24 + 8] = 1;
scope.selectionMask[8 * 24 + 9] = 1;
scope.selectionBounds = {left: 7, top: 7, right: 0, bottom: 0};
const imageBeforeGuard = new Uint8ClampedArray(bounded.data);
const readsBeforeGuard = fullReads;
vm.runInContext(rotate.replace(
  "const MAX_ROTATION_STORAGE_PIXELS = 2048 * 2048 * 9;",
  "const MAX_ROTATION_STORAGE_PIXELS = 1;"), scope);
const guardedDial = elems.tools.inserted.children[0];
for (const handler of guardedDial.handlers.pointerdown || []) {
  handler({type: "pointerdown", pointerId: 9, clientX: 65, clientY: 0,
    button: 0, preventDefault() {}});
}
assert.match(elems.status.textContent, /Границы выделения находятся вне слоя/);
assert.equal(fullReads, readsBeforeGuard);
assert.deepEqual(bounded.data, imageBeforeGuard);
scope.selectionMask = originalMask;
scope.selectionBounds = originalBounds;
// A distant pivot must still keep the result inside physical layer bounds.
vm.runInContext(rotate.replace(
  "const MAX_ROTATION_STORAGE_PIXELS = 2048 * 2048 * 9;",
  "const MAX_ROTATION_STORAGE_PIXELS = 1;"), scope);
const distantDial = elems.tools.inserted.children[0];
const beforeDistant = new Uint8ClampedArray(bounded.data);
const beforeDistantHistory = scope.undoHistory.length;
const beforeDistantEvents = diagnosticEvents.length;
for (const handler of distantDial.handlers.pointerdown || []) {
  handler({type: "pointerdown", pointerId: 10, clientX: 65, clientY: 0,
    button: 0, preventDefault() {}});
}
for (const handler of distantDial.handlers.pointermove || []) {
  handler({type: "pointermove", pointerId: 10, clientX: 130, clientY: 65,
    button: 0, preventDefault() {}});
}
for (const callback of [...frames.values()]) callback();
frames.clear();
for (const handler of distantDial.handlers.pointerup || []) {
  handler({type: "pointerup", pointerId: 10, clientX: 130, clientY: 65,
    button: 0, preventDefault() {}});
}
assert.equal(scope.undoHistory.length, beforeDistantHistory + 1);
assert.equal(scope.selectionMask.length, 24 * 24);
assert.deepEqual(diagnosticEvents.slice(beforeDistantEvents)
  .filter(event => event[0] === "start" || event[0] === "finish")
  .map(event => event[0]), ["start", "finish"]);
// A second rotation must accept a mask whose bounding box has grown.
const repeatLayer = makeCanvas(24, 24);
const repeatLayerObject = {canvas: repeatLayer, visible: true};
repeatLayer.data.set([255, 0, 0, 255], (10 * 24 + 10) * 4);
repeatLayer.data.set([255, 0, 0, 255], (10 * 24 + 11) * 4);
repeatLayer.data.set([255, 0, 0, 255], (11 * 24 + 10) * 4);
repeatLayer.data.set([255, 0, 0, 255], (11 * 24 + 11) * 4);
scope.selectedLayer = repeatLayerObject;
scope.layers = [repeatLayerObject];
scope.selectionMask = new Uint8Array(24 * 24);
scope.selectionMask[10 * 24 + 10] = 1;
scope.selectionMask[10 * 24 + 11] = 1;
scope.selectionMask[11 * 24 + 10] = 1;
scope.selectionMask[11 * 24 + 11] = 1;
scope.selectionBounds = {left: 2, top: 2, right: 3, bottom: 3};
vm.runInContext(rotate.replace(
  "const MAX_ROTATION_STORAGE_PIXELS = 2048 * 2048 * 9;",
  "const MAX_ROTATION_STORAGE_PIXELS = 1;"), scope);
const repeatDial = elems.tools.inserted.children[0];
function repeatTurn(pointerId, x, y) {
  for (const handler of repeatDial.handlers.pointerdown || []) handler({
    type: "pointerdown", pointerId, clientX: 65, clientY: 0, button: 0, preventDefault() {}});
  for (const handler of repeatDial.handlers.pointerup || []) handler({
    type: "pointerup", pointerId, clientX: x, clientY: y, button: 0, preventDefault() {}});
}
for (const handler of elems.canvas.handlers.pointerdown || []) {
  handler({...centerEvent, cell: {x: 4, y: 4}});
}
const historyBeforeRepeat = scope.undoHistory.length;
repeatTurn(16, 112, 18); // about 45 degrees
assert.equal(scope.undoHistory.length, historyBeforeRepeat + 1);
const expanded = scope.selectionBounds;
assert.ok((expanded.right - expanded.left + 1) *
  (expanded.bottom - expanded.top + 1) > 4);
repeatTurn(17, 112, 18);
assert.equal(scope.undoHistory.length, historyBeforeRepeat + 2);
scope.undoAction();
assert.deepEqual(JSON.parse(JSON.stringify(scope.selectionBounds)),
  JSON.parse(JSON.stringify(expanded)));
scope.redoAction();
assert.equal(scope.undoHistory.length, historyBeforeRepeat + 2);
// A selected fragment crossing an unrelated pixel must not acquire its color
// on the next turn (selection masks alone cannot separate composited pixels).
const crossing = makeCanvas(24, 24);
const crossingLayer = {canvas: crossing, visible: true};
const red = [255, 0, 0, 255], blue = [0, 0, 255, 255];
crossing.data.set(red, (10 * 24 + 11) * 4);
crossing.data.set(blue, (14 * 24 + 13) * 4);
scope.layers = [crossingLayer];
scope.selectedLayer = crossingLayer;
scope.selectionMask = new Uint8Array(24 * 24);
scope.selectionMask[10 * 24 + 11] = 1;
scope.selectionBounds = {left: 3, top: 2, right: 3, bottom: 2};
for (const handler of elems.canvas.handlers.pointerdown || []) {
  handler({...centerEvent, cell: {x: 4, y: 4}});
}
repeatTurn(24, 65, 130);
const crossingBlue = (14 * 24 + 13) * 4;
assert.equal(scope.selectionMask[14 * 24 + 13], 1);
const beforeCrossingPreview = scope.undoHistory.length;
for (const handler of repeatDial.handlers.pointerdown || []) handler({
  type: "pointerdown", pointerId: 25, clientX: 65, clientY: 0,
  button: 0, preventDefault() {}});
for (const handler of repeatDial.handlers.pointermove || []) handler({
  type: "pointermove", pointerId: 25, clientX: 130, clientY: 65,
  button: 0, preventDefault() {}});
assert.equal(frames.size, 1);
for (const callback of [...frames.values()]) callback();
frames.clear();
assert.deepEqual([...crossing.data.subarray(crossingBlue, crossingBlue + 4)], blue);
assert.equal(scope.undoHistory.length, beforeCrossingPreview);
for (const handler of repeatDial.handlers.pointerup || []) handler({
  type: "pointerup", pointerId: 25, clientX: 130, clientY: 65,
  button: 0, preventDefault() {}});
assert.equal(scope.undoHistory.length, beforeCrossingPreview + 1);
assert.deepEqual([...crossing.data.subarray(crossingBlue, crossingBlue + 4)], blue);
scope.undoAction();
scope.undoAction();
assert.deepEqual([...crossing.data.subarray(crossingBlue, crossingBlue + 4)], blue);
assert.deepEqual([...crossing.data.subarray((10 * 24 + 11) * 4,
  (10 * 24 + 11) * 4 + 4)], red);
scope.redoAction();
scope.redoAction();
assert.deepEqual([...crossing.data.subarray(crossingBlue, crossingBlue + 4)], blue);
// A sparse 4K selection may have a bounding box above the old 256x256
// threshold. Force the bounded path on manageable storage for this test.
const sparseLayer = {canvas: makeCanvas(1536, 1536), visible: true};
const sparseMask = new Uint8Array(1536 * 1536);
for (const [x, y] of [[550, 550], [819, 799]]) {
  sparseMask[y * 1536 + x] = 1;
  sparseLayer.canvas.data.set([255, 0, 0, 255], (y * 1536 + x) * 4);
}
elems.canvas.width = elems.canvas.height = 512;
scope.selectedLayer = sparseLayer;
scope.layers = [sparseLayer];
scope.selectionMask = sparseMask;
scope.selectionBounds = {left: 38, top: 38, right: 307, bottom: 287};
vm.runInContext(rotate.replace(
  "const MAX_ROTATION_STORAGE_PIXELS = 2048 * 2048 * 9;",
  "const MAX_ROTATION_STORAGE_PIXELS = 1;"), scope);
const sparseDial = elems.tools.inserted.children[0];
for (const handler of elems.canvas.handlers.pointerdown || []) {
  handler({...centerEvent, cell: {x: 256, y: 256}});
}
const beforeSparse = scope.undoHistory.length;
for (const handler of sparseDial.handlers.pointerdown || []) {
  handler({type: "pointerdown", pointerId: 18, clientX: 65, clientY: 0,
    button: 0, preventDefault() {}});
}
assert.equal(frames.size, 0);
assert.equal(sparseLayer.canvas.data[(550 * 1536 + 550) * 4 + 3], 255);
for (const handler of sparseDial.handlers.pointerup || []) {
  handler({type: "pointerup", pointerId: 18, clientX: 130, clientY: 65,
    button: 0, preventDefault() {}});
}
assert.equal(scope.undoHistory.length, beforeSparse + 1);
assert.equal(scope.selectionMask.length, sparseMask.length);
scope.undoAction();
assert.equal(scope.selectionMask[550 * 1536 + 550], 1);
scope.redoAction();
assert.equal(scope.undoHistory.length, beforeSparse + 1);
elems.canvas.width = elems.canvas.height = 8;
const cancelledDial = elems.tools.inserted.children[0];
const beforeCancel = new Uint8ClampedArray(bounded.data);
const beforeCancelHistory = scope.undoHistory.length;
for (const handler of cancelledDial.handlers.pointerdown || []) {
  handler({type: "pointerdown", pointerId: 11, clientX: 65, clientY: 0,
    button: 0, preventDefault() {}});
}
for (const handler of cancelledDial.handlers.pointermove || []) {
  handler({type: "pointermove", pointerId: 11, clientX: 130, clientY: 65,
    button: 0, preventDefault() {}});
}
for (const handler of cancelledDial.handlers.pointercancel || []) {
  handler({type: "pointercancel", pointerId: 11, clientX: 130, clientY: 65,
    button: 0, preventDefault() {}});
}
assert.deepEqual(bounded.data, beforeCancel);
assert.equal(scope.undoHistory.length, beforeCancelHistory);
// The whole-layer 4K branch requires a separate in-panel apply click.
const wholeLayer = makeCanvas(24, 24);
wholeLayer.data.set([255, 0, 0, 255], (10 * 24 + 11) * 4);
let wholeReads = 0;
const wholeGetContext = wholeLayer.getContext;
wholeLayer.getContext = (...args) => {
  const ctx = wholeGetContext(...args);
  return {...ctx, getImageData(...coords) {
    wholeReads++;
    return ctx.getImageData(...coords);
  }};
};
scope.selectedLayer = {canvas: wholeLayer, visible: true};
scope.layers = [scope.selectedLayer];
scope.selectionMask = null;
scope.selectionBounds = null;
vm.runInContext(rotate.replace(
  "const MAX_ROTATION_STORAGE_PIXELS = 2048 * 2048 * 9;",
  "const MAX_ROTATION_STORAGE_PIXELS = 1;"), scope);
const wholeDial = elems.tools.inserted.children[0];
function wholeEvent(type, pointerId, x, y) {
  for (const handler of wholeDial.handlers[type] || []) {
    handler({type, pointerId, clientX: x, clientY: y, button: 0,
      preventDefault() {}});
  }
}
const historyBeforeWhole = scope.undoHistory.length;
wholeEvent("pointerdown", 12, 65, 0);
wholeEvent("pointermove", 12, 130, 65);
assert.equal(wholeReads, 0);
assert.equal(scope.undoHistory.length, historyBeforeWhole);
wholeEvent("pointerup", 12, 130, 65);
assert.equal(wholeReads, 0);
assert.equal(scope.undoHistory.length, historyBeforeWhole);
const apply = elems.tools.inserted.children[1];
assert.equal(apply.hidden, false);
assert.match(apply.textContent, /90°/);
assert.match(elems.status.textContent, /Сохрани проект/);
for (const handler of elems.canvas.handlers.pointerdown || []) {
  handler({...centerEvent, cell: {x: 2, y: 2}});
}
assert.equal(apply.hidden, true);
for (const handler of apply.handlers.click || []) handler();
assert.equal(wholeReads, 0);
wholeEvent("pointerdown", 14, 65, 0);
wholeEvent("pointerup", 14, 130, 65);
assert.equal(apply.hidden, false);
// An intervening layer change must invalidate the pending operation.
const activeLayer = scope.selectedLayer;
scope.selectedLayer = {canvas: makeCanvas(24, 24), visible: true};
for (const handler of apply.handlers.click || []) handler();
assert.equal(wholeReads, 0);
assert.equal(scope.undoHistory.length, historyBeforeWhole);
scope.selectedLayer = activeLayer;
wholeEvent("pointerdown", 13, 65, 0);
wholeEvent("pointermove", 13, 130, 65);
assert.equal(wholeReads, 0);
wholeEvent("pointerup", 13, 130, 65);
assert.equal(wholeReads, 0);
assert.equal(scope.undoHistory.length, historyBeforeWhole);
assert.equal(apply.hidden, false);
for (const handler of apply.handlers.click || []) handler();
assert.equal(wholeReads, 1);
assert.equal(scope.undoHistory.length, historyBeforeWhole + 1);
assert.equal(scope.undoHistory.at(-1).kind, "stroke");
scope.undoAction();
assert.deepEqual([...wholeLayer.data.subarray((10 * 24 + 11) * 4,
  (10 * 24 + 11) * 4 + 4)], [255, 0, 0, 255]);
console.log("PASS: rotation history restores pixels, mask and bounds across angles");