const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
class Element {
  constructor() { this.handlers = {}; this.attributes = {}; this.hidden = false; this.classList = { contains: () => true }; }
  addEventListener(name, fn, capture) { (this.handlers[name] ||= []).push({ fn, capture }); }
  setAttribute(name, value) { this.attributes[name] = value; }
  dispatchEvent(event) {
    event.stopImmediatePropagation = () => { event.stopped = true; };
    for (const { fn } of this.handlers[event.type] || []) { fn(event); if (event.stopped) break; }
  }
  click() { this.dispatchEvent({ type: "click" }); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
}
const elements = {};
const get = id => elements[id] ||= new Element();
get("canvas").width = 64;
get("art-coming-soon").hidden = true;
const modes = ["pixel", "art"].map(mode => Object.assign(new Element(), { dataset: { drawingMode: mode } }));
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../ui/editor-experiments.js"), "utf8"), {
  document: { getElementById: get, querySelectorAll: () => modes, addEventListener() {} },
  window: { dispatchEvent() {} }, Event: class { constructor(type) { this.type = type; } }
});
let resizes = 0;
get("size").addEventListener("change", () => { resizes++; get("canvas").width = Number(get("size").value); }, true);
function choose(value) { get("size").value = String(value); get("size").dispatchEvent({ type: "change" }); }
choose(2048);
assert.equal(resizes, 0);
assert.equal(get("large-canvas-warning").open, true);
assert.equal(get("size").value, "64");
get("large-canvas-cancel").click();
assert.equal(get("canvas").width, 64);
choose(4096);
get("large-canvas-continue").click();
assert.equal(resizes, 1);
assert.equal(get("canvas").width, 4096);
choose(512);
assert.equal(resizes, 2);
choose(2048);
const escape = { type: "cancel", preventDefault() {} };
get("large-canvas-warning").dispatchEvent(escape);
assert.equal(get("canvas").width, 512);
modes[1].click();
assert.equal(get("art-page").attributes["data-drawing-mode"], "art");
assert.equal(get("art-coming-soon").hidden, false);
get("return-to-pixel").click();
assert.equal(get("art-coming-soon").hidden, true);
modes[1].click();
get("tab-animation").click();
assert.equal(get("art-coming-soon").hidden, true);
modes[1].click();
assert.equal(get("art-coming-soon").hidden, false);
get("tab-art").click();
assert.equal(get("art-coming-soon").hidden, true);
const html = fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8");
assert.ok(html.indexOf('./editor-experiments.js') < html.indexOf('./main.js'));
assert.ok(html.indexOf('./editor-experiments.js') < html.indexOf('./animation-panels.js'));
assert.ok(html.indexOf('id="drawing-mode-switch"') > html.indexOf('class="panel canvas-panel"'));
assert.ok(html.indexOf('id="drawing-mode-switch"') < html.indexOf('id="viewport"'));
assert.match(html, /<header class="canvas-panel-header">[\s\S]*?<h2>Холст<\/h2>[\s\S]*?id="drawing-mode-switch"[\s\S]*?<\/header>/);
console.log("PASS: 2K/4K consent before resize, cancel/Escape, small sizes and data-free Art placeholder");