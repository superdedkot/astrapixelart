"use strict";

const $ = (id) => document.getElementById(id);

const canvas = $("canvas");
const ctx = canvas.getContext("2d");
ctx.imageSmoothingEnabled = false;
const overlay = $("selection-overlay");
const overlayCtx = overlay.getContext("2d");
const grid = $("pixel-grid");
const viewport = $("viewport");
const canvasWrap = $("canvas-wrap");
const status = $("status");

const sizeSelect = $("size");
const hueBar = $("hue");
const hueMarker = $("hue-marker");
const colorSquare = $("color-square");
const colorMarker = $("color-marker");
const colorPreview = $("color-preview");
const colorValue = $("color-value");
const usedColorsElement = $("used-colors");

const penButton = $("pen");
const eraserButton = $("eraser");
const fillButton = $("fill");
const selectButton = $("select-tool");
const eyedropperButton = $("eyedropper");
const moveButton = document.createElement("button");
moveButton.type = "button";
moveButton.textContent = "✥ Перенос слоя";
$("tools").appendChild(moveButton);
const selectionOptions = $("selection-options");
const selectionMode = $("selection-mode");
const clearSelectionButton = $("clear-selection");
const brushInput = $("brush-size");
const brushValue = $("brush-value");

const saveButton = $("save");
const undoButton = $("undo");
const redoButton = $("redo");

const layersElement = $("layers");
const addLayerButton = $("add-layer");
const deleteLayerButton = $("delete-layer");
const moveUpButton = $("move-up");
const moveDownButton = $("move-down");
const opacityInput = $("opacity");
const opacityValue = $("opacity-value");
const importButton = $("import");
const fileInput = $("file-input");

const galleryElement = $("gallery");
const projectNameElement = $("project-name");
const newProjectButton = $("new-project");
const saveProjectButton = $("save-project");

const zoomInput = $("zoom");
const zoomValue = $("zoom-value");

let hue = 0;
let saturation = 1;
let brightness = 1;
let selectedColor = "#ff0000";
let usedColors = [];
let tool = "pen";
let brushSize = 1;

let layers = [];
let selectedLayer = null;
let nextLayerNumber = 1;

let drawing = false;
let activePointer = null;
let outsidePaintPointer = null;
let outsidePaintPosition = null;
let outsidePaintDownDelay;
let lastCell = null;
let activePaintContext = null;
let startCell = null;
let freePath = [];
let selectionMask = null;
let selectionBounds = null;

const undoHistory = [];
const redoHistory = [];
const HISTORY_LIMIT = 64;
const HISTORY_TILE_SIZE = 128;
let strokeHistory = null;
let paintDiagnostic = null;
let moveDiagnostic = null;
let changingOpacity = false;
let opacityLayer = null;

let projectId = "";
let projectName = "Проект 1";
let ready = false;
let saveTimer = null;
let lastArtPointerActivity = -Infinity;
let saveQueue = Promise.resolve();
let projectRevision = 0;
let savedProjectId = null;
let savedRevision = -1;
let pendingProjectId = null;
let pendingRevision = -1;

let zoom = 1;
let panX = 0;
let panY = 0;
let movePointer = null;
let moveCell = null;
let moveStarted = false;
let layerMove = null;
let panning = false;
let panPointer = null;
let panStartX = 0;
let panStartY = 0;

function newId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function copyCanvas(source) {
  const copy = document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext("2d").drawImage(source, 0, 0);
  return copy;
}

function makeLayer(name) {
  const image = document.createElement("canvas");
  image.width = canvas.width * 3; image.height = canvas.height * 3;

  return {
    name: name || `Слой ${nextLayerNumber++}`,
    canvas: image,
    visible: true,
    opacity: 100
  };
}

function selectedIndex() {
  return layers.indexOf(selectedLayer);
}

function redraw(region = null, timings = null, restoredLayer = null, restoredImage = null) {
  const left = region ? Math.max(0, Math.floor(region.x)) : 0;
  const top = region ? Math.max(0, Math.floor(region.y)) : 0;
  const right = region ? Math.min(canvas.width, Math.ceil(region.x + region.width)) : canvas.width;
  const bottom = region ? Math.min(canvas.height, Math.ceil(region.y + region.height)) : canvas.height;
  if (right <= left || bottom <= top) return;
  const width = right - left;
  const height = bottom - top;
  ctx.imageSmoothingEnabled = false;
  const clearStarted = timings ? performance.now() : 0;
  ctx.clearRect(left, top, width, height);
  if (timings) timings.canvas_clear = performance.now() - clearStarted;

  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (!layer.visible) continue;
    ctx.globalAlpha = layer.opacity / 100;
    const drawStarted = timings ? performance.now() : 0;
    const source = layer === restoredLayer && restoredImage ? restoredImage : layer.canvas;
    try {
      ctx.drawImage(source, canvas.width + left, canvas.height + top,
        width, height, left, top, width, height);
    } catch (error) {
      if (source === layer.canvas) throw error;
      ctx.drawImage(layer.canvas, canvas.width + left, canvas.height + top,
        width, height, left, top, width, height);
    }
    if (timings) {
      const elapsed = performance.now() - drawStarted;
      timings[`layer_draw_${i + 1}`] = elapsed;
      if (layer === restoredLayer) timings.restored_draw = elapsed;
    }
  }

  ctx.globalAlpha = 1;
}

function renderLayers() {
  layersElement.replaceChildren();

  for (const layer of layers) {
    const row = document.createElement("div");
    row.className = "layer-row";
    row.classList.toggle("active", layer === selectedLayer);

    const visibility = document.createElement("button");
    visibility.type = "button";
    visibility.textContent = layer.visible ? "Скрыть" : "Показать";
    visibility.addEventListener("click", () => {
      stopDrawing();
      rememberLayerVisibility(layer);
      layer.visible = !layer.visible;
      redraw();
      renderLayers();
      scheduleSave();
    });

    const name = document.createElement("button");
    name.type = "button";
    name.className = "layer-name";
    name.textContent = layer.name;
    name.title = layer.name;
    name.addEventListener("click", () => {
      stopDrawing();
      changingOpacity = false;
      opacityLayer = null;
      selectedLayer = layer;
      renderLayers();
      scheduleSave();
      status.textContent = `Выбран ${layer.name}.`;
    });

    row.append(visibility, name);
    layersElement.appendChild(row);
  }

  const index = selectedIndex();
  opacityInput.value = String(selectedLayer.opacity);
  opacityValue.textContent = `${selectedLayer.opacity}%`;
  deleteLayerButton.disabled = layers.length <= 1;
  moveUpButton.disabled = index <= 0;
  moveDownButton.disabled = index >= layers.length - 1;
}

function takeSnapshot() {
  return {
    size: canvas.width,
    selectedIndex: selectedIndex(),
    nextLayerNumber,
    usedColors: [...usedColors],
    selectionMask: selectionMask ? new Uint8Array(selectionMask) : null,
    selectionBounds: selectionBounds ? {...selectionBounds} : null,
    layers: layers.map((layer) => ({
      name: layer.name,
      canvas: copyCanvas(layer.canvas),
      visible: layer.visible,
      opacity: layer.opacity
    }))
  };
}

function updateHistoryButtons() {
  undoButton.disabled = !undoHistory.length;
  redoButton.disabled = !redoHistory.length;
  updateHistoryCacheStatus();
}

