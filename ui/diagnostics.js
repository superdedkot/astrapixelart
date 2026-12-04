"use strict";
(() => {
  const key = "astrapixelart.diagnostics.pending.v1";
  const allowed = new Set(["rotate", "move", "fill", "save", "export", "paint",
    "select", "deform", "history", "animation", "import", "frame", "tab", "open", "pixel_probe"]);
  const openStages = ["project_list", "project_load", "activate", "gallery", "migration",
    "editor_controls", "png_cache_seed"];
  const interactionStages = ["input_delay", "handler", "history_setup", "first_redraw", "outside_down_delay"];
  const stages = new Set(["prepare", "copy", "read", "history", "compute", "write",
    "display", "step", "event", "redraw", "frame", "cache_hit", "decode", "restore",
    "layer_list", "canvas_clear", "restored_draw", "snapshot_sync", "png_wait", "json_sync",
    "upload_wait", "verify", "pack", "bridge_roundtrip", "delta_upload", "delta_fallback",
    "undo_raf_first", "undo_raf_next", "raf_first", "raf_next",
    "complete", "interrupted", "pending", ...interactionStages, ...openStages]);
  const layerStages = Array.from({length: 20}, (_, index) => `layer_draw_${index + 1}`);
  const readStages = Array.from({length: 5}, (_, index) => `read_${index + 1}`);
  for (const stage of [...layerStages, ...readStages]) stages.add(stage);
  const sizes = new Set([8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096]);
  const variants = new Set(["none", "pen", "eraser", "layer", "selection", "art",
    "frames", "png", "sprite_png", "gif", "apng", "mp4", "webm", "undo_delete", "redo_delete", "cache_delete",
    "tile_128", "tile_256", "tile_384", "repeat_256"]);
  const active = new Set();
  let sequence = 0;
  const history = [];
  const output = document.getElementById("diagnostics-report");
  const backend = typeof astra !== "undefined" && typeof astra.callBackend === "function"
    ? astra.callBackend.bind(astra) : null;
  function send(operation, event, stage, elapsedMs, canvasSize, runId = 0, variant = "none", details = null) {
    if (!allowed.has(operation) || !stages.has(stage) ||
        !Number.isFinite(elapsedMs) || !sizes.has(canvasSize) || !variants.has(variant)) return;
    const entry = {operation, event, stage,
      elapsedMs: Math.max(0, Math.min(3600000, elapsedMs)), canvasSize, runId, variant};
    let suffix = "";
    if (details) {
      Object.assign(entry, details);
      suffix = operation === "fill"
        ? ` | область: ${details.dirtyWidth}×${details.dirtyHeight}, пикселей: ${details.changedPixels}, новый холст: ${details.canvasReplaced ? "да" : "нет"}`
        : ` | из кеша: ${details.cachedLayers}, новых PNG: ${details.encodedLayers}`;
    }
    history.push(`${new Date().toISOString()} #${runId} ${operation}/${variant} ${event} ${stage} ${Math.round(entry.elapsedMs)} мс ${canvasSize}px${suffix}`);
    if (history.length > 30) history.shift();
    if (output) output.textContent = history.join("\n");
    if (backend) Promise.resolve().then(() => backend("record_diagnostic", entry)).catch(() => {});
  }
  let recovered = [];
  try {
    const pending = JSON.parse(localStorage.getItem(key));
    recovered = (Array.isArray(pending) ? pending : pending ? [pending] : [])
      .filter(item => item && allowed.has(item.operation) && stages.has(item.stage) &&
        sizes.has(item.canvasSize) && variants.has(item.variant || "none") &&
        Number.isFinite(item.started))
      .slice(0, allowed.size);
    localStorage.removeItem(key);
  } catch { /* Storage may be disabled or damaged. */ }
  function begin(operation, canvasSize, variant = "none") {
    if (!allowed.has(operation) || !sizes.has(canvasSize) || !variants.has(variant)) return null;
    const token = {operation, canvasSize, stage: "prepare", started: Date.now(),
      clock: performance.now(), runId: Date.now() * 1000 + (++sequence % 1000), variant};
    active.add(token);
    persist(token);
    send(operation, "start", "prepare", 0, canvasSize, token.runId, variant);
    return token;
  }
  function persist(token) {
    if (!active.has(token)) return;
    try { localStorage.setItem(key, JSON.stringify([...active].map(item => ({
      operation: item.operation, canvasSize: item.canvasSize,
      stage: item.stage, started: item.started, runId: item.runId, variant: item.variant})))); }
    catch { /* Logging must never interrupt drawing. */ }
  }
  function checkpoint(token, stage) {
    if (!token || !stages.has(stage) || token.stage === stage ||
        !active.has(token)) return;
    token.stage = stage;
    persist(token);
    send(token.operation, "stage", stage, performance.now() - token.clock,
      token.canvasSize, token.runId, token.variant);
  }
  function finish(token, event = "finish") {
    if (!token || !active.has(token)) return;
    const elapsed = performance.now() - token.clock;
    send(token.operation, event, event === "finish" ? "complete" : "interrupted",
      elapsed, token.canvasSize, token.runId, token.variant);
    active.delete(token);
    try {
      if (active.size) localStorage.setItem(key, JSON.stringify([...active].map(item => ({
        operation: item.operation, canvasSize: item.canvasSize,
        stage: item.stage, started: item.started, runId: item.runId, variant: item.variant}))));
      else localStorage.removeItem(key);
    } catch { /* Optional persistence. */ }
  }
  function report(token, timings) {
    if (!token || !timings) return;
    const {cachedLayers, encodedLayers} = timings;
    const counts = token.operation === "save" && token.variant === "art" &&
      Number.isInteger(cachedLayers) && Number.isInteger(encodedLayers) &&
      cachedLayers >= 0 && encodedLayers >= 0 && cachedLayers + encodedLayers <= 20
      ? {cachedLayers, encodedLayers} : null;
    const {changedPixels, dirtyWidth, dirtyHeight, canvasReplaced} = timings;
    const fill = token.operation === "fill" &&
      [dirtyWidth, dirtyHeight].every(size => Number.isInteger(size) && size > 0 && size <= token.canvasSize) &&
      Number.isInteger(changedPixels) && changedPixels > 0 && changedPixels <= dirtyWidth * dirtyHeight &&
      typeof canvasReplaced === "boolean" ? {changedPixels, dirtyWidth, dirtyHeight, canvasReplaced} : null;
    for (const stage of ["prepare", "copy", "read", "history", "compute", "step", "event",
      "write", "display", "redraw", "layer_list", "frame", "cache_hit", "decode", "restore",
      "canvas_clear", "restored_draw", "snapshot_sync", "png_wait", "json_sync", "upload_wait", "verify",
      "pack", "bridge_roundtrip", "delta_upload", "delta_fallback", ...openStages,
      ...interactionStages, ...layerStages, ...readStages]) {
      const elapsed = timings[stage];
      if (Number.isFinite(elapsed)) send(token.operation, "stage", stage, elapsed,
        token.canvasSize, token.runId, token.variant,
        stage === "snapshot_sync" ? counts : stage === "write" ? fill : null);
    }
  }
  function observeUndoFrames(token) {
    if (token?.operation !== "history" || token.variant !== "undo_delete") return;
    observeFrames(token, token.clock, () => true, "undo_");
  }
  function observeFrames(token, started, isCurrent = () => true, prefix = "") {
    if (!token || document.hidden || typeof requestAnimationFrame !== "function") return;
    requestAnimationFrame(() => {
      if (document.hidden || !isCurrent()) return;
      const first = performance.now() - started;
      // Report both after the second sample so logging the first can't affect it.
      requestAnimationFrame(() => {
        if (document.hidden || !isCurrent()) return;
        const next = performance.now() - started;
        send(token.operation, "stage", `${prefix}raf_first`, first, token.canvasSize,
          token.runId, token.variant);
        send(token.operation, "stage", `${prefix}raf_next`, next, token.canvasSize,
          token.runId, token.variant);
      });
    });
  }
  function inputDelay(event, started) {
    const timestamp = event?.timeStamp;
    if (Number.isFinite(timestamp) && timestamp > 0 && timestamp <= started) return started - timestamp;
  }
  const diagnostic = {begin, checkpoint, report, finish, observeUndoFrames, observeFrames, inputDelay,
    recent: () => [...history]};
  window.apaDiagnostics = diagnostic;
  for (const item of recovered) {
    send(item.operation, "recovered", item.stage,
      Math.max(0, Math.min(3600000, Date.now() - item.started)), item.canvasSize,
      Number.isSafeInteger(item.runId) ? item.runId : 0, item.variant || "none");
  }
})();