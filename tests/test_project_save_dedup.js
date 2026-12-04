// Run: node tests/test_project_save_dedup.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const scheduleStart = source.indexOf("function scheduleSave(changed = true, invalidateAll = true) {");
const scheduleEnd = source.indexOf("async function saveProjectChunked(", scheduleStart);
const saveStart = source.indexOf("function saveNow(");
const saveEnd = source.indexOf("function renderGallery(items) {", saveStart);
const encodingStart = source.indexOf("const artPngCache = new Map();");
assert.ok(scheduleStart >= 0 && scheduleEnd > scheduleStart);
assert.ok(saveStart >= 0 && saveEnd > saveStart);
assert.ok(encodingStart >= 0 && scheduleStart > encodingStart);

async function checkSnapshot() {
  const callbacks = [];
  let clock = 0;
  const makeLayer = (name, pixels) => ({name, visible: true, opacity: 100,
    canvas: {pixels, toBlob(callback, type) {
      assert.equal(type, "image/png");
      clock += 7;
      const snapshot = this.pixels;
      callbacks.push(() => callback(snapshot === null ? null : {size: 1, snapshot}));
    }}});
  const layers = [makeLayer("A", "before"), makeLayer("B", "second")];
  const scope = {ready: true, projectId: "one", projectName: "Original", canvas: {width: 4096},
    selectedIndex: () => 0, nextLayerNumber: 3, selectedColor: "red", usedColors: ["red"], layers,
    performance: {now: () => clock},
    FileReader: class {readAsDataURL(blob) {
      this.result = `data:image/png;base64,${blob.snapshot}`;
      queueMicrotask(() => this.onload());
    }}};
  vm.createContext(scope);
  vm.runInContext(source.slice(encodingStart, scheduleStart), scope);
  const timings = {};
  const pending = scope.projectData(timings);
  const pendingPng = scope.artPngForDeletion(layers[0].canvas);
  assert.equal(typeof pendingPng.then, "function");
  assert.equal(callbacks.length, 2, "all layers must snapshot before any callback");
  assert.equal(timings.snapshot_sync, 14);
  assert.equal(timings.cachedLayers, 0);
  assert.equal(timings.encodedLayers, 2);
  layers[0].canvas.pixels = "after";
  layers[0].name = "Renamed";
  scope.projectId = "two";
  clock += 85;
  callbacks.splice(0).reverse().forEach(callback => callback());
  const saved = await pending;
  assert.equal(timings.png_wait, 85);
  assert.equal(saved.id, "one");
  assert.equal(saved.layers[0].name, "A");
  assert.equal(saved.layers[0].data, "data:image/png;base64,before");
  assert.equal(saved.layers[1].data, "data:image/png;base64,second");
  assert.equal(await pendingPng, saved.layers[0].data);
  assert.equal(scope.artPngForDeletion(layers[0].canvas), null, "wrong project cannot supply a PNG");
  scope.projectId = "one";
  assert.equal(scope.artPngForDeletion(layers[1].canvas), null, "project switch clears the old cache");
  const oldEdit = scope.projectData();
  callbacks.splice(0).forEach(callback => callback());
  assert.equal((await oldEdit).layers[1].data, saved.layers[1].data);
  assert.equal(callbacks.length, 0, "unchanged layers reuse the PNGs");
  assert.equal((await oldEdit).layers[0].name, "Renamed", "metadata is never cached");
  scope.invalidateArtPng(layers[0].canvas);
  const changedTiming = {};
  const changed = scope.projectData(changedTiming);
  assert.equal(callbacks.length, 1, "only the edited layer is encoded");
  assert.equal(changedTiming.cachedLayers, 1);
  assert.equal(changedTiming.encodedLayers, 1);
  layers[0].canvas.pixels = "latest";
  scope.invalidateArtPng(layers[0].canvas);
  const latest = scope.projectData();
  callbacks.splice(0).reverse().forEach(callback => callback());
  assert.match((await changed).layers[0].data, /,after$/);
  assert.match((await latest).layers[0].data, /,latest$/);
  assert.match((await scope.projectData()).layers[0].data, /,latest$/);
  assert.match(scope.artPngForDeletion(layers[0].canvas), /,latest$/);
  assert.equal(callbacks.length, 0, "an older encoding must not replace the latest cached PNG");
  const [removed] = layers.splice(0, 1);
  const deleteTiming = {};
  const afterDelete = await scope.projectData(deleteTiming);
  assert.deepEqual(Array.from(afterDelete.layers, layer => layer.name), ["B"]);
  assert.equal(afterDelete.layers[0].data, "data:image/png;base64,second");
  assert.equal(deleteTiming.cachedLayers, 1);
  assert.equal(deleteTiming.encodedLayers, 0);
  assert.equal(callbacks.length, 0);
  assert.equal(vm.runInContext("artPngCache.size", scope), 1);
  layers.unshift(removed);
  const restoreTiming = {};
  const afterRestore = scope.projectData(restoreTiming);
  assert.equal(callbacks.length, 1, "only the restored layer needs a PNG");
  callbacks.splice(0).forEach(callback => callback());
  assert.deepEqual(Array.from((await afterRestore).layers, layer => layer.name), ["Renamed", "B"]);
  assert.equal(restoreTiming.cachedLayers, 1);
  assert.equal(restoreTiming.encodedLayers, 1);
  scope.invalidateArtPng();
  layers[0].canvas.pixels = null;
  const failed = scope.projectData();
  const failedPng = scope.artPngForDeletion(layers[0].canvas);
  callbacks.splice(0).forEach(callback => callback());
  await assert.rejects(failed, /PNG/);
  assert.equal(await failedPng, null, "history can fall back to encoding its detached canvas");
}

