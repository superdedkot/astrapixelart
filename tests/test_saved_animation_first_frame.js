// Run: node tests/test_saved_animation_first_frame.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/animation-panels.js"), "utf8");
const start = source.indexOf("  async function loadSavedAnimation(saved) {");
const end = source.indexOf("  window.animationEditor = { loadSavedAnimation };", start);
assert.ok(start >= 0 && end > start);

async function run() {
  const canvases = [];
  let restores = 0;
  let copied = 0;
  const previous = [{original: true}];
  const scope = {
    formats: [{count: 2, rows: 1, columns: 2}],
    tabAnimation: {classList: {contains: () => true}},
    document: {createElement() {
      const image = {width: 0, height: 0, getContext() {
        return {drawImage() {}};
      }};
      canvases.push(image);
      return image;
    }},
    decodeLayer: async data => {
      if (data === "broken") throw new Error("bad PNG");
      return {width: 8, height: 8};
    },
    canvas: {width: 8},
    frames: previous, chosenFormat: "custom", chosenFrame: 0,
    animationId: "previous", animationName: "previous",
    fps: 8, fpsInput: {}, selectionMove: null,
    status: {}, undoHistory: [], redoHistory: [],
    pausePlayback() {}, renderFormats() {}, renderFrames() {},
    updateHistoryButtons() {},
    restoreSnapshot(frame, reuseLayers) {
      restores++;
      assert.equal(reuseLayers, true);
    },
    copyCanvas() { copied++; throw new Error("unnecessary copy"); }
  };
  vm.createContext(scope);
  vm.runInContext(source.slice(start, end), scope);
  const base = {id: "a".repeat(32), size: 8, format: 2, name: "Saved", fps: 12};
  await assert.rejects(scope.loadSavedAnimation({...base, frames: [
    {layers: [{data: "ok"}]}, {layers: [{data: "broken"}]}
  ]}), /bad PNG/);
  assert.equal(scope.frames, previous);
  assert.equal(restores, 0);
  const successfulStart = canvases.length;
  scope.restoreSnapshot = (frame, reuseLayers) => {
    restores++;
    assert.equal(reuseLayers, true);
    assert.equal(frame.layers[0].canvas, canvases[successfulStart]);
  };
  await scope.loadSavedAnimation({...base, frames: [
    {layers: [{data: "first", name: "One", visible: true, opacity: 100}]},
    {layers: [{data: "second", name: "Two", visible: true, opacity: 100}]}
  ]});
  assert.equal(restores, 1);
  assert.equal(copied, 0);
  assert.equal(scope.frames[0].layers[0].canvas, canvases[successfulStart]);
  assert.equal(scope.frames[1].layers[0].canvas, canvases[successfulStart + 1]);
  assert.notEqual(scope.frames[0].layers[0].canvas, scope.frames[1].layers[0].canvas);
  console.log("PASS: saved animation keeps independent canvases, reuses first and preserves work on decode failure");
}
run().catch(error => { console.error(error); process.exitCode = 1; });