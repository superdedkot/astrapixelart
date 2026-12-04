// Run: node tests/test_gallery_preview.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/menu.js"), "utf8");
const start = source.indexOf("  function decodeImage(dataUrl) {");
const end = source.indexOf("  async function renderGalleryPage() {", start);
assert.ok(start >= 0 && end > start);
const calls = [];
const draws = [];
let complete;
const scope = {
  astra: {callBackend(method, params) {
    calls.push({method, params});
    return new Promise(resolve => { complete = resolve; });
  }},
  Image: class {set src(data) { this.data = data; queueMicrotask(() => this.onload()); }},
  renderVersion: 1, currentSection: "gallery"
};
vm.createContext(scope);
vm.runInContext(source.slice(start, end), scope);
const preview = {width: 96, height: 96, getContext() {
  return {clearRect() {}, drawImage(image) {draws.push(image.data);}};
}};
async function run() {
  const abandoned = scope.drawThumbnail("one", preview, 1);
  scope.currentSection = "art";
  complete({dataUrl: "data:image/png;base64,preview"});
  await abandoned;
  assert.equal(draws.length, 0);
  scope.currentSection = "gallery";
  const active = scope.drawThumbnail("two", preview, 1);
  complete({dataUrl: "data:image/png;base64,preview"});
  await active;
  assert.deepEqual(draws, ["data:image/png;base64,preview"]);
  assert.deepEqual(calls.map(call => call.method), ["project_preview", "project_preview"]);
  const refreshStart = source.indexOf("  async function refreshLargeGallery() {");
  const refreshEnd = source.indexOf("  tabs.art.addEventListener(", refreshStart);
  assert.ok(refreshStart >= 0 && refreshEnd > refreshStart);
  let listRequests = 0;
  let showTiles = 0;
  let releaseSave;
  let releaseList;
  const refreshScope = {
    renderVersion: 1, currentSection: "gallery", message: {}, projects: [],
    saveNow: () => new Promise(resolve => { releaseSave = resolve; }),
    astra: {callBackend() {
      listRequests++;
      return new Promise(resolve => { releaseList = resolve; });
    }},
    renderGalleryPage() { showTiles++; }
  };
  vm.createContext(refreshScope);
  vm.runInContext(source.slice(refreshStart, refreshEnd), refreshScope);
  const beforeList = refreshScope.refreshLargeGallery();
  refreshScope.currentSection = "art";
  refreshScope.renderVersion++;
  releaseSave();
  await beforeList;
  assert.equal(listRequests, 0);
  refreshScope.currentSection = "gallery";
  const duringList = refreshScope.refreshLargeGallery();
  releaseSave();
  for (let i = 0; i < 4 && !listRequests; i++) await Promise.resolve();
  assert.equal(listRequests, 1);
  refreshScope.currentSection = "animation";
  refreshScope.renderVersion++;
  releaseList({projects: [{id: "one"}]});
  await duringList;
  assert.equal(showTiles, 0);
  console.log("PASS: gallery loads only small previews and ignores abandoned results");
}
run().catch(error => { console.error(error); process.exitCode = 1; });