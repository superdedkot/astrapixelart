// Run: node tests/test_large_ui_upload.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/large-ui-upload.js"), "utf8");
const calls = [];
let fail = false;
let background = false;
let polls = 0;
const job = "a".repeat(32);
const scope = {
  window: {apaDiagnostics: {
    begin(operation) {calls.push({method: "diagnostic_start", operation}); return {operation};},
    checkpoint(_token, stage) {calls.push({method: "diagnostic_stage", stage});},
    finish(_token, event = "finish") {calls.push({method: "diagnostic_finish", event});}
  }},
  canvas: {width: 64},
  setTimeout: callback => callback(),
  astra: {async callBackend(method, params) {
    calls.push({method, params});
    if (method === "begin_large_ui_upload") return {token: "upload", chunkChars: 5};
    if (method === "append_large_ui_upload" && fail) throw new Error("limit");
    if (method === "finish_large_ui_upload") {
      return background ? {pending: true, job} : {path: "done"};
    }
    if (method === "poll_large_ui_upload") {
      assert.equal(params.job, job, "Every poll must keep the original job ID");
      return ++polls < 3 ? {pending: true} :
        {pending: false, result: {path: "finished.gif"}};
    }
    return {ok: true};
  }}
};
vm.createContext(scope);
vm.runInContext(source, scope);
async function run() {
  const params = {frames: ["1234567890"], fps: 8};
  const result = await scope.window.largeUiUpload("export_apng", params);
  assert.deepEqual(result, {path: "done"});
  assert.deepEqual(calls.filter(call => call.method === "diagnostic_finish")
    .map(call => call.event), ["finish"]);
  const json = JSON.stringify(params);
  assert.deepEqual(calls.filter(call => call.method === "append_large_ui_upload")
    .map(call => call.params.chunk), Array.from({length: Math.ceil(json.length / 5)},
      (_, index) => json.slice(index * 5, index * 5 + 5)));
  background = true;
  const finished = await scope.window.largeUiUpload("export_gif", params);
  assert.deepEqual(finished, {path: "finished.gif"});
  assert.equal(polls, 3);
  background = false;
  fail = true;
  await assert.rejects(scope.window.largeUiUpload("save_animation", {animation: {}}), /limit/);
  assert.ok(calls.some(call => call.method === "cancel_large_ui_upload"));
  assert.equal(calls.at(-1).event, "error");
  fail = false;
  calls.length = 0;
  await scope.window.largeUiUpload("save_animation", {animation: {name: "🙂 русское имя"}});
  const unicodeChunks = calls.filter(call => call.method === "append_large_ui_upload")
    .map(call => call.params.chunk).join("");
  assert.deepEqual(JSON.parse(unicodeChunks), {animation: {name: "🙂 русское имя"}});
  calls.length = 0;
  const existing = {operation: "export"};
  await scope.window.largeUiUpload("export_gif", params, existing);
  assert.equal(calls.filter(call => call.method === "diagnostic_start").length, 0);
  assert.equal(calls.filter(call => call.method === "diagnostic_finish").length, 1);
  assert.ok(fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8")
    .indexOf('src="./large-ui-upload.js"') <
    fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8")
      .indexOf('src="./animation-panels.js"'));
  console.log("PASS: large UI JSON is chunked and failed uploads are cancelled");
}
run().catch(error => { console.error(error); process.exitCode = 1; });