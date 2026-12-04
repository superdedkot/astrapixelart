// Run: node tests/test_diagnostics.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/diagnostics.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8");
assert.match(html, /id="diagnostics-report"/);
assert.ok(html.indexOf('src="./diagnostics.js"') < html.indexOf('src="./rotate.js"'));
const values = new Map();
const calls = [];
let clock = 10;
const output = {textContent: ""};
const frames = [];
const document = {hidden: false, getElementById: () => output};
function load() {
  const window = {};
  const context = {window, document, requestAnimationFrame: callback => frames.push(callback),
    performance: {now: () => clock}, Date,
    localStorage: {
      getItem: key => values.get(key) || null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key)
    },
    astra: {callBackend(method, data) {calls.push([method, data]); return Promise.resolve({ok: true});}}
  };
  vm.runInNewContext(source, context);
  return window.apaDiagnostics;
}
async function test() {
  let diagnostics = load();
  assert.equal(diagnostics.begin("invalid", 4096), null);
  const operation = diagnostics.begin("rotate", 4096);
  assert.equal(JSON.parse(values.values().next().value)[0].stage, "prepare");
  clock = 25;
  diagnostics.checkpoint(operation, "compute");
  assert.equal(JSON.parse(values.values().next().value)[0].stage, "compute");
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.map(([, data]) => data.event), ["start", "stage"]);
  assert.equal(calls[0][1].runId, calls[1][1].runId);
  assert.ok(!JSON.stringify(calls).includes("pixels"));
  diagnostics = load(); // UI was closed before finish; recover last stage.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1)[1].event, "recovered");
  assert.equal(calls.at(-1)[1].stage, "compute");
  assert.equal(calls.at(-1)[1].runId, calls[0][1].runId);
  assert.match(output.textContent, /recovered compute/);
  assert.equal(values.size, 0);
  const save = diagnostics.begin("save", 4096);
  const paint = diagnostics.begin("paint", 4096);
  diagnostics.checkpoint(paint, "compute");
  diagnostics.finish(save);
  assert.deepEqual(JSON.parse(values.values().next().value).map(item => item.operation), ["paint"]);
  diagnostics.finish(paint);
  assert.equal(values.size, 0);
  const older = diagnostics.begin("save", 4096);
  const newer = diagnostics.begin("save", 4096);
  assert.notEqual(older.runId, newer.runId);
  diagnostics.finish(older);
  assert.equal(JSON.parse(values.values().next().value).length, 1);
  const survivingId = JSON.parse(values.values().next().value)[0].runId;
  assert.equal(survivingId, newer.runId);
  diagnostics.finish(newer);
  assert.equal(values.size, 0);
  diagnostics.begin("save", 4096);
  diagnostics.begin("export", 4096);
  const pending = JSON.parse(values.values().next().value);
  diagnostics = load();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.slice(-2).map(([, entry]) => entry.runId),
    pending.map(entry => entry.runId));
  assert.equal(values.size, 0);
  const done = diagnostics.begin("rotate", 4096);
  clock = 40;
  diagnostics.report(done, {prepare: 5, read: 3, compute: 10});
  diagnostics.finish(done);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.at(-1)[1].event, "finish");
  assert.deepEqual(calls.slice(-4, -1).map(([, data]) => [data.stage, data.elapsedMs]),
    [["prepare", 5], ["read", 3], ["compute", 10]]);
  assert.equal(values.size, 0);
  const eraser = diagnostics.begin("paint", 4096, "eraser");
  diagnostics.report(eraser, {compute: 50, step: 12, event: 17,
    history: 4, display: 8, redraw: 3, frame: 5});
  diagnostics.finish(eraser);
  await new Promise(resolve => setImmediate(resolve));
  const stages = calls.filter(([, entry]) => entry.runId === eraser.runId && entry.event === "stage")
    .map(([, entry]) => entry.stage);
  assert.deepEqual(stages, ["history", "compute", "step", "event", "display", "redraw", "frame"]);
  assert.equal(calls.at(-1)[1].variant, "eraser");
  const undo = diagnostics.begin("history", 4096, "undo_delete");
  diagnostics.report(undo, {canvas_clear: 3, restored_draw: 14,
    layer_draw_1: 14, layer_draw_20: 2, layer_draw_21: 99});
  diagnostics.finish(undo);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.filter(([, entry]) => entry.runId === undo.runId && entry.event === "stage")
    .map(([, entry]) => [entry.stage, entry.elapsedMs]),
  [["canvas_clear", 3], ["restored_draw", 14], ["layer_draw_1", 14], ["layer_draw_20", 2]]);
  diagnostics.observeUndoFrames(undo);
  clock = undo.clock + 1100;
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(frames.length, 1);
  assert.equal(values.size, 0); // measurement does not keep Undo active
  clock += 17;
  frames.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.slice(-2).map(([, entry]) => [entry.runId, entry.stage, entry.elapsedMs]),
    [[undo.runId, "undo_raf_first", 1100], [undo.runId, "undo_raf_next", 1117]]);
  document.hidden = true;
  diagnostics.observeUndoFrames(undo);
  assert.equal(frames.length, 0);
  document.hidden = false;
  clock = 2000;
  const tab = diagnostics.begin("tab", 2048, "art");
  assert.equal(diagnostics.inputDelay({timeStamp: 1985}, clock), 15);
  assert.equal(diagnostics.inputDelay({timeStamp: Date.now()}, clock), undefined);
  diagnostics.report(tab, {input_delay: 15, handler: 6});
  diagnostics.finish(tab);
  let current = true;
  diagnostics.observeFrames(tab, clock, () => current);
  clock += 12;
  frames.shift()();
  clock += 16;
  frames.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.filter(([, entry]) => entry.runId === tab.runId && entry.event === "stage")
    .map(([, entry]) => [entry.stage, entry.elapsedMs]),
  [["input_delay", 15], ["handler", 6], ["raf_first", 12], ["raf_next", 28]]);
  diagnostics.observeFrames(tab, clock, () => current);
  frames.shift()();
  current = false;
  frames.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls.filter(([, entry]) => entry.runId === tab.runId && entry.stage === "raf_next").length, 1);
  const cacheDelete = diagnostics.begin("history", 4096, "cache_delete");
  diagnostics.report(cacheDelete, {snapshot_sync: 3, png_wait: 10, upload_wait: 30, verify: 8});
  diagnostics.finish(cacheDelete);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.filter(([, entry]) => entry.runId === cacheDelete.runId && entry.event === "stage")
    .map(([, entry]) => [entry.stage, entry.elapsedMs]),
  [["snapshot_sync", 3], ["png_wait", 10], ["upload_wait", 30], ["verify", 8]]);
  const autosave = diagnostics.begin("save", 4096, "art");
  diagnostics.report(autosave, {snapshot_sync: 14, png_wait: 85, json_sync: 3, upload_wait: 40,
    cachedLayers: 3, encodedLayers: 1});
  assert.match(output.textContent, /из кеша: 3, новых PNG: 1/);
  diagnostics.finish(autosave);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls.filter(([, entry]) => entry.runId === autosave.runId && entry.event === "stage")
    .map(([, entry]) => [entry.stage, entry.elapsedMs]),
  [["snapshot_sync", 14], ["png_wait", 85], ["json_sync", 3], ["upload_wait", 40]]);
  const snapshotEntry = calls.find(([, entry]) =>
    entry.runId === autosave.runId && entry.stage === "snapshot_sync")[1];
  assert.equal(snapshotEntry.cachedLayers, 3);
  assert.equal(snapshotEntry.encodedLayers, 1);
  assert.ok(calls.filter(([, entry]) => entry.runId === autosave.runId && entry !== snapshotEntry)
    .every(([, entry]) => !("cachedLayers" in entry)));
  const fill = diagnostics.begin("fill", 4096, "selection");
  const area = {changedPixels: 12, dirtyWidth: 5, dirtyHeight: 3, canvasReplaced: false};
  diagnostics.report(fill, {read: 8, compute: 5, write: 4, redraw: 9, ...area});
  assert.match(output.textContent, /область: 5×3, пикселей: 12, новый холст: нет/);
  diagnostics.finish(fill);
  await new Promise(resolve => setImmediate(resolve));
  const fillEntry = calls.find(([, entry]) => entry.runId === fill.runId && entry.stage === "write")[1];
  for (const [key, value] of Object.entries(area)) assert.equal(fillEntry[key], value);
  assert.deepEqual(calls.filter(([, entry]) => entry.runId === fill.runId && entry.event === "stage")
    .map(([, entry]) => [entry.stage, entry.elapsedMs]),
  [["read", 8], ["compute", 5], ["write", 4], ["redraw", 9]]);
  assert.equal(values.size, 0);
  console.log("PASS: diagnostics records stages, recovers interruption and clears completed operation");
}
test().catch(error => {console.error(error); process.exitCode = 1;});