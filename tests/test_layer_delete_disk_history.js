// Run: node tests/test_layer_delete_disk_history.js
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
const makeLayer = (name, pixel) => ({name, visible: true, opacity: 100,
  canvas: {width: 12288, height: 12288, pixel}});
const original = makeLayer("Original", 1);
const a = makeLayer("A", 22), b = makeLayer("B", 33);
{
  let clock = 0;
  const drawn = [];
  const profile = {canvas: {width: 4096, height: 4096},
    layers: [a, {...b, visible: false}, original], performance: {now: () => clock},
    ctx: {clearRect() {clock += 2;}, drawImage(layerCanvas) {
      drawn.push(layerCanvas.pixel);
      clock += layerCanvas === a.canvas ? 15 : 3;
    }}};
  vm.createContext(profile);
  vm.runInContext(part("function redraw(", "function renderLayers("), profile);
  const timings = {};
  profile.redraw(null, timings, a);
  assert.deepEqual(drawn, [1, 22]);
  assert.deepEqual(timings, {canvas_clear: 2, layer_draw_3: 3,
    layer_draw_1: 15, restored_draw: 15});
  const png = {width: 12288, height: 12288};
  const calls = [];
  let rejectPng = false;
  profile.ctx.drawImage = function (...args) {
    calls.push([this.globalAlpha, ...args]);
    if (args[0] === png && rejectPng) throw Error("PNG draw failed");
  };
  const restored = {...a, opacity: 37};
  profile.layers[0] = restored;
  const crop = [4096, 4096, 4096, 4096, 0, 0, 4096, 4096];
  profile.redraw(null, null, restored, png);
  profile.redraw();
  assert.deepEqual(calls, [[1, original.canvas, ...crop], [0.37, png, ...crop],
    [1, original.canvas, ...crop], [0.37, restored.canvas, ...crop]]);
  calls.length = 0;
  rejectPng = true;
  profile.redraw(null, null, restored, png);
  assert.deepEqual(calls, [[1, original.canvas, ...crop], [0.37, png, ...crop],
    [0.37, restored.canvas, ...crop]]);
}
const button = {addEventListener(type, handler) {this[type] = handler;}};
const indicator = {hidden: true, dataset: {}, textContent: ""};
const stored = new Map(), removed = [];
const diagnosticRuns = [];
let diagnosticClock = 0;
let failWrite = false, failRead = false, pauseWrite = null;
const restoredPreview = {width: 12288, height: 12288};
const restoredDrawSources = [];
const scope = {
  canvas: {width: 4096}, layers: [a, b, original], selectedLayer: a,
  deleteLayerButton: button, undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
  undoButton: {}, redoButton: {},
  status: {}, selectionMove: null, selectionMask: null, usedColors: [],
  performance: {now: () => diagnosticClock},
  apaDiagnostics: {
    begin(operation, size, variant) {
      const run = {operation, size, variant};
      diagnosticRuns.push(run);
      return run;
    },
    report(run, timings) {run.timings = timings;},
    finish(run, outcome = "finish") {run.outcome = outcome;},
    observeUndoFrames(run) {assert.equal(run.outcome, "finish"); run.framesObserved = true;}
  },
  document: {getElementById: id => id === "history-cache-status" ? indicator : null},
  selectedIndex: () => scope.layers.indexOf(scope.selectedLayer),
  artPngForDeletion: () => null,
  stopDrawing() {}, redraw(_region, _timings, _layer, image) {
    diagnosticClock += 120;
    if (image) restoredDrawSources.push(image);
  },
  renderLayers() {diagnosticClock += 7;}, scheduleSave() {},
  updateHistoryButtons() {}, takeSnapshot() {throw Error("full snapshot");},
  historyCacheClient: {
    async prepare(layer, _client, timings) {
      if (pauseWrite) await pauseWrite;
      if (timings) timings.snapshot_sync = 3;
      if (failWrite) throw Error("disk full");
      const token = `token-${stored.size + 1}`;
      stored.set(token, {name: layer.name, pixel: layer.canvas.pixel,
        visible: layer.visible, opacity: layer.opacity});
      return {token, size: layer.canvas.width, name: layer.name,
        visible: layer.visible, opacity: layer.opacity};
    },
    async restore(entry, _client, timings, onImage) {
      if (timings) timings.read = 5;
      if (failRead) throw Error("missing cache");
      const data = stored.get(entry.token);
      if (!data) throw Error("missing cache");
      onImage?.(restoredPreview);
      return makeLayer(data.name, data.pixel);
    },
    async remove(entry) {removed.push(entry.token); stored.delete(entry.token);}
  }
};
vm.createContext(scope);
vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
  part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
  part("function beginStrokeHistory() {", "function restoreSnapshot(") +
  part("async function restoreDeletedLayerFromDisk(", 'undoButton.addEventListener("click", undoAction);') +
  part('deleteLayerButton.addEventListener("click",', 'moveUpButton.addEventListener("click",'), scope);
