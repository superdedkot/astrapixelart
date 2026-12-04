"use strict";
window.largeUiUpload = async (operation, params, existingDiagnostic = null) => {
  const diagnostic = existingDiagnostic || window.apaDiagnostics?.begin(
    operation === "save_animation" ? "animation" : "export",
    typeof canvas !== "undefined" ? canvas.width : document.getElementById("canvas")?.width,
    ({save_animation: "frames", save_png: "sprite_png", export_gif: "gif",
      export_apng: "apng", export_mp4: "mp4", export_webm: "webm"})[operation] || "none");
  try {
    return await uploadWithDiagnostics(operation, params, diagnostic);
  } catch (error) {
    window.apaDiagnostics?.finish(diagnostic, "error");
    throw error;
  }
};
async function uploadWithDiagnostics(operation, params, diagnostic) {
  const started = await astra.callBackend("begin_large_ui_upload", {operation});
  const token = started.token;
  try {
    // ASCII-only JSON keeps a chunk boundary from splitting a UTF-16 pair
    // (names may contain emoji) while preserving the original JSON value.
    const text = JSON.stringify(params).replace(/[\u007f-\uffff]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
    window.apaDiagnostics?.checkpoint(diagnostic, "write");
    const size = Math.min(1000000, Number(started.chunkChars));
    if (!Number.isSafeInteger(size) || size < 1) throw new Error("Неверный размер части данных.");
    for (let offset = 0; offset < text.length; offset += size) {
      await astra.callBackend("append_large_ui_upload", {
        token, chunk: text.slice(offset, offset + size)
      });
    }
    let result = await astra.callBackend("finish_large_ui_upload", {token});
    const job = result.job;
    if (result.pending) window.apaDiagnostics?.checkpoint(diagnostic, "pending");
    while (result.pending) {
      if (typeof job !== "string" || !/^[0-9a-f]{32}$/.test(job)) {
        throw new Error("Не получен идентификатор задания экспорта.");
      }
      await new Promise(resolve => setTimeout(resolve, 500));
      result = await astra.callBackend("poll_large_ui_upload", {job});
    }
    window.apaDiagnostics?.finish(diagnostic);
    return result.result || result;
  } catch (error) {
    try { await astra.callBackend("cancel_large_ui_upload", {token}); } catch (_) {
      // finish may already have removed the upload; keep the original error.
    }
    throw error;
  }
};