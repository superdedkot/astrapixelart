"use strict";
// Prepare and restore a detached layer without changing the live history.
// The caller replaces a history action only after prepare() resolves; a failed
// upload or verification leaves the original canvas available for Undo.
window.historyCacheClient = (() => {
  async function prepare(layer, client = window.historyFrameCacheClient, timings = null, png = null) {
    if (!layer?.canvas || !client) throw new Error("Слой недоступен для кеширования.");
    const {canvas} = layer;
    const width = canvas.width, height = canvas.height;
    if (!Number.isInteger(width) || width < 1 || width !== height || width > 4096 * 3) {
      throw new Error("Недопустимый размер слоя истории.");
    }
    let token;
    if (png) {
      if (typeof png !== "string") png = await png;
      if (!png) {
        // The shared project snapshot failed; fall back to the live canvas.
        png = null;
      }
    }
    if (png) {
      if (timings) timings.cache_hit = 0;
      const started = timings ? performance.now() : 0;
      try {
        token = await client.store(png);
      } finally {
        if (timings) timings.upload_wait = performance.now() - started;
      }
    } else {
      token = await client.storeCanvas(canvas, timings);
    }
    try {
      // Validate the entire round trip while the source is still in memory.
      const started = timings ? performance.now() : 0;
      try {
        await client.restoreCanvas(token, width);
      } finally {
        if (timings) timings.verify = performance.now() - started;
      }
      return {name: layer.name, visible: layer.visible, opacity: layer.opacity,
        token, size: width};
    } catch (error) {
      try { await client.remove(token); } catch (_) {
        // Keep the original restore error; the caller still has its canvas.
      }
      throw error;
    }
  }

  async function restore(cached, client = window.historyFrameCacheClient, timings = null, onImage = null) {
    if (!cached?.token || !Number.isInteger(cached.size) || !client) {
      throw new Error("Кеш удалённого слоя недоступен.");
    }
    // Do not delete the token here: Undo/Redo may require the same layer again.
    const canvas = await client.restoreCanvas(cached.token, cached.size, timings, onImage);
    return {name: cached.name, visible: cached.visible,
      opacity: cached.opacity, canvas};
  }

  async function remove(cached, client = window.historyFrameCacheClient) {
    if (cached?.token) await client.remove(cached.token);
  }

  return {prepare, restore, remove};
})();