async function checkUploadTiming() {
  let clock = 0;
  const calls = [];
  const scope = {artSnapshotPngs: new WeakMap(), performance: {now: () => clock}, astra: {async callBackend(method, params) {
    calls.push([method, params]);
    clock += 10;
    if (method === "begin_project_upload") return {token: "fixture", chunkChars: 4};
    return {ok: true};
  }}};
  vm.createContext(scope);
  vm.runInContext(source.slice(scheduleEnd, saveStart), scope);
  const timings = {};
  const result = await scope.saveProjectChunked({toJSON() {clock += 3; return {a: 1};}}, timings);
  assert.equal(result.ok, true);
  assert.equal(timings.json_sync, 3);
  assert.equal(timings.upload_wait, 40);
  assert.deepEqual(calls.filter(([method]) => method === "append_project_upload")
    .map(([, params]) => params.chunk), ['{"a"', ':1}']);
}

async function checkDeltaUpload() {
  const sent = [];
  const tokens = new WeakMap();
  const scope = {artSnapshotPngs: tokens, performance: {now: () => 0}, astra: {
    async callBackend(method, params) {
      if (method === "begin_project_upload") {
        sent.push({text: ""});
        return {token: "upload", chunkChars: 16};
      }
      const current = sent.at(-1);
      if (method === "append_project_upload") { current.text += params.chunk; return; }
      assert.equal(method, "finish_project_upload");
      current.version = params.baseVersion;
      current.data = JSON.parse(current.text);
      if (sent.length === 3) return {ok: false, needFull: true};
      return {ok: true, version: String(sent.length).repeat(64)};
    }
  }};
  vm.createContext(scope);
  vm.runInContext(source.slice(scheduleEnd, saveStart), scope);
  const a = Promise.resolve("A"), b = Promise.resolve("B"), c = Promise.resolve("C");
  const save = (id, entries, timings) => {
    const data = {id, layers: entries.map(([name, data]) => ({name, data}))};
    tokens.set(data, entries.map(([, , png]) => png));
    return scope.saveProjectChunked(data, timings);
  };
  await save("one", [["a", "A", a], ["b", "B", b]]);
  const delta = {};
  await save("one", [["renamed b", "B", b], ["a", "A", a], ["c", "C", c]], delta);
  assert.equal(sent[1].version, "1".repeat(64));
  assert.deepEqual(sent[1].data.layers, [{name: "renamed b", fromLayer: 1},
    {name: "a", fromLayer: 0}, {name: "c", data: "C"}]);
  assert.equal(delta.delta_upload, 0);
  const fallback = {};
  await save("one", [["c", "C", c]], fallback);
  assert.equal(sent[2].version, "2".repeat(64));
  assert.deepEqual(sent[2].data.layers, [{name: "c", fromLayer: 2}]);
  assert.equal(sent[3].version, undefined);
  assert.deepEqual(sent[3].data.layers, [{name: "c", data: "C"}]);
  assert.equal(fallback.delta_fallback, 0);
  await save("two", [["c", "C", c]]);
  assert.equal(sent[4].version, undefined, "never reference another project's file");
}

