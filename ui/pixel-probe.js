"use strict";

(() => {
  const button = document.getElementById("pixel-probe-run");
  const status = document.getElementById("pixel-probe-status");
  const cases = [[128, "tile_128"], [256, "tile_256"], [384, "tile_384"]];

  function pack(bytes) {
    let text = "";
    for (let offset = 0; offset < bytes.length; offset += 8192) {
      text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
    }
    return btoa(text);
  }

  async function bridgeSample(size, chunk) {
    let timer;
    try {
      return await Promise.race([
        astra.callBackend("probe_pixel_bridge", {size, chunk}),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Истекло время ожидания Python.")), 10000);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function run() {
    const id = projectId, revision = projectRevision, size = canvas.width;
    if (button.disabled) return;
    if (!ready || !id || ![2048, 4096].includes(size)) {
      status.textContent = "Сначала открой проект 2K или 4K.";
      return;
    }
    const diagnostic = window.apaDiagnostics;
    const results = [];
    button.disabled = true;
    status.textContent = "Измеряю передачу тестовых данных…";
    try {
      const isCurrent = () => ready && projectId === id && projectRevision === revision && !drawing &&
        canvas.width === size;
      // No project pixels cross the bridge. Use nonuniform synthetic bytes
      // of the same size so JSON/base64 costs are still representative.
      const sample = new Uint8Array(384 * 384 * 4);
      for (let offset = 0; offset < sample.length; offset += 65536) {
        crypto.getRandomValues(sample.subarray(offset, offset + 65536));
      }
      for (const [edge, variant] of cases) {
        // Let the status render and allow input between samples.
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!isCurrent()) {
          status.textContent = "Тест остановлен: проект изменился или началось рисование.";
          return;
        }
        const token = diagnostic.begin("pixel_probe", size, variant);
        const timings = {};
        let outcome = "error";
        try {
          const bytes = edge * edge * 4;
          let started = performance.now();
          const chunk = pack(sample.subarray(0, bytes));
          timings.pack = performance.now() - started;
          started = performance.now();
          const response = await bridgeSample(edge, chunk);
          timings.bridge_roundtrip = performance.now() - started;
          if (response?.bytes !== bytes || !Number.isFinite(response.decodeMs) || response.decodeMs < 0) {
            throw new Error("Неверный ответ Python.");
          }
          timings.decode = response.decodeMs;
          results.push(`${edge}×${edge}: упаковка ${timings.pack.toFixed(1)} мс, ` +
            `мост туда-обратно ${timings.bridge_roundtrip.toFixed(1)} мс`);
          outcome = "finish";
        } finally {
          diagnostic.report(token, timings);
          diagnostic.finish(token, outcome);
        }
      }
      status.textContent = results.join("; ") + ".";
    } catch (_) {
      status.textContent = "Не удалось завершить тест. Подробности этапов — в журнале диагностики.";
    } finally {
      button.disabled = false;
    }
  }
  button.addEventListener("click", run);
})();