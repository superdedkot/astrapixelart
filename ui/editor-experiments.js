"use strict";
(() => {
  const size = document.getElementById("size");
  const canvas = document.getElementById("canvas");
  const dialog = document.getElementById("large-canvas-warning");
  let pendingSize = null;
  let approvedSize = null;

  // Registered before both resize handlers: no allocation before consent.
  size.addEventListener("change", event => {
    const requested = Number(size.value);
    if (requested === approvedSize) { approvedSize = null; return; }
    if (requested < 2048 || requested === canvas.width) return;
    event.stopImmediatePropagation();
    pendingSize = requested;
    size.value = String(canvas.width);
    document.getElementById("large-canvas-choice").textContent = `Выбран размер: ${requested}×${requested}.`;
    dialog.showModal();
  }, true);

  function cancel() {
    pendingSize = null;
    dialog.close();
    size.focus();
  }
  document.getElementById("large-canvas-cancel").addEventListener("click", cancel);
  dialog.addEventListener("cancel", event => { event.preventDefault(); cancel(); });
  document.getElementById("large-canvas-continue").addEventListener("click", () => {
    const requested = pendingSize;
    if (requested === null) return;
    pendingSize = null;
    dialog.close();
    size.value = String(requested);
    approvedSize = requested;
    try { size.dispatchEvent(new Event("change", { bubbles: true })); }
    finally { approvedSize = null; }
    size.focus();
  });

  const page = document.getElementById("art-page");
  const comingSoon = document.getElementById("art-coming-soon");
  const modes = [...document.querySelectorAll("[data-drawing-mode]")];
  function setMode(mode) {
    const art = mode === "art";
    page.setAttribute("data-drawing-mode", art ? "art" : "pixel");
    comingSoon.hidden = !art;
    for (const button of modes) button.setAttribute("aria-pressed", String(button.dataset.drawingMode === mode));
    window.dispatchEvent(new Event("resize"));
  }
  for (const button of modes) button.addEventListener("click", () => setMode(button.dataset.drawingMode));
  document.getElementById("return-to-pixel").addEventListener("click", () => setMode("pixel"));
  // Both workspaces expose the placeholder; tab entry starts in the real editor.
  document.getElementById("tab-animation").addEventListener("click", () => setMode("pixel"));
  document.getElementById("tab-art").addEventListener("click", () => setMode("pixel"));
  document.addEventListener("keydown", event => {
    if (!comingSoon.hidden && !page.hidden &&
        (event.ctrlKey || event.metaKey || event.target === document.body)) {
      event.stopImmediatePropagation();
    }
  }, true);
})();