function rememberAction() {
  undoHistory.push(takeSnapshot());
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

// Cleanup only discarded actions, never an action transferred between Undo/Redo.
// Keep failed deletions for a later retry rather than interrupting editing.
const pendingHistoryTokens = new Set();
let historyCleanupRunning = false;
let restoringHistory = false;
const HISTORY_DISK_THRESHOLD_BYTES = 64 * 1024 * 1024;

function updateHistoryCacheStatus() {
  const indicator = globalThis.document?.getElementById?.("history-cache-status");
  if (!indicator) return;
  const actions = [...undoHistory, ...redoHistory];
  const pending = actions.filter(action => action.cachePending).length;
  const cached = actions.filter(action => action.cachedLayer?.token).length;
  const failed = actions.filter(action => action.cacheFailed).length;
  let message = "", state = "ready";
  if (restoringHistory) {
    message = "Временная история: восстанавливаю слой с диска…";
    state = "working";
  } else if (pending) {
    message = `Временная история: записываю ${pending} ${pending === 1 ? "слой" : "слоёв"}…`;
    state = "working";
  } else if (failed) {
    message = `Временная история: ошибка записи (${failed}); слои пока в памяти.`;
    state = "error";
  } else if (cached) {
    message = `Временная история: запись завершена, ${cached} ${cached === 1 ? "слой" : "слоёв"} на диске.`;
  }
  indicator.hidden = !message;
  indicator.dataset.state = state;
  indicator.textContent = message;
}

async function cacheDeletedLayer(action, png = null) {
  const original = action.layer;
  const diagnostics = globalThis.apaDiagnostics;
  let diagnostic, timings;
  let outcome = "error";
  try {
    if (!globalThis.historyCacheClient || !original?.canvas ||
        original.canvas.width * original.canvas.height * 4 <
          HISTORY_DISK_THRESHOLD_BYTES) return;
    diagnostic = diagnostics?.begin("history", action.size, "cache_delete");
    timings = diagnostic ? {} : null;
    if (png && typeof png !== "string") {
      const started = timings ? performance.now() : 0;
      png = await png;
      if (timings) timings.png_wait = performance.now() - started;
      // Undo or a project change may have removed the action while we waited.
      if (!undoHistory.includes(action) || action.layer !== original) {
        outcome = "finish";
        return;
      }
    }
    const cached = await globalThis.historyCacheClient.prepare(original, undefined, timings, png);
    if (undoHistory.includes(action) && action.layer === original) {
      action.cachedLayer = cached;
      action.layer = null;
    } else {
      discardHistoryActions([{cachedLayer: cached}]);
    }
    outcome = "finish";
  } catch (_) {
    // The original canvas remains in RAM and Undo is still available.
    action.cacheFailed = true;
    status.textContent = "Не удалось сохранить историю на диск: глубина отмены может быть ограничена.";
  } finally {
    action.cachePending = false;
    updateHistoryCacheStatus();
    // Do not evict actions while any large layer is still being written.
    // A failed upload falls back to the normal memory budget.
    if (![...undoHistory, ...redoHistory].some(item => item.cachePending)) {
      const before = undoHistory.length;
      trimHistory(undoHistory);
      if (undoHistory.length < before) {
        status.textContent = "Недостаточно памяти для всей истории: старые отмены удалены.";
      }
      updateHistoryButtons();
    }
    diagnostics?.report(diagnostic, timings);
    diagnostics?.finish(diagnostic, outcome);
  }
}

function historyTokens(action) {
  return action?.cachedLayer?.token ? [action.cachedLayer.token] : [];
}

function discardHistoryActions(actions) {
  for (const action of actions) for (const token of historyTokens(action)) {
    pendingHistoryTokens.add(token);
  }
  cleanupHistoryTokens();
}

function cleanupHistoryTokens() {
  if (historyCleanupRunning || !pendingHistoryTokens.size ||
      !globalThis.historyCacheClient) return;
  historyCleanupRunning = true;
  Promise.resolve().then(async () => {
    for (const token of [...pendingHistoryTokens]) {
      if ([...undoHistory, ...redoHistory].some(action => historyTokens(action).includes(token))) {
        pendingHistoryTokens.delete(token);
        continue;
      }
      try {
        await globalThis.historyCacheClient.remove({token});
        pendingHistoryTokens.delete(token);
      } catch (_) {
        // Retry on the next history change; the backend also cleans up at exit.
      }
    }
  }).finally(() => { historyCleanupRunning = false; });
}

function clearRedoHistory() {
  const discarded = redoHistory.splice(0);
  discardHistoryActions(discarded);
}

function clearAllHistory() {
  const discarded = undoHistory.splice(0).concat(redoHistory.splice(0));
  discardHistoryActions(discarded);
  updateHistoryButtons();
}

function beginStrokeHistory() {
  strokeHistory = {
    kind: "stroke", size: canvas.width, layerIndex: selectedIndex(),
    usedColors: [...usedColors], tiles: [], seen: new Set()
  };
}

function rememberLayerVisibility(layer) {
  undoHistory.push({kind: "visibility", size: canvas.width,
    layerIndex: layers.indexOf(layer), visible: layer.visible});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberLayerOpacity(layer) {
  undoHistory.push({kind: "opacity", size: canvas.width,
    layerIndex: layers.indexOf(layer), opacity: layer.opacity});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberLayerMirror(layer) {
  undoHistory.push({kind: "layer-mirror", size: canvas.width,
    layerIndex: layers.indexOf(layer)});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberProjectMirror() {
  undoHistory.push({kind: "project-mirror", size: canvas.width,
    layerCount: layers.length,
    selectionMask: selectionMask ? new Uint8Array(selectionMask) : null,
    selectionBounds: selectionBounds ? {...selectionBounds} : null});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberLayerOrder(index) {
  undoHistory.push({kind: "layer-order", size: canvas.width,
    index});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberLayerAddition(index, previousNextLayerNumber) {
  undoHistory.push({kind: "layer-add", size: canvas.width, index,
    previousSelectedIndex: selectedIndex(), previousNextLayerNumber,
    addedNextLayerNumber: nextLayerNumber});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberLayerCopy(index, copy) {
  undoHistory.push({kind: "layer-copy", size: canvas.width, index,
    name: copy.name, visible: copy.visible, opacity: copy.opacity});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberSelectionCopy(index, copy, bounds, mask) {
  undoHistory.push({kind: "selection-copy", size: canvas.width, index,
    name: copy.name, visible: copy.visible, opacity: copy.opacity,
    bounds: {...bounds}, mask});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberLayerImport(layer, image, x, y, width, height) {
  undoHistory.push({kind: "layer-import", size: canvas.width, index: 0,
    previousSelectedIndex: selectedIndex(), name: layer.name,
    visible: layer.visible, opacity: layer.opacity, image,
    x, y, width, height});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function rememberLayerDeletion(index) {
  const action = {kind: "layer-delete", size: canvas.width, index,
    layer: layers[index]};
  action.cachePending = !!globalThis.historyCacheClient &&
    action.layer.canvas.width * action.layer.canvas.height * 4 >=
      HISTORY_DISK_THRESHOLD_BYTES;
  undoHistory.push(action);
  clearRedoHistory();
  if (!action.cachePending) trimHistory(undoHistory);
  updateHistoryButtons();
  return action;
}

function rememberCanvasResize(newSize) {
  undoHistory.push({kind: "canvas-resize", size: canvas.width, newSize,
    layerCanvases: layers.map(layer => layer.canvas),
    layerCount: layers.length,
    selectionMask: selectionMask ? new Uint8Array(selectionMask) : null,
    selectionBounds: selectionBounds ? {...selectionBounds} : null});
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

// RGBA backing stores are the dominant history cost. This is an estimate:
// browsers may also retain GPU copies and canvas metadata. Keep the newest
// action even when it alone exceeds the budget so it remains undoable.
const HISTORY_MEMORY_LIMIT_BYTES = 512 * 1024 * 1024;
// A 4K backing canvas retains ~576 MiB. Keep two deleted layers or two resize
// steps undoable, with room for nearby small actions. This is a temporary
// memory-heavy compromise until history can store sparse/compressed pixels.
const HISTORY_LARGE_MOVE_RESERVE_BYTES = 128 * 1024 * 1024;

function trimHistory(preferred = undoHistory) {
  if ([...undoHistory, ...redoHistory].some(action => action.cachePending)) return;
  const discarded = [];
  while (undoHistory.length > HISTORY_LIMIT) discarded.push(undoHistory.shift());
  while (redoHistory.length > HISTORY_LIMIT) discarded.push(redoHistory.shift());
  function bytes() {
    const canvases = new Set();
    let total = 0;
    let largestMove = 0;
    const deletedCanvases = new Set();
    const deletedSizes = [];
    const resizeSizes = [];
    for (const action of [...undoHistory, ...redoHistory]) {
      if (action.selectionMask) total += action.selectionMask.byteLength;
      if (action.kind === "selection-copy") total += action.mask.byteLength;
      if (action.kind === "layer-move" && action.canvas) {
        const image = action.canvas;
        largestMove = Math.max(largestMove,
          image.width * image.height * 4);
      }
      if (action.kind === "layer-delete" && action.layer?.canvas &&
          !deletedCanvases.has(action.layer.canvas)) {
        const image = action.layer.canvas;
        deletedCanvases.add(image);
        deletedSizes.push(image.width * image.height * 4);
      }
      if (action.kind === "canvas-resize") {
        resizeSizes.push(action.layerCanvases.reduce((sum, image) =>
          sum + image.width * image.height * 4, 0));
      }
      const items = action.kind === "stroke" ? action.tiles.map(tile => tile.canvas) :
        action.kind === "layer-move" ? [action.canvas] :
        action.kind === "layer-translation" ? [action.base] :
        action.kind === "layer-delete" ? [action.layer?.canvas] :
        action.kind === "layer-import" ? [action.image] :
        action.kind === "canvas-resize" ? action.layerCanvases :
        action.layers?.map(layer => layer.canvas) || [];
      for (const image of items) {
        if (!image || canvases.has(image)) continue;
        canvases.add(image);
        const size = (image.naturalWidth || image.width) *
          (image.naturalHeight || image.height) * 4;
        total += size;
      }
      if (action.kind === "layer-import" && action.image?.src) {
        total += action.image.src.length * 2;
      }
    }
    deletedSizes.sort((a, b) => b - a);
    resizeSizes.sort((a, b) => b - a);
    return {total, limit: Math.max(HISTORY_MEMORY_LIMIT_BYTES,
      largestMove + HISTORY_LARGE_MOVE_RESERVE_BYTES,
      deletedSizes.slice(0, 2).reduce((sum, size) => sum + size, 0) +
        HISTORY_LARGE_MOVE_RESERVE_BYTES,
      resizeSizes.slice(0, 2).reduce((sum, size) => sum + size, 0) +
        HISTORY_LARGE_MOVE_RESERVE_BYTES)};
  }
  while (true) {
    const {total, limit} = bytes();
    if (total <= limit) break;
    const other = preferred === undoHistory ? redoHistory : undoHistory;
    if (other.length > 1) discarded.push(other.shift());
    else if (preferred.length > 1) discarded.push(preferred.shift());
    else if (other.length && preferred.length) discarded.push(other.shift());
    else break;
  }
  discardHistoryActions(discarded);
}

function rememberStrokeTile(x, y) {
  if (!strokeHistory) return;
  const image = selectedLayer.canvas;
  const tileX = Math.floor((x + canvas.width) / HISTORY_TILE_SIZE) * HISTORY_TILE_SIZE;
  const tileY = Math.floor((y + canvas.height) / HISTORY_TILE_SIZE) * HISTORY_TILE_SIZE;
  const key = `${tileX},${tileY}`;
  if (strokeHistory.seen.has(key)) return;
  const tileStarted = paintDiagnostic ? performance.now() : 0;
  strokeHistory.seen.add(key);
  const width = Math.min(HISTORY_TILE_SIZE, image.width - tileX);
  const height = Math.min(HISTORY_TILE_SIZE, image.height - tileY);
  const saved = document.createElement("canvas");
  saved.width = width;
  saved.height = height;
  saved.getContext("2d").drawImage(image, tileX, tileY, width, height,
    0, 0, width, height);
  strokeHistory.tiles.push({x: tileX, y: tileY, canvas: saved});
  if (paintDiagnostic) {
    paintDiagnostic.tileMs += performance.now() - tileStarted;
  }
}

function finishStrokeHistory() {
  if (!strokeHistory) return;
  const action = strokeHistory;
  strokeHistory = null;
  if (!action.tiles.length) return;
  delete action.seen;
  undoHistory.push(action);
  clearRedoHistory();
  trimHistory(undoHistory);
  updateHistoryButtons();
}

function swapStrokeHistory(action, diagnostic = null) {
  const layer = layers[action.layerIndex];
  if (!layer || action.size !== canvas.width) return null;
  const image = layer.canvas;
  const context = image.getContext("2d");
  const inverse = {
    kind: "stroke", size: action.size, layerIndex: action.layerIndex,
    usedColors: [...usedColors], tiles: []
  };
  if ("selectionMask" in action) {
    inverse.selectionMask = selectionMask ? new Uint8Array(selectionMask) : null;
    inverse.selectionBounds = selectionBounds ? {...selectionBounds} : null;
  }
  globalThis.apaDiagnostics?.checkpoint(diagnostic, "copy");
  let left = canvas.width;
  let top = canvas.height;
  let right = 0;
  let bottom = 0;
  for (const tile of action.tiles) {
    const saved = document.createElement("canvas");
    saved.width = tile.canvas.width;
    saved.height = tile.canvas.height;
    saved.getContext("2d").drawImage(image, tile.x, tile.y,
      saved.width, saved.height, 0, 0, saved.width, saved.height);
    inverse.tiles.push({x: tile.x, y: tile.y, canvas: saved});
    context.clearRect(tile.x, tile.y, saved.width, saved.height);
    context.drawImage(tile.canvas, tile.x, tile.y);
    left = Math.min(left, Math.max(0, tile.x - canvas.width));
    top = Math.min(top, Math.max(0, tile.y - canvas.height));
    right = Math.max(right, Math.min(canvas.width, tile.x + saved.width - canvas.width));
    bottom = Math.max(bottom, Math.min(canvas.height, tile.y + saved.height - canvas.height));
  }
  globalThis.apaDiagnostics?.checkpoint(diagnostic, "history");
  usedColors = [...action.usedColors];
  if ("selectionMask" in action) {
    selectionMask = action.selectionMask ? new Uint8Array(action.selectionMask) : null;
    selectionBounds = action.selectionBounds ? {...action.selectionBounds} : null;
    selectionMove = null;
    drawSelectionOutline();
  }
  globalThis.apaDiagnostics?.checkpoint(diagnostic, "display");
  if (right > left && bottom > top) {
    redraw({x: left, y: top, width: right - left, height: bottom - top});
  }
  renderUsedColors();
  globalThis.apaDiagnostics?.checkpoint(diagnostic, "write");
  scheduleSave();
  return inverse;
}

function swapUniformFill(action, undo) {
  const layer = layers[action.layerIndex];
  if (!layer || action.size !== canvas.width || action.height !== canvas.height) return null;
  const context = layer.canvas.getContext("2d");
  const {size: width, height} = action;
  const color = undo ? action.previousColor : action.color;
  if (color === null) {
    context.clearRect(width, height, width, height);
  } else {
    context.fillStyle = color;
    context.fillRect(width, height, width, height);
  }
  const inverse = {...action, usedColors: [...usedColors]};
  usedColors = [...action.usedColors];
  redraw();
  renderUsedColors();
  scheduleSave();
  return inverse;
}

function swapLayerVisibility(action) {
  const layer = layers[action.layerIndex];
  if (!layer || action.size !== canvas.width) return null;
  const inverse = {kind: "visibility", size: action.size,
    layerIndex: action.layerIndex, visible: layer.visible};
  layer.visible = action.visible;
  redraw();
  renderLayers();
  scheduleSave();
  return inverse;
}

function swapLayerOpacity(action) {
  const layer = layers[action.layerIndex];
  if (!layer || action.size !== canvas.width) return null;
  const inverse = {kind: "opacity", size: action.size,
    layerIndex: action.layerIndex, opacity: layer.opacity};
  layer.opacity = action.opacity;
  if (layer === selectedLayer) {
    opacityInput.value = String(layer.opacity);
    opacityValue.textContent = `${layer.opacity}%`;
  }
  redraw();
  scheduleSave();
  return inverse;
}

function swapLayerMirror(action) {
  const layer = layers[action.layerIndex];
  if (!layer || action.size !== canvas.width) return null;
  mirrorStoredLayer(layer);
  selectionMove = null;
  redraw();
  scheduleSave();
  return action;
}

function swapProjectMirror(action) {
  if (action.size !== canvas.width || action.layerCount !== layers.length) return null;
  const inverse = {kind: "project-mirror", size: action.size,
    layerCount: action.layerCount,
    selectionMask: selectionMask ? new Uint8Array(selectionMask) : null,
    selectionBounds: selectionBounds ? {...selectionBounds} : null};
  for (const layer of layers) mirrorStoredLayer(layer);
  selectionMask = action.selectionMask ? new Uint8Array(action.selectionMask) : null;
  selectionBounds = action.selectionBounds ? {...action.selectionBounds} : null;
  selectionMove = null;
  drawSelectionOutline();
  redraw();
  scheduleSave();
  return inverse;
}

function swapLayerOrder(action) {
  const {index} = action;
  if (action.size !== canvas.width || index < 0 || index + 1 >= layers.length) return null;
  [layers[index], layers[index + 1]] = [layers[index + 1], layers[index]];
  redraw();
  renderLayers();
  scheduleSave();
  return action;
}

function swapLayerAddition(action, undo) {
  if (action.size !== canvas.width || action.index < 0 ||
      action.index > layers.length || (undo && action.index >= layers.length) ||
      (!undo && (!action.layer || layers.length >= 20))) return null;
  let inverse;
  if (undo) {
    const [removed] = layers.splice(action.index, 1);
    inverse = {...action, layer: {name: removed.name, visible: removed.visible,
      opacity: removed.opacity}};
    selectedLayer = layers[action.previousSelectedIndex] || layers[0];
    nextLayerNumber = action.previousNextLayerNumber;
  } else {
    const layer = makeLayer(action.layer.name);
    layer.visible = action.layer.visible;
    layer.opacity = action.layer.opacity;
    layers.splice(action.index, 0, layer);
    selectedLayer = layer;
    nextLayerNumber = action.addedNextLayerNumber;
    inverse = {...action, layer: null};
  }
  selectionMove = null;
  redraw();
  renderLayers();
  scheduleSave();
  return inverse;
}

function swapLayerCopy(action, undo) {
  if (action.size !== canvas.width || action.index < 0 ||
      (undo && (action.index + 1 >= layers.length || layers.length <= 1)) ||
      (!undo && (action.index >= layers.length || layers.length >= 20))) return null;
  if (undo) {
    layers.splice(action.index, 1);
    selectedLayer = layers[action.index];
  } else {
    const original = layers[action.index];
    const copy = {name: action.name, canvas: copyCanvas(original.canvas),
      visible: action.visible, opacity: action.opacity};
    layers.splice(action.index, 0, copy);
    selectedLayer = copy;
  }
  selectionMove = null;
  redraw();
  renderLayers();
  scheduleSave();
  return action;
}

function copySelectedLayer(source, bounds, mask, name, visible, opacity) {
  const copy = makeLayer(name);
  const {left, top, width, height} = bounds;
  const x = left + canvas.width, y = top + canvas.height;
  const context = copy.canvas.getContext("2d");
  context.drawImage(source.canvas, x, y, width, height, x, y, width, height);
  const pixels = context.getImageData(x, y, width, height);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) pixels.data.fill(0, i * 4, i * 4 + 4);
  }
  context.putImageData(pixels, x, y);
  copy.visible = visible;
  copy.opacity = opacity;
  return copy;
}

function swapSelectionCopy(action, undo) {
  if (action.size !== canvas.width || action.index < 0 ||
      (undo && (action.index + 1 >= layers.length || layers.length <= 1)) ||
      (!undo && (action.index >= layers.length || layers.length >= 20))) return null;
  if (undo) {
    layers.splice(action.index, 1);
    selectedLayer = layers[action.index];
  } else {
    const copy = copySelectedLayer(layers[action.index], action.bounds,
      action.mask, action.name, action.visible, action.opacity);
    layers.splice(action.index, 0, copy);
    selectedLayer = copy;
  }
  selectionMove = null;
  redraw();
  renderLayers();
  scheduleSave();
  return action;
}

function swapLayerImport(action, undo) {
  if (action.size !== canvas.width || action.index !== 0 ||
      (undo && layers.length <= 1) ||
      (!undo && (!action.image || layers.length >= 20))) return null;
  if (undo) {
    layers.splice(0, 1);
    selectedLayer = layers[action.previousSelectedIndex] || layers[0];
  } else {
    const layer = makeLayer(action.name);
    layer.visible = action.visible;
    layer.opacity = action.opacity;
    layer.canvas.getContext("2d").imageSmoothingEnabled = false;
    layer.canvas.getContext("2d").drawImage(action.image,
      action.x + canvas.width, action.y + canvas.height,
      action.width, action.height);
    layers.unshift(layer);
    selectedLayer = layer;
  }
  selectionMove = null;
  redraw();
  renderLayers();
  scheduleSave();
  return action;
}

function swapLayerDeletion(action, undo, timings = null, restoredImage = null) {
  if (action.size !== canvas.width || action.index < 0 ||
      (undo && (!action.layer || action.index > layers.length || layers.length >= 20)) ||
      (!undo && (action.index >= layers.length || layers.length <= 1))) return null;
  let inverse;
  if (undo) {
    layers.splice(action.index, 0, action.layer);
    selectedLayer = action.layer;
    inverse = {...action, layer: null};
  } else {
    const [removed] = layers.splice(action.index, 1);
    selectedLayer = layers[Math.min(action.index, layers.length - 1)];
    inverse = {...action, layer: action.cachedLayer ? null : removed};
  }
  selectionMove = null;
  const redrawStarted = timings ? performance.now() : 0;
  redraw(null, timings, undo ? action.layer : null, restoredImage);
  const layerListStarted = timings ? performance.now() : 0;
  renderLayers();
  if (timings) {
    timings.redraw = layerListStarted - redrawStarted;
    timings.layer_list = performance.now() - layerListStarted;
  }
  scheduleSave(true, false); // Adding or removing an existing layer changes no surviving pixels.
  return inverse;
}

function swapCanvasResize(action, undo) {
  if (canvas.width !== (undo ? action.newSize : action.size) ||
      layers.length !== action.layerCount ||
      action.layerCanvases.length !== action.layerCount) return null;
  if (undo) {
    for (let i = 0; i < layers.length; i++) layers[i].canvas = action.layerCanvases[i];
  } else {
    for (const layer of layers) {
      const resized = document.createElement("canvas");
      resized.width = action.newSize * 3;
      resized.height = action.newSize * 3;
      const context = resized.getContext("2d");
      context.imageSmoothingEnabled = false;
      context.drawImage(layer.canvas, 0, 0, resized.width, resized.height);
      layer.canvas = resized;
    }
  }
  const size = undo ? action.size : action.newSize;
  canvas.width = size;
  canvas.height = size;
  overlay.width = size;
  overlay.height = size;
  sizeSelect.value = String(size);
  selectionMask = undo && action.selectionMask ? new Uint8Array(action.selectionMask) : null;
  selectionBounds = undo && action.selectionBounds ? {...action.selectionBounds} : null;
  selectionMove = null;
  drawSelectionOutline();
  redraw();
  updateGrid();
  scheduleSave();
  return action;
}

function swapLayerMove(action) {
  const layer = layers[action.layerIndex];
  if (!layer || action.size !== canvas.width ||
      layer.canvas.width !== action.canvas.width ||
      layer.canvas.height !== action.canvas.height) return null;
  if (!action.to) return null;
  const origin = {x: 0, y: 0, clip: {left: 0, top: 0,
    right: action.canvas.width, bottom: action.canvas.height}};
  drawLayerTranslation(layer.canvas, action.canvas, origin);
  layerMove = null;
  redraw();
  scheduleSave();
  return action;
}

function moveClip(clip, x, y, width, height) {
  return {left: Math.max(clip.left, -x), top: Math.max(clip.top, -y),
    right: Math.min(clip.right, width - x),
    bottom: Math.min(clip.bottom, height - y)};
}

function drawLayerTranslation(target, base, state) {
  const context = target.getContext("2d");
  context.clearRect(0, 0, target.width, target.height);
  const {clip, x, y} = state;
  const width = clip.right - clip.left, height = clip.bottom - clip.top;
  if (width > 0 && height > 0) {
    context.drawImage(base, clip.left, clip.top, width, height,
      clip.left + x, clip.top + y, width, height);
  }
}

function swapLayerTranslation(action, undo) {
  const layer = layers[action.layerIndex];
  if (!layer || action.size !== canvas.width ||
      layer.canvas.width !== action.base.width ||
      layer.canvas.height !== action.base.height) return null;
  drawLayerTranslation(layer.canvas, action.base, undo ? action.from : action.to);
  layerMove = null;
  redraw();
  scheduleSave();
  return action;
}

function restoreSnapshot(snapshot, reuseLayers = false) {
  stopDrawing();
  selectionMove = null;
  changingOpacity = false;

  // Setting a canvas dimension clears its backing store even when unchanged.
  if (canvas.width !== snapshot.size) canvas.width = snapshot.size;
  if (canvas.height !== snapshot.size) canvas.height = snapshot.size;
  sizeSelect.value = String(snapshot.size);
  usedColors = [...snapshot.usedColors];

  layers = snapshot.layers.map((layer) => ({
    name: layer.name,
    canvas: reuseLayers ? layer.canvas : copyCanvas(layer.canvas),
    visible: layer.visible,
    opacity: layer.opacity
  }));

  selectedLayer = layers[snapshot.selectedIndex] || layers[0];
  nextLayerNumber = snapshot.nextLayerNumber;

  selectionMask = snapshot.selectionMask ? new Uint8Array(snapshot.selectionMask) : null;
  selectionBounds = snapshot.selectionBounds ? {...snapshot.selectionBounds} : null;
  if (overlay.width !== canvas.width) overlay.width = canvas.width;
  if (overlay.height !== canvas.height) overlay.height = canvas.height;
  redraw();
  drawSelectionOutline();
  renderLayers();
  renderUsedColors();
  updateGrid();
  updateHistoryButtons();
  scheduleSave();
}

async function restoreDeletedLayerFromDisk(action) {
  const diagnostics = globalThis.apaDiagnostics;
  const diagnostic = diagnostics?.begin("history", canvas.width, "undo_delete");
  const timings = diagnostic ? {} : null;
  let outcome = "error";
  const layerCount = layers.length;
  const neighbours = layers.slice();
  restoringHistory = true;
  updateHistoryCacheStatus();
  undoButton.disabled = true;
  redoButton.disabled = true;
  status.textContent = "Восстанавливаю удалённый слой…";
  try {
    // Use the loaded PNG as the source only for the first composite. The
    // working layer still owns the full canvas, including its 3×3 margins.
    let restoredImage = null;
    const restored = await globalThis.historyCacheClient.restore(action.cachedLayer, undefined, timings,
      action.cachedLayer.visible ? image => { restoredImage = image; } : null);
    if (undoHistory[undoHistory.length - 1] !== action ||
        action.size !== canvas.width || layers.length !== layerCount ||
        layers.some((layer, index) => layer !== neighbours[index])) return;
    const inverse = swapLayerDeletion({...action, layer: restored}, true, timings, restoredImage);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    status.textContent = "Действие отменено.";
    outcome = "finish";
  } catch (_) {
    status.textContent = "Не удалось прочитать историю с диска. Действие сохранено.";
  } finally {
    restoringHistory = false;
    updateHistoryButtons();
    diagnostics?.report(diagnostic, timings);
    diagnostics?.finish(diagnostic, outcome);
    if (outcome === "finish") diagnostics?.observeUndoFrames?.(diagnostic);
  }
}

function undoAction() {
  if (restoringHistory) return;
  stopDrawing();
  changingOpacity = false;
  opacityLayer = null;
  if (!undoHistory.length) return;
  const action = undoHistory[undoHistory.length - 1];
  if (action.kind === "layer-delete" && action.cachedLayer && !action.layer) {
    void restoreDeletedLayerFromDisk(action);
    return;
  }
  const diagnostic = globalThis.apaDiagnostics?.begin("history", canvas.width);
  try {
    performUndo(diagnostic);
    globalThis.apaDiagnostics?.finish(diagnostic);
  } catch (error) {
    globalThis.apaDiagnostics?.finish(diagnostic, "error");
    throw error;
  }
}

function performUndo(diagnostic = null) {
  if (undoHistory[undoHistory.length - 1].kind === "canvas-resize") {
    const inverse = swapCanvasResize(undoHistory[undoHistory.length - 1], true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "selection-copy") {
    const inverse = swapSelectionCopy(undoHistory[undoHistory.length - 1], true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-import") {
    const inverse = swapLayerImport(undoHistory[undoHistory.length - 1], true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-copy") {
    const inverse = swapLayerCopy(undoHistory[undoHistory.length - 1], true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-delete") {
    const inverse = swapLayerDeletion(undoHistory[undoHistory.length - 1], true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "project-mirror") {
    const inverse = swapProjectMirror(undoHistory[undoHistory.length - 1]);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-add") {
    const inverse = swapLayerAddition(undoHistory[undoHistory.length - 1], true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-mirror") {
    const inverse = swapLayerMirror(undoHistory[undoHistory.length - 1]);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "opacity") {
    const inverse = swapLayerOpacity(undoHistory[undoHistory.length - 1]);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-translation") {
    const inverse = swapLayerTranslation(undoHistory[undoHistory.length - 1], true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-move") {
    const inverse = swapLayerMove(undoHistory[undoHistory.length - 1]);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "layer-order") {
    const inverse = swapLayerOrder(undoHistory[undoHistory.length - 1]);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  if (undoHistory[undoHistory.length - 1].kind === "visibility") {
    const inverse = swapLayerVisibility(undoHistory[undoHistory.length - 1]);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  const action = undoHistory[undoHistory.length - 1];
  if (action.kind === "stroke" || action.kind === "uniform-fill") {
    const inverse = action.kind === "stroke"
      ? swapStrokeHistory(action, diagnostic) : swapUniformFill(action, true);
    if (!inverse) return;
    undoHistory.pop();
    redoHistory.push(inverse);
    trimHistory(redoHistory);
    updateHistoryButtons();
    status.textContent = "Действие отменено.";
    return;
  }
  redoHistory.push(takeSnapshot());
  restoreSnapshot(undoHistory.pop());
  trimHistory(redoHistory);
  status.textContent = "Действие отменено.";
}

function redoAction() {
  if (restoringHistory) return;
  stopDrawing();
  changingOpacity = false;
  opacityLayer = null;
  if (!redoHistory.length) return;
  const action = redoHistory[redoHistory.length - 1];
  const variant = action.kind === "layer-delete" && action.cachedLayer ? "redo_delete" : "none";
  const diagnostic = globalThis.apaDiagnostics?.begin("history", canvas.width, variant);
  try {
    performRedo(diagnostic);
    globalThis.apaDiagnostics?.finish(diagnostic);
  } catch (error) {
    globalThis.apaDiagnostics?.finish(diagnostic, "error");
    throw error;
  }
}

function performRedo(diagnostic = null) {
  if (redoHistory[redoHistory.length - 1].kind === "canvas-resize") {
    const inverse = swapCanvasResize(redoHistory[redoHistory.length - 1], false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "selection-copy") {
    const inverse = swapSelectionCopy(redoHistory[redoHistory.length - 1], false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-import") {
    const inverse = swapLayerImport(redoHistory[redoHistory.length - 1], false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-copy") {
    const inverse = swapLayerCopy(redoHistory[redoHistory.length - 1], false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-delete") {
    const timings = diagnostic?.variant === "redo_delete" ? {} : null;
    const inverse = swapLayerDeletion(redoHistory[redoHistory.length - 1], false, timings);
    if (timings) globalThis.apaDiagnostics?.report(diagnostic, timings);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "project-mirror") {
    const inverse = swapProjectMirror(redoHistory[redoHistory.length - 1]);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-add") {
    const inverse = swapLayerAddition(redoHistory[redoHistory.length - 1], false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-mirror") {
    const inverse = swapLayerMirror(redoHistory[redoHistory.length - 1]);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "opacity") {
    const inverse = swapLayerOpacity(redoHistory[redoHistory.length - 1]);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-translation") {
    const inverse = swapLayerTranslation(redoHistory[redoHistory.length - 1], false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-move") {
    const inverse = swapLayerTranslation(redoHistory[redoHistory.length - 1], false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "layer-order") {
    const inverse = swapLayerOrder(redoHistory[redoHistory.length - 1]);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  if (redoHistory[redoHistory.length - 1].kind === "visibility") {
    const inverse = swapLayerVisibility(redoHistory[redoHistory.length - 1]);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  const action = redoHistory[redoHistory.length - 1];
  if (action.kind === "stroke" || action.kind === "uniform-fill") {
    const inverse = action.kind === "stroke"
      ? swapStrokeHistory(action, diagnostic) : swapUniformFill(action, false);
    if (!inverse) return;
    redoHistory.pop();
    undoHistory.push(inverse);
    trimHistory(undoHistory);
    updateHistoryButtons();
    status.textContent = "Действие возвращено.";
    return;
  }
  undoHistory.push(takeSnapshot());
  restoreSnapshot(redoHistory.pop());
  trimHistory(undoHistory);
  status.textContent = "Действие возвращено.";
}

undoButton.addEventListener("click", undoAction);
redoButton.addEventListener("click", redoAction);

function handleEditorShortcut(event) {
  if (event.defaultPrevented || event.altKey || event.metaKey) return;
  if (!$("tab-art").classList.contains("active") &&
      !$("tab-animation").classList.contains("active")) return;

  const target = event.target;
  if (target instanceof Element &&
      (target.closest("input, textarea, select") ||
       target.isContentEditable)) {
    return;
  }

  const key = event.key.toLowerCase();
  const keyZ = event.code === "KeyZ" || key === "z";
  const keyY = event.code === "KeyY" || key === "y";

  if (event.ctrlKey && !event.shiftKey && keyZ) {
    event.preventDefault();
    undoAction();
    return;
  }

  if (event.ctrlKey && (keyY && !event.shiftKey || keyZ && event.shiftKey)) {
    event.preventDefault();
    redoAction();
    return;
  }

  if (event.ctrlKey || event.shiftKey) return;

  const moves = {
    arrowleft: [-25, 0],
    arrowright: [25, 0],
    arrowup: [0, -25],
    arrowdown: [0, 25]
  };

  if (moves[key]) {
    event.preventDefault();
    if (tool === "move" && selectedLayer) {
      const step = {
        arrowleft: [-1, 0],
        arrowright: [1, 0],
        arrowup: [0, -1],
        arrowdown: [0, 1]
      }[key];
      const diagnostic = globalThis.apaDiagnostics?.begin("move", canvas.width,
        selectionMask ? "selection" : "layer");
      try {
        beginMoveHistory();
        globalThis.apaDiagnostics?.checkpoint(diagnostic, "compute");
        moveActivePixels(step[0], step[1]);
        finishStrokeHistory();
        globalThis.apaDiagnostics?.finish(diagnostic);
      } catch (error) {
        globalThis.apaDiagnostics?.finish(diagnostic, "error");
        throw error;
      }
      return;
    }
    panX += moves[key][0];
    panY += moves[key][1];
    updateView();
  }
}

document.addEventListener("keydown", handleEditorShortcut, true);

const copySelectionButton = document.createElement("button");
copySelectionButton.type = "button";
copySelectionButton.textContent = "Выделение → новый слой";
addLayerButton.insertAdjacentElement("afterend", copySelectionButton);
copySelectionButton.addEventListener("click", () => {
  if (!selectionMask || !selectionMask.some((value) => value === 1)) {
    status.textContent = "Сначала выдели область.";
    return;
  }
  if (layers.length >= 20) {
    status.textContent = "Можно создать не больше 20 слоёв.";
    return;
  }
  const original = selectedLayer;
  const width = original.canvas.width;
  const height = original.canvas.height;
  if (selectionMask.length !== width * height) {
    status.textContent = "Размер выделения не совпадает с размером слоя.";
    return;
  }

  if (!selectionBounds) {
    status.textContent = "Не удалось скопировать: границы выделения повреждены.";
    return;
  }
  const left = Math.max(0, selectionBounds.left);
  const top = Math.max(0, selectionBounds.top);
  const right = Math.min(canvas.width - 1, selectionBounds.right);
  const bottom = Math.min(canvas.height - 1, selectionBounds.bottom);
  if (left > right || top > bottom) return;
  const bounds = {left, top, width: right - left + 1, height: bottom - top + 1};
  const mask = new Uint8Array(bounds.width * bounds.height);
  for (let row = 0; row < bounds.height; row++) {
    const start = (top + row + canvas.height) * width + left + canvas.width;
    mask.set(selectionMask.subarray(start, start + bounds.width), row * bounds.width);
  }
  stopDrawing();
  const index = selectedIndex();
  const copy = copySelectedLayer(original, bounds, mask,
    `${original.name} (выделение)`, true, original.opacity);
  rememberSelectionCopy(index, copy, bounds, mask);
  layers.splice(index, 0, copy);
  selectedLayer = copy;
  selectionMove = null;
  redraw();
  renderLayers();
  scheduleSave();
  status.textContent = "Выделение скопировано на новый слой.";
});
const copyLayerButton = document.createElement("button");
copyLayerButton.type = "button";
copyLayerButton.textContent = "Копировать слой";
addLayerButton.insertAdjacentElement("afterend", copyLayerButton);
copyLayerButton.addEventListener("click", () => {
  if (layers.length >= 20) {
    status.textContent = "Можно создать не больше 20 слоёв.";
    return;
  }
  stopDrawing();
  const original = selectedLayer;
  const index = selectedIndex();
  const copy = makeLayer(`${original.name} (копия)`);
  copy.canvas = copyCanvas(original.canvas);
  copy.visible = original.visible;
  copy.opacity = original.opacity;
  rememberLayerCopy(index, copy);
  layers.splice(index, 0, copy);
  selectedLayer = copy;
  selectionMove = null;
  redraw();
  renderLayers();
  scheduleSave();
  status.textContent = `Скопирован слой «${original.name}».`;
});
function mirrorStoredLayer(layer) {
  const source = layer.canvas;
  const result = document.createElement("canvas");
  result.width = source.width;
  result.height = source.height;
  const resultCtx = result.getContext("2d");
  resultCtx.save();
  resultCtx.translate(result.width, 0);
  resultCtx.scale(-1, 1);
  resultCtx.drawImage(source, 0, 0);
  resultCtx.restore();
  layer.canvas = result;
}

function mirrorSelectedPixels() {
  const layer = selectedLayer.canvas;
  const storageWidth = layer.width;
  if (selectionMask.length !== storageWidth * layer.height || !selectionBounds) {
    status.textContent = "Не удалось отразить: границы выделения повреждены.";
    return false;
  }
  const left = Math.max(0, canvas.width + selectionBounds.left);
  const top = Math.max(0, canvas.height + selectionBounds.top);
  const right = Math.min(layer.width - 1, canvas.width + selectionBounds.right);
  const bottom = Math.min(layer.height - 1, canvas.height + selectionBounds.bottom);
  if (left > right || top > bottom) return false;
  const width = right - left + 1, height = bottom - top + 1;
  // Read only the selected rectangle; the backing layer may be 3x3 at 4K.
  const context = layer.getContext("2d");
  const image = context.getImageData(left, top, width, height);
  const result = new Uint8ClampedArray(image.data);
  const oldMask = selectionMask;
  const nextMask = new Uint8Array(oldMask);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (top + y) * storageWidth + left + x;
      if (oldMask[source] !== 1) continue;
      const from = (y * width + x) * 4;
      result.fill(0, from, from + 4);
      nextMask[source] = 0;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const source = (top + y) * storageWidth + left + x;
      if (oldMask[source] !== 1) continue;
      const toX = right - x;
      const destination = (top + y) * storageWidth + toX;
      const from = (y * width + x) * 4;
      const to = (y * width + toX - left) * 4;
      const alpha = image.data[from + 3] / 255;
      const backAlpha = result[to + 3] / 255;
      const combined = alpha + backAlpha * (1 - alpha);
      if (combined) {
        for (let channel = 0; channel < 3; channel++) {
          result[to + channel] = Math.round((image.data[from + channel] * alpha +
            result[to + channel] * backAlpha * (1 - alpha)) / combined);
        }
      }
      result[to + 3] = Math.round(combined * 255);
      nextMask[destination] = 1;
    }
  }
  beginStrokeHistory();
  strokeHistory.selectionMask = new Uint8Array(oldMask);
  strokeHistory.selectionBounds = {...selectionBounds};
  rememberMoveRegion(left, top, width, height);
  context.putImageData(new ImageData(result, width, height), left, top);
  selectionMask = nextMask;
  selectionMove = null;
  drawSelectionOutline();
  finishStrokeHistory();
  redraw({x: left - canvas.width, y: top - canvas.height, width, height});
  scheduleSave();
  return true;
}

function mirrorLayers(allLayers) {
  stopDrawing();
  if (!allLayers && selectionMask) {
    if (mirrorSelectedPixels()) status.textContent = "Выделение отражено слева направо.";
    return;
  }
  if (allLayers) rememberProjectMirror();
  else rememberLayerMirror(selectedLayer);
  const targets = allLayers ? layers : [selectedLayer];
  for (const layer of targets) mirrorStoredLayer(layer);
  selectionMove = null;
  if (allLayers) {
    selectionMask = null;
    selectionBounds = null;
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  }
  redraw();
  scheduleSave();
  status.textContent = allLayers
    ? "Весь проект отражён слева направо."
    : "Выбранный слой отражён слева направо.";
}

const mirrorLayerButton = document.createElement("button");
mirrorLayerButton.type = "button";
mirrorLayerButton.textContent = "↔ Отзеркалить слой";
addLayerButton.insertAdjacentElement("afterend", mirrorLayerButton);
mirrorLayerButton.addEventListener("click", () => mirrorLayers(false));

const mirrorProjectButton = document.createElement("button");
mirrorProjectButton.type = "button";
mirrorProjectButton.textContent = "↔ Отзеркалить проект";
mirrorLayerButton.insertAdjacentElement("afterend", mirrorProjectButton);
mirrorProjectButton.addEventListener("click", () => mirrorLayers(true));
addLayerButton.addEventListener("click", () => {
  if (layers.length >= 20) {
    status.textContent = "Можно создать не больше 20 слоёв.";
    return;
  }

  stopDrawing();
  const previousNextLayerNumber = nextLayerNumber;
  const layer = makeLayer();
  rememberLayerAddition(0, previousNextLayerNumber);
  layers.unshift(layer);
  selectedLayer = layer;
  redraw();
  renderLayers();
  scheduleSave();
});

deleteLayerButton.addEventListener("click", () => {
  if (restoringHistory) return;
  if (layers.length <= 1) return;

  stopDrawing();
  const index = selectedIndex();
  const action = rememberLayerDeletion(index);
  // Capture before autosave can prune this canvas from the project PNG cache.
  const png = action.cachePending ? artPngForDeletion(action.layer.canvas) : null;
  layers.splice(index, 1);
  selectedLayer = layers[Math.min(index, layers.length - 1)];
  updateHistoryCacheStatus();
  redraw();
  renderLayers();
  scheduleSave(true, false); // Keep PNGs of the remaining layers.
  // Give the UI a chance to paint the indicator before encoding a 4K PNG.
  if (action.cachePending && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => setTimeout(() => { void cacheDeletedLayer(action, png); }, 0));
  } else {
    void cacheDeletedLayer(action, png);
  }
});

moveUpButton.addEventListener("click", () => {
  const index = selectedIndex();
  if (index <= 0) return;

  stopDrawing();
  rememberLayerOrder(index - 1);
  [layers[index - 1], layers[index]] = [layers[index], layers[index - 1]];
  redraw();
  renderLayers();
  scheduleSave();
});

moveDownButton.addEventListener("click", () => {
  const index = selectedIndex();
  if (index < 0 || index >= layers.length - 1) return;

  stopDrawing();
  rememberLayerOrder(index);
  [layers[index], layers[index + 1]] = [layers[index + 1], layers[index]];
  redraw();
  renderLayers();
  scheduleSave();
});

opacityInput.addEventListener("input", () => {
  const value = Number(opacityInput.value);
  if (value === selectedLayer.opacity) return;

  if (!changingOpacity || opacityLayer !== selectedLayer ||
      undoHistory[undoHistory.length - 1]?.kind !== "opacity" ||
      undoHistory[undoHistory.length - 1].layerIndex !== selectedIndex()) {
    rememberLayerOpacity(selectedLayer);
    changingOpacity = true;
    opacityLayer = selectedLayer;
  }

  selectedLayer.opacity = value;
  opacityValue.textContent = `${value}%`;
  redraw();
  scheduleSave();
});

opacityInput.addEventListener("change", () => {
  changingOpacity = false;
  opacityLayer = null;
});

function clamp(value) {
  return Math.max(0, Math.min(1, value));
}

function pointerPosition(event, element) {
  const rect = element.getBoundingClientRect();
  return {
    x: clamp((event.clientX - rect.left) / rect.width),
    y: clamp((event.clientY - rect.top) / rect.height)
  };
}

function hsvToHex(h, s, v) {
  const c = v * s;
  const part = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const offset = v - c;
  let rgb;

  if (h < 60) rgb = [c, part, 0];
  else if (h < 120) rgb = [part, c, 0];
  else if (h < 180) rgb = [0, c, part];
  else if (h < 240) rgb = [0, part, c];
  else if (h < 300) rgb = [part, 0, c];
  else rgb = [c, 0, part];

  return "#" + rgb.map((value) =>
    Math.round((value + offset) * 255)
      .toString(16).padStart(2, "0")
  ).join("");
}

function hexToHsv(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const diff = max - min;
  let h = 0;

  if (diff) {
    if (max === r) h = 60 * (((g - b) / diff) % 6);
    else if (max === g) h = 60 * ((b - r) / diff + 2);
    else h = 60 * ((r - g) / diff + 4);
  }

  if (h < 0) h += 360;
  return {h, s: max ? diff / max : 0, v: max};
}

function renderUsedColors() {
  usedColorsElement.replaceChildren();

  for (let i = 0; i < 45; i++) {
    const color = usedColors[i];
    const cell = document.createElement("button");
    cell.type = "button";
    cell.style.backgroundColor = color || "#ffffff";
    cell.disabled = !color;
    cell.title = color || "Пустая ячейка";

    if (color) {
      if (color === selectedColor) cell.classList.add("active-color");
      cell.addEventListener("click", () => {
        setSelectedColor(color);
        chooseTool("pen");
      });
    }

    usedColorsElement.appendChild(cell);
  }
}

function rememberUsedColor(color) {
  if (usedColors[0] === color) return;
  const old = usedColors.indexOf(color);
  if (old !== -1) usedColors.splice(old, 1);
  usedColors.unshift(color);
  usedColors.length = Math.min(usedColors.length, 45);
  renderUsedColors();
}

function refreshPicker() {
  colorSquare.style.backgroundColor = hsvToHex(hue, 1, 1);
  hueMarker.style.left = `${hue / 360 * 100}%`;
  colorMarker.style.left = `${saturation * 100}%`;
  colorMarker.style.top = `${(1 - brightness) * 100}%`;
  colorPreview.style.backgroundColor = selectedColor;
  colorValue.textContent = selectedColor.toUpperCase();
  renderUsedColors();
}

function setSelectedColor(hex) {
  selectedColor = hex.toLowerCase();
  const hsv = hexToHsv(selectedColor);
  hue = hsv.h;
  saturation = hsv.s;
  brightness = hsv.v;
  refreshPicker();
  scheduleSave(true, false);
}

function updateToolButtons() {
  const buttons = [
    [penButton, "pen"],
    [eraserButton, "eraser"],
    [fillButton, "fill"],
    [selectButton, "select"],
    [eyedropperButton, "eyedropper"],
    [moveButton, "move"]
  ];

  for (const [button, name] of buttons) {
    button.classList.toggle("selected", tool === name);
  }

  selectionOptions.hidden = tool !== "select";
}

function chooseTool(name) {
  stopDrawing();
  movePointer = null;
  moveCell = null;
  moveStarted = false;
  tool = name;
  updateToolButtons();
  status.textContent = name === "select"
    ? "Нарисуй область выделения на холсте."
    : `Выбран инструмент: ${name}.`;
}

penButton.addEventListener("click", () => chooseTool("pen"));
eraserButton.addEventListener("click", () => chooseTool("eraser"));
fillButton.addEventListener("click", () => chooseTool("fill"));
selectButton.addEventListener("click", () => chooseTool("select"));
eyedropperButton.addEventListener("click", () => chooseTool("eyedropper"));
moveButton.addEventListener("click", () => chooseTool("move"));

function enableDrag(element, callback) {
  let pointer = null;

  element.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointer = event.pointerId;
    element.setPointerCapture(pointer);
    callback(pointerPosition(event, element));
    event.preventDefault();
  });

  element.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer) return;
    callback(pointerPosition(event, element));
    event.preventDefault();
  });

  function stop(event) {
    if (event.pointerId === pointer) pointer = null;
  }

  element.addEventListener("pointerup", stop);
  element.addEventListener("pointercancel", stop);
  element.addEventListener("lostpointercapture", stop);
}

enableDrag(hueBar, ({x}) => {
  hue = x * 360;
  selectedColor = hsvToHex(hue, saturation, brightness);
  refreshPicker();
  chooseTool("pen");
  scheduleSave();
});

enableDrag(colorSquare, ({x, y}) => {
  saturation = x;
  brightness = 1 - y;
  selectedColor = hsvToHex(hue, saturation, brightness);
  refreshPicker();
  chooseTool("pen");
  scheduleSave();
});

brushInput.addEventListener("input", () => {
  brushSize = Number(brushInput.value);
  brushValue.textContent = `${brushSize} пикс.`;
});

function updateGrid() {
  grid.style.display = $("grid-toggle").checked ? "block" : "none";
  if (grid.style.display === "none") return;

  // #canvas fills #canvas-wrap (border-box, 1px border). Avoid a
  // synchronous layout read on every wheel event and ResizeObserver tick.
  const width = 512 * zoom - 4;
  const height = width;
  grid.style.backgroundSize =
    `${width / canvas.width}px ${height / canvas.height}px`;
}

$("grid-toggle").addEventListener("change", updateGrid);
window.addEventListener("resize", updateGrid);

if (window.ResizeObserver) {
  new ResizeObserver(updateGrid).observe(canvas);
}

sizeSelect.addEventListener("change", () => {
  const newSize = Number(sizeSelect.value);
  if (newSize === canvas.width) return;

  stopDrawing();
  rememberCanvasResize(newSize);

  for (const layer of layers) {
    const resized = document.createElement("canvas");
    resized.width = newSize * 3; resized.height = newSize * 3;
    const resizedCtx = resized.getContext("2d");
    resizedCtx.imageSmoothingEnabled = false;
    resizedCtx.drawImage(layer.canvas, 0, 0, newSize * 3, newSize * 3);
    layer.canvas = resized;
  }

  canvas.width = newSize;
  canvas.height = newSize;
  overlay.width = newSize;
  overlay.height = newSize;
  selectionMask = null;
  selectionBounds = null;

  redraw();
  updateGrid();
  scheduleSave();
  status.textContent = `Размер холста: ${newSize}×${newSize}.`;
});

function moveLayerPixels(dx, dy) {
  if (!dx && !dy) return;
  const move = layerMove;
  if (!move || move.layer !== selectedLayer || move.canvas !== selectedLayer.canvas) return;
  move.x += dx;
  move.y += dy;
  drawLayerTranslation(move.canvas, move.original,
    {x: move.x, y: move.y, clip: move.clip});
  redraw();
  scheduleSave();
}
function finishLayerMove() {
  if (!layerMove) return;
  const move = layerMove;
  move.action.to = {x: move.x, y: move.y,
    clip: moveClip(move.clip, move.x, move.y,
      move.canvas.width, move.canvas.height)};
}
let selectionMove = null;

function beginMoveHistory() {
  if (!selectionMask || !selectionBounds) {
    const previous = undoHistory[undoHistory.length - 1];
    if (previous && (previous.kind === "layer-move" ||
        previous.kind === "layer-translation") &&
        previous.layerIndex === selectedIndex() && previous.size === canvas.width &&
        previous.to && previous.base &&
        previous.base.width === selectedLayer.canvas.width &&
        previous.base.height === selectedLayer.canvas.height) {
      const from = previous.to;
      const action = {kind: "layer-translation", size: canvas.width,
        layerIndex: selectedIndex(), base: previous.base, from, to: from};
      undoHistory.push(action);
      clearRedoHistory();
      trimHistory(undoHistory);
      updateHistoryButtons();
      layerMove = {layer: selectedLayer, original: previous.base,
        canvas: selectedLayer.canvas, clip: from.clip, x: from.x, y: from.y,
        action};
      return;
    }
    const original = selectedLayer.canvas;
    const moved = document.createElement("canvas");
    moved.width = original.width;
    moved.height = original.height;
    const action = {kind: "layer-move", size: canvas.width,
      layerIndex: selectedIndex(), canvas: original, base: original};
    undoHistory.push(action);
    clearRedoHistory();
    trimHistory(undoHistory);
    updateHistoryButtons();
    selectedLayer.canvas = moved;
    layerMove = {layer: selectedLayer, original, canvas: moved, x: 0, y: 0,
      clip: {left: 0, top: 0, right: original.width, bottom: original.height},
      action};
    return;
  }
  beginStrokeHistory();
  strokeHistory.selectionMask = new Uint8Array(selectionMask);
  strokeHistory.selectionBounds = {...selectionBounds};
}

function rememberMoveRegion(x, y, width, height) {
  if (!strokeHistory) return;
  const image = selectedLayer.canvas;
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(image.width, x + width);
  const bottom = Math.min(image.height, y + height);
  const size = HISTORY_TILE_SIZE;
  for (let ty = Math.floor(top / size) * size; ty < bottom; ty += size) {
    for (let tx = Math.floor(left / size) * size; tx < right; tx += size) {
      rememberStrokeTile(tx - canvas.width, ty - canvas.height);
    }
  }
}

function beginDeformationHistory(source, target) {
  beginStrokeHistory();
  strokeHistory.selectionMask = selectionMask ? new Uint8Array(selectionMask) : null;
  strokeHistory.selectionBounds = selectionBounds ? {...selectionBounds} : null;
  for (const bounds of [source, target]) {
    rememberMoveRegion(bounds.left, bounds.top,
      bounds.right - bounds.left, bounds.bottom - bounds.top);
  }
}

function rememberRotationRegion(bounds, original) {
  const image = selectedLayer.canvas;
  const left = Math.max(0, bounds.left);
  const top = Math.max(0, bounds.top);
  const right = Math.min(image.width, bounds.right);
  const bottom = Math.min(image.height, bounds.bottom);
  for (let ty = Math.floor(top / HISTORY_TILE_SIZE) * HISTORY_TILE_SIZE;
       ty < bottom; ty += HISTORY_TILE_SIZE) {
    for (let tx = Math.floor(left / HISTORY_TILE_SIZE) * HISTORY_TILE_SIZE;
         tx < right; tx += HISTORY_TILE_SIZE) {
      const key = `${tx},${ty}`;
      if (strokeHistory.seen.has(key)) continue;
      const width = Math.min(HISTORY_TILE_SIZE, image.width - tx);
      const height = Math.min(HISTORY_TILE_SIZE, image.height - ty);
      const tile = document.createElement("canvas");
      tile.width = width;
      tile.height = height;
      if (original) {
        const data = new ImageData(new Uint8ClampedArray(width * height * 4), width, height);
        for (let row = 0; row < height; row++) {
          const offset = ((ty + row) * image.width + tx) * 4;
          data.data.set(original.data.subarray(offset, offset + width * 4), row * width * 4);
        }
        tile.getContext("2d").putImageData(data, 0, 0);
      } else {
        tile.getContext("2d").drawImage(image, tx, ty, width, height,
          0, 0, width, height);
      }
      strokeHistory.seen.add(key);
      strokeHistory.tiles.push({x: tx, y: ty, canvas: tile});
    }
  }
}

function beginRotationHistory(bounds, original, sourceMask = null) {
  beginStrokeHistory();
  strokeHistory.rotation = true;
  strokeHistory.selectionMask = sourceMask ||
    (selectionMask ? new Uint8Array(selectionMask) : null);
  strokeHistory.selectionBounds = selectionBounds ? {...selectionBounds} : null;
  rememberRotationRegion(bounds, original);
}

function moveActivePixels(dx, dy) {
  if (!dx && !dy) return;

  if (!selectionMask) {
    selectionMove = null;
    moveLayerPixels(dx, dy);
    return;
  }

  const image = selectedLayer.canvas;
  const width = image.width;
  const height = image.height;
  if (selectionMask.length !== width * height) {
    throw new Error("Размер выделения не совпадает с размером слоя.");
  }

  // Новое выделение или другой слой начинают новый перенос.
  if (!selectionMove ||
      selectionMove.layer !== selectedLayer ||
      selectionMove.currentMask !== selectionMask) {
    const bounds = selectionBounds
      ? {left: selectionBounds.left + canvas.width,
         top: selectionBounds.top + canvas.height,
         width: selectionBounds.right - selectionBounds.left + 1,
         height: selectionBounds.bottom - selectionBounds.top + 1}
      : {left: 0, top: 0, width, height};
    const background = document.createElement("canvas");
    background.width = bounds.width;
    background.height = bounds.height;
    const fragment = document.createElement("canvas");
    fragment.width = bounds.width;
    fragment.height = bounds.height;

    const region = image.getContext("2d").getImageData(
      bounds.left, bounds.top, bounds.width, bounds.height
    );
    const backgroundData = new ImageData(
      new Uint8ClampedArray(region.data), bounds.width, bounds.height
    );
    const fragmentData = new ImageData(
      new Uint8ClampedArray(region.data), bounds.width, bounds.height
    );

    const sourceMaskWidth = canvas.width * 3;
    for (let y = 0; y < bounds.height; y++) {
      for (let x = 0; x < bounds.width; x++) {
        const maskIndex = (bounds.top + y) * sourceMaskWidth + bounds.left + x;
        const i = y * bounds.width + x;
        const offset = i * 4;
        if (selectionMask[maskIndex]) {
          backgroundData.data[offset] = 0;
          backgroundData.data[offset + 1] = 0;
          backgroundData.data[offset + 2] = 0;
          backgroundData.data[offset + 3] = 0;
        } else {
          fragmentData.data[offset] = 0;
          fragmentData.data[offset + 1] = 0;
          fragmentData.data[offset + 2] = 0;
          fragmentData.data[offset + 3] = 0;
        }
      }
    }

    background.getContext("2d").putImageData(backgroundData, 0, 0);
    fragment.getContext("2d").putImageData(fragmentData, 0, 0);
    const nextBackground = document.createElement("canvas");
    nextBackground.width = bounds.width;
    nextBackground.height = bounds.height;
    selectionMove = {
      layer: selectedLayer,
      originalMask: new Uint8Array(selectionMask),
      currentMask: selectionMask,
      background,
      fragment,
      nextBackground,
      bounds: selectionBounds ? {...selectionBounds} : null,
      x: 0,
      y: 0
    };
  }

  const move = selectionMove;
  const previousX = move.x;
  const previousY = move.y;
  move.x += dx;
  move.y += dy;

  // Restore the pixels beneath the previous fragment before sampling the
  // next position. Both backing canvases are bounded by the selection.
  const imageCtx = image.getContext("2d");
  const storage = move.bounds
    ? {left: move.bounds.left + canvas.width, top: move.bounds.top + canvas.height,
       width: move.bounds.right - move.bounds.left + 1,
       height: move.bounds.bottom - move.bounds.top + 1}
    : {left: 0, top: 0, width, height};
  const oldX = storage.left + previousX;
  const oldY = storage.top + previousY;
  const newX = storage.left + move.x;
  const newY = storage.top + move.y;
  rememberMoveRegion(oldX, oldY, storage.width, storage.height);
  rememberMoveRegion(newX, newY, storage.width, storage.height);
  imageCtx.clearRect(oldX, oldY, storage.width, storage.height);
  imageCtx.drawImage(move.background, oldX, oldY);
  const nextCtx = move.nextBackground.getContext("2d");
  nextCtx.clearRect(0, 0, storage.width, storage.height);
  nextCtx.drawImage(image, newX, newY, storage.width, storage.height,
    0, 0, storage.width, storage.height);
  imageCtx.drawImage(move.fragment, newX, newY);
  [move.background, move.nextBackground] = [move.nextBackground, move.background];

  const shifted = new Uint8Array(move.originalMask.length);
  const maskWidth = canvas.width * 3;
  const maskBounds = move.bounds
    ? {left: move.bounds.left + canvas.width, top: move.bounds.top + canvas.height,
       right: move.bounds.right + canvas.width, bottom: move.bounds.bottom + canvas.height}
    : {left: 0, top: 0, right: maskWidth - 1, bottom: canvas.height * 3 - 1};
  for (let y = maskBounds.top; y <= maskBounds.bottom; y++) {
    for (let x = maskBounds.left; x <= maskBounds.right; x++) {
      if (!move.originalMask[y * maskWidth + x]) continue;
      const shiftedX = x + move.x;
      const shiftedY = y + move.y;
      if (shiftedX >= 0 && shiftedY >= 0 &&
          shiftedX < maskWidth && shiftedY < canvas.height * 3) {
        shifted[shiftedY * maskWidth + shiftedX] = 1;
      }
    }
  }
  selectionMask = shifted;
  if (selectionBounds) {
    selectionBounds = {
      left: Math.max(0, selectionBounds.left + dx),
      top: Math.max(0, selectionBounds.top + dy),
      right: Math.min(canvas.width - 1, selectionBounds.right + dx),
      bottom: Math.min(canvas.height - 1, selectionBounds.bottom + dy)
    };
  }
  move.currentMask = shifted;
  drawSelectionOutline();
  redraw();
  scheduleSave();
}
function movePointerCell(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: Math.floor((event.clientX - rect.left - 1) *
                  canvas.width / (rect.width - 2)),
    y: Math.floor((event.clientY - rect.top - 1) *
                  canvas.height / (rect.height - 2))
  };
}
function cellFromPointer(event) {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(
    (event.clientX - rect.left - 1) * canvas.width / (rect.width - 2)
  );
  const y = Math.floor(
    (event.clientY - rect.top - 1) * canvas.height / (rect.height - 2)
  );

  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) {
    return null;
  }

  return {x, y};
}
function brushEntryCell(from, to) {
  const rect = canvas.getBoundingClientRect();
  const left = rect.left + 1;
  const top = rect.top + 1;
  const right = rect.right - 1;
  const bottom = rect.bottom - 1;
  const dx = to.clientX - from.clientX;
  const dy = to.clientY - from.clientY;
  let entry = 0;
  if (dx > 0) entry = Math.max(entry, (left - from.clientX) / dx);
  if (dx < 0) entry = Math.max(entry, (right - from.clientX) / dx);
  if (dy > 0) entry = Math.max(entry, (top - from.clientY) / dy);
  if (dy < 0) entry = Math.max(entry, (bottom - from.clientY) / dy);
  const x = from.clientX + dx * entry;
  const y = from.clientY + dy * entry;
  return {
    x: Math.max(0, Math.min(canvas.width - 1,
      Math.floor((x - left) * canvas.width / (rect.width - 2)))),
    y: Math.max(0, Math.min(canvas.height - 1,
      Math.floor((y - top) * canvas.height / (rect.height - 2))))
  };
}

function isSelected(x, y) {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) {
    return false;
  }
  return !selectionMask || selectionMask[(y + canvas.height) * (canvas.width * 3) + x + canvas.width] === 1;
}

function createPaintContext() {
  const layerCanvas = selectedLayer.canvas;
  return {
    tool,
    color: selectedColor,
    size: brushSize,
    offset: Math.floor((brushSize - 1) / 2),
    layerCanvas,
    layerCtx: layerCanvas.getContext("2d"),
    selection: selectionMask,
    width: canvas.width,
    height: canvas.height
  };
}

function isSelectedForPaint(paint, x, y) {
  if (x < 0 || y < 0 || x >= paint.width || y >= paint.height) return false;
  return !paint.selection ||
    paint.selection[(y + paint.height) * (paint.width * 3) + x + paint.width] === 1;
}

function paintSelectedRow(paint, context, y, left, right) {
  if (y < 0 || y >= paint.height) return;
  let start = -1;
  const maskRow = (y + paint.height) * (paint.width * 3) + paint.width;
  const draw = paint.tool === "eraser"
    ? (x, width) => context.clearRect(x + paint.width, y + paint.height, width, 1)
    : (x, width) => context.fillRect(x + paint.width, y + paint.height, width, 1);
  for (let x = Math.max(0, left); x <= Math.min(paint.width, right); x++) {
    if (x < right && x < paint.width && paint.selection[maskRow + x] === 1) {
      if (start < 0) start = x;
    } else if (start >= 0) {
      const tileLeft = Math.floor((start + paint.width) / HISTORY_TILE_SIZE) * HISTORY_TILE_SIZE;
      for (let tile = tileLeft; tile < x + paint.width; tile += HISTORY_TILE_SIZE) {
        rememberStrokeTile(tile - paint.width, y);
      }
      draw(start, x - start);
      start = -1;
    }
  }
}

function paintCell(x, y, paint = activePaintContext || createPaintContext()) {
  const layerCtx = paint.layerCanvas === selectedLayer.canvas
    ? paint.layerCtx : selectedLayer.canvas.getContext("2d");

  if (!paint.selection) {
    const offset = paint.offset ?? Math.floor((paint.size - 1) / 2);
    const left = Math.max(0, x - offset);
    const top = Math.max(0, y - offset);
    const right = Math.min(canvas.width, x - offset + paint.size);
    const bottom = Math.min(canvas.height, y - offset + paint.size);
    if (right <= left || bottom <= top) return;
    const tileLeft = Math.floor((left + canvas.width) / HISTORY_TILE_SIZE) * HISTORY_TILE_SIZE;
    const tileTop = Math.floor((top + canvas.height) / HISTORY_TILE_SIZE) * HISTORY_TILE_SIZE;
    for (let py = tileTop; py < bottom + canvas.height; py += HISTORY_TILE_SIZE) {
      for (let px = tileLeft; px < right + canvas.width; px += HISTORY_TILE_SIZE) {
        const cellX = px - canvas.width;
        const cellY = py - canvas.height;
        rememberStrokeTile(cellX, cellY);
      }
    }
    if (paint.tool === "eraser") {
      layerCtx.clearRect(left + canvas.width, top + canvas.height, right - left, bottom - top);
    } else {
      layerCtx.fillStyle = paint.color;
      layerCtx.fillRect(left + canvas.width, top + canvas.height, right - left, bottom - top);
    }
    return;
  }

  if (paint.tool !== "eraser") layerCtx.fillStyle = paint.color;
  const offset = paint.offset ?? Math.floor((paint.size - 1) / 2);
  for (let py = y - offset; py < y - offset + paint.size; py++) {
    paintSelectedRow(paint, layerCtx, py, x - offset, x - offset + paint.size);
  }

}

function walkLine(a, b, callback) {
  const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));

  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0;
    callback(
      Math.round(a.x + (b.x - a.x) * t),
      Math.round(a.y + (b.y - a.y) * t)
    );
  }
}

function paintTo(cell, paint = activePaintContext || createPaintContext()) {
  if (!cell) return;
  if (lastCell && lastCell.x === cell.x && lastCell.y === cell.y) return;
  invalidateArtPng(selectedLayer.canvas);
  const stepStarted = paintDiagnostic ? performance.now() : 0;

  const previous = lastCell || cell;
  const offset = paint.offset ?? Math.floor((paint.size - 1) / 2);
  markPaintRegion(Math.min(previous.x, cell.x) - offset,
    Math.min(previous.y, cell.y) - offset,
    Math.abs(previous.x - cell.x) + paint.size,
    Math.abs(previous.y - cell.y) + paint.size);

  if (lastCell) walkLine(lastCell, cell, (x, y) => paintCell(x, y, paint));
  else paintCell(cell.x, cell.y, paint);

  lastCell = cell;
  schedulePaintRedraw();
  if (paintDiagnostic) {
    const elapsed = performance.now() - stepStarted;
    paintDiagnostic.stepMs += elapsed;
    paintDiagnostic.maxStepMs = Math.max(paintDiagnostic.maxStepMs, elapsed);
    paintDiagnostic.steps++;
  }
}

function paintSamples(cells, paint) {
  const started = paintDiagnostic ? performance.now() : 0;
  for (const point of cells) paintTo(point, paint);
  if (paintDiagnostic) {
    const elapsed = performance.now() - started;
    paintDiagnostic.maxEventMs = Math.max(paintDiagnostic.maxEventMs, elapsed);
  }
}

let paintRedrawPending = false;
const paintRegions = new Map();
function markPaintRegion(x, y, width, height) {
  const left = Math.max(0, Math.floor(x));
  const top = Math.max(0, Math.floor(y));
  const right = Math.min(canvas.width, Math.ceil(x + width));
  const bottom = Math.min(canvas.height, Math.ceil(y + height));
  if (right <= left || bottom <= top) return;
  const size = HISTORY_TILE_SIZE;
  for (let ty = Math.floor(top / size) * size; ty < bottom; ty += size) {
    for (let tx = Math.floor(left / size) * size; tx < right; tx += size) {
      const key = `${tx},${ty}`;
      const x1 = Math.max(left, tx);
      const y1 = Math.max(top, ty);
      const x2 = Math.min(right, tx + size);
      const y2 = Math.min(bottom, ty + size);
      const region = paintRegions.get(key);
      if (region) {
        const edge = Math.max(region.x + region.width, x2);
        const floor = Math.max(region.y + region.height, y2);
        region.x = Math.min(region.x, x1);
        region.y = Math.min(region.y, y1);
        region.width = edge - region.x;
        region.height = floor - region.y;
      } else {
        paintRegions.set(key, {x: x1, y: y1, width: x2 - x1, height: y2 - y1});
      }
    }
  }
}
function flushPaintRedraw() {
  if (!paintRegions.size) return;
  const frameStarted = paintDiagnostic ? performance.now() : 0;
  const regions = [...paintRegions.values()];
  paintRegions.clear();
  for (const region of regions) {
    const started = paintDiagnostic ? performance.now() : 0;
    redraw(region);
    if (paintDiagnostic) {
      const elapsed = performance.now() - started;
      paintDiagnostic.redrawMs += elapsed;
      paintDiagnostic.maxRedrawMs = Math.max(paintDiagnostic.maxRedrawMs, elapsed);
      paintDiagnostic.redraws++;
    }
  }
  if (paintDiagnostic) {
    const finished = performance.now();
    paintDiagnostic.maxFrameMs = Math.max(paintDiagnostic.maxFrameMs, finished - frameStarted);
    if (paintDiagnostic.pointerStarted !== undefined && paintDiagnostic.firstRedraw === undefined) {
      paintDiagnostic.firstRedraw = finished - paintDiagnostic.pointerStarted;
    }
  }
}
function schedulePaintRedraw() {
  if (paintRedrawPending) return;
  paintRedrawPending = true;
  requestAnimationFrame(() => {
    paintRedrawPending = false;
    flushPaintRedraw();
  });
}

function fillAt(start, diagnostic = null) {
  if (!isSelected(start.x, start.y)) return false;

  if (selectionMask && selectionBounds) {
    return fillSelectedAt(start, diagnostic);
  }

  const layerCtx = selectedLayer.canvas.getContext("2d", {
    willReadFrequently: true
  });
  const width = canvas.width;
  const height = canvas.height;
  const readStarted = diagnostic ? performance.now() : 0;
  const image = layerCtx.getImageData(width, height, width, height);
  const timings = startFillTiming(diagnostic, readStarted);
  const data = image.data;
  const first = (start.y * width + start.x) * 4;
  const target = Array.from(data.slice(first, first + 4));
  const replacement = [
    parseInt(selectedColor.slice(1, 3), 16),
    parseInt(selectedColor.slice(3, 5), 16),
    parseInt(selectedColor.slice(5, 7), 16),
    255
  ];

  if (target.every((value, i) => value === replacement[i])) return false;

  // A whole visible region of one opaque color (or clear) needs no history
  // tiles. Verify every pixel and leave the 3×3 margins alone.
  if (!selectionMask && (target[3] === 0 || target[3] === 255)) {
    const pixels = new Uint32Array(data.buffer, data.byteOffset, width * height);
    const expected = target[3] === 0 ? 0 : pixels[first / 4];
    let index = 0;
    while (index < pixels.length && pixels[index] === expected) index++;
    if (index === pixels.length) {
      const previousColor = target[3] === 0 ? null :
        `#${target.slice(0, 3).map(value => value.toString(16).padStart(2, "0")).join("")}`;
      const action = {kind: "uniform-fill", size: width, height, layerIndex: selectedIndex(),
        previousColor, color: selectedColor, usedColors: [...usedColors]};
      writeFill(width * height, layerCtx, width, height, timings, context => {
        context.fillStyle = action.color;
        context.fillRect(width, height, width, height);
      });
      strokeHistory = null;
      undoHistory.push(action);
      clearRedoHistory();
      trimHistory(undoHistory);
      updateHistoryButtons();
      rememberUsedColor(action.color);
      redrawFill(diagnostic, timings);
      scheduleSave();
      return true;
    }
  }

  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  const tilesPerRow = Math.ceil(selectedLayer.canvas.width / HISTORY_TILE_SIZE);
  const savedTiles = new Uint8Array(tilesPerRow *
    Math.ceil(selectedLayer.canvas.height / HISTORY_TILE_SIZE));
  let head = 0;
  let tail = 0;
  const startIndex = start.y * width + start.x;
  queue[tail++] = startIndex;
  visited[startIndex] = 1;

  let changed = 0;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  while (head < tail) {
    const index = queue[head++];
    const x = index % width;
    const y = Math.floor(index / width);
    const offset = index * 4;

    if (!isSelected(x, y)) continue;
    if (!target.every((value, i) => data[offset + i] === value)) continue;

    const tile = Math.floor((y + height) / HISTORY_TILE_SIZE) * tilesPerRow +
      Math.floor((x + width) / HISTORY_TILE_SIZE);
    if (!savedTiles[tile]) {
      rememberStrokeTile(x, y);
      savedTiles[tile] = 1;
    }
    for (let i = 0; i < 4; i++) data[offset + i] = replacement[i];
    changed++;
    minX = Math.min(minX, x); minY = Math.min(minY, y);
    maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);

    const neighbors = [];
    if (x > 0) neighbors.push(index - 1);
    if (x < width - 1) neighbors.push(index + 1);
    if (y > 0) neighbors.push(index - width);
    if (y < height - 1) neighbors.push(index + width);

    for (const neighbor of neighbors) {
      if (!visited[neighbor]) {
        visited[neighbor] = 1;
        queue[tail++] = neighbor;
      }
    }
  }

  if (!changed) return false;
  const dirtyWidth = maxX - minX + 1, dirtyHeight = maxY - minY + 1;
  writeFill(changed, layerCtx, dirtyWidth, dirtyHeight, timings, context =>
    context.putImageData(image, width, height, minX, minY, dirtyWidth, dirtyHeight));
  finishStrokeHistory();
  rememberUsedColor(selectedColor);
  redrawFill(diagnostic, timings, {x: minX, y: minY, width: dirtyWidth, height: dirtyHeight});
  scheduleSave();
  return true;
}

function startFillTiming(diagnostic, readStarted) {
  if (!diagnostic) return null;
  const searchStarted = performance.now();
  return {read: searchStarted - readStarted, searchStarted};
}

function writeFill(changedPixels, originalContext, dirtyWidth, dirtyHeight, timings, applyFill) {
  const started = timings ? performance.now() : 0;
  const canvasReplaced = commitFill(originalContext, applyFill);
  if (timings) Object.assign(timings, {
    write: performance.now() - started, compute: started - timings.searchStarted,
    changedPixels, dirtyWidth, dirtyHeight, canvasReplaced
  });
}

function redrawFill(diagnostic, timings, region = null) {
  const started = timings ? performance.now() : 0;
  redraw(region);
  if (timings) {
    timings.redraw = performance.now() - started;
    globalThis.apaDiagnostics?.report(diagnostic, timings);
  }
}

function commitFill(originalContext, applyFill) {
  // In Art on 2K/4K, start each successful fill on a fresh backing canvas.
  // Copy the entire 3×3 area without a second pixel read or a PNG round-trip.
  if (ready && canvas.width >= 2048 && !originalContext.isContextLost?.()) {
    const layer = selectedLayer;
    const source = layer.canvas;
    try {
      const replacement = document.createElement("canvas");
      replacement.width = source.width;
      replacement.height = source.height;
      const context = replacement.getContext("2d");
      if (context && !context.isContextLost?.()) {
        context.drawImage(source, 0, 0);
        applyFill(context);
        if (!context.isContextLost?.()) {
          layer.canvas = replacement;
          return true;
        }
      }
    } catch (_) {
      // The original canvas has not been modified; use it as before.
    }
  }
  applyFill(originalContext);
  return false;
}

function fillSelectedAt(start, diagnostic = null) {
  const bounds = selectionBounds;
  const left = Math.max(0, bounds.left);
  const top = Math.max(0, bounds.top);
  const right = Math.min(canvas.width - 1, bounds.right);
  const bottom = Math.min(canvas.height - 1, bounds.bottom);
  if (start.x < left || start.x > right || start.y < top || start.y > bottom) return false;
  const width = right - left + 1;
  const height = bottom - top + 1;
  if (width <= 0 || height <= 0) return false;
  const context = selectedLayer.canvas.getContext("2d", {willReadFrequently: true});
  const readStarted = diagnostic ? performance.now() : 0;
  const image = context.getImageData(canvas.width + left, canvas.height + top, width, height);
  const timings = startFillTiming(diagnostic, readStarted);
  const data = image.data;
  const first = ((start.y - top) * width + start.x - left) * 4;
  const target = [data[first], data[first + 1], data[first + 2], data[first + 3]];
  const replacement = [
    parseInt(selectedColor.slice(1, 3), 16),
    parseInt(selectedColor.slice(3, 5), 16),
    parseInt(selectedColor.slice(5, 7), 16), 255
  ];
  if (target.every((value, i) => value === replacement[i])) return false;

  // The queue contains each pixel at most once. Pixels outside the selection
  // do not connect two disjoint selected regions.
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  const maskWidth = canvas.width * 3;
  let head = 0;
  let tail = 0;
  const origin = (start.y - top) * width + start.x - left;
  queue[tail++] = origin;
  visited[origin] = 1;
  let changed = 0;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  try {
    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = Math.floor(index / width);
      const absoluteX = left + x;
      const absoluteY = top + y;
      if (selectionMask[(absoluteY + canvas.height) * maskWidth + absoluteX + canvas.width] !== 1) continue;
      const offset = index * 4;
      if (!target.every((value, i) => data[offset + i] === value)) continue;
      rememberStrokeTile(absoluteX, absoluteY);
      for (let i = 0; i < 4; i++) data[offset + i] = replacement[i];
      changed++;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      for (const neighbor of [
        x > 0 ? index - 1 : -1,
        x + 1 < width ? index + 1 : -1,
        y > 0 ? index - width : -1,
        y + 1 < height ? index + width : -1
      ]) {
        if (neighbor >= 0 && !visited[neighbor]) {
          visited[neighbor] = 1;
          queue[tail++] = neighbor;
        }
      }
    }
    if (!changed) return false;
    const dirtyWidth = maxX - minX + 1, dirtyHeight = maxY - minY + 1;
    writeFill(changed, context, dirtyWidth, dirtyHeight, timings, targetContext =>
      targetContext.putImageData(image, canvas.width + left, canvas.height + top,
        minX, minY, dirtyWidth, dirtyHeight));
    finishStrokeHistory();
    rememberUsedColor(selectedColor);
    redrawFill(diagnostic, timings, {x: left + minX, y: top + minY,
      width: dirtyWidth, height: dirtyHeight});
    scheduleSave();
    return true;
  } finally {
    strokeHistory = null;
  }
}

function insidePolygon(x, y, points) {
  let inside = false;

  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];

    if ((a.y > y) !== (b.y > y) &&
        x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }

  return inside;
}

function buildSelection(end) {
  const diagnostic = globalThis.apaDiagnostics?.begin("select", canvas.width);
  try {
    buildSelectionTracked(end, diagnostic);
    globalThis.apaDiagnostics?.finish(diagnostic);
  } catch (error) {
    globalThis.apaDiagnostics?.finish(diagnostic, "error");
    throw error;
  }
}

function buildSelectionTracked(end, diagnostic) {
  const width = canvas.width;
  const height = canvas.height;
  globalThis.apaDiagnostics?.checkpoint(diagnostic, "compute");
  const mask = new Uint8Array(width * height * 9);
  const left = Math.min(startCell.x, end.x);
  const right = Math.max(startCell.x, end.x);
  const top = Math.min(startCell.y, end.y);
  const bottom = Math.max(startCell.y, end.y);
  const mode = selectionMode.value;
  selectionBounds = {
    left: Math.max(0, left), top: Math.max(0, top),
    right: Math.min(width - 1, right), bottom: Math.min(height - 1, bottom)
  };

  if (mode === "free" && freePath.length >= 3) {
    selectionBounds = freePath.reduce((bounds, point) => ({
      left: Math.min(bounds.left, Math.floor(point.x)),
      top: Math.min(bounds.top, Math.floor(point.y)),
      right: Math.max(bounds.right, Math.floor(point.x)),
      bottom: Math.max(bounds.bottom, Math.floor(point.y))
    }), {left: width - 1, top: height - 1, right: 0, bottom: 0});
    selectionBounds.left = Math.max(0, selectionBounds.left);
    selectionBounds.top = Math.max(0, selectionBounds.top);
    selectionBounds.right = Math.min(width - 1, selectionBounds.right);
    selectionBounds.bottom = Math.min(height - 1, selectionBounds.bottom);
  }

  if (mode === "free" && freePath.length < 3) {
    mask[(startCell.y + height) * (width * 3) + startCell.x + width] = 1;
  } else {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let inside = false;

        if (mode === "rect") {
          inside = x >= left && x <= right && y >= top && y <= bottom;
        } else if (mode === "ellipse") {
          const cx = (left + right + 1) / 2;
          const cy = (top + bottom + 1) / 2;
          const rx = (right - left + 1) / 2;
          const ry = (bottom - top + 1) / 2;
          inside = ((x + .5 - cx) / rx) ** 2 +
                   ((y + .5 - cy) / ry) ** 2 <= 1;
        } else {
          inside = insidePolygon(x + .5, y + .5, freePath);
        }

        if (inside) mask[(y + height) * (width * 3) + x + width] = 1;
      }
    }
  }

  selectionMask = mask;
  globalThis.apaDiagnostics?.checkpoint(diagnostic, "display");
  drawSelectionOutline();
  status.textContent = "Область выделена.";
}

function drawSelectionOutline() {
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  if (!selectionMask) return;
  const width = canvas.width;
  const height = canvas.height;
  const storageWidth = width * 3;
  const selected = (x, y) => {
    const sx = x + width;
    const sy = y + height;
    return sx >= 0 && sy >= 0 &&
      sx < storageWidth && sy < height * 3 &&
      selectionMask[sy * storageWidth + sx] === 1;
  };
  overlayCtx.fillStyle = "rgba(0, 210, 255, .9)";
  // Keep the border visible even when thousands of image pixels fit into a
  // few hundred screen pixels. Limit its size at high zoom.
  const displayWidth = canvas.getBoundingClientRect().width;
  const edge = Math.min(16, Math.max(.18, 2 * width / Math.max(1, displayWidth)));
  const bounds = selectionBounds || {left: 0, top: 0, right: width - 1, bottom: height - 1};
  for (let y = bounds.top; y <= bounds.bottom; y++) {
    for (let x = bounds.left; x <= bounds.right; x++) {
      if (!selected(x, y)) continue;
      if (!selected(x, y - 1))
        overlayCtx.fillRect(x, y, 1, edge);
      if (!selected(x, y + 1))
        overlayCtx.fillRect(x, y + 1 - edge, 1, edge);
      if (!selected(x - 1, y))
        overlayCtx.fillRect(x, y, edge, 1);
      if (!selected(x + 1, y))
        overlayCtx.fillRect(x + 1 - edge, y, edge, 1);
    }
  }
}
clearSelectionButton.addEventListener("click", () => {
  selectionMask = null;
  selectionBounds = null;
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
  status.textContent = "Выделение снято.";
});

function pickColor(cell) {
  redraw();
  const pixel = ctx.getImageData(cell.x, cell.y, 1, 1).data;

  if (!pixel[3]) {
    status.textContent = "Здесь прозрачный пиксель.";
    return;
  }

  const hex = "#" + [pixel[0], pixel[1], pixel[2]]
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");

  setSelectedColor(hex);
  chooseTool("pen");
  status.textContent = `Пипетка выбрала ${hex.toUpperCase()}.`;
}

function beginBrushStroke(event, cell, captureTarget, pointerStarted) {
  if (!selectedLayer.visible) {
    status.textContent = "Выбранный слой скрыт.";
    return;
  }
  paintDiagnostic = globalThis.apaDiagnostics?.begin("paint", canvas.width,
    tool === "eraser" ? "eraser" : "pen");
  if (paintDiagnostic) Object.assign(paintDiagnostic, {
    stepMs: 0, maxStepMs: 0, steps: 0, redrawMs: 0,
    maxRedrawMs: 0, redraws: 0, tileMs: 0, maxEventMs: 0, maxFrameMs: 0
  });
  try {
    const historyStarted = pointerStarted !== undefined && paintDiagnostic ? performance.now() : null;
    beginStrokeHistory();
    if (historyStarted !== null) paintDiagnostic.historySetup = performance.now() - historyStarted;
    // An older autosave timer must not start PNG encoding during this stroke.
    clearTimeout(saveTimer);
    saveTimer = null;
    activePaintContext = createPaintContext();
    drawing = true;
    activePointer = event.pointerId;
    lastCell = null;
    if (tool !== "eraser") rememberUsedColor(selectedColor);
    if (captureTarget === canvas) captureTarget.setPointerCapture(event.pointerId);
    globalThis.apaDiagnostics?.checkpoint(paintDiagnostic, "compute");
    paintTo(cell, activePaintContext);
    if (pointerStarted !== undefined && paintDiagnostic) {
      paintDiagnostic.pointerStarted = pointerStarted;
      paintDiagnostic.inputDelay = globalThis.apaDiagnostics?.inputDelay?.(event, pointerStarted);
      if (captureTarget === viewport) paintDiagnostic.outsideDownDelay = outsidePaintDownDelay;
    }
  } catch (error) {
    globalThis.apaDiagnostics?.finish(paintDiagnostic, "error");
    paintDiagnostic = null;
    throw error;
  }
}

function finishBrushStartTiming(pointerStarted) {
  if (pointerStarted === undefined || paintDiagnostic?.pointerStarted !== pointerStarted) return;
  paintDiagnostic.handler = performance.now() - pointerStarted;
  globalThis.apaDiagnostics?.observeFrames?.(paintDiagnostic, pointerStarted);
}

function paintBrushMove(event) {
  const coalesced = typeof event.getCoalescedEvents === "function"
    ? event.getCoalescedEvents() : [];
  const samples = coalesced.length ? [...coalesced, event] : [event];
  paintSamples(samples.map(cellFromPointer).filter(Boolean), activePaintContext);
}

canvas.addEventListener("pointerdown", (event) => {
  const pointerStarted = canvas.width >= 2048 && (tool === "pen" || tool === "eraser") &&
    globalThis.apaDiagnostics ? performance.now() : undefined;
  if (event.pointerType === "mouse" && event.button !== 0) return;

  const cell = cellFromPointer(event);
  if (!cell) return;

  viewport.focus();
  if (tool === "move") {
    movePointer = event.pointerId;
    moveCell = cell;
    moveStarted = false;
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }
  if (tool === "eyedropper") {
    pickColor(cell);
    event.preventDefault();
    return;
  }

  if (tool === "select") {
    drawing = true;
    activePointer = event.pointerId;
    startCell = cell;
    lastCell = cell;
    freePath = [{x: cell.x + .5, y: cell.y + .5}];
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();
    return;
  }

  if (!selectedLayer.visible) {
    status.textContent = "Выбранный слой скрыт.";
    return;
  }

  if (tool === "fill") {
    if (isSelected(cell.x, cell.y)) {
      const diagnostic = globalThis.apaDiagnostics?.begin("fill", canvas.width,
        selectionMask ? "selection" : "layer");
      try {
        beginStrokeHistory();
        const changed = fillAt(cell, diagnostic);
        if (!changed) strokeHistory = null;
        globalThis.apaDiagnostics?.finish(diagnostic);
      } catch (error) {
        strokeHistory = null;
        globalThis.apaDiagnostics?.finish(diagnostic, "error");
        throw error;
      }
    }
    event.preventDefault();
    return;
  }

  if (tool === "pen" || tool === "eraser") {
    beginBrushStroke(event, cell, canvas, pointerStarted);
  } else {
    rememberAction();
    clearTimeout(saveTimer);
    saveTimer = null;
    activePaintContext = createPaintContext();
    drawing = true;
    activePointer = event.pointerId;
    lastCell = null;
    rememberUsedColor(selectedColor);
    canvas.setPointerCapture(event.pointerId);
    paintTo(cell, activePaintContext);
  }
  event.preventDefault();
  finishBrushStartTiming(pointerStarted);
});

canvas.addEventListener("pointermove", (event) => {
  if (tool === "move" && event.pointerId === movePointer) {
    const cell = movePointerCell(event);
    const dx = cell.x - moveCell.x;
    const dy = cell.y - moveCell.y;
    if (dx || dy) {
      if (!moveDiagnostic) moveDiagnostic = globalThis.apaDiagnostics?.begin("move", canvas.width,
        selectionMask ? "selection" : "layer");
      try {
        if (!moveStarted) {
          globalThis.apaDiagnostics?.checkpoint(moveDiagnostic, "history");
          beginMoveHistory();
          moveStarted = true;
        }
        globalThis.apaDiagnostics?.checkpoint(moveDiagnostic, "compute");
        moveActivePixels(dx, dy);
        moveCell = cell;
      } catch (error) {
        globalThis.apaDiagnostics?.finish(moveDiagnostic, "error");
        moveDiagnostic = null;
        throw error;
      }
    }
    event.preventDefault();
    return;
  }
  if (!drawing || event.pointerId !== activePointer) return;

  const coalesced = typeof event.getCoalescedEvents === "function"
    ? event.getCoalescedEvents() : [];
  const samples = coalesced.length ? [...coalesced, event] : [event];
  const cells = samples.map(cellFromPointer).filter(Boolean);
  if (!cells.length) return;
  const cell = cells[cells.length - 1];

  if (tool === "select") {
    if (selectionMode.value === "free" &&
        (!lastCell || cell.x !== lastCell.x || cell.y !== lastCell.y)) {
      freePath.push({x: cell.x + .5, y: cell.y + .5});
    }
    lastCell = cell;
  } else {
    paintSamples(cells, activePaintContext);
  }

  event.preventDefault();
});

canvas.addEventListener("pointerup", (event) => {
  if (event.pointerId === movePointer) {
    finishStrokeHistory();
    finishLayerMove();
    layerMove = null;
    globalThis.apaDiagnostics?.finish(moveDiagnostic);
    moveDiagnostic = null;
    movePointer = null;
    moveCell = null;
    moveStarted = false;
    return;
  }
  if (!drawing || event.pointerId !== activePointer) return;

  if (tool === "select" && startCell) {
    buildSelection(cellFromPointer(event) || lastCell || startCell);
  } else if (tool === "pen" || tool === "eraser") {
    paintTo(cellFromPointer(event), activePaintContext);
  }

  stopDrawing();
});

function stopDrawing() {
  const wasDrawing = drawing && tool !== "select";
  if (movePointer !== null) finishStrokeHistory();
  finishLayerMove();
  layerMove = null;
  if (moveDiagnostic) globalThis.apaDiagnostics?.finish(moveDiagnostic);
  moveDiagnostic = null;
  if (strokeHistory?.rotation) finishStrokeHistory();
  movePointer = null;
  moveCell = null;
  moveStarted = false;
  drawing = false;
  activePointer = null;
  outsidePaintPointer = null;
  outsidePaintPosition = null;
  outsidePaintDownDelay = undefined;
  lastCell = null;
  activePaintContext = null;
  startCell = null;
  freePath = [];

  if (wasDrawing) {
    flushPaintRedraw();
    finishStrokeHistory();
    scheduleSave(true, false); // paintTo already invalidated the edited layer.
    if (paintDiagnostic) globalThis.apaDiagnostics?.report(paintDiagnostic, {
      compute: paintDiagnostic.stepMs, step: paintDiagnostic.maxStepMs,
      event: paintDiagnostic.maxEventMs,
      history: paintDiagnostic.tileMs, display: paintDiagnostic.redrawMs,
      redraw: paintDiagnostic.maxRedrawMs, frame: paintDiagnostic.maxFrameMs,
      input_delay: paintDiagnostic.inputDelay, handler: paintDiagnostic.handler,
      history_setup: paintDiagnostic.historySetup, first_redraw: paintDiagnostic.firstRedraw,
      outside_down_delay: paintDiagnostic.outsideDownDelay
    });
    globalThis.apaDiagnostics?.finish(paintDiagnostic);
  }
  paintDiagnostic = null;
}

canvas.addEventListener("pointercancel", stopDrawing);
canvas.addEventListener("pointercancel", () => {
  finishStrokeHistory();
  movePointer = null;
  moveCell = null;
  moveStarted = false;
});
canvas.addEventListener("lostpointercapture", () => {
  finishStrokeHistory();
  movePointer = null;
  moveCell = null;
  moveStarted = false;
});
canvas.addEventListener("lostpointercapture", stopDrawing);

const allowedExtensions = /\.(png|jpe?g|webp|bmp)$/i;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Не удалось прочитать файл."));
    reader.readAsDataURL(file);
  });
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(
      new Error("Не удалось открыть картинку.")
    );
    image.src = dataUrl;
  });
}

async function importImage(file) {
  if (!file || !allowedExtensions.test(file.name)) {
    throw new Error("Выбери PNG, JPG, WebP или BMP.");
  }

  if (file.size > 100 * 1024 * 1024) {
    throw new Error("Файл больше 100 МБ.");
  }

  const dataUrl = await readFileAsDataUrl(file);
  const image = await loadImage(dataUrl);

  if (!image.naturalWidth || !image.naturalHeight ||
      image.naturalWidth > 4096 || image.naturalHeight > 4096) {
    throw new Error("Размер картинки должен быть не больше 4096×4096.");
  }

  if (layers.length >= 20) {
    throw new Error("Можно создать не больше 20 слоёв.");
  }

  const layer = makeLayer(`Импорт: ${file.name.slice(0, 35)}`);
  const layerCtx = layer.canvas.getContext("2d");
  const scale = Math.min(
    canvas.width / image.naturalWidth,
    canvas.height / image.naturalHeight
  );
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const x = Math.floor((canvas.width - width) / 2);
  const y = Math.floor((canvas.height - height) / 2);

  layerCtx.imageSmoothingEnabled = false;
  layerCtx.drawImage(image, x + canvas.width, y + canvas.height, width, height);

  stopDrawing();
  rememberLayerImport(layer, image, x, y, width, height);
  layers.unshift(layer);
  selectedLayer = layer;
  redraw();
  renderLayers();
  scheduleSave();
  status.textContent = `${file.name} добавлен как новый слой.`;
}

async function importWithMessage(file) {
  status.textContent = "Открываю картинку...";
  const diagnostic = globalThis.apaDiagnostics?.begin("import", canvas.width);
  try {
    await importImage(file);
    globalThis.apaDiagnostics?.finish(diagnostic);
  } catch (error) {
    globalThis.apaDiagnostics?.finish(diagnostic, "error");
    status.textContent = `Не удалось добавить слой: ${error.message}`;
  }
}

importButton.addEventListener("click", () => fileInput.click());

fileInput.addEventListener("change", () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = "";
  if (file) importWithMessage(file);
});

// Перетаскивание остаётся дополнительным способом.
// Если Astra не передаёт файл во вкладку, работает кнопка выбора.
document.addEventListener("dragover", (event) => {
  if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
  event.preventDefault();
}, true);

document.addEventListener("drop", (event) => {
  if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
  event.preventDefault();

  const file = event.dataTransfer.files[0];
  if (file) importWithMessage(file);
  else status.textContent = "Нажми «Добавить рисунок как слой».";
}, true);

saveButton.addEventListener("click", async () => {
  saveButton.disabled = true;
  const diagnostic = globalThis.apaDiagnostics?.begin("export", canvas.width, "png");
  try {
    redraw();
    status.textContent = "Сохраняю PNG...";
    const dataUrl = canvas.toDataURL("image/png");
    globalThis.apaDiagnostics?.checkpoint(diagnostic, "write");
    const result = await astra.callBackend("save_png", {
      data_url: dataUrl
    });
    status.textContent = `PNG сохранён: ${result.path}`;
    globalThis.apaDiagnostics?.finish(diagnostic);
  } catch (error) {
    status.textContent = `Не удалось сохранить PNG: ${error.message}`;
    globalThis.apaDiagnostics?.finish(diagnostic, "error");
  } finally {
    saveButton.disabled = false;
  }
});

/* Проекты: сохраняем каждый слой отдельно, поэтому PNG-экспорт
   не заменяет файл проекта. */

const artPngCache = new Map();
// Promise identity tracks the exact PNG revision; weak keys in the upload
// baseline do not keep evicted PNGs alive.
const artSnapshotPngs = new WeakMap();
const ART_PNG_CACHE_CHARS = 64 * 1024 * 1024;
let artPngCacheProjectId = null;

function invalidateArtPng(layerCanvas) {
  if (layerCanvas) artPngCache.delete(layerCanvas);
  else artPngCache.clear();
}

function retainArtPng(layerCanvas, entry, data) {
  if (data.length > ART_PNG_CACHE_CHARS) {
    artPngCache.delete(layerCanvas);
    return;
  }
  entry.data = data;
  entry.chars = data.length;
  let total = [...artPngCache.values()].reduce((sum, item) => sum + item.chars, 0);
  for (const [key, item] of artPngCache) {
    if (total <= ART_PNG_CACHE_CHARS) break;
    if (!item.chars) continue;
    artPngCache.delete(key);
    total -= item.chars;
  }
}

function seedArtPngCache(id, restored, sources, images) {
  invalidateArtPng();
  artPngCacheProjectId = id;
  const indices = new WeakMap();
  let needsMigration = false;
  restored.forEach(({canvas}, index) => {
    const data = sources[index].data;
    // Legacy PNGs only cover the center; never save one as a full layer.
    if (images[index].width !== canvas.width || images[index].height !== canvas.height ||
        typeof data !== "string" || !data.startsWith("data:image/png;base64,")) {
      needsMigration = true;
      return;
    }
    const entry = {result: Promise.resolve(data), chars: 0};
    artPngCache.set(canvas, entry);
    indices.set(entry.result, index);
    retainArtPng(canvas, entry, data);
  });
  return {indices, needsMigration};
}

function artPngForDeletion(layerCanvas) {
  if (!ready || !projectId) return null;
  if (artPngCacheProjectId !== projectId) {
    invalidateArtPng();
    artPngCacheProjectId = projectId;
    return null;
  }
  // Start one immutable snapshot immediately. Project save and history Undo
  // can then await the same Promise instead of calling toBlob twice.
  if (!artPngCache.has(layerCanvas)) cachedArtPng(layerCanvas, null);
  const entry = artPngCache.get(layerCanvas);
  return entry?.data ?? entry?.result?.catch(() => null) ?? null;
}

function cachedArtPng(layerCanvas, timings) {
  const previous = artPngCache.get(layerCanvas);
  if (previous) {
    if (timings) timings.cachedLayers++;
    return previous.result;
  }
  if (timings) timings.encodedLayers++;
  const entry = {chars: 0};
  artPngCache.set(layerCanvas, entry);
  entry.result = encodeProjectLayer(layerCanvas).then(data => {
    // An edit may invalidate this entry while the browser encodes the old PNG.
    if (artPngCache.get(layerCanvas) === entry) {
      retainArtPng(layerCanvas, entry, data);
    }
    return data;
  }).catch(error => {
    if (artPngCache.get(layerCanvas) === entry) artPngCache.delete(layerCanvas);
    throw error;
  });
  return entry.result;
}

function projectPngDataUrl(blob) {
  return new Promise((resolve, reject) => {
    if (!blob?.size) {
      reject(new Error("Не удалось закодировать слой проекта в PNG."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("Не удалось прочитать PNG слоя."));
    reader.onabort = () => reject(new Error("Чтение PNG слоя прервано."));
    reader.readAsDataURL(blob);
  });
}

function encodeProjectLayer(canvas) {
  return new Promise(resolve => canvas.toBlob(resolve, "image/png")).then(projectPngDataUrl);
}

async function projectData(timings = null) {
  if (artPngCacheProjectId !== projectId) {
    invalidateArtPng();
    artPngCacheProjectId = projectId;
  }
  // Deletion can leave a PNG keyed by a detached canvas. Don't keep that
  // canvas alive after the next save, particularly after disk-backed Undo.
  const liveCanvases = new Set(layers.map(layer => layer.canvas));
  for (const layerCanvas of artPngCache.keys()) {
    const entry = artPngCache.get(layerCanvas);
    // A detached layer can still have an in-flight snapshot consumed by
    // history/cache_delete. Remove it only after the Promise has settled.
    if (!liveCanvases.has(layerCanvas) && entry?.data) artPngCache.delete(layerCanvas);
  }
  const data = {
    id: projectId,
    name: projectName,
    size: canvas.width,
    selectedIndex: selectedIndex(),
    nextLayerNumber,
    selectedColor,
    usedColors: [...usedColors]
  };
  // toBlob captures the bitmap at invocation, not on completion.
  // Start every snapshot before yielding, so edits cannot mix revisions.
  if (timings) {
    timings.cachedLayers = 0;
    timings.encodedLayers = 0;
  }
  const started = timings ? performance.now() : 0;
  const pngs = layers.map(({canvas}) => cachedArtPng(canvas, timings));
  const snapshots = layers.map(async ({name, visible, opacity}, index) => ({
    name, visible, opacity, data: await pngs[index]
  }));
  const dispatched = timings ? performance.now() : 0;
  if (timings) timings.snapshot_sync = dispatched - started;
  const encodedLayers = await Promise.allSettled(snapshots);
  if (timings) timings.png_wait = performance.now() - dispatched;
  const failure = encodedLayers.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  data.layers = encodedLayers.map(result => result.value);
  artSnapshotPngs.set(data, pngs);
  return data;
}

function scheduleSave(changed = true, invalidateAll = true) {
  // Bulk or unclassified edits must never reuse a stale image.
  if (changed && invalidateAll) invalidateArtPng();
  if (!ready || !projectId) return;
  if (changed) projectRevision++;
  clearTimeout(saveTimer);
  const quietMs = 1000;
  const hoverDeadline = performance.now() + 15000;
  const scheduledId = projectId;
  const attempt = () => {
    saveTimer = null;
    if (!ready || projectId !== scheduledId) return;
    // Starting PNG snapshots can still be costly on 4K; wait for idle input.
    if (drawing || panning || outsidePaintPointer !== null || pendingProjectId) {
      saveTimer = setTimeout(attempt, 3000);
      return;
    }
    // Only expensive cache misses need a quiet window. Do not indefinitely
    // postpone a save just because the cursor keeps moving over the editor.
    const now = performance.now();
    const wait = Math.min(hoverDeadline - now, lastArtPointerActivity + quietMs - now);
    if (wait > 0 && canvas.width >= 2048 && (artPngCacheProjectId !== projectId ||
        layers.some(layer => !artPngCache.has(layer.canvas)))) {
      saveTimer = setTimeout(attempt, Math.ceil(wait));
      return;
    }
    saveNow().catch((error) => {
      status.textContent = `Не удалось сохранить проект: ${error.message}`;
    });
  };
  saveTimer = setTimeout(attempt, 3000);
}

async function saveProjectChunked(data, timings = null) {
  const pngs = artSnapshotPngs.get(data);
  const base = saveProjectChunked.base;
  if (pngs && base?.id === data.id) {
    let reused = 0;
    const layers = data.layers.map((layer, index) => {
      const fromLayer = base.indices.get(pngs[index]);
      if (fromLayer === undefined) return layer;
      reused++;
      const {data: _png, ...metadata} = layer;
      return {...metadata, fromLayer};
    });
    if (reused) {
      const result = await uploadArtProject({...data, layers}, timings, base.version);
      if (result?.needFull !== true) {
        if (result?.ok !== true) throw new Error("Не удалось записать проект.");
        rememberArtUpload(data, pngs, result);
        if (timings) timings.delta_upload = timings.upload_wait;
        return result;
      }
      if (timings) timings.delta_fallback = timings.upload_wait + timings.json_sync;
    }
  }
  const result = await uploadArtProject(data, timings);
  if (result?.ok !== true) throw new Error("Не удалось записать проект.");
  rememberArtUpload(data, pngs, result);
  return result;
}

function rememberArtUpload(data, pngs, result) {
  saveProjectChunked.base = pngs && result?.ok === true && /^[a-f0-9]{64}$/.test(result.version)
    ? {id: data.id, version: result.version, indices: new WeakMap(pngs.map((png, index) => [png, index]))}
    : null;
}

async function uploadArtProject(data, timings, baseVersion) {
  const uploadStarted = timings ? performance.now() : 0;
  const started = await astra.callBackend("begin_project_upload", {});
  const chunkSize = Number(started.chunkChars) || 2400000;
  const jsonStarted = timings ? performance.now() : 0;
  const text = JSON.stringify(data);
  if (timings) timings.json_sync = performance.now() - jsonStarted;
  for (let offset = 0; offset < text.length; offset += chunkSize) {
    await astra.callBackend("append_project_upload", {
      token: started.token,
      chunk: text.slice(offset, offset + chunkSize)
    });
  }
  const result = await astra.callBackend("finish_project_upload", {token: started.token,
    ...(baseVersion !== undefined ? {baseVersion} : {})});
  if (timings) timings.upload_wait = performance.now() - uploadStarted - timings.json_sync;
  return result;
}

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;

  if (savedProjectId === projectId && savedRevision === projectRevision) {
    return saveQueue;
  }
  if (pendingProjectId === projectId && pendingRevision === projectRevision) {
    return saveQueue;
  }

  const diagnostic = globalThis.apaDiagnostics?.begin("save", canvas.width, "art");
  const timings = diagnostic ? {} : null;
  const revision = projectRevision;
  const id = projectId;
  // Capture now, even if a previous upload is still queued. Handle encoding
  // errors immediately, but let the queue surface them in request order.
  const encoded = projectData(timings).then(data => {
    globalThis.apaDiagnostics?.checkpoint(diagnostic, "write");
    return {ok: true, data};
  }).catch(error => ({ok: false, error}));
  pendingProjectId = id;
  pendingRevision = revision;

  saveQueue = saveQueue.catch(() => {}).then(async () => {
    const result = await encoded;
    if (!result.ok) throw result.error;
    await saveProjectChunked(result.data, timings);
    if (projectId === id) {
      savedProjectId = id;
      savedRevision = revision;
    }
    globalThis.apaDiagnostics?.report(diagnostic, timings);
    globalThis.apaDiagnostics?.finish(diagnostic);
  }).catch((error) => {
    globalThis.apaDiagnostics?.report(diagnostic, timings);
    globalThis.apaDiagnostics?.finish(diagnostic, "error");
    throw error;
  }).finally(() => {
    if (pendingProjectId === id && pendingRevision === revision) {
      pendingProjectId = null;
      pendingRevision = -1;
    }
  });

  return saveQueue;
}

function renderGallery(items) {
  galleryElement.replaceChildren();

  if (!items.length) {
    galleryElement.textContent = "Проектов пока нет.";
    return;
  }

  for (const item of items) {
    const row = document.createElement("div");
    row.className = "gallery-row";
    row.classList.toggle("active", item.id === projectId);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "gallery-name";
    button.textContent = `${item.name} — ${item.size}×${item.size}`;
    button.title = "Открыть проект";
    button.addEventListener("click", async () => {
      if (item.id === projectId) return;

      button.disabled = true;
      status.textContent = "Сохраняю текущий проект...";

      try {
        await saveNow();
        await openProject(item.id, null, item.size);
      } catch (error) {
        status.textContent = `Не удалось открыть проект: ${error.message}`;
      } finally {
        button.disabled = false;
      }
    });

    row.appendChild(button);
    galleryElement.appendChild(row);
  }
}

async function refreshGallery() {
  const result = await astra.callBackend("list_projects", {});
  renderGallery(result.projects || []);
}

function decodeLayer(data) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Повреждено изображение слоя."));
    image.src = data;
  });
}

