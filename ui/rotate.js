"use strict";
(() => {
  const canvas = document.getElementById("canvas");
  const tools = document.getElementById("tools");
  const status = document.getElementById("status");
  const wrap = document.getElementById("canvas-wrap");

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "⟳ Поворот";
  tools.appendChild(button);

  const panel = document.createElement("div");
  panel.hidden = true;
  panel.style.cssText = "margin:14px 0;text-align:center";
  panel.innerHTML = '<div>Угол: <span id="rotation-angle">0°</span></div>';

  const dial = document.createElement("div");
  dial.style.cssText =
    "position:relative;width:130px;height:130px;margin:10px auto;" +
    "border:2px solid #ddd;border-radius:50%;cursor:crosshair;" +
    "touch-action:none;background:" +
    "linear-gradient(90deg,transparent 49%,#888 49%,#888 51%,transparent 51%)," +
    "linear-gradient(transparent 49%,#888 49%,#888 51%,transparent 51%),#30343d";

  const hand = document.createElement("div");
  hand.style.cssText =
    "position:absolute;left:50%;top:12px;width:3px;height:53px;" +
    "background:#61d9ff;transform-origin:50% 53px;pointer-events:none";
  dial.appendChild(hand);
  panel.appendChild(dial);
  const applyWholeLayer = document.createElement("button");
  applyWholeLayer.type = "button";
  applyWholeLayer.textContent = "Применить поворот всего слоя 4K";
  applyWholeLayer.hidden = true;
  panel.appendChild(applyWholeLayer);
  tools.insertAdjacentElement("afterend", panel);

  const marker = document.createElement("div");
  marker.style.cssText =
    "position:absolute;left:50%;top:50%;width:12px;height:12px;" +
    "border:2px solid #61d9ff;border-radius:50%;" +
    "transform:translate(-50%,-50%);pointer-events:none;display:none";
  wrap.appendChild(marker);

  let angle = 0;
  let center = {
    x: canvas.width / 2,
    y: canvas.height / 2
  };
  let dialPointer = null;
  let session = null;
  let floatingSelection = null;
  let deferredRotation = null;
  let pendingWholeLayer = null;
  let pendingAngle = null;
  let rotationFrame = null;
  // Above this size the synchronous 3x3 ImageData copies can freeze Astra.
  const MAX_ROTATION_STORAGE_PIXELS = 2048 * 2048 * 9;
  const rotationClock = () => typeof performance !== "undefined" && performance.now
    ? performance.now() : Date.now();

  function cancelRotationFrame() {
    if (rotationFrame !== null) cancelAnimationFrame(rotationFrame);
    rotationFrame = null;
    pendingAngle = null;
  }

  function setDisplayedAngle(value) {
    angle = value;
    hand.style.transform = `rotate(${angle}deg)`;
    panel.querySelector("#rotation-angle").textContent = `${angle}°`;
  }

  function refresh() {
    const active = tool === "rotate";
    button.classList.toggle("selected", active);
    panel.hidden = !active;
    marker.style.display = active ? "block" : "none";
    if (!active) {
      cancelRotationFrame();
      session = null;
      floatingSelection = null;
      deferredRotation = null;
      pendingWholeLayer = null;
      applyWholeLayer.hidden = true;
    }
  }

  button.addEventListener("click", () => {
    chooseTool("rotate");
    cancelRotationFrame();
    deferredRotation = null;
    pendingWholeLayer = null;
    applyWholeLayer.hidden = true;
    dialPointer = null;
    session = null;
    setDisplayedAngle(0);
    refresh();
    status.textContent =
      "Щёлкни на холсте для выбора центра, затем вращай круг.";
  });

  document.addEventListener("click", () => queueMicrotask(refresh));

  canvas.addEventListener("pointerdown", (event) => {
    if (tool !== "rotate") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();

    const cell = cellFromPointer(event);
    if (!cell) return;
    cancelRotationFrame();
    deferredRotation = null;
    pendingWholeLayer = null;
    applyWholeLayer.hidden = true;
    dialPointer = null;
    center = { x: cell.x + 0.5, y: cell.y + 0.5 };
    marker.style.left = `${center.x / canvas.width * 100}%`;
    marker.style.top = `${center.y / canvas.height * 100}%`;
    session = null;
    setDisplayedAngle(0);
    status.textContent = "Центр поворота установлен.";
  }, true);

  function beginSession() {
    const image = selectedLayer.canvas;
    const width = image.width;
    const height = image.height;
    if (width * height > MAX_ROTATION_STORAGE_PIXELS && selectionMask) {
      if (selectionMask.length !== width * height) {
        throw new Error("Размер выделения не совпадает с размером слоя.");
      }
      if (!selectionBounds) {
        throw new Error("Выделение вне видимой области. Сначала выдели область на холсте.");
      }
      const left = Math.max(0, canvas.width + selectionBounds.left);
      const top = Math.max(0, canvas.height + selectionBounds.top);
      const right = Math.min(width - 1, canvas.width + selectionBounds.right);
      const bottom = Math.min(height - 1, canvas.height + selectionBounds.bottom);
      if (right < left || bottom < top) {
        throw new Error("Границы выделения находятся вне слоя.");
      }
      const timings = {};
      let checkpoint = rotationClock();
      const sourceCanvas = document.createElement("canvas");
      sourceCanvas.width = right - left + 1;
      sourceCanvas.height = bottom - top + 1;
      const sourceCtx = sourceCanvas.getContext("2d", {willReadFrequently: true});
      const floating = floatingSelection?.layer === selectedLayer &&
        floatingSelection.mask === selectionMask ? floatingSelection : null;
      if (floating) {
        sourceCtx.drawImage(floating.fragment, floating.left - left,
          floating.top - top);
      } else {
        sourceCtx.drawImage(image, left, top, sourceCanvas.width, sourceCanvas.height,
          0, 0, sourceCanvas.width, sourceCanvas.height);
      }
      timings.copy = rotationClock() - checkpoint;
      checkpoint = rotationClock();
      const original = sourceCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
      timings.sourceRead = rotationClock() - checkpoint;
      if (floating) {
        sourceCtx.clearRect(0, 0, sourceCanvas.width, sourceCanvas.height);
        sourceCtx.drawImage(image, left, top, sourceCanvas.width, sourceCanvas.height,
          0, 0, sourceCanvas.width, sourceCanvas.height);
      }
      const background = floating
        ? sourceCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height)
        : new ImageData(new Uint8ClampedArray(original.data),
          original.width, original.height);
      if (floating) {
        const backing = floating.backing.getContext("2d", {willReadFrequently: true})
          .getImageData(0, 0, floating.backing.width, floating.backing.height);
        for (let y = top; y <= bottom; y++) {
          for (let x = left; x <= right; x++) {
            if (!selectionMask[y * width + x]) continue;
            const from = ((y - floating.top) * backing.width + x - floating.left) * 4;
            const to = ((y - top) * original.width + x - left) * 4;
            if (from < 0 || from + 3 >= backing.data.length) continue;
            background.data.set(backing.data.subarray(from, from + 4), to);
          }
        }
      }
      if (!floating) {
        for (let y = top; y <= bottom; y++) {
          for (let x = left; x <= right; x++) {
            if (selectionMask[y * width + x]) {
              const offset = ((y - top) * original.width + x - left) * 4;
              background.data.fill(0, offset, offset + 4);
            }
          }
        }
      }
      return {layer: selectedLayer, width, height, original, background, mask: selectionMask,
        left, top, right, bottom,
        cx: canvas.width + center.x, cy: canvas.height + center.y,
        remembered: false, bounded: true, rotatedMask: new Uint8Array(width * height),
        fragment: document.createElement("canvas"), timings};
    }
    const mask = selectionMask
      ? new Uint8Array(selectionMask) : null;

    if (mask && mask.length !== width * height) {
      throw new Error("Размер выделения не совпадает с размером слоя.");
    }

    const original = image.getContext("2d", {
      willReadFrequently: true
    }).getImageData(0, 0, width, height);
    const background = new Uint8ClampedArray(original.data);

    let left = width, top = height, right = -1, bottom = -1;
    for (let i = 0; i < width * height; i++) {
      const selected = mask ? mask[i] === 1 : original.data[i * 4 + 3] !== 0;
      if (!selected) continue;

      const x = i % width;
      const y = Math.floor(i / width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);

      if (mask) {
        const offset = i * 4;
        background[offset] = 0;
        background[offset + 1] = 0;
        background[offset + 2] = 0;
        background[offset + 3] = 0;
      }
    }

    if (!mask) background.fill(0);

    return {
      layer: selectedLayer,
      width,
      height,
      original,
      background,
      mask,
      left,
      top,
      right,
      bottom,
      cx: canvas.width + center.x,
      cy: canvas.height + center.y,
      remembered: false
    };
  }

  function composite(data, destination, source, from) {
    const alpha = source[from + 3] / 255;
    if (alpha === 0) return;

    if (alpha === 1) {
      for (let channel = 0; channel < 4; channel++) {
        data[destination + channel] = source[from + channel];
      }
      return;
    }

    const backAlpha = data[destination + 3] / 255;
    const resultAlpha = alpha + backAlpha * (1 - alpha);
    for (let channel = 0; channel < 3; channel++) {
      data[destination + channel] = Math.round(
        (source[from + channel] * alpha +
         data[destination + channel] * backAlpha * (1 - alpha)) /
        resultAlpha
      );
    }
    data[destination + 3] = Math.round(resultAlpha * 255);
  }

  function renderRotation(degrees) {
    const current = session;
    if (!current || current.layer !== selectedLayer) return;
    if (current.remembered && !strokeHistory?.rotation) {
      session = null;
      return;
    }
    if (!current.remembered && degrees === 0) return;
    if (!current.bounded && !current.diagnostic) {
      current.diagnostic = globalThis.apaDiagnostics?.begin("rotate", canvas.width);
    }
    if (current.bounded) {
      renderBoundedRotation(current, degrees);
      return;
    }

    if (!current.remembered) {
      globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "history");
      beginRotationHistory({left: current.left, top: current.top,
        right: current.right + 1, bottom: current.bottom + 1}, current.original);
      current.remembered = true;
    }

    const {
      width, height, original, background, mask,
      left, top, right, bottom, cx, cy
    } = current;
    globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "compute");
    const result = new Uint8ClampedArray(background);
    const rotatedMask = mask ? new Uint8Array(mask.length) : null;
    let visibleLeft = canvas.width, visibleTop = canvas.height;
    let visibleRight = -1, visibleBottom = -1;

    if (right >= left && bottom >= top) {
      const radians = degrees * Math.PI / 180;
      let cosine = Math.cos(radians);
      let sine = Math.sin(radians);
      if (degrees % 90 === 0) {
        cosine = Math.round(cosine);
        sine = Math.round(sine);
      }

      const corners = [
        [left, top], [right + 1, top],
        [left, bottom + 1], [right + 1, bottom + 1]
      ].map(([x, y]) => [
        cx + (x - cx) * cosine - (y - cy) * sine,
        cy + (x - cx) * sine + (y - cy) * cosine
      ]);

      const minX = Math.max(0,
        Math.floor(Math.min(...corners.map((point) => point[0])) - 1));
      const maxX = Math.min(width - 1,
        Math.ceil(Math.max(...corners.map((point) => point[0])) + 1));
      const minY = Math.max(0,
        Math.floor(Math.min(...corners.map((point) => point[1])) - 1));
      const maxY = Math.min(height - 1,
        Math.ceil(Math.max(...corners.map((point) => point[1])) + 1));
      rememberRotationRegion({left: minX, top: minY,
        right: maxX + 1, bottom: maxY + 1}, original);

      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const dx = x + 0.5 - cx;
          const dy = y + 0.5 - cy;
          const sx = Math.floor(cx + dx * cosine + dy * sine);
          const sy = Math.floor(cy - dx * sine + dy * cosine);
          if (sx < left || sx > right || sy < top || sy > bottom) continue;

          const sourceIndex = sy * width + sx;
          if (mask && !mask[sourceIndex]) continue;

          const destinationIndex = y * width + x;
          if (rotatedMask) {
            rotatedMask[destinationIndex] = 1;
            const logicalX = x - canvas.width;
            const logicalY = y - canvas.height;
            if (logicalX >= 0 && logicalX < canvas.width &&
                logicalY >= 0 && logicalY < canvas.height) {
              visibleLeft = Math.min(visibleLeft, logicalX);
              visibleTop = Math.min(visibleTop, logicalY);
              visibleRight = Math.max(visibleRight, logicalX);
              visibleBottom = Math.max(visibleBottom, logicalY);
            }
          }
          composite(result, destinationIndex * 4,
            original.data, sourceIndex * 4);
        }
      }
    }

    globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "write");
    current.layer.canvas.getContext("2d").putImageData(
      new ImageData(result, width, height), 0, 0
    );
    if (mask) {
      selectionMask = rotatedMask;
      selectionBounds = visibleRight >= visibleLeft
        ? {left: visibleLeft, top: visibleTop,
          right: visibleRight, bottom: visibleBottom}
        : null;
      drawSelectionOutline();
    }
    selectionMove = null;
    redraw();
    scheduleSave();
    current.lastRenderedAngle = degrees;
  }

  function renderBoundedRotation(current, degrees) {
    const timings = current.timings;
    let checkpoint = rotationClock();
    const {width, height, original, background, mask, left, top, right, bottom, cx, cy} = current;
    const radians = degrees * Math.PI / 180;
    let cosine = Math.cos(radians), sine = Math.sin(radians);
    if (degrees % 90 === 0) {
      cosine = Math.round(cosine);
      sine = Math.round(sine);
    }
    const corners = [[left, top], [right + 1, top],
      [left, bottom + 1], [right + 1, bottom + 1]].map(([x, y]) => [
      cx + (x - cx) * cosine - (y - cy) * sine,
      cy + (x - cx) * sine + (y - cy) * cosine
    ]);
    const minX = Math.max(0, Math.floor(Math.min(...corners.map(p => p[0])) - 1));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(...corners.map(p => p[0])) + 1));
    const minY = Math.max(0, Math.floor(Math.min(...corners.map(p => p[1])) - 1));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(...corners.map(p => p[1])) + 1));
    const regionWidth = Math.max(0, maxX - minX + 1);
    const regionHeight = Math.max(0, maxY - minY + 1);
    if (!current.remembered) {
      globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "history");
      beginRotationHistory({left, top, right: right + 1, bottom: bottom + 1}, null, mask);
      current.remembered = true;
    }
    timings.history = rotationClock() - checkpoint;
    checkpoint = rotationClock();
    const previous = current.previousBounds;
    const imageCtx = current.layer.canvas.getContext("2d");
    if (previous) {
      for (const tile of strokeHistory.tiles) {
        imageCtx.clearRect(tile.x, tile.y, tile.canvas.width, tile.canvas.height);
        imageCtx.drawImage(tile.canvas, tile.x, tile.y);
      }
    }
    // Capture destination tiles before any writes to the backing layer.
    rememberMoveRegion(minX, minY, regionWidth, regionHeight);
    timings.history += rotationClock() - checkpoint;
    checkpoint = rotationClock();
    globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "write");
    // The destination is composited by drawImage, not read back from the
    // enormous 3x3 backing canvas (a synchronous GPU read stalls Astra).
    timings.read = rotationClock() - checkpoint;
    checkpoint = rotationClock();
    imageCtx.putImageData(background, left, top);
    const result = regionWidth && regionHeight
      ? new ImageData(new Uint8ClampedArray(regionWidth * regionHeight * 4),
        regionWidth, regionHeight) : null;
    const rotatedMask = current.rotatedMask;
    if (previous) {
      for (let y = previous.top; y < previous.bottom; y++) {
        rotatedMask.fill(0, y * width + previous.left, y * width + previous.right);
      }
    }
    let visibleLeft = canvas.width, visibleTop = canvas.height;
    let visibleRight = -1, visibleBottom = -1;
    globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "compute");
    if (result) {
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const dx = x + .5 - cx, dy = y + .5 - cy;
          const sx = Math.floor(cx + dx * cosine + dy * sine);
          const sy = Math.floor(cy - dx * sine + dy * cosine);
          if (sx < left || sx > right || sy < top || sy > bottom ||
              !mask[sy * width + sx]) continue;
          rotatedMask[y * width + x] = 1;
          const logicalX = x - canvas.width, logicalY = y - canvas.height;
          if (logicalX >= 0 && logicalX < canvas.width &&
              logicalY >= 0 && logicalY < canvas.height) {
            visibleLeft = Math.min(visibleLeft, logicalX);
            visibleTop = Math.min(visibleTop, logicalY);
            visibleRight = Math.max(visibleRight, logicalX);
            visibleBottom = Math.max(visibleBottom, logicalY);
          }
          const from = ((sy - top) * original.width + sx - left) * 4;
          const to = ((y - minY) * regionWidth + x - minX) * 4;
          result.data[to] = original.data[from];
          result.data[to + 1] = original.data[from + 1];
          result.data[to + 2] = original.data[from + 2];
          result.data[to + 3] = original.data[from + 3];
        }
      }
    }
    timings.compute = rotationClock() - checkpoint;
    checkpoint = rotationClock();
    globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "write");
    if (result) {
      const fragment = current.fragment;
      fragment.width = regionWidth;
      fragment.height = regionHeight;
      fragment.getContext("2d").putImageData(result, 0, 0);
      const backing = document.createElement("canvas");
      backing.width = regionWidth;
      backing.height = regionHeight;
      backing.getContext("2d").drawImage(current.layer.canvas,
        minX, minY, regionWidth, regionHeight, 0, 0, regionWidth, regionHeight);
      current.floatingBacking = backing;
      imageCtx.drawImage(fragment, minX, minY);
    }
    timings.write = rotationClock() - checkpoint;
    checkpoint = rotationClock();
    globalThis.apaDiagnostics?.checkpoint(current.diagnostic, "display");
    current.previousBounds = {left: minX, top: minY,
      right: maxX + 1, bottom: maxY + 1};
    selectionMask = rotatedMask;
    floatingSelection = result ? {layer: current.layer, mask: rotatedMask,
      fragment: current.fragment, backing: current.floatingBacking,
      left: minX, top: minY} : null;
    selectionBounds = visibleRight >= visibleLeft
      ? {left: visibleLeft, top: visibleTop, right: visibleRight, bottom: visibleBottom}
      : null;
    selectionMove = null;
    drawSelectionOutline();
    const dirty = {left: Math.min(left, minX, previous?.left ?? left),
      top: Math.min(top, minY, previous?.top ?? top),
      right: Math.max(right + 1, maxX + 1, previous?.right ?? right + 1),
      bottom: Math.max(bottom + 1, maxY + 1, previous?.bottom ?? bottom + 1)};
    redraw({x: dirty.left - canvas.width, y: dirty.top - canvas.height,
      width: dirty.right - dirty.left, height: dirty.bottom - dirty.top});
    scheduleSave();
    current.lastRenderedAngle = degrees;
    timings.display = rotationClock() - checkpoint;
  }

  function angleFromPointer(event) {
    const rect = dial.getBoundingClientRect();
    let degrees = (
      Math.atan2(
        event.clientY - rect.top - rect.height / 2,
        event.clientX - rect.left - rect.width / 2
      ) * 180 / Math.PI + 90 + 360
    ) % 360;
    const nearest = Math.round(degrees / 90) * 90;
    if (Math.abs(degrees - nearest) <= 7) degrees = nearest;
    return Math.round(degrees) % 360;
  }

  function changeAngle(event) {
    const value = angleFromPointer(event);
    if (value === angle) return;
    setDisplayedAngle(value);
    if (deferredRotation) return;
    pendingAngle = value;
    if (rotationFrame !== null) return;
    rotationFrame = requestAnimationFrame(() => {
      rotationFrame = null;
      const next = pendingAngle;
      pendingAngle = null;
      if (session?.bounded && session.nextPreviewAt &&
          rotationClock() < session.nextPreviewAt) return;
      try {
        const started = rotationClock();
        renderRotation(next);
        if (session?.bounded && session.lastRenderedAngle === next) {
          // Large synchronous renders block input; prefer the newest angle to
          // repeatedly rendering stale intermediate positions during a drag.
          session.nextPreviewAt = rotationClock() + Math.min(600,
            Math.max(80, (rotationClock() - started) * 2));
        }
      } catch (error) {
        globalThis.apaDiagnostics?.finish(session?.diagnostic, "error");
        if (session) session.diagnostic = null;
        status.textContent = `Не удалось повернуть: ${error.message}`;
      }
    });
  }

  dial.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (dialPointer !== null && event.pointerId !== dialPointer) return;
    pendingWholeLayer = null;
    applyWholeLayer.hidden = true;
    if (!selectedLayer.visible) {
      status.textContent = "Выбранный слой скрыт.";
      return;
    }
    const image = selectedLayer.canvas;
    if (image.width * image.height > MAX_ROTATION_STORAGE_PIXELS && !selectionMask) {
      deferredRotation = {layer: selectedLayer, mask: null, wholeLayer: true};
      session = null;
      setDisplayedAngle(0);
      dialPointer = event.pointerId;
      dial.setPointerCapture(dialPointer);
      changeAngle(event);
      status.textContent = "На 4K угол выбирается без предпросмотра; поворот применится при отпускании.";
      event.preventDefault();
      return;
    }
    let diagnostic = null;
    try {
      if (image.width * image.height > MAX_ROTATION_STORAGE_PIXELS) {
        diagnostic = globalThis.apaDiagnostics?.begin("rotate", canvas.width, "selection");
      }
      const started = rotationClock();
      session = beginSession();
      if (session.bounded) {
        session.diagnostic = diagnostic;
        session.started = started;
        session.timings.prepare = rotationClock() - started;
      }
    } catch (error) {
      globalThis.apaDiagnostics?.finish(diagnostic, "error");
      status.textContent = `Не удалось начать поворот: ${error.message}`;
      return;
    }
    setDisplayedAngle(0);
    dialPointer = event.pointerId;
    dial.setPointerCapture(dialPointer);
    changeAngle(event);
    event.preventDefault();
  });

  dial.addEventListener("pointermove", (event) => {
    if (event.pointerId === dialPointer) changeAngle(event);
  });

  applyWholeLayer.addEventListener("click", () => {
    const pending = pendingWholeLayer;
    pendingWholeLayer = null;
    applyWholeLayer.hidden = true;
    if (!pending || tool !== "rotate" || pending.layer !== selectedLayer ||
        pending.canvas !== selectedLayer.canvas || selectionMask ||
        canvas.width !== pending.size) {
      status.textContent = "Поворот не применён: слой или проект изменился.";
      return;
    }
    const diagnostic = globalThis.apaDiagnostics?.begin("rotate", canvas.width);
    try {
      session = beginSession();
      globalThis.apaDiagnostics?.checkpoint(diagnostic, "compute");
      renderRotation(pending.angle);
      if (session?.remembered && strokeHistory?.rotation) finishStrokeHistory();
      status.textContent = "Поворот всего слоя применён. Можно отменить через Ctrl+Z.";
      globalThis.apaDiagnostics?.finish(diagnostic);
    } catch (error) {
      if (session?.remembered && strokeHistory?.rotation) finishStrokeHistory();
      status.textContent = `Не удалось повернуть: ${error.message}`;
      globalThis.apaDiagnostics?.finish(diagnostic, "error");
    } finally {
      session = null;
    }
  });

  function finish(event) {
    if (event.pointerId !== dialPointer) return;
    if (deferredRotation) {
      const pending = deferredRotation;
      deferredRotation = null;
      cancelRotationFrame();
      let started = null;
      let applied = false;
      let diagnosticFailed = false;
      let diagnostic = null;
      if (event.type === "pointerup" && pending.layer === selectedLayer &&
          pending.mask === selectionMask) {
        const next = angleFromPointer(event);
        setDisplayedAngle(next);
        if (next !== 0) {
          if (pending.wholeLayer) {
            pendingWholeLayer = {layer: pending.layer, canvas: pending.layer.canvas,
              size: canvas.width, angle: next};
            applyWholeLayer.textContent = `Применить поворот всего слоя 4K на ${next}°`;
            applyWholeLayer.hidden = false;
            status.textContent = `Поворот всего слоя 4K на ${next}° может надолго остановить Astra и потребовать много памяти. Сохрани проект, затем нажми кнопку применения.`;
          } else {
            try {
              diagnostic = globalThis.apaDiagnostics?.begin("rotate", canvas.width);
              started = rotationClock();
              session = beginSession();
              session.diagnostic = diagnostic;
              if (session.bounded) session.timings.prepare = rotationClock() - started;
              renderRotation(next);
              applied = session.bounded && session.lastRenderedAngle === next;
            } catch (error) {
              globalThis.apaDiagnostics?.finish(diagnostic, "error");
              diagnosticFailed = true;
              status.textContent = `Не удалось повернуть: ${error.message}`;
            }
          }
        }
      }
      if (session?.remembered && strokeHistory?.rotation) finishStrokeHistory();
      if (applied && session?.bounded) {
        globalThis.apaDiagnostics?.report(session.diagnostic, {
          prepare: session.timings.prepare, copy: session.timings.copy,
          read: session.timings.sourceRead + session.timings.read,
          history: session.timings.history, compute: session.timings.compute,
          write: session.timings.write, display: session.timings.display
        });
        globalThis.apaDiagnostics?.finish(session.diagnostic);
      } else if (diagnostic && !applied && !diagnosticFailed) {
        globalThis.apaDiagnostics?.finish(diagnostic, "error");
      }
      if (applied && started !== null && session?.bounded && session.remembered) {
        const t = session.timings;
        const ms = value => Math.round(value || 0);
        const total = rotationClock() - started;
        const finish = total - t.prepare - t.history - t.read - t.compute - t.write - t.display;
        status.textContent = `Поворот: всего ${ms(total)} мс; подготовка ${ms(t.prepare)} (копирование ${ms(t.copy)}, чтение ${ms(t.sourceRead)}), история ${ms(t.history)}, чтение назначения ${ms(t.read)}, расчёт ${ms(t.compute)}, запись ${ms(t.write)}, контур/экран ${ms(t.display)}, завершение ${ms(finish)} мс.`;
      }
      dialPointer = null;
      session = null;
      return;
    }
    if (event.type === "pointerup" && session &&
        (!session.remembered || strokeHistory?.rotation)) {
      const next = angleFromPointer(event);
      cancelRotationFrame();
      if (next !== angle) {
        setDisplayedAngle(next);
      }
      if (!session.remembered || session.lastRenderedAngle !== next) {
        try {
          renderRotation(next);
        } catch (error) {
          globalThis.apaDiagnostics?.finish(session?.diagnostic, "error");
          if (session) session.diagnostic = null;
          status.textContent = `Не удалось повернуть: ${error.message}`;
        }
      }
    } else {
      cancelRotationFrame();
    }
    if (session?.remembered && strokeHistory?.rotation) finishStrokeHistory();
    if (session?.bounded && event.type === "pointerup" && session.remembered) {
      const t = session.timings;
      globalThis.apaDiagnostics?.report(session.diagnostic, {
        prepare: t.prepare, copy: t.copy, read: t.sourceRead + t.read,
        history: t.history, compute: t.compute, write: t.write,
        display: t.display
      });
      const ms = value => Math.round(value || 0);
      status.textContent = `Поворот: всего ${ms(rotationClock() - session.started)} мс; ` +
        `подготовка ${ms(t.prepare)} (копирование ${ms(t.copy)}, чтение ${ms(t.sourceRead)}), ` +
        `история ${ms(t.history)}, чтение назначения ${ms(t.read)}, расчёт ${ms(t.compute)}, ` +
        `запись ${ms(t.write)}, контур/экран ${ms(t.display)} мс.`;
    }
    globalThis.apaDiagnostics?.finish(session?.diagnostic,
      event.type === "pointerup" ? "finish" : "error");
    dialPointer = null;
    session = null;
  }
  dial.addEventListener("pointerup", finish);
  dial.addEventListener("pointercancel", finish);
  dial.addEventListener("lostpointercapture", finish);

  refresh();
})();