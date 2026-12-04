// Run: node tests/test_lazy_animation_frames.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ui/animation-panels.js"), "utf8");
const start = source.indexOf("  function emptyFrame() {");
const end = source.indexOf("  function initializeFrames() {", start);
assert.ok(start >= 0 && end > start);
const created = [];
const scope = {
  canvas: {width: 4096},
  document: {createElement() {
    const image = {width: 0, height: 0, toDataURL: () => "empty-png"};
    created.push(image);
    return image;
  }}
};
vm.createContext(scope);
vm.runInContext(source.slice(start, end), scope);
const frames = Array.from({length: 21}, () => scope.emptyFrame());
assert.equal(created.length, 0, "initial empty frames must not allocate canvases");
assert.ok(frames.every(frame => frame.layers[0].canvas === null));
scope.materializeFrame(frames[0]);
scope.materializeFrame(frames[0]);
assert.equal(created.length, 1);
assert.equal(created[0].width, 4096 * 3);
scope.materializeFrame(frames[1]);
assert.equal(created.length, 2);
assert.notEqual(frames[0].layers[0].canvas, frames[1].layers[0].canvas);
const blank = scope.frameLayerCanvas(frames[2].layers[0], 4096);
assert.equal(scope.frameLayerCanvas(frames[3].layers[0], 4096), blank);
assert.equal(created.length, 3);
assert.equal(frames[2].layers[0].canvas, null);
assert.equal(blank.toDataURL("image/png"), "empty-png");
scope.materializeFrame(frames[2]);
assert.notEqual(frames[2].layers[0].canvas, blank);
assert.equal(created.length, 4);
const previewStart = source.indexOf("  function drawFrameThumbnail(frame, thumbnail) {");
const previewEnd = source.indexOf("  // Refresh only the active preview", previewStart);
assert.ok(previewStart >= 0 && previewEnd > previewStart);
let previewDraws = 0;
scope.thumbnail = {getContext: () => ({
  clearRect() {}, drawImage() { previewDraws++; }
})};
vm.runInContext(source.slice(previewStart, previewEnd), scope);
scope.drawFrameThumbnail(frames[3], scope.thumbnail);
assert.equal(previewDraws, 0, "a lazy empty frame must not draw a missing layer");
assert.equal(created.length, 4, "thumbnail drawing must not materialize frames");
const onionStart = source.indexOf("  function drawOnionFrame(frame, context, opacity) {");
const onionEnd = source.indexOf("  function updateOnionSkin() {", onionStart);
assert.ok(onionStart >= 0 && onionEnd > onionStart);
let onionDraws = 0;
scope.onionBuffer = {getContext: () => ({drawImage() { onionDraws++; }})};
scope.canvas.height = 4096;
vm.runInContext(source.slice(onionStart, onionEnd), scope);
scope.drawOnionFrame(frames[3], {drawImage() {}}, 0.3);
assert.equal(onionDraws, 0, "an empty neighbour must not draw a missing layer");
assert.equal(frames[3].layers[0].canvas, null);
console.log("PASS: empty frames allocate on edit; export shares only temporary blank canvas");