async function checkOpenedProject() {
  const start = source.indexOf("async function applyProject(");
  const end = source.indexOf("async function openProject(", start);
  const openEnd = source.indexOf("function startEmptyProject(", end);
  assert.ok(start >= 0 && end > start);
  const sizes = [3780526, 5197886, ...Array(6).fill(5189894), 3780358];
  const prefix = "data:image/png;base64,";
  const images = new Map();
  const sources = sizes.map((size, index) => {
    const data = prefix + String(index).repeat(size - prefix.length);
    images.set(data, {width: 12288, height: 12288});
    return {name: `Layer ${index}`, data, opacity: 100};
  });
  let encoded = 0;
  let loaded = {id: "loaded", size: 4096, layers: sources};
  const version = "a".repeat(64);
  const calls = [];
  const uploads = [];
  const diagnosticReports = [];
  const diagnosticOutcomes = [];
  const draws = [];
  let clock = 0;
  let rendered;
  const noop = () => {};
  const scope = {
    canvas: {}, overlay: {}, overlayCtx: {clearRect: noop}, sizeSelect: {}, projectNameElement: {},
    ready: false, saveTimer: null, projectId: null, projectRevision: 0, projectName: "", layers: [], selectedLayer: null,
    saveQueue: Promise.resolve(), status: {}, refreshGallery: async () => calls.push("refresh"),
    renderGallery: items => {rendered = items;},
    apaDiagnostics: {
      begin(operation, size, variant) {
        if (operation !== "open") return null;
        assert.equal(size, 4096);
        assert.equal(variant, "art");
        return {};
      },
      checkpoint() {},
      report(token, timings) {if (token) diagnosticReports.push(timings);},
      finish(token, outcome) {if (token) diagnosticOutcomes.push(outcome);}
    },
    astra: {async callBackend(method, args) {
      calls.push(method);
      clock += 10;
      if (method === "load_project") return {project: loaded, version};
      if (method === "begin_project_upload") {
        uploads.push({text: ""});
        return {token: "test"};
      }
      if (method === "append_project_upload") uploads.at(-1).text += args.chunk;
      if (method === "finish_project_upload") uploads.at(-1).baseVersion = args.baseVersion;
      return {ok: true, version};
    }},
    savedProjectId: null, savedRevision: -1, pendingProjectId: null, pendingRevision: -1,
    nextLayerNumber: 1, selectedColor: "red", usedColors: [], selectionMask: null, selectionBounds: null,
    clearTimeout: noop, stopDrawing: noop, clearAllHistory: noop, setSelectedColor: noop,
    ctx: {clearRect() {clock += 2;}, drawImage(source, ...rect) {
      draws.push({source, rect, alpha: this.globalAlpha});
      clock += 3;
    }},
    renderLayers() {clock += 4;}, updateToolButtons() {clock += 2;},
    updateHistoryButtons: noop, updateGrid: noop,
    selectedIndex: () => scope.layers.indexOf(scope.selectedLayer), performance: {now: () => clock},
    decodeLayer: async data => {clock += 2; return images.get(data);},
    document: {createElement: () => ({getContext: () => ({drawImage: noop}), toBlob(callback) {
      encoded++;
      callback({size: 1});
    }})},
    FileReader: class {readAsDataURL() {this.result = prefix + "bmV3"; this.onload();}}
  };
  vm.createContext(scope);
  vm.runInContext(source.slice(source.indexOf("function redraw("), source.indexOf("function renderLayers(")) +
    source.slice(encodingStart, scheduleStart) +
    source.slice(scheduleEnd, saveEnd) + source.slice(start, openEnd), scope);
  const items = [{id: loaded.id}];
  await scope.openProject(loaded.id, items, 4096, 7);
  await scope.saveNow();
  assert.deepEqual(calls, ["load_project", "activate_project"], "opening and saving unchanged data need no upload");
  assert.equal(rendered, items, "startup uses the already fetched gallery");
  const perLayer = Object.fromEntries(sources.map((_, index) => [`layer_draw_${index + 1}`, 3]));
  assert.deepEqual({...diagnosticReports[0]}, {project_list: 7, project_load: 10, decode: 18,
    restore: 0, canvas_clear: 2, ...perLayer, redraw: 29, layer_list: 4, editor_controls: 2,
    png_cache_seed: 0, display: 6, activate: 10, gallery: 0});
  const fullRect = [4096, 4096, 4096, 4096, 0, 0, 4096, 4096];
  assert.deepEqual(draws.splice(0), Array.from(scope.layers).reverse().map(layer => ({
    source: layer.canvas, rect: fullRect, alpha: 1
  })), "first composite uses the center of editable canvases, bottom to top");
  const first = {};
  const opened = await scope.projectData(first);
  assert.equal(first.cachedLayers, 9);
  assert.equal(first.encodedLayers, 0);
  assert.equal(encoded, 0, "opening must reuse full-size PNGs");
  assert.equal(opened.layers[0].data, sources[0].data);
  const oldCanvas = scope.layers[0].canvas;
  scope.invalidateArtPng(oldCanvas);
  const changed = {};
  await scope.projectData(changed);
  assert.equal(changed.cachedLayers, 8);
  assert.equal(changed.encodedLayers, 1);
  assert.equal(encoded, 1);
  scope.projectRevision++;
  await scope.saveNow();
  assert.equal(uploads[0].baseVersion, version, "first edit can already use the loaded file as base");
  assert.deepEqual(JSON.parse(uploads[0].text).layers.slice(1).map(layer => layer.fromLayer),
    [1, 2, 3, 4, 5, 6, 7, 8]);

  const legacy = prefix + "bGVnYWN5";
  images.set(legacy, {width: 4096, height: 4096});
  loaded = {id: "legacy", size: 4096, layers: [{data: legacy}]};
  await scope.openProject(loaded.id, null, 4096);
  assert.deepEqual(draws.splice(0), [{source: scope.layers[0].canvas, rect: fullRect, alpha: 0}],
    "legacy image is drawn from its restored canvas too");
  assert.equal(uploads[1].baseVersion, undefined);
  const migrated = JSON.parse(uploads[1].text);
  assert.equal(encoded, 2, "a legacy center-only PNG still needs a full snapshot");
  assert.equal(migrated.layers[0].data, prefix + "bmV3");
  calls.length = 0;
  loaded = {id: "bad", size: 4096, layers: [{data: "bad"}]};
  await assert.rejects(scope.openProject(loaded.id, null, 4096));
  assert.deepEqual(calls, ["load_project"], "a damaged project must not become active");
  assert.equal(scope.projectId, "legacy");
  assert.ok(diagnosticReports.some(timings => timings.migration > 0));
  assert.deepEqual(diagnosticOutcomes, ["finish", "finish", "error"]);
}

