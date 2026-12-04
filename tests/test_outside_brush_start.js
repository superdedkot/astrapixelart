// Run: node tests/test_outside_brush_start.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8").replace(/\r\n/g, "\n");
function slice(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
}
const brush = slice("function beginBrushStroke(",
  'canvas.addEventListener("pointerdown"');
const paintSamples = slice("function paintSamples(cells, paint) {",
  "let paintRedrawPending = false;");
const geometry = slice("function cellFromPointer(event) {", "function isSelected(x, y) {");
const viewportHandlers = slice('viewport.addEventListener("pointerdown", (event) => {\n  if (event.target === canvas',
  'viewport.addEventListener("pointermove", (event) => {\n  if (!panning');

function scenario(tool = "pen", size = 10) {
  const handlers = {};
  const canvas = {width: size, height: size, getBoundingClientRect() {
    return {left: 0, top: 0, right: 12, bottom: 12, width: 12, height: 12};
  }};
  const viewport = {
    addEventListener(name, handler) { (handlers[name] ||= []).push(handler); },
    setPointerCapture(id) { this.capture = id; },
    focus() {}
  };
  const painted = [];
  let histories = 0;
  let saves = 0;
  const observed = [];
  const scope = {
    canvas, viewport, tool, drawing: false, outsidePaintPointer: null,
    outsidePaintPosition: null, outsidePaintDownDelay: undefined,
    clock: 0, performance: {now: () => scope.clock},
    paintDiagnostic: null,
    activePointer: null, activePaintContext: null, lastCell: null,
    selectedLayer: {visible: true}, selectedColor: "red", status: {},
    saveTimer: null, clearTimeout() {},
    beginStrokeHistory() { histories++; scope.clock += 2; },
    rememberUsedColor() {},
    createPaintContext() { return {tool}; },
    paintTo(cell) { if (cell) painted.push([cell.x, cell.y]); },
    stopDrawing() { scope.drawing = false; scope.activePointer = null;
      scope.outsidePaintPointer = null; scope.outsidePaintPosition = null;
      scope.outsidePaintDownDelay = undefined; saves++; }
  };
  if (size >= 2048) scope.apaDiagnostics = {
    begin: () => ({}), checkpoint() {}, finish() {},
    inputDelay: (event, started) => started - event.timeStamp,
    observeFrames: (token, started) => observed.push({token, started})
  };
  vm.createContext(scope);
  vm.runInContext(geometry + paintSamples + brush + viewportHandlers, scope);
  const dispatch = (name, event) => {
    for (const handler of handlers[name] || []) handler({
      pointerId: 1, button: 0, target: viewport, clientX: -4, clientY: 4,
      preventDefault() {}, ...event
    });
  };
  return {dispatch, scope, viewport, canvas, painted, observed,
    get histories() { return histories; }, get saves() { return saves; }};
}

const idle = scenario();
idle.dispatch("pointerdown", {});
assert.equal(idle.viewport.capture, 1);
assert.equal(idle.histories, 0);
idle.dispatch("pointerup", {});
assert.equal(idle.histories, 0);
assert.equal(idle.saves, 0);
assert.equal(idle.scope.outsidePaintPointer, null);
const quick = scenario();
quick.dispatch("pointerdown", {});
quick.dispatch("pointerup", {clientX: 3, clientY: 2});
assert.equal(quick.histories, 1);
assert.deepEqual(quick.painted, [[0, 1], [2, 1], [2, 1]]);
assert.equal(quick.saves, 1);

const pen = scenario();
pen.dispatch("pointerdown", {});
pen.dispatch("pointermove", {clientX: -2, clientY: 4});
assert.equal(pen.histories, 0);
pen.dispatch("pointermove", {clientX: 6, clientY: 4});
assert.equal(pen.histories, 1);
assert.deepEqual(pen.painted, [[0, 3], [5, 3]]);
pen.dispatch("pointermove", {clientX: 15, clientY: 4});
pen.dispatch("pointermove", {clientX: 4, clientY: 4});
assert.deepEqual(pen.painted, [[0, 3], [5, 3], [3, 3]]);
pen.dispatch("pointerup", {clientX: 5, clientY: 4});
assert.equal(pen.saves, 1);
assert.equal(pen.scope.outsidePaintPointer, null);

const eraser = scenario("eraser");
eraser.dispatch("pointerdown", {});
eraser.dispatch("pointermove", {clientX: 2, clientY: 2});
assert.equal(eraser.histories, 1);
assert.deepEqual(eraser.painted, [[0, 1], [1, 1]]);
eraser.dispatch("pointercancel", {});
assert.equal(eraser.scope.outsidePaintPointer, null);

const move = scenario("move");
move.dispatch("pointerdown", {});
move.dispatch("pointermove", {clientX: 2, clientY: 2});
assert.equal(move.histories, 0);
assert.deepEqual(move.painted, []);
const switched = scenario();
switched.dispatch("pointerdown", {});
switched.scope.tool = "move";
switched.dispatch("pointermove", {clientX: 3, clientY: 3});
assert.equal(switched.histories, 0);
assert.equal(switched.scope.outsidePaintPointer, null);
const top = scenario();
top.dispatch("pointerdown", {clientX: 4, clientY: -4});
top.dispatch("pointermove", {clientX: 4, clientY: 7});
assert.deepEqual(top.painted, [[3, 0], [3, 6]]);
const diagonal = scenario();
diagonal.dispatch("pointerdown", {clientX: -4, clientY: -4});
diagonal.dispatch("pointermove", {clientX: 6, clientY: 6});
assert.deepEqual(diagonal.painted, [[0, 0], [5, 5]]);

for (const entryEvent of ["pointermove", "pointerup"]) {
  const timed = scenario("pen", 4096);
  timed.scope.clock = 900;
  timed.dispatch("pointerdown", {timeStamp: 200});
  assert.equal(timed.observed.length, 0, "no stroke sample before reaching the canvas");
  timed.scope.clock = 1900;
  timed.dispatch(entryEvent, {clientX: 2, timeStamp: 1897});
  assert.equal(timed.histories, 1);
  assert.equal(timed.observed.length, 1);
  const {token, started} = timed.observed[0];
  assert.equal(started, 1900);
  assert.equal(token.outsideDownDelay, 700);
  assert.equal(token.inputDelay, 3, "time moving the pointer is not input delay");
  assert.equal(token.historySetup, 2);
  assert.equal(token.handler, 2);
  if (entryEvent === "pointermove") timed.dispatch("pointercancel", {});
  assert.equal(timed.scope.outsidePaintDownDelay, undefined);
}
console.log("PASS: pen/eraser start on entering canvas; outside release and other tools stay inert");