"use strict";
// Transport only. No frame is evicted until every animation consumer can
// restore it; temporary cache entries are not a substitute for Save Animation.
function createPngCacheClient(kind) {
  if (kind !== "frame" && kind !== "history") throw new Error("Недопустимый тип кеша.");
  const method = (operation) => `${operation}_${kind}_cache`;
  const prefix = "data:image/png;base64,";
  // Only the history cache keeps a bounded compressed copy for repeated Undo.
  // No decoded 3x3 canvases are retained here (one 4K canvas is ~576 MiB).
  const recent = new Map();
  const maxRecentChars = 16 * 1024 * 1024;
  const maxEntryChars = 8 * 1024 * 1024;
  let recentChars = 0;

  function remember(token, dataUrl) {
    if (kind !== "history" || dataUrl.length > maxEntryChars) return;
    if (recent.has(token)) recentChars -= recent.get(token).length;
    recent.delete(token);
    while (recentChars + dataUrl.length > maxRecentChars) {
      const oldest = recent.keys().next().value;
      recentChars -= recent.get(oldest).length;
      recent.delete(oldest);
    }
    recent.set(token, dataUrl);
    recentChars += dataUrl.length;
  }

  async function store(dataUrl) {
    if (typeof dataUrl !== "string" || !dataUrl.startsWith(prefix)) {
      throw new Error("Ожидался PNG кадра.");
    }
    const started = await astra.callBackend(method("begin"), {});
    const token = started.token;
    try {
      const payload = dataUrl.slice(prefix.length);
      const size = Math.min(1000000, Number(started.chunkChars));
      if (!Number.isInteger(size) || size < 4 || !payload) {
        throw new Error("Недопустимый размер части кадра.");
      }
      for (let offset = 0; offset < payload.length; offset += size) {
        await astra.callBackend(method("append"), {
          token, chunk: payload.slice(offset, offset + size)
        });
      }
      await astra.callBackend(method("finish"), {token});
      return token;
    } catch (error) {
      try { await astra.callBackend(method("delete"), {token}); } catch (_) {
        // Preserve the upload error. Unfinished entries die with the process.
      }
      throw error;
    }
  }

  function canvasBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Не удалось закодировать кадр PNG."));
      }, "image/png");
    });
  }

  function encodeBytes(bytes) {
    let text = "";
    // Avoid passing hundreds of thousands of arguments to fromCharCode.
    for (let i = 0; i < bytes.length; i += 8192) {
      text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return btoa(text);
  }

  async function storeCanvas(canvas, timings = null) {
    const snapshotStarted = timings ? performance.now() : 0;
    const snapshot = canvasBlob(canvas);
    const dispatched = timings ? performance.now() : 0;
    if (timings) timings.snapshot_sync = dispatched - snapshotStarted;
    let blob;
    try {
      blob = await snapshot;
    } finally {
      if (timings) timings.png_wait = performance.now() - dispatched;
    }
    if (!blob.size) throw new Error("Пустой PNG кадра.");
    const uploadStarted = timings ? performance.now() : 0;
    let token;
    try {
      const started = await astra.callBackend(method("begin"), {});
      token = started.token;
      // A multiple of three lets each independently encoded chunk be joined
      // into a valid base64 stream on the backend. Max 1m characters/call.
      const limit = Math.min(1000000, Number(started.chunkChars));
      const bytesPerChunk = Math.floor(limit / 4) * 3;
      if (!Number.isSafeInteger(bytesPerChunk) || bytesPerChunk < 3) {
        throw new Error("Недопустимый размер части кадра.");
      }
      for (let offset = 0; offset < blob.size; offset += bytesPerChunk) {
        const bytes = new Uint8Array(await blob.slice(
          offset, offset + bytesPerChunk
        ).arrayBuffer());
        await astra.callBackend(method("append"), {
          token, chunk: encodeBytes(bytes)
        });
      }
      await astra.callBackend(method("finish"), {token});
      return token;
    } catch (error) {
      try { if (token) await astra.callBackend(method("delete"), {token}); } catch (_) {
        // Keep the original upload error; the source canvas is untouched.
      }
      throw error;
    } finally {
      if (timings) timings.upload_wait = performance.now() - uploadStarted;
    }
  }

  async function load(token) {
    if (kind === "history" && recent.has(token)) {
      const dataUrl = recent.get(token);
      recent.delete(token);
      recent.set(token, dataUrl);
      return dataUrl;
    }
    let offset = 0;
    let total = null;
    const chunks = [];
    do {
      const part = await astra.callBackend(method("read"), {token, offset});
      if (!Number.isSafeInteger(part.totalBytes) || part.totalBytes < 1 ||
          (total !== null && total !== part.totalBytes) ||
          !Number.isSafeInteger(part.nextOffset) ||
          part.nextOffset <= offset || part.nextOffset > part.totalBytes ||
          typeof part.chunk !== "string" || !part.chunk) {
        throw new Error("Повреждён временный кадр.");
      }
      total = part.totalBytes;
      offset = part.nextOffset;
      chunks.push(part.chunk);
    } while (offset < total);
    const dataUrl = prefix + chunks.join("");
    remember(token, dataUrl);
    return dataUrl;
  }

  async function remove(token) {
    await astra.callBackend(method("delete"), {token});
    if (recent.has(token)) {
      recentChars -= recent.get(token).length;
      recent.delete(token);
    }
  }

  async function restoreCanvas(token, size, timings = null, onImage = null) {
    if (!Number.isInteger(size) || size < 1 || size > 4096 * 3) {
      throw new Error("Недопустимый размер холста кадра.");
    }
    const readStage = kind === "history" && recent.has(token) ? "cache_hit" : "read";
    let started = timings ? performance.now() : 0;
    let dataUrl;
    try {
      dataUrl = await load(token);
    } finally {
      if (timings) timings[readStage] = performance.now() - started;
    }
    if (timings) started = performance.now();
    const image = await new Promise((resolve, reject) => {
      const source = new Image();
      source.onload = () => resolve(source);
      source.onerror = () => reject(new Error("Повреждён PNG кеша."));
      source.src = dataUrl;
    });
    if (image.width !== size || image.height !== size) {
      throw new Error("Размер кешированного слоя не совпадает с кадром.");
    }
    if (timings) {
      timings.decode = performance.now() - started;
      started = performance.now();
    }
    const restored = document.createElement("canvas");
    restored.width = size;
    restored.height = size;
    restored.getContext("2d").drawImage(image, 0, 0);
    if (timings) timings.restore = performance.now() - started;
    onImage?.(image);
    return restored;
  }

  return {store, storeCanvas, load, restoreCanvas, remove};
}
window.frameCacheClient = createPngCacheClient("frame");
window.historyFrameCacheClient = createPngCacheClient("history");