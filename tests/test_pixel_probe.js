// Run: node tests/test_pixel_probe.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ui/pixel-probe.js"), "utf8");
const html = fs.readFileSync(path.join(__dirname, "../ui/index.html"), "utf8");
assert.match(html, /id="pixel-probe-run"/);
assert.doesNotMatch(html, /id="pixel-read-repeat"/);
assert.ok(html.indexOf('src="./diagnostics.js"') < html.indexOf('src="./pixel-probe.js"'));

async function run() {
  const button = {addEventListener(type, callback) { assert.equal(type, "click"); this.click = callback; }};
  const status = {};
  const uploads = [], reports = [], finishes = [];
  let changeAfterUpload = false;
  const context = {
    document: {getElementById: id => ({"pixel-probe-run": button,
      "pixel-probe-status": status})[id]},
    get selectedLayer() { throw new Error("The probe must not access live layers"); },
    ready: false, projectId: "art", projectRevision: 1,
    canvas: {width: 4096, getContext() { throw new Error("The probe must not read the live canvas"); }},
    drawing: false, setTimeout, clearTimeout, performance,
    btoa, crypto: {getRandomValues: bytes => bytes.fill(17)},
    window: {apaDiagnostics: {
      begin(operation, size, variant) {return {operation, size, variant};},
      report(token, timings) {reports.push({token, timings});},
      finish(token, outcome) {finishes.push(outcome);}
    }},
    astra: {async callBackend(method, {size, chunk}) {
      assert.equal(method, "probe_pixel_bridge");
      const decoded = Buffer.from(chunk, "base64");
      assert.equal(decoded.length, size * size * 4);
      assert.ok(decoded.every(byte => byte === 17), "do not send project pixels");
      uploads.push(size);
      if (changeAfterUpload) context.projectRevision++;
      return {bytes: decoded.length, decodeMs: 1};
    }}
  };
  vm.runInNewContext(source, context);
  await button.click();
  assert.equal(uploads.length, 0);
  context.ready = true;
  const pending = button.click();
  await button.click(); // No second run while the first one is active.
  await pending;
  assert.deepEqual(uploads, [128, 256, 384]);
  assert.deepEqual(finishes, ["finish", "finish", "finish"]);
  for (const {token, timings} of reports) {
    assert.equal(token.operation, "pixel_probe");
    assert.equal(timings.read, undefined);
    assert.ok([timings.pack, timings.bridge_roundtrip].every(Number.isFinite));
    assert.equal(timings.decode, 1);
  }
  assert.match(status.textContent, /384×384/);
  changeAfterUpload = true;
  await button.click();
  assert.deepEqual(uploads, [128, 256, 384, 128]);
  assert.match(status.textContent, /Тест остановлен/);
  assert.equal(button.disabled, false);
  console.log("PASS: bridge probe sends synthetic bytes without accessing the live canvas");
}
run().catch(error => {console.error(error); process.exitCode = 1;});