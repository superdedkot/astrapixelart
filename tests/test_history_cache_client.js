// Run: node tests/test_history_cache_client.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/history-cache-client.js"), "utf8");
let clock = 0;
const scope = {window: {}, performance: {now: () => clock}};
vm.createContext(scope);
vm.runInContext(source, scope);
const history = scope.window.historyCacheClient;
const canvas = {width: 12288, height: 12288, pixel: 67};
const layer = {name: "Удалённый", canvas, visible: false, opacity: 37};
let stored = 0, loaded = 0, removed = 0, failStore = false, failLoad = false;
const preview = {width: 12288, height: 12288};
const cache = {
  async store(png) {
    assert.equal(png, "data:image/png;base64,QUJD");
    return "token-ready";
  },
  async storeCanvas(source, timings) {
    assert.equal(source, canvas);
    if (timings) timings.png_wait = 12;
    if (failStore) throw new Error("disk full");
    stored++;
    return `token-${stored}`;
  },
  async restoreCanvas(token, size, timings, onImage) {
    assert.equal(size, 12288);
    clock += 7;
    if (failLoad) throw new Error("corrupt cache");
    loaded++;
    onImage?.(preview);
    return {width: size, height: size, pixel: canvas.pixel, token};
  },
  async remove(token) {
    assert.ok(token.startsWith("token-"));
    removed++;
  }
};
(async () => {
  const timings = {};
  const entry = await history.prepare(layer, cache, timings);
  assert.deepEqual(timings, {png_wait: 12, verify: 7});
  assert.equal(entry.canvas, undefined);
  assert.equal(entry.token, "token-1");
  assert.equal(loaded, 1); // verified before the caller may drop its canvas
  assert.equal(layer.canvas, canvas);
  let received;
  const first = await history.restore(entry, cache, null, image => {received = image;});
  const second = await history.restore(entry, cache);
  assert.equal(received, preview);
  assert.ok(!Object.values(first).includes(preview));
  assert.equal(first.canvas.pixel, 67);
  assert.equal(second.canvas.pixel, 67);
  assert.notEqual(first.canvas, second.canvas);
  assert.equal(first.name, layer.name);
  assert.equal(first.visible, false);
  assert.equal(first.opacity, 37);
  assert.equal(removed, 0); // reusable across Undo/Redo
  await history.remove(entry, cache);
  assert.equal(removed, 1);
  failStore = true;
  await assert.rejects(history.prepare(layer, cache), /disk full/);
  assert.equal(layer.canvas, canvas);
  assert.equal(removed, 1);
  failStore = false;
  failLoad = true;
  const failedTimings = {};
  await assert.rejects(history.prepare(layer, cache, failedTimings), /corrupt cache/);
  assert.equal(failedTimings.verify, 7);
  assert.equal(layer.canvas, canvas);
  assert.equal(removed, 2);
  failLoad = false;
  const reused = {};
  const encodesBeforeReuse = stored;
  const reusedEntry = await history.prepare(layer, cache, reused, "data:image/png;base64,QUJD");
  assert.equal(reusedEntry.token, "token-ready");
  assert.equal(stored, encodesBeforeReuse, "reusing a ready PNG must not encode the canvas");
  assert.deepEqual(reused, {cache_hit: 0, upload_wait: 0, verify: 7});
  const promiseTimings = {};
  const sharedPng = Promise.resolve("data:image/png;base64,QUJD");
  const promiseEntry = await history.prepare(layer, cache, promiseTimings, sharedPng);
  assert.equal(promiseEntry.token, "token-ready");
  assert.deepEqual(promiseTimings, {cache_hit: 0, upload_wait: 0, verify: 7});
  failLoad = true;
  await assert.rejects(history.prepare(layer, cache, null, "data:image/png;base64,QUJD"), /corrupt cache/);
  assert.equal(removed, 3, "the reused PNG must also pass verification before release");
  await assert.rejects(history.restore(entry, cache), /corrupt cache/);
  assert.equal(removed, 3, "a failed Undo must not delete its cache entry");
  const html = fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8");
  assert.ok(html.indexOf('src="./frame-cache-client.js"') <
    html.indexOf('src="./history-cache-client.js"'));
  console.log("PASS: detached history cache verifies before release and survives failures");
})().catch(error => {console.error(error); process.exitCode = 1;});