async function applyProject(project, timings = null) {
  const validSizes = [8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];

  if (!project || !validSizes.includes(project.size) ||
      !Array.isArray(project.layers) ||
      project.layers.length < 1 || project.layers.length > 20) {
    throw new Error("Файл проекта повреждён.");
  }

  // Сначала загружаем все изображения. Если одно повреждено,
  // текущий открытый проект останется на экране.
  const decodeStarted = timings ? performance.now() : 0;
  const images = await Promise.all(
    project.layers.map((layer) => decodeLayer(layer.data))
  );
  const restoreStarted = timings ? performance.now() : 0;
  if (timings) timings.decode = restoreStarted - decodeStarted;

  const restored = project.layers.map((layer, index) => {
    const image = document.createElement("canvas");
    image.width = project.size * 3; image.height = project.size * 3; const source = images[index]; if (source.width === project.size && source.height === project.size) { image.getContext("2d").drawImage(source, project.size, project.size); } else if (source.width === project.size * 3 && source.height === project.size * 3) { image.getContext("2d").drawImage(source, 0, 0); } else { throw new Error("Недопустимый размер изображения слоя."); }

    return {
      name: String(layer.name || `Слой ${index + 1}`).slice(0, 80),
      canvas: image,
      visible: layer.visible !== false,
      opacity: Math.max(
        0, Math.min(100, Number(layer.opacity) || 0)
      )
    };
  });

  ready = false;
  clearTimeout(saveTimer);
  saveTimer = null;
  stopDrawing();
  clearAllHistory();

  projectId = project.id;
  savedProjectId = null;
  savedRevision = -1;
  pendingProjectId = null;
  pendingRevision = -1;
  projectName = String(project.name || "Без названия").slice(0, 80);
  projectNameElement.textContent = `Открыт: ${projectName}`;

  canvas.width = project.size;
  canvas.height = project.size;
  overlay.width = project.size;
  overlay.height = project.size;
  sizeSelect.value = String(project.size);

  layers = restored;
  selectedLayer = layers[
    Math.max(0, Math.min(
      layers.length - 1, Number(project.selectedIndex) || 0
    ))
  ];
  nextLayerNumber = Number(project.nextLayerNumber) || layers.length + 1;
  usedColors = Array.isArray(project.usedColors)
    ? project.usedColors
        .filter((color) => /^#[0-9a-f]{6}$/i.test(color))
        .slice(0, 45)
    : [];

  const color = /^#[0-9a-f]{6}$/i.test(project.selectedColor || "")
    ? project.selectedColor
    : "#ff0000";
  setSelectedColor(color);

  selectionMask = null;
  selectionBounds = null;
  overlayCtx.clearRect(0, 0, overlay.width, overlay.height);

  const redrawStarted = timings ? performance.now() : 0;
  if (timings) timings.restore = redrawStarted - restoreStarted;
  redraw(null, timings);
  const panelsStarted = timings ? performance.now() : 0;
  if (timings) timings.redraw = panelsStarted - redrawStarted;
  renderLayers();
  const controlsStarted = timings ? performance.now() : 0;
  if (timings) timings.layer_list = controlsStarted - panelsStarted;
  updateToolButtons();
  updateHistoryButtons();
  updateGrid();
  const cacheStarted = timings ? performance.now() : 0;
  if (timings) timings.editor_controls = cacheStarted - controlsStarted;
  const opened = seedArtPngCache(projectId, restored, project.layers, images);
  if (timings) {
    const displayFinished = performance.now();
    timings.png_cache_seed = displayFinished - cacheStarted;
    timings.display = displayFinished - panelsStarted;
  }
  ready = true;
  return opened;
}

async function openProject(id, listedProjects = null, size, listMs) {
  const diagnostics = globalThis.apaDiagnostics;
  const started = performance.now();
  const diagnostic = diagnostics?.begin("open", size, "art");
  const timings = diagnostic ? {project_list: listMs} : null;
  let outcome = "error";
  try {
    await loadArtProject(id, listedProjects, timings);
    outcome = "finish";
  } finally {
    diagnostics?.report(diagnostic, timings);
    diagnostics?.finish(diagnostic, outcome);
    if (outcome === "finish") {
      const openedLayers = layers;
      diagnostics?.observeFrames?.(diagnostic, started, () => layers === openedLayers);
    }
  }
}

async function loadArtProject(id, listedProjects, timings) {
  let phaseStarted = timings ? performance.now() : 0;
  const result = await astra.callBackend("load_project", {id});
  if (timings) timings.project_load = performance.now() - phaseStarted;
  const {indices, needsMigration} = await applyProject(result.project, timings);
  saveProjectChunked.base = null;
  const requiresSave = needsMigration || !/^[a-f0-9]{64}$/.test(result.version);
  if (timings) phaseStarted = performance.now();
  if (requiresSave) {
    // Old layer images still need to be saved as full working canvases.
    await saveNow();
    if (timings) timings.migration = performance.now() - phaseStarted;
  } else {
    saveProjectChunked.base = {id, version: result.version, indices};
    savedProjectId = id;
    savedRevision = projectRevision;
    // Set the active marker only after the file has been decoded and applied.
    const activation = await astra.callBackend("activate_project", {id});
    if (activation?.ok !== true) throw new Error("Не удалось отметить проект активным.");
    if (timings) timings.activate = performance.now() - phaseStarted;
  }
  if (timings) phaseStarted = performance.now();
  if (listedProjects && !requiresSave) {
    renderGallery(listedProjects);
  } else await refreshGallery();
  if (timings) timings.gallery = performance.now() - phaseStarted;
  status.textContent = `Открыт проект «${projectName}».`;
}

function startEmptyProject(name) {
  ready = false;
  clearTimeout(saveTimer);
  saveTimer = null;

  projectId = newId();
  savedProjectId = null;
  savedRevision = -1;
  pendingProjectId = null;
  pendingRevision = -1;
  projectName = name;
  projectNameElement.textContent = `Открыт: ${projectName}`;

  canvas.width = 64;
  canvas.height = 64;
  overlay.width = 64;
  overlay.height = 64;
  sizeSelect.value = "64";
  selectionMask = null;
  selectionBounds = null;
  usedColors = [];
  layers = [];
  nextLayerNumber = 1;
  selectedLayer = makeLayer();
  layers.push(selectedLayer);
  clearAllHistory();

  redraw();
  renderLayers();
  renderUsedColors();
  updateHistoryButtons();
  updateGrid();
  ready = true;
}

newProjectButton.addEventListener("click", async () => {
  newProjectButton.disabled = true;
  status.textContent = "Сохраняю текущий проект...";

  try {
    await saveNow();

    const gallery = await astra.callBackend("list_projects", {});
    const number = (gallery.projects || []).length + 1;

    startEmptyProject(`Проект ${number}`);
    resetView();
    await saveNow();
    await refreshGallery();

    status.textContent =
      "Создан новый проект. Предыдущий остался в галерее.";
  } catch (error) {
    status.textContent =
      `Новый проект не создан: ${error.message}`;
  } finally {
    newProjectButton.disabled = false;
  }
});

saveProjectButton.addEventListener("click", async () => {
  saveProjectButton.disabled = true;
  status.textContent = "Сохраняю проект...";

  try {
    await saveNow();
    await refreshGallery();
    status.textContent =
      `Проект «${projectName}» сохранён.`;
  } catch (error) {
    status.textContent =
      `Не удалось сохранить проект: ${error.message}`;
  } finally {
    saveProjectButton.disabled = false;
  }
});

/* Масштаб и перемещение меняют только вид редактора,
   размеры PNG и пикселей проекта не меняются. */

function updateView() {
  canvasWrap.style.width = `${512 * zoom}px`;
  canvasWrap.style.transform =
    `translate(-50%, -50%) translate(${panX}px, ${panY}px)`;
  zoomInput.value = String(Math.round(zoom * 100));
  zoomValue.textContent = `${Math.round(zoom * 100)}%`;
  updateGrid();
}

function setZoom(percent) {
  zoom = Math.max(0.25, Math.min(8, percent / 100));
  updateView();
}

function resetView() {
  zoom = 1;
  panX = 0;
  panY = 0;
  updateView();
}

zoomInput.addEventListener("input", () => {
  setZoom(Number(zoomInput.value));
});

$("reset-view").addEventListener("click", resetView);

function noteArtPointerActivity() {
  lastArtPointerActivity = performance.now();
}
for (const type of ["pointerenter", "pointermove", "pointerdown", "pointerup", "wheel"]) {
  viewport.addEventListener(type, noteArtPointerActivity, {passive: true, capture: true});
}

viewport.addEventListener("wheel", (event) => {
  event.preventDefault();
  setZoom(zoom * 100 + (event.deltaY < 0 ? 25 : -25));
}, {passive: false});

viewport.addEventListener("pointerdown", (event) => {
  if (event.button !== 1) return;

  event.preventDefault();
  viewport.focus();
  panning = true;
  panPointer = event.pointerId;
  panStartX = event.clientX;
  panStartY = event.clientY;
  viewport.setPointerCapture(event.pointerId);
  viewport.style.cursor = "grabbing";
});

viewport.addEventListener("pointerdown", (event) => {
  if (event.target === canvas || event.button !== 0 ||
      (tool !== "pen" && tool !== "eraser") ||
      drawing || outsidePaintPointer !== null) return;
  outsidePaintDownDelay = canvas.width >= 2048
    ? globalThis.apaDiagnostics?.inputDelay?.(event, performance.now()) : undefined;
  viewport.focus();
  outsidePaintPointer = event.pointerId;
  outsidePaintPosition = {clientX: event.clientX, clientY: event.clientY};
  viewport.setPointerCapture(event.pointerId);
  event.preventDefault();
});

viewport.addEventListener("pointermove", (event) => {
  if (event.pointerId !== outsidePaintPointer) return;
  const pointerStarted = !drawing && canvas.width >= 2048 && globalThis.apaDiagnostics
    ? performance.now() : undefined;
  if (!drawing) {
    if (tool !== "pen" && tool !== "eraser") {
      outsidePaintPointer = null;
      outsidePaintPosition = null;
      outsidePaintDownDelay = undefined;
      return;
    }
    const coalesced = typeof event.getCoalescedEvents === "function"
      ? event.getCoalescedEvents() : [];
    const samples = coalesced.length ? [...coalesced, event] : [event];
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i];
      const cell = cellFromPointer(sample);
      if (cell) {
        beginBrushStroke(event, brushEntryCell(outsidePaintPosition, sample), viewport, pointerStarted);
        if (drawing) paintTo(cell, activePaintContext);
      } else {
        outsidePaintPosition = {clientX: sample.clientX, clientY: sample.clientY};
      }
      if (drawing) {
        // Process the remaining samples without waiting for another event.
        for (let j = i + 1; j < samples.length; j++) {
          const next = cellFromPointer(samples[j]);
          if (next) paintTo(next, activePaintContext);
        }
        break;
      }
    }
  } else {
    paintBrushMove(event);
  }
  event.preventDefault();
  finishBrushStartTiming(pointerStarted);
});

