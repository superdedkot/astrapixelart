"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const text = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = text.indexOf("function handleEditorShortcut(event) {");
const end = text.indexOf('document.addEventListener("keydown", handleEditorShortcut, true);', start);
assert.ok(start !== -1 && end > start);
const calls = [];
let active = "art";
const context = {
  $: id => ({classList: {contains: () => id === `tab-${active}`}}),
  Element: class Element {},
  undoAction: () => calls.push("undo"),
  redoAction: () => calls.push("redo"),
  tool: "pen", selectedLayer: null,
  panX: 0, panY: 0, updateView: () => calls.push("view")
};
vm.createContext(context);
vm.runInContext(text.slice(start, end), context);
function press(options) {
  let prevented = false;
  context.handleEditorShortcut({
    key: "я", code: "KeyZ", ctrlKey: true, shiftKey: false,
    metaKey: false, altKey: false, defaultPrevented: false,
    target: {}, preventDefault() { prevented = true; },
    ...options
  });
  return prevented;
}
assert.ok(press({}));
assert.equal(calls.pop(), "undo");
assert.ok(press({shiftKey: true}));
assert.equal(calls.pop(), "redo");
assert.ok(press({key: "н", code: "KeyY"}));
assert.equal(calls.pop(), "redo");
assert.equal(press({defaultPrevented: true}), false);
assert.equal(press({altKey: true}), false);
active = "settings";
assert.equal(press({}), false);
assert.equal(calls.length, 0);
active = "animation";
assert.ok(press({}));
assert.equal(calls.pop(), "undo");
console.log("PASS: Cyrillic layout, Ctrl+Z/Y, Ctrl+Shift+Z and editor-only shortcuts");