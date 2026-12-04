// Run: node tests/test_frame_cache_client.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ui/frame-cache-client.js"), "utf8");
const calls = [];
let failAppend = false;
let uploads = [];
const drawEvents = [];
const scope = {
  window: {},
  performance,
  btoa: text => Buffer.from(text, "binary").toString("base64"),
  Uint8Array,
  Image: class {
    constructor() { this.width = 3; this.height = 3; }
    set src(data) { this.data = data; queueMicrotask(() => this.onload()); }
  },
  document: {createElement() {
    const image = {width: 0, height: 0, drawn: false};
    image.getContext = () => ({drawImage(...args) {drawEvents.push(args); image.drawn = true;}});
    return image;
  }},
  astra: {async callBackend(method, params) {
    calls.push({method, params});
    if (method === "begin_frame_cache" || method === "begin_history_cache")
      return {token: "fixture", chunkChars: 8};
    if (method === "append_frame_cache" && failAppend) throw new Error("disk full");
    if (method === "append_frame_cache") uploads.push(params.chunk);
    if (method === "read_frame_cache" || method === "read_history_cache") {
      return params.offset === 0
        ? {chunk: "QUJD", nextOffset: 3, totalBytes: 6}
        : {chunk: "REVG", nextOffset: 6, totalBytes: 6};
    }
    return {ok: true};
  }}
};
vm.createContext(scope);
vm.runInContext(source, scope);
async function run() {
  const client = scope.window.frameCacheClient;
  const history = scope.window.historyFrameCacheClient;
  assert.equal(await client.store("data:image/png;base64,QUJDREVGQUJD"), "fixture");
  assert.deepEqual(calls.filter(call => call.method === "append_frame_cache")
    .map(call => call.params.chunk), ["QUJDREVG", "QUJD"]);
  assert.equal(await client.load("fixture"), "data:image/png;base64,QUJDREVG");
  await client.remove("fixture");
  failAppend = true;
  await assert.rejects(client.store("data:image/png;base64,QUJD"), /disk full/);
  assert.equal(calls.at(-1).method, "delete_frame_cache");
  failAppend = false;
  calls.length = 0;
  await history.store("data:image/png;base64,QUJD");
  assert.deepEqual(calls.map(call => call.method),
    ["begin_history_cache", "append_history_cache", "finish_history_cache"]);
  calls.length = 0;
  const firstTimings = {};
  await history.restoreCanvas("fixture", 3, firstTimings);
  assert.deepEqual(Object.keys(firstTimings), ["read", "decode", "restore"]);
  const historyReads = calls.filter(call => call.method === "read_history_cache").length;
  const repeatTimings = {};
  await history.restoreCanvas("fixture", 3, repeatTimings);
  assert.deepEqual(Object.keys(repeatTimings), ["cache_hit", "decode", "restore"]);
  for (const elapsed of [...Object.values(firstTimings), ...Object.values(repeatTimings)]) {
    assert.ok(Number.isFinite(elapsed) && elapsed >= 0);
  }
  assert.equal(calls.filter(call => call.method === "read_history_cache").length,
    historyReads, "repeated history restore should reuse bounded compressed data");
  await history.remove("fixture");
  assert.equal(calls[0].method, "read_history_cache");
  assert.equal(calls.at(-1).method, "delete_history_cache");
  await history.restoreCanvas("fixture", 3);
  assert.ok(calls.filter(call => call.method === "read_history_cache").length > historyReads,
    "removed history entries must not survive in the UI cache");
  calls.length = 0;
  await client.restoreCanvas("fixture", 3);
  await client.restoreCanvas("fixture", 3);
  assert.equal(calls.filter(call => call.method === "read_frame_cache").length, 4,
    "the frame cache must not retain compressed copies");
  failAppend = false;
  uploads = [];
  const sourceCanvas = {toBlob(callback) {
    callback(new Blob([Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])],
      {type: "image/png"}));
  }};
  const storeTimings = {};
  assert.equal(await client.storeCanvas(sourceCanvas, storeTimings), "fixture");
  assert.deepEqual(Object.keys(storeTimings), ["snapshot_sync", "png_wait", "upload_wait"]);
  assert.ok(Object.values(storeTimings).every(ms => Number.isFinite(ms) && ms >= 0));
  assert.deepEqual(uploads.map(chunk => chunk.length), [8, 8]);
  assert.deepEqual(Buffer.from(uploads.join(""), "base64"),
    Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
  const restored = await client.restoreCanvas("fixture", 3);
  assert.equal(restored.drawn, true);
  await assert.rejects(client.restoreCanvas("fixture", 4), /Размер/);
  drawEvents.length = 0;
  let preview;
  const withPreview = await history.restoreCanvas("fixture", 3, null, image => {preview = image;});
  assert.ok(preview instanceof scope.Image);
  assert.deepEqual(drawEvents, [[preview, 0, 0]]);
  assert.equal(withPreview.drawn, true);
  drawEvents.length = 0;
  await assert.rejects(history.restoreCanvas("fixture", 4, null,
    () => assert.fail("invalid image must not be exposed")), /Размер/);
  assert.deepEqual(drawEvents, []);
  failAppend = true;
  await assert.rejects(client.storeCanvas(sourceCanvas), /disk full/);
  assert.equal(calls.at(-1).method, "delete_frame_cache");
  const html = fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8");
  assert.ok(html.indexOf('src="./frame-cache-client.js"') > 0);
  assert.ok(html.indexOf('src="./frame-cache-client.js"') <
    html.indexOf('src="./animation-panels.js"'));
  console.log("PASS: chunked frame client round-trip, bounded uploads and failed-upload cleanup");
}
run().catch(error => { console.error(error); process.exitCode = 1; });