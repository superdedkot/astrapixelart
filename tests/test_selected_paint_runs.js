// Run: node tests/test_selected_paint_runs.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = source.indexOf("function isSelectedForPaint(paint, x, y) {");
const end = source.indexOf("function paintCell(", start);
assert.ok(start >= 0 && end > start);
const width = 256, height = 256;
const selection = new Uint8Array(width * height * 9);
for (const x of [126, 127, 128, 130]) {
  selection[(height + 10) * width * 3 + width + x] = 1;
}
const saved = [], painted = [], erased = [];
const scope = {
  HISTORY_TILE_SIZE: 128,
  rememberStrokeTile(x, y) { saved.push([x, y]); }
};
vm.createContext(scope);
vm.runInContext(source.slice(start, end), scope);
const paint = {tool: "pen", selection, width, height};
const context = {
  fillRect(...args) { painted.push(args); },
  clearRect(...args) { erased.push(args); }
};
scope.paintSelectedRow(paint, context, 10, 125, 131);
assert.deepEqual(painted, [[width + 126, height + 10, 3, 1],
  [width + 130, height + 10, 1, 1]]);
assert.deepEqual(saved, [[0, 10], [128, 10], [128, 10]]);
paint.tool = "eraser";
scope.paintSelectedRow(paint, context, 10, 129, 131);
assert.deepEqual(erased, [[width + 130, height + 10, 1, 1]]);
scope.paintSelectedRow(paint, context, -1, 0, 10);
assert.equal(erased.length, 1);
console.log("PASS: selected pixels are painted in bounded runs, including last pixel and tile crossing");