const flush = async () => {for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));};
(async () => {
  button.click();
  assert.match(indicator.textContent, /записываю 1 слой/);
  scope.selectedLayer = b;
  button.click();
  assert.match(indicator.textContent, /записываю 2 слоёв/);
  await flush();
  assert.match(indicator.textContent, /запись завершена, 2 слоёв/);
  assert.equal(scope.layers.length, 1);
  assert.equal(scope.undoHistory.length, 2);
  assert.equal(scope.undoHistory[0].layer, null);
  assert.equal(scope.undoHistory[1].layer, null);
  assert.equal(stored.size, 2);
  const cacheRuns = diagnosticRuns.filter(run => run.variant === "cache_delete");
  assert.equal(cacheRuns.length, 2);
  assert.ok(cacheRuns.every(run => run.outcome === "finish" && run.timings.snapshot_sync === 3));
  failRead = true;
  scope.undoAction();
  assert.match(indicator.textContent, /восстанавливаю слой/);
  await flush();
  assert.equal(scope.layers.length, 1);
  assert.equal(scope.undoHistory.length, 2);
  assert.equal(diagnosticRuns.at(-1).variant, "undo_delete");
  assert.equal(diagnosticRuns.at(-1).outcome, "error");
  assert.equal(diagnosticRuns.at(-1).framesObserved, undefined);
  assert.equal(diagnosticRuns.at(-1).timings.read, 5);
  failRead = false;
  scope.undoAction();
  await flush();
  assert.equal(diagnosticRuns.at(-1).outcome, "finish");
  assert.equal(diagnosticRuns.at(-1).framesObserved, true);
  assert.equal(diagnosticRuns.at(-1).timings.redraw, 120);
  assert.equal(diagnosticRuns.at(-1).timings.layer_list, 7);
  assert.equal(scope.layers[0].canvas.pixel, 33);
  assert.deepEqual(restoredDrawSources, [restoredPreview]);
  assert.ok(!Object.values(scope.redoHistory.at(-1)).includes(restoredPreview));
  scope.undoAction();
  await flush();
  assert.equal(scope.layers[0].canvas.pixel, 22);
  assert.equal(scope.undoHistory.length, 0);
  scope.redoAction();
  assert.equal(diagnosticRuns.at(-1).variant, "redo_delete");
  assert.equal(diagnosticRuns.at(-1).timings.redraw, 120);
  assert.equal(diagnosticRuns.at(-1).timings.layer_list, 7);
  scope.redoAction();
  assert.equal(scope.layers.length, 1);
  assert.equal(scope.undoHistory.length, 2);
  scope.undoAction();
  await flush();
  assert.equal(scope.layers[0].canvas.pixel, 33);
  scope.clearRedoHistory();
  await flush();
  assert.equal(removed.length, 1);
  // Failed uploads leave the original layer available for Undo.
  failWrite = true;
  const restoredB = scope.layers[0];
  scope.selectedLayer = restoredB;
  button.click();
  await flush();
  assert.equal(indicator.dataset.state, "error");
  assert.match(indicator.textContent, /ошибка записи/);
  assert.equal(scope.undoHistory.at(-1).layer, restoredB);
  assert.equal(diagnosticRuns.at(-1).variant, "cache_delete");
  assert.equal(diagnosticRuns.at(-1).outcome, "error");
  scope.undoAction();
  assert.equal(scope.layers[0], restoredB);
  failWrite = false;
  // An upload completed after its action was undone cannot commit stale data.
  let release;
  pauseWrite = new Promise(resolve => {release = resolve;});
  scope.selectedLayer = restoredB;
  button.click();
  const pending = scope.undoHistory.at(-1);
  scope.undoAction();
  release();
  await flush();
  assert.equal(pending.cachedLayer, undefined);
  assert.equal(scope.layers[0], restoredB);
  assert.ok(removed.length >= 2);
  pauseWrite = null;
  const untouched = scope.undoHistory[0];
  const previousRedo = scope.redoHistory.slice();
  let finishRead;
  const originalRestore = scope.historyCacheClient.restore;
  scope.historyCacheClient.restore = async entry => {
    await new Promise(resolve => {finishRead = resolve;});
    return originalRestore(entry);
  };
  scope.undoAction();
  assert.equal(scope.undoButton.disabled, true);
  scope.undoAction(); // repeated shortcut must not start another read
  scope.layers[0] = makeLayer("new project state", 123);
  finishRead();
  await flush();
  assert.equal(scope.undoHistory[0], untouched);
  assert.equal(scope.layers[0].canvas.pixel, 123);
  assert.deepEqual(scope.redoHistory, previousRedo);
  // Fast consecutive deletes must not evict earlier steps before uploads finish.
  const four = [makeLayer("1", 11), makeLayer("2", 22),
    makeLayer("3", 33), makeLayer("4", 44), makeLayer("base", 55)];
  const delayedButton = {addEventListener(type, handler) {this[type] = handler;}};
  const pendingUploads = [];
  const delayed = {
    canvas: {width: 4096}, layers: four, selectedLayer: four[0],
    deleteLayerButton: delayedButton, undoHistory: [], redoHistory: [],
    HISTORY_LIMIT: 20, undoButton: {}, redoButton: {}, status: {},
    usedColors: [], selectionMove: null, selectionMask: null,
    selectedIndex: () => delayed.layers.indexOf(delayed.selectedLayer),
    artPngForDeletion: () => null,
    stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
    updateHistoryButtons() {}, takeSnapshot() {throw Error("full snapshot");},
    historyCacheClient: {
      prepare(layer) {return new Promise(resolve => pendingUploads.push(() => {
        const token = `delayed-${layer.name}`;
        stored.set(token, {name: layer.name, pixel: layer.canvas.pixel});
        resolve({token, size: 12288, name: layer.name});
      }));},
      async restore(entry) {
        const data = stored.get(entry.token);
        return makeLayer(data.name, data.pixel);
      },
      async remove(entry) {stored.delete(entry.token);}
    }
  };
  vm.createContext(delayed);
  vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
    part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
    part("function beginStrokeHistory() {", "function restoreSnapshot(") +
    part("async function restoreDeletedLayerFromDisk(",
      'undoButton.addEventListener("click", undoAction);') +
    part('deleteLayerButton.addEventListener("click",',
      'moveUpButton.addEventListener("click",'), delayed);
  for (let i = 0; i < 4; i++) delayedButton.click();
  assert.equal(delayed.undoHistory.length, 4);
  assert.equal(pendingUploads.length, 4);
  pendingUploads[3]();
  await flush();
  assert.equal(delayed.undoHistory.length, 4);
  for (let i = 0; i < 3; i++) pendingUploads[i]();
  await flush();
  assert.equal(delayed.undoHistory.length, 4);
  for (let i = 0; i < 4; i++) {
    delayed.undoAction();
    await flush();
  }
  assert.deepEqual(delayed.layers.map(layer => layer.canvas.pixel),
    [11, 22, 33, 44, 55]);
  for (let i = 0; i < 4; i++) delayed.redoAction();
  assert.deepEqual(delayed.layers.map(layer => layer.canvas.pixel), [55]);
  assert.equal(delayed.undoHistory.length, 4);
  // On a real UI, the pending label is painted before PNG encoding starts.
  const frames = [], timers = [];
  const readyPng = "data:image/png;base64,QUJD";
  let finishPng;
  let cachedPng = new Promise(resolve => {finishPng = resolve;});
  const preparedPngs = [];
  const scheduled = {
    canvas: {width: 4096}, layers: [makeLayer("large", 71), makeLayer("base", 1)],
    selectedLayer: null, deleteLayerButton: {addEventListener(type, handler) {
      this[type] = handler;
    }}, undoHistory: [], redoHistory: [], HISTORY_LIMIT: 20,
    status: {}, undoButton: {}, redoButton: {}, usedColors: [],
    selectionMask: null, selectionMove: null,
    selectedIndex: () => scheduled.layers.indexOf(scheduled.selectedLayer),
    artPngForDeletion(image) {assert.equal(image, scheduled.selectedLayer.canvas); return cachedPng;},
    stopDrawing() {}, redraw() {}, renderLayers() {}, scheduleSave() {},
    updateHistoryButtons() {},
    requestAnimationFrame(callback) {frames.push(callback);},
    setTimeout(callback) {timers.push(callback);},
    document: {getElementById: id => id === "history-cache-status" ? indicator : null},
    historyCacheClient: {async prepare(layer, _client, _timings, png) {
      preparedPngs.push(png);
      return {token: "scheduled", size: layer.canvas.width};
    }, async remove() {}}
  };
  scheduled.selectedLayer = scheduled.layers[0];
  vm.createContext(scheduled);
  vm.runInContext("const HISTORY_TILE_SIZE = 128;" +
    part("// Cleanup only discarded actions", "function beginStrokeHistory() {") +
    part("function beginStrokeHistory() {", "function restoreSnapshot(") +
    part('deleteLayerButton.addEventListener("click",',
      'moveUpButton.addEventListener("click",'), scheduled);
  scheduled.deleteLayerButton.click();
  assert.equal(scheduled.layers.length, 1, "deletion does not wait for encoding");
  cachedPng = null;
  assert.equal(frames.length, 1);
  assert.equal(timers.length, 0);
  assert.match(indicator.textContent, /записываю 1 слой/);
  frames.shift()();
  assert.equal(timers.length, 1);
  timers.shift()();
  await flush();
  assert.deepEqual(preparedPngs, []);
  finishPng(readyPng);
  await flush();
  assert.deepEqual(preparedPngs, [readyPng]);
  assert.match(indicator.textContent, /запись завершена/);

  scheduled.selectedLayer = makeLayer("fallback", 42);
  scheduled.layers.unshift(scheduled.selectedLayer);
  cachedPng = Promise.resolve(null);
  scheduled.deleteLayerButton.click();
  frames.shift()();
  timers.shift()();
  await flush();
  assert.deepEqual(preparedPngs, [readyPng, null]);
  console.log("PASS: deleted 4K layers cache and restore safely across Undo/Redo");
})().catch(error => {console.error(error); process.exitCode = 1;});