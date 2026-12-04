// Run: node tests/test_selection_bounds.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = source.indexOf("function insidePolygon(x, y, points) {");
const end = source.indexOf('clearSelectionButton.addEventListener("click"', start);
assert.ok(start >= 0 && end > start);
const width = 4096;
let draws = 0;
const scope = {
  canvas: {width, height: width, getBoundingClientRect: () => ({width: 512})},
  overlay: {width, height: width},
  overlayCtx: {clearRect() {}, fillRect() { draws++; }},
  selectionMask: null, selectionBounds: null,
  startCell: {x: 3000, y: 3000},
  selectionMode: {value: "rect"}, freePath: [], status: {}
};
vm.createContext(scope);
vm.runInContext(source.slice(start, end), scope);
scope.buildSelection({x: 3009, y: 3009});
assert.deepEqual(JSON.parse(JSON.stringify(scope.selectionBounds)),
  {left: 3000, top: 3000, right: 3009, bottom: 3009});
assert.equal(draws, 40);
assert.equal(scope.selectionMask[(3005 + width) * (width * 3) + 3005 + width], 1);
const before = draws;
scope.drawSelectionOutline();
assert.equal(draws - before, 40);
console.log("PASS: small 4K selection keeps pixels and draws only its bounded contour");