viewport.addEventListener("pointerup", (event) => {
  if (event.pointerId !== outsidePaintPointer) return;
  const pointerStarted = !drawing && canvas.width >= 2048 && globalThis.apaDiagnostics
    ? performance.now() : undefined;
  if (!drawing && (tool === "pen" || tool === "eraser")) {
    const cell = cellFromPointer(event);
    if (cell) {
      beginBrushStroke(event, brushEntryCell(outsidePaintPosition, event), viewport, pointerStarted);
      if (drawing) paintTo(cell, activePaintContext);
    }
  }
  if (drawing && event.pointerId === activePointer) {
    paintTo(cellFromPointer(event), activePaintContext);
    finishBrushStartTiming(pointerStarted);
    stopDrawing();
  } else {
    outsidePaintPointer = null;
    outsidePaintPosition = null;
    outsidePaintDownDelay = undefined;
  }
});

function cancelOutsidePaint(event) {
  if (event.pointerId !== outsidePaintPointer) return;
  if (drawing && event.pointerId === activePointer) stopDrawing();
  outsidePaintPointer = null;
  outsidePaintPosition = null;
  outsidePaintDownDelay = undefined;
}
viewport.addEventListener("pointercancel", cancelOutsidePaint);
viewport.addEventListener("lostpointercapture", cancelOutsidePaint);

