const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "ui/index.html"), "utf8");
assert.match(html, /id="brush-size"[^>]*min="1"[^>]*max="1000"/);
const source = fs.readFileSync(path.join(root, "ui/main.js"), "utf8");
const start = source.indexOf("function createPaintContext() {");
const end = source.indexOf("function isSelectedForPaint", start);
const scope = { brushSize: 1000, tool: "pen", selectedColor: "#123456",
  selectedLayer: { canvas: { getContext: () => ({}) } }, selectionMask: null,
  canvas: { width: 4096, height: 4096 } };
vm.createContext(scope);
vm.runInContext(source.slice(start, end), scope);
assert.equal(scope.createPaintContext().size, 1000);
assert.equal(scope.createPaintContext().offset, 499);
scope.tool = "eraser";
assert.equal(scope.createPaintContext().size, 1000);
console.log("PASS: pen and eraser accept 1000px with matching brush offset");