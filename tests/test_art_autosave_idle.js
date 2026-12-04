// Run: node tests/test_art_autosave_idle.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = source.indexOf("function scheduleSave(changed = true, invalidateAll = true) {");
const end = source.indexOf("async function saveProjectChunked(", start);
assert.ok(start >= 0 && end > start);

let pending = null;
let delay = null;
let saves = 0;
let now = 0;
const layer = {canvas: {}};
const state = {
  ready: true, projectId: "art", projectRevision: 0, saveTimer: null,
  drawing: false, panning: false, pendingProjectId: null, status: {},
  outsidePaintPointer: null, lastArtPointerActivity: -Infinity,
  performance: {now: () => now}, canvas: {width: 4096}, layers: [layer],
  artPngCacheProjectId: "art", artPngCache: new Map(),
  invalidateArtPng() {},
  clearTimeout(id) { if (id === 1) pending = null; },
  setTimeout(callback, ms) { pending = callback; delay = ms; return 1; },
  saveNow() { saves++; return Promise.resolve(); }
};
vm.createContext(state);
vm.runInContext(source.slice(start, end), state);
function tick(before = () => {}) {
  assert.ok(pending, "autosave should have a pending timer");
  const callback = pending;
  pending = null;
  now += delay;
  before();
  callback();
}

state.scheduleSave();
assert.equal(delay, 3000);
assert.equal(state.projectRevision, 1);
state.drawing = true;
tick();
assert.equal(saves, 0);
assert.ok(pending, "drawing must defer autosave");
assert.equal(state.projectRevision, 1);
state.drawing = false;
state.panning = true;
tick();
assert.equal(saves, 0);
state.panning = false;
state.pendingProjectId = "art";
tick();
assert.equal(saves, 0, "do not start more PNG snapshots while a save is pending");
assert.ok(pending, "latest edits must still be saved afterwards");
state.pendingProjectId = null;
state.outsidePaintPointer = 42;
tick();
assert.equal(saves, 0, "a held pointer outside the canvas must defer autosave even at the hover deadline");
state.outsidePaintPointer = null;
tick();
assert.equal(saves, 1);
assert.equal(state.projectRevision, 1);

state.scheduleSave();
tick(() => {state.lastArtPointerActivity = now - 100;});
assert.equal(saves, 1);
assert.equal(delay, 900);
tick();
assert.equal(saves, 2, "a cache miss may start once the quiet window is satisfied");

state.scheduleSave();
const deadline = now + 15000;
while (now < deadline) tick(() => {state.lastArtPointerActivity = now;});
assert.equal(now, deadline);
assert.equal(saves, 3, "continuous hover alone cannot postpone the save indefinitely");

state.artPngCache.set(layer.canvas, {});
state.scheduleSave(true, false);
tick(() => {state.lastArtPointerActivity = now;});
assert.equal(saves, 4, "a cached project does not need a quiet window");

state.artPngCache.clear();
state.canvas.width = 1024;
state.scheduleSave();
tick(() => {state.lastArtPointerActivity = now;});
assert.equal(saves, 5, "small projects keep the regular delay");

state.scheduleSave();
state.projectId = "other";
tick();
assert.equal(saves, 5, "a timer does not save a different project");
state.ready = false;
state.scheduleSave();
assert.equal(pending, null);

const down = source.slice(source.indexOf('canvas.addEventListener("pointerdown",'),
  source.indexOf('canvas.addEventListener("pointermove",'));
assert.match(down, /clearTimeout\(saveTimer\);\s*saveTimer = null;\s*activePaintContext = createPaintContext\(\);\s*drawing = true;/);
console.log("PASS: Art autosave waits for an idle stroke and pan; explicit save stays available");