// Run: node tests/test_history_cache_cleanup.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const main = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = main.indexOf("// Cleanup only discarded actions");
const end = main.indexOf("function beginStrokeHistory() {", start);
const trimStart = main.indexOf("const HISTORY_MEMORY_LIMIT_BYTES =");
const trimEnd = main.indexOf("function rememberStrokeTile(", trimStart);
assert.ok(start >= 0 && end > start && trimStart >= 0 && trimEnd > trimStart);
const deleted = [];
let fail = false;
const scope = {undoHistory: [], redoHistory: [], HISTORY_LIMIT: 2,
  updateHistoryButtons() {}, historyCacheClient: {async remove(entry) {
    if (fail) throw new Error("disk unavailable");
    deleted.push(entry.token);
  }}};
vm.createContext(scope);
vm.runInContext(main.slice(start, end) + main.slice(trimStart, trimEnd), scope);
const entry = token => ({kind: "layer-delete", cachedLayer: {token}});
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve)); };
(async () => {
  const moved = entry("moved");
  scope.undoHistory.push(moved);
  scope.redoHistory.push(scope.undoHistory.pop());
  scope.trimHistory(scope.redoHistory);
  await flush();
  assert.deepEqual(deleted, []);
  scope.undoHistory.push(scope.redoHistory.pop());
  scope.trimHistory();
  assert.deepEqual(deleted, []);
  scope.redoHistory.push(entry("branch"));
  scope.clearRedoHistory();
  await flush();
  assert.deepEqual(deleted, ["branch"]);
  scope.undoHistory.push(entry("old"), entry("new"));
  scope.trimHistory(); // limit two: moved is discarded
  await flush();
  assert.deepEqual(deleted, ["branch", "moved"]);
  fail = true;
  scope.clearAllHistory();
  await flush();
  assert.deepEqual(deleted, ["branch", "moved"]);
  fail = false;
  scope.clearRedoHistory(); // retries failed cleanup
  await flush();
  assert.deepEqual(deleted.sort(), ["branch", "moved", "new", "old"].sort());
  console.log("PASS: cache tokens removed on trim, branch and reset, not Undo/Redo");
})().catch(error => {console.error(error); process.exitCode = 1;});