viewport.addEventListener("pointermove", (event) => {
  if (!panning || event.pointerId !== panPointer) return;

  panX += event.clientX - panStartX;
  panY += event.clientY - panStartY;
  panStartX = event.clientX;
  panStartY = event.clientY;
  updateView();
});

function stopPanning() {
  panning = false;
  panPointer = null;
  viewport.style.cursor = "";
}

viewport.addEventListener("pointerup", stopPanning);
viewport.addEventListener("pointercancel", stopPanning);
viewport.addEventListener("lostpointercapture", stopPanning);

viewport.addEventListener("auxclick", (event) => {
  if (event.button === 1) event.preventDefault();
});

// Ephemeral, per document. Return to a retained iframe does not rerun main.js.
const startupPage = (() => {
  try {
    return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)),
      byte => byte.toString(16).padStart(2, "0")).join("");
  } catch { return null; }
})();

async function start() {
  setSelectedColor("#ff0000");
  updateToolButtons();
  updateHistoryButtons();
  resetView();

  try {
    const listStarted = performance.now();
    const result = await astra.callBackend("list_projects", startupPage ? {startupPage} : {});
    const listMs = performance.now() - listStarted;
    const items = result.projects || [];
    const active = items.find(
      (item) => item.id === result.activeId
    );

    if (active) {
      await openProject(active.id, items, active.size, listMs);
    } else {
      startEmptyProject(`Проект ${items.length + 1}`);
      await saveNow();
      await refreshGallery();
      status.textContent = "Новый проект создан и сохранён.";
    }
  } catch (error) {
    ready = false;
    status.textContent =
      `Не удалось открыть проекты: ${error.message}`;
  }
}

start();