async function run() {
  await checkSnapshot();
  await checkUploadTiming();
  await checkDeltaUpload();
  await checkOpenedProject();
  let encoded = 0;
  const writes = [];
  let nextWrite = null;
  let timer = null;
  const scope = {
    ready: true, projectId: "one", projectRevision: 0,
    savedProjectId: null, savedRevision: -1,
    pendingProjectId: null, pendingRevision: -1,
    saveTimer: null, saveQueue: Promise.resolve(),
    drawing: false, panning: false, outsidePaintPointer: null, status: {},
    performance: {now: () => 0}, lastArtPointerActivity: -Infinity,
    invalidateArtPng() {},
    clearTimeout() { timer = null; },
    setTimeout(callback) { timer = callback; return 1; },
    async projectData() { encoded++; return {id: scope.projectId, number: encoded}; },
    saveProjectChunked(data) {
      writes.push(data);
      if (nextWrite) {
        const result = nextWrite;
        nextWrite = null;
        return result;
      }
      return Promise.resolve();
    }
  };
  vm.createContext(scope);
  vm.runInContext(source.slice(scheduleStart, scheduleEnd) +
    source.slice(saveStart, saveEnd), scope);

  await scope.saveNow();
  assert.equal(encoded, 1);
  await scope.saveNow();
  assert.equal(encoded, 1, "saved project should not be PNG-encoded again");

  scope.scheduleSave();
  assert.ok(timer);
  let finish;
  nextWrite = new Promise(resolve => { finish = resolve; });
  const pending = scope.saveNow();
  assert.equal(encoded, 2);
  assert.equal(scope.saveNow(), pending, "duplicate request must await the same write");
  assert.equal(encoded, 2);
  await new Promise(resolve => setImmediate(resolve));
  finish();
  await pending;
  await scope.saveNow();
  assert.equal(encoded, 2);

  scope.scheduleSave();
  scope.drawing = true;
  const deferred = timer;
  timer = null;
  deferred();
  assert.ok(timer);
  scope.drawing = false;
  const afterStroke = timer;
  timer = null;
  await afterStroke();
  await scope.saveQueue;
  assert.equal(encoded, 3, "deferral must not create an extra revision");
  await scope.saveNow();
  assert.equal(encoded, 3);

  scope.scheduleSave();
  nextWrite = {then(_resolve, reject) { reject(new Error("disk full")); }};
  await assert.rejects(scope.saveNow(), /disk full/);
  assert.equal(encoded, 4);
  await scope.saveNow();
  assert.equal(encoded, 5, "failed write must be retried");

  scope.projectId = "two";
  await scope.saveNow();
  assert.equal(encoded, 6, "new project must not reuse old save state");
  scope.scheduleSave();
  let releaseOld;
  nextWrite = new Promise(resolve => { releaseOld = resolve; });
  const oldWrite = scope.saveNow();
  await new Promise(resolve => setImmediate(resolve));
  scope.scheduleSave();
  const newerWrite = scope.saveNow();
  assert.equal(encoded, 8, "new edit must be encoded before waiting for the old upload");
  releaseOld();
  await oldWrite;
  await newerWrite;
  await scope.saveNow();
  assert.equal(encoded, 8, "the newest saved revision should remain clean");
  assert.deepEqual(writes.map(item => item.id),
    ["one", "one", "one", "one", "one", "two", "two", "two"]);
  console.log("PASS: clean Art skips PNG encoding; pending writes, edits, failures and project changes persist");
}

run().catch(error => { console.error(error); process.exitCode = 1; });