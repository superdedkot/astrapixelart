"use strict";

(() => {
  const element = id => document.getElementById(`astra2d-${id}`);
  const page = element("page");
  const refresh = element("refresh");
  const message = element("message");
  const profiles = element("profiles");
  const clips = element("clips");
  const canvas = element("preview");
  const previewMessage = element("preview-message");
  const play = element("play");
  const stop = element("stop");
  const importButton = element("import");
  const sheetToggle = element("sheet-toggle");
  const sheetPanel = element("sheet-panel");
  const sheetImage = element("sheet-image");
  const sheetZoom = element("sheet-zoom");
  const sheetInfo = element("sheet-info");
  const clipGrid = element("clip-grid");
  const search = element("search");
  const filter = element("filter");
  const empty = element("empty");
  const frameStrip = element("frame-strip");
  const frameCount = element("frame-count");
  const meta = element("meta");
  const sourceBadge = element("source-badge");
  const placeholder = element("preview-placeholder");
  const profileCount = element("count");
  const cloneButton = element("clone");
  const copyForm = element("copy-form");
  const copyName = element("copy-name");
  const activateButton = element("activate");
  const groupSize = element("group-size");
  const likedOnly = element("liked-only");
  const replaceAnimation = element("replace-animation");
  const replaceButton = element("replace");
  const replaceMessage = element("replace-message");
  const packSelect = document.createElement("select");
  packSelect.setAttribute("aria-label", "Пакет анимаций для просмотра");
  const packLabel = document.createElement("label");
  packLabel.textContent = "Пакет (только для просмотра): ";
  packLabel.appendChild(packSelect);
  clips.before(packLabel);
  let libraryPacks = [];
  let selected = null;
  let version = 0;
  let timer = null;
  let preview = null;
  let libraryRevision = null;
  let visibleClips = [];
  let favoriteKeys = new Set();
  let animations = [];
  let replacing = false;
  let importConfirmTimer = null;

  function resetImportConfirmation() {
    clearTimeout(importConfirmTimer);
    importConfirmTimer = null;
    importButton.textContent = "Копия в редактор";
  }

  function stopPlayback() {
    clearInterval(timer);
    timer = null;
  }

  function resetPreview() {
    resetImportConfirmation();
    version++;
    stopPlayback();
    preview = null;
    canvas.hidden = true;
    if (placeholder) placeholder.hidden = false;
    if (frameStrip) frameStrip.replaceChildren();
    if (frameCount) frameCount.textContent = "";
    if (meta) meta.textContent = "";
    if (sourceBadge) sourceBadge.textContent = "";
    play.disabled = true;
    stop.disabled = true;
    importButton.disabled = true;
    sheetToggle.disabled = true;
    sheetToggle.textContent = "Полный PNG-лист";
    sheetToggle.setAttribute("aria-expanded", "false");
    sheetPanel.hidden = true;
    sheetImage.removeAttribute("src");
    sheetInfo.textContent = "";
    previewMessage.textContent = "";
  }

  function drawFrame(index) {
    const { image, frame, cellHeight, columns } = preview;
    const context = canvas.getContext("2d");
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.imageSmoothingEnabled = false;
    context.drawImage(image, (index % columns) * frame,
      Math.floor(index / columns) * cellHeight, frame, cellHeight, 0, 0, canvas.width, canvas.height);
    if (placeholder) placeholder.hidden = true;
  }

  function renderClipCards() {
    if (!clipGrid) return;
    const query = String(search?.value || "").trim().toLocaleLowerCase();
    const kind = filter?.value || "all";
    const source = packSelect.value ? libraryPacks.find(p => p.id === packSelect.value) : selected;
    visibleClips = (source?.clips || []).filter(clip => {
      const text = `${clip.name} ${clip.key} ${clip.pack || ""}`.toLocaleLowerCase();
      return (!query || text.includes(query)) &&
        (kind === "all" || (kind === "overlay" ? clip.overlay : !clip.overlay)) &&
        (!likedOnly?.checked || favoriteKeys.has(clip.key));
    }).sort((a, b) => Number(favoriteKeys.has(b.key)) - Number(favoriteKeys.has(a.key)) ||
      a.name.localeCompare(b.name, "ru"));
    clipGrid.replaceChildren();
    const groups = new Map();
    const length = Number(groupSize.value);
    for (const clip of visibleClips) {
      const prefix = favoriteKeys.has(clip.key) ? "Избранное" : clip.name.slice(0, length).toLocaleLowerCase();
      if (!groups.has(prefix)) groups.set(prefix, []);
      groups.get(prefix).push(clip);
    }
    empty.hidden = visibleClips.length > 0;
    for (const [prefix, group] of groups) {
      const section = document.createElement("details");
      section.className = "astra-clip-group";
      section.open = true;
      const summary = document.createElement("summary");
      summary.textContent = `${prefix} · ${group.length}`;
      if (length) section.appendChild(summary);
      const cards = document.createElement("div");
      cards.className = "astra-clip-group-cards";
      section.appendChild(cards);
      clipGrid.appendChild(length ? section : cards);
      for (const clip of group) {
      const card = document.createElement("div");
      card.className = "astra-clip-card";
      card.dataset.clipKey = clip.key;
      const open = document.createElement("button");
      open.type = "button";
      const label = document.createElement("strong");
      label.textContent = clip.name;
      const info = document.createElement("small");
      info.textContent = `${clip.overlay ? "Эффект · " : ""}${clip.fps} FPS`;
      open.title = [clip.name, clip.pack].filter(Boolean).join(" · ");
      open.append(label, info);
      card.appendChild(open);
      const favorite = document.createElement("button");
      favorite.type = "button";
      favorite.setAttribute("aria-pressed", String(favoriteKeys.has(clip.key)));
      favorite.className = "astra-clip-favorite";
      favorite.textContent = favoriteKeys.has(clip.key) ? "♥" : "♡";
      favorite.title = favoriteKeys.has(clip.key) ? "Убрать из избранного" : "Добавить в избранное";
      favorite.addEventListener("click", async event => {
        event.stopPropagation();
        const value = !favoriteKeys.has(clip.key);
        favoriteKeys[value ? "add" : "delete"](clip.key);
        favorite.textContent = value ? "♥" : "♡";
        favorite.title = value ? "Убрать из избранного" : "Добавить в избранное";
        try { await astra.callBackend("set_astra_favorite", {key: clip.key, favorite: value}); }
        catch (error) { favoriteKeys[value ? "delete" : "add"](clip.key); }
        renderClipCards();
      });
      card.appendChild(favorite);
      open.addEventListener("click", () => {
        clips.value = clip.key;
        renderClipCards();
        loadPreview();
      });
      if (clips.value === clip.key) card.classList.add("active");
      cards.appendChild(card);
      }
    }
  }

  function renderFrameStrip() {
    if (!frameStrip || !preview) return;
    frameStrip.replaceChildren();
    frameCount.textContent = `${preview.count} кадров`;
    for (let index = 0; index < preview.count; index++) {
      const thumb = document.createElement("canvas");
      thumb.width = thumb.height = 48;
      thumb.className = "astra-frame-thumb";
      const context = thumb.getContext("2d");
      context.imageSmoothingEnabled = false;
      context.drawImage(preview.image, (index % preview.columns) * preview.frame,
        Math.floor(index / preview.columns) * preview.cellHeight, preview.frame, preview.cellHeight,
        0, 0, 48, 48);
      const item = document.createElement("button");
      item.type = "button";
      item.title = `Кадр ${index + 1}`;
      item.append(thumb, document.createTextNode(String(index + 1)));
      item.addEventListener("click", () => {
        stopPlayback();
        canvas.hidden = false;
        sheetPanel.hidden = true;
        drawFrame(index);
      });
      frameStrip.appendChild(item);
    }
  }

  function startPlayback() {
    stopPlayback();
    if (!preview || page.hidden) return;
    sheetPanel.hidden = true;
    sheetToggle.textContent = "Полный PNG-лист";
    sheetToggle.setAttribute("aria-expanded", "false");
    canvas.hidden = false;
    let index = 0;
    drawFrame(0);
    timer = setInterval(() => {
      if (page.hidden) { stopPlayback(); return; }
      index++;
      if (index >= preview.count) {
        if (!preview.loops) { stopPlayback(); return; }
        index = 0;
      }
      drawFrame(index);
    }, 1000 / preview.fps);
  }

  async function loadPreview() {
    resetPreview();
    if (!selected || !clips.value) return;
    const request = version;
    previewMessage.textContent = "Читаю изображение анимации…";
    try {
      const result = await astra.callBackend("preview_astra_2d", {
        characterId: selected.id, clipKey: clips.value, packId: packSelect.value || null
      });
      if (request !== version) return;
      if (!result.available) { previewMessage.textContent = result.message; return; }
      const image = await new Promise((resolve, reject) => {
        const value = new Image();
        value.onload = () => resolve(value);
        value.onerror = () => reject(new Error("Не удалось декодировать PNG."));
        value.src = result.dataUrl;
      });
      if (request !== version) return;
      const frame = Number(result.cell?.[0] ?? result.frame);
      const cellHeight = Number(result.cell?.[1] ?? result.frame);
      const fps = Number(result.fps);
      if (!Number.isInteger(frame) || frame < 1 || frame > 2048 ||
          !Number.isInteger(cellHeight) || cellHeight < 1 || cellHeight > 2048 ||
          image.naturalWidth % frame || image.naturalHeight % cellHeight ||
          image.naturalWidth * image.naturalHeight > 32 * 1024 * 1024 ||
          !Number.isFinite(fps) || fps <= 0 || fps > 240) {
        throw new Error("Размер PNG или параметры кадров не подходят для предпросмотра.");
      }
      const columns = image.naturalWidth / frame;
      sheetImage.src = result.dataUrl;
      sheetZoom.value = "1";
      sheetImage.width = image.naturalWidth;
      sheetImage.height = image.naturalHeight;
      sheetInfo.textContent = `PNG: ${image.naturalWidth}×${image.naturalHeight} пикселей. ` +
        `Сетка: ${columns} столбцов × ${image.naturalHeight / cellHeight} рядов; ` +
        `клетка ${frame}×${cellHeight}, всего ${columns * image.naturalHeight / cellHeight} клеток.`;
      sheetToggle.disabled = false;
      const capacity = columns * image.naturalHeight / cellHeight;
      const count = result.frames == null ? capacity : Number(result.frames);
      if (!Number.isInteger(count) || count < 1 || count > capacity) {
        throw new Error("Некорректное число кадров в спрайтшите.");
      }
      if (!count) throw new Error("PNG не содержит кадров.");
      const editorSize = [8, 16, 32, 64, 128, 256, 512].find(size => size >= Math.max(frame, cellHeight));
      preview = { image, frame, cellHeight, editorSize, columns, count, fps, loops: result.loops,
        name: clips.selectedOptions[0].textContent };
      canvas.hidden = false;
      if (placeholder) placeholder.hidden = true;
      play.disabled = false;
      stop.disabled = false;
      importButton.disabled = !editorSize || count > 300;
      previewMessage.textContent = `${count} кадров • ${frame}×${cellHeight} • ${fps} FPS` +
        (editorSize && (editorSize !== frame || editorSize !== cellHeight) ? ` • Копия на холсте ${editorSize}×${editorSize} без масштабирования` : "") +
        (result.source ? ` • ${result.source}` : "");
      drawFrame(0);
      if (meta) meta.textContent = `Размер листа ${image.naturalWidth}×${image.naturalHeight} · ${result.source || "встроенный ресурс"}`;
      if (sourceBadge) sourceBadge.textContent = result.source ? "локальный ресурс" : "Astra";
      renderFrameStrip();
      updateReplaceControls();
    } catch (error) {
      if (request === version) previewMessage.textContent = `Не удалось показать анимацию: ${error.message}`;
    }
  }

  function selectProfile(profile) {
    selected = profile;
    resetPreview();
    element("title").textContent = `${profile.name}${profile.active ? " — активный в Astra" : ""}`;
    if (copyForm) copyForm.hidden = true;
    for (const button of profiles.children) button.className = button.value === profile.id ? "active" : "";
    packSelect.replaceChildren();
    const effective = document.createElement("option");
    effective.value = "";
    effective.textContent = "Пакеты выбранного профиля";
    packSelect.appendChild(effective);
    for (const pack of libraryPacks) {
      const option = document.createElement("option");
      option.value = pack.id;
      option.textContent = `${pack.name} [${pack.id}] — ${pack.clips.length} записей`;
      packSelect.appendChild(option);
    }
    selectPack();
    updateReplaceControls();
    if (activateButton) {
      activateButton.disabled = Boolean(profile.active);
      activateButton.textContent = profile.active ? "✓ Уже включён" : "✓ Включить выбранного";
    }
  }

  function updateReplaceControls() {
    if (!replaceAnimation || !replaceButton) return;
    const editable = Boolean(selected && !selected.builtin && !packSelect.value);
    replaceAnimation.disabled = !editable || !animations.length;
    replaceButton.disabled = !editable || !clips.value || !replaceAnimation.value;
    if (replaceMessage) replaceMessage.textContent = editable
      ? "Готово к сохранению в персонажа."
      : "Сначала скопируй встроенного персонажа.";
  }

  async function loadGalleryAnimations() {
    try {
      const result = await astra.callBackend("list_animations", {});
      animations = Array.isArray(result.animations) ? result.animations : [];
      replaceAnimation.replaceChildren();
      const first = document.createElement("option");
      first.value = "";
      first.textContent = animations.length ? "Выбери анимацию из галереи" : "Галерея пуста";
      replaceAnimation.appendChild(first);
      for (const animation of animations) {
        const option = document.createElement("option");
        option.value = animation.id;
        option.textContent = `${animation.name} · ${animation.frames} кадров · ${animation.size}×${animation.size}`;
        replaceAnimation.appendChild(option);
      }
      updateReplaceControls();
    } catch (error) {
      if (replaceMessage) replaceMessage.textContent = `Галерея недоступна: ${error.message}`;
    }
  }

  function selectPack() {
    resetPreview();
    const source = packSelect.value
      ? libraryPacks.find(pack => pack.id === packSelect.value) : selected;
    clips.replaceChildren();
    for (const clip of source?.clips || []) {
      const option = document.createElement("option");
      option.value = clip.key;
      option.textContent = `${clip.overlay ? "Эффект: " : ""}${clip.name} — ${clip.fps} FPS${clip.pack ? ` (${clip.pack})` : ""}`;
      clips.appendChild(option);
    }
    clips.disabled = !source?.clips.length;
    renderClipCards();
    updateReplaceControls();
    if (source?.clips.length) loadPreview();
    else previewMessage.textContent = "В индексе нет анимаций этого профиля.";
  }

  async function loadProfiles(onlyIfChanged = false, preferredId = null) {
    refresh.disabled = true;
    if (!selected) message.textContent = "Читаю библиотеку Astra…";
    try {
      const result = await astra.callBackend("list_astra_2d", {});
      if (onlyIfChanged && libraryRevision && libraryRevision === result.revision) return;
      const oldId = preferredId || selected?.id;
      libraryRevision = result.revision;
      resetPreview();
      selected = null;
      clips.replaceChildren();
      clips.disabled = true;
      packSelect.replaceChildren();
      profiles.replaceChildren();
      element("title").textContent = "";
      libraryPacks = result.packs || [];
      const favoriteResult = await astra.callBackend("list_astra_favorites", {});
      favoriteKeys = new Set(favoriteResult.keys || []);
      if (profileCount) profileCount.textContent = String(result.profiles.length);
      element("source").textContent = result.source;
      message.textContent = `Найдено 2D-профилей: ${result.profiles.length}. ${result.notice}`;
      for (const profile of result.profiles) {
        const button = document.createElement("button");
        button.type = "button";
        button.value = profile.id;
        button.textContent = `${profile.name} — ${profile.builtin ? "встроенный" : "пользовательский"} (${profile.clips.length} анимаций)`;
        button.addEventListener("click", () => selectProfile(profile));
        profiles.appendChild(button);
      }
      if (result.profiles.length) selectProfile(result.profiles.find(p => p.id === oldId) || result.profiles[0]);
    } catch (error) {
      message.textContent = `Не удалось прочитать библиотеку: ${error.message}`;
    } finally {
      refresh.disabled = false;
    }
  }

  refresh.addEventListener("click", () => loadProfiles());
  sheetToggle.addEventListener("click", () => {
    if (!preview || sheetToggle.disabled) return;
    stopPlayback();
    sheetPanel.hidden = !sheetPanel.hidden;
    canvas.hidden = !sheetPanel.hidden;
    sheetToggle.textContent = sheetPanel.hidden ? "Полный PNG-лист" : "Вернуться к анимации";
    sheetToggle.setAttribute("aria-expanded", String(!sheetPanel.hidden));
  });
  sheetZoom.addEventListener("change", () => {
    if (!preview) return;
    const zoom = Number(sheetZoom.value);
    if (![1, 2, 4].includes(zoom)) return;
    sheetImage.width = preview.image.naturalWidth * zoom;
    sheetImage.height = preview.image.naturalHeight * zoom;
  });
  packSelect.addEventListener("change", selectPack);
  importButton.addEventListener("click", async () => {
    if (!preview || importButton.disabled) return;
    if (importConfirmTimer === null) {
      importButton.textContent = "Заменить черновик? Нажми ещё раз";
      previewMessage.textContent = "Копия заменит текущий черновик во вкладке «Анимация». Сначала сохрани его, если он нужен. Для импорта нажми кнопку ещё раз. Файлы Astra не изменятся.";
      importConfirmTimer = setTimeout(resetImportConfirmation, 8000);
      return;
    }
    resetImportConfirmation();
    const source = preview;
    importButton.disabled = true;
    stopPlayback();
    try {
      if (!window.animationEditor?.loadSavedAnimation) throw new Error("Редактор ещё не готов.");
      const frames = Array.from({ length: source.count }, (_, index) => {
        const output = document.createElement("canvas");
        output.width = output.height = source.editorSize;
        const context = output.getContext("2d");
        context.imageSmoothingEnabled = false;
        context.drawImage(source.image, (index % source.columns) * source.frame,
          Math.floor(index / source.columns) * source.cellHeight, source.frame, source.cellHeight,
          Math.floor((source.editorSize - source.frame) / 2),
          Math.floor((source.editorSize - source.cellHeight) / 2), source.frame, source.cellHeight);
        return { layers: [{ name: "Оригинал (копия)", visible: true, opacity: 100,
          data: output.toDataURL("image/png") }] };
      });
      const tab = document.getElementById("tab-animation");
      tab.click();
      const deadline = performance.now() + 10000;
      while (!tab.classList.contains("active")) {
        if (performance.now() > deadline) throw new Error("Вкладка «Анимация» не открылась.");
        await new Promise(resolve => setTimeout(resolve, 16));
      }
      await window.animationEditor.loadSavedAnimation({
        id: newId(), name: `Копия ${source.name}`,
        size: source.editorSize, format: "custom", fps: source.fps, frames
      });
    } catch (error) {
      const text = `Не удалось создать копию: ${error.message}`;
      previewMessage.textContent = text;
      if (page.hidden) status.textContent = text;
    } finally {
      if (preview === source) importButton.disabled = false;
    }
  });
  clips.addEventListener("change", loadPreview);
  search?.addEventListener("input", renderClipCards);
  filter?.addEventListener("change", renderClipCards);
  groupSize?.addEventListener("change", renderClipCards);
  likedOnly?.addEventListener("change", renderClipCards);
  replaceAnimation?.addEventListener("change", updateReplaceControls);
  cloneButton?.addEventListener("click", () => {
    if (!selected) return;
    copyForm.hidden = false;
    element("copy-error").textContent = "";
    copyName.value = `${selected.name.slice(0, 70)} — копия`;
    copyName.focus();
    copyName.select();
  });
  element("cancel")?.addEventListener("click", () => { copyForm.hidden = true; });
  copyForm?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!selected || cloneButton.disabled || refresh.disabled) return;
    const name = copyName.value.trim();
    if (!name) { element("copy-error").textContent = "Введи имя персонажа."; return; }
    element("create").disabled = true;
    element("copy-error").textContent = "";
    cloneButton.disabled = true;
    message.textContent = "Создаю копию персонажа…";
    try {
      const result = await astra.callBackend("clone_astra_character", {characterId: selected.id, name});
      search.value = "";
      filter.value = "all";
      likedOnly.checked = false;
      await loadProfiles(false, result.characterId);
      message.textContent = selected?.id === result.characterId ? `Создана копия «${result.name}». Активный персонаж Astra не изменён.` : `Копия «${result.name}» создана. Обнови библиотеку.`;
    } catch (error) {
      element("copy-error").textContent = message.textContent = `Не удалось скопировать персонажа: ${error.message}`;
    } finally { cloneButton.disabled = element("create").disabled = false; }
  });
  activateButton?.addEventListener("click", async () => {
    if (!selected || selected.active) return;
    activateButton.disabled = true;
    try {
      await astra.callBackend("activate_astra_character", {characterId: selected.id});
      message.textContent = `Персонаж «${selected.name}» включён в Astra.`;
      await loadProfiles();
    } catch (error) {
      message.textContent = `Не удалось включить персонажа: ${error.message}`;
      updateReplaceControls();
    }
  });
  replaceButton?.addEventListener("click", async () => {
    if (replacing || !selected || !replaceAnimation.value || !clips.value) return;
    const characterId = selected.id;
    const clipKey = clips.value;
    const animationId = replaceAnimation.value;
    replacing = true;
    replaceButton.disabled = true;
    replaceButton.textContent = "Сохраняю…";
    replaceMessage.textContent = "Заменяю PNG и параметры клипа…";
    try {
      const result = await astra.callBackend("replace_astra_clip", {
        characterId, clipKey, animationId
      });
      await loadGalleryAnimations();
      await loadProfiles(false, characterId);
      const current = selected?.clips?.find(item => item.name === result.clip);
          replaceMessage.textContent = current?.file?.startsWith("clips/")
            ? `Изменения сохранены в персонажа. Клип «${result.clip}» обновлён.`
        : `Готово. «${result.clip}» заменён, но обнови библиотеку Astra.`;
    } catch (error) {
      replaceMessage.textContent = `Замена не выполнена: ${error.message}`;
    } finally {
      replacing = false;
      replaceButton.textContent = "Заменить выбранный клип";
      updateReplaceControls();
    }
  });
  loadGalleryAnimations();
  play.addEventListener("click", startPlayback);
  stop.addEventListener("click", stopPlayback);
  new MutationObserver(() => {
    if (page.hidden) { stopPlayback(); resetImportConfirmation(); return; }
    if (!refresh.disabled) loadProfiles(true);
  }).observe(page, { attributes: true, attributeFilter: ["hidden"] });
})();