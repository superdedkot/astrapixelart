"""Nya Studio Art."""

import base64
import binascii
import hashlib
import json
import logging
import math
import os
import re
import uuid
from dataclasses import replace
from functools import lru_cache
from pathlib import Path
from time import perf_counter

from astra_plugin_sdk import Plugin, ui_call, ui_page


PROJECTS_DIR = Path.home() / "AstraPixelArtProjects"
ACTIVE_FILE = PROJECTS_DIR / "active.txt"
VALID_ID = re.compile(r"^[0-9a-f]{32}$")
MAX_PROJECT_BYTES = 200_000_000
UPLOAD_CHUNK_CHARS = 2_400_000
DIAGNOSTICS = logging.getLogger("astrapixelart.diagnostics")
BACKEND_INSTANCE = uuid.uuid4().hex[:16]
LIFECYCLE_TAG = re.compile(r"[0-9a-f]{16}")
DIAGNOSTIC_OPERATIONS = {"rotate", "move", "fill", "save", "export", "paint",
                         "select", "deform", "history", "animation", "import", "frame", "tab", "open", "pixel_probe"}
DIAGNOSTIC_VARIANTS = {"none", "pen", "eraser", "layer", "selection", "art",
                       "frames", "png", "sprite_png", "gif", "apng", "mp4", "webm",
                       "undo_delete", "redo_delete", "cache_delete", "tile_128", "tile_256", "tile_384",
                       "repeat_256"}
DIAGNOSTIC_EVENTS = {"start", "stage", "finish", "error", "recovered"}
DIAGNOSTIC_STAGES = {"prepare", "copy", "read", "history", "compute", "write",
                     "display", "step", "event", "redraw", "frame", "cache_hit", "decode",
                     "restore", "layer_list", "canvas_clear", "restored_draw", "complete",
                     "interrupted", "pending", "snapshot_sync", "png_wait", "json_sync",
                     "upload_wait", "verify", "undo_raf_first", "undo_raf_next",
                     "raf_first", "raf_next", "input_delay", "handler", "history_setup",
                     "first_redraw", "outside_down_delay", "pack", "bridge_roundtrip",
                     "delta_upload", "delta_fallback", "project_list", "project_load",
                     "activate", "gallery", "migration", "editor_controls", "png_cache_seed"} | {
                         f"layer_draw_{index}" for index in range(1, 21)} | {
                         f"read_{index}" for index in range(1, 6)}


def project_path(project_id):
    if not isinstance(project_id, str) or not VALID_ID.fullmatch(project_id):
        raise ValueError("Неверный номер проекта.")
    return PROJECTS_DIR / f"{project_id}.json"


def write_text_atomic(path, text):
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)


def write_bytes_atomic(path, data):
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_bytes(data)
    os.replace(temporary, path)


def project_file_stamp(info):
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


@lru_cache(maxsize=512)
def read_project_summary(path, stamp):
    """Retain only small gallery fields, never the parsed layers or PNGs."""
    with path.open("r", encoding="utf-8") as file:
        project = json.load(file)
    # Compare path stats consistently: on Windows fstat can omit identity fields.
    if project_file_stamp(path.stat()) != stamp:
        raise OSError("Project changed during gallery scan")
    if not isinstance(project, dict):
        raise ValueError("Invalid project metadata")
    size = project.get("size", 64)
    return str(project.get("name", "Без названия"))[:80], size if type(size) is int else 64


def list_project_files():
    """Read gallery metadata; unchanged projects need only a stat call."""
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    items = []

    for path in PROJECTS_DIR.glob("*.json"):
        if not VALID_ID.fullmatch(path.stem):
            continue

        try:
            info = path.stat()
            name, size = read_project_summary(path, project_file_stamp(info))

            items.append({
                "id": path.stem,
                "name": name,
                "size": size,
                "updated": info.st_mtime,
            })
        except (OSError, ValueError, TypeError):
            continue

    items.sort(key=lambda item: item["updated"], reverse=True)

    active_id = ""
    try:
        active_id = ACTIVE_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        pass

    return {"projects": items, "activeId": active_id}


@ui_page(
    "main", "Nya Studio Art", "index.html",
    icon_svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" '
             'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
             '<path d="m16 3 5 5L8 21H3v-5L16 3Z"/>'
             '<path d="m13 6 5 5M3 16l5 5"/></svg>',
)
class Astrapixelart(Plugin):
    """Редактор пиксель-арта."""

    @ui_call
    async def record_diagnostic(self, **params):
        """Forward only bounded, structured metadata to Astra's SDK log bridge."""
        operation = params.get("operation")
        event = params.get("event")
        stage = params.get("stage")
        elapsed = params.get("elapsedMs")
        size = params.get("canvasSize")
        run_id = params.get("runId", 0)
        variant = params.get("variant", "none")
        if (type(operation) is not str or operation not in DIAGNOSTIC_OPERATIONS or
                type(event) is not str or event not in DIAGNOSTIC_EVENTS or
                type(stage) is not str or stage not in DIAGNOSTIC_STAGES or
                type(elapsed) not in (int, float) or
                not math.isfinite(elapsed) or not 0 <= elapsed <= 3_600_000 or
                type(size) is not int or
                type(run_id) is not int or not 0 <= run_id <= 9_007_199_254_740_991 or
                type(variant) is not str or variant not in DIAGNOSTIC_VARIANTS or
                size not in (8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096)):
            raise ValueError("Неверные диагностические данные.")
        # No free-form text, identifiers, paths, pixels or project content.
        message = "APA run=%d operation=%s variant=%s event=%s stage=%s elapsed_ms=%.1f canvas=%d" % (
            run_id, operation, variant, event, stage, elapsed, size)
        if "cachedLayers" in params or "encodedLayers" in params:
            cached, encoded = params.get("cachedLayers"), params.get("encodedLayers")
            if ((operation, variant, event, stage) != ("save", "art", "stage", "snapshot_sync") or
                    type(cached) is not int or type(encoded) is not int or
                    cached < 0 or encoded < 0 or cached + encoded > 20):
                raise ValueError("Неверные счётчики слоёв.")
            message += f" cached_layers={cached} encoded_layers={encoded}"
        if any(key in params for key in ("changedPixels", "dirtyWidth", "dirtyHeight", "canvasReplaced")):
            changed = params.get("changedPixels")
            width, height = params.get("dirtyWidth"), params.get("dirtyHeight")
            replaced = params.get("canvasReplaced")
            if ((operation, event, stage) != ("fill", "stage", "write") or
                    type(width) is not int or type(height) is not int or
                    not 1 <= width <= size or not 1 <= height <= size or
                    type(changed) is not int or not 1 <= changed <= width * height or
                    type(replaced) is not bool):
                raise ValueError("Неверные данные области заливки.")
            message += (f" changed_pixels={changed} dirty_width={width} dirty_height={height}"
                        f" canvas_replaced={int(replaced)}")
        (DIAGNOSTICS.warning if event in ("error", "recovered") else DIAGNOSTICS.info)(message)
        return {"ok": True}

    @ui_call
    async def probe_pixel_bridge(self, **params):
        """Measure bounded base64 decoding without storing the sample."""
        size = params.get("size")
        chunk = params.get("chunk")
        if type(size) is not int or size not in (128, 256, 384):
            raise ValueError("Недопустимый размер диагностического участка.")
        count = size * size * 4
        if type(chunk) is not str or len(chunk) != 4 * ((count + 2) // 3):
            raise ValueError("Недопустимый размер диагностических данных.")
        started = perf_counter()
        try:
            decoded = base64.b64decode(chunk, validate=True)
        except (ValueError, binascii.Error) as error:
            raise ValueError("Некорректные диагностические данные.") from error
        elapsed_ms = (perf_counter() - started) * 1000
        if len(decoded) != count:
            raise ValueError("Неверное число диагностических байтов.")
        return {"bytes": count, "decodeMs": elapsed_ms}

    @ui_call
    async def begin_project_upload(self, **params):
        token = uuid.uuid4().hex
        uploads = PROJECTS_DIR / ".uploads"
        uploads.mkdir(parents=True, exist_ok=True)
        (uploads / f"{token}.json.part").write_text("", encoding="utf-8")
        return {"token": token, "chunkChars": UPLOAD_CHUNK_CHARS}

    @ui_call
    async def append_project_upload(self, **params):
        token = params.get("token")
        chunk = params.get("chunk")
        if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f]{32}", token):
            raise ValueError("Неверная сессия загрузки проекта.")
        if not isinstance(chunk, str) or len(chunk) > UPLOAD_CHUNK_CHARS:
            raise ValueError("Недопустимый размер части проекта.")
        path = PROJECTS_DIR / ".uploads" / f"{token}.json.part"
        if not path.is_file() or path.stat().st_size + len(chunk.encode("utf-8")) > MAX_PROJECT_BYTES:
            raise ValueError("Сессия проекта не найдена или проект слишком большой.")
        with path.open("a", encoding="utf-8") as file:
            file.write(chunk)
        return {"ok": True}

    @ui_call
    async def finish_project_upload(self, **params):
        token = params.get("token")
        if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f]{32}", token):
            raise ValueError("Неверная сессия загрузки проекта.")
        path = PROJECTS_DIR / ".uploads" / f"{token}.json.part"
        if not path.is_file():
            raise ValueError("Сессия загрузки проекта не найдена.")
        try:
            project = json.loads(path.read_text(encoding="utf-8"))
            if "baseVersion" in params:
                # No suspension between reading the base and saving it: the
                # save_project coroutine contains no awaits.
                project = self.merge_project_upload(project, params["baseVersion"])
                if project is None:
                    return {"ok": False, "needFull": True}
            return await self.save_project(project=project)
        finally:
            path.unlink(missing_ok=True)

    def merge_project_upload(self, project, version):
        if (not isinstance(project, dict) or not isinstance(version, str) or
                not re.fullmatch(r"[a-f0-9]{64}", version)):
            raise ValueError("Неверная версия проекта.")
        path = project_path(project.get("id"))
        try:
            with path.open("rb") as file:
                raw = file.read(MAX_PROJECT_BYTES + 1)
        except FileNotFoundError:
            return None
        if len(raw) > MAX_PROJECT_BYTES or hashlib.sha256(raw).hexdigest() != version:
            return None
        base = json.loads(raw)
        if base.get("id") != project.get("id") or base.get("size") != project.get("size"):
            return None
        layers = project.get("layers")
        if not isinstance(layers, list) or not 1 <= len(layers) <= 20:
            raise ValueError("Допускается от 1 до 20 слоёв.")
        for layer in layers:
            if not isinstance(layer, dict):
                raise ValueError("Повреждён слой.")
            if "fromLayer" in layer:
                index = layer.pop("fromLayer")
                if type(index) is not int or not 0 <= index < len(base["layers"]) or "data" in layer:
                    raise ValueError("Неверная ссылка на сохранённый слой.")
                layer["data"] = base["layers"][index]["data"]
        return project

    @ui_call
    async def open_author_telegram(self, **params):
        import asyncio
        import webbrowser
        opened = await asyncio.to_thread(webbrowser.open, "https://t.me/super_ded_kot", new=2)
        if not opened:
            raise ValueError("Не удалось открыть браузер. Адрес канала: https://t.me/super_ded_kot")
        return {"ok": True}

    @ui_call
    async def get_export_settings(self, **params):
        from .export_settings import get_export_directory
        return {"directory": str(get_export_directory())}

    @ui_call
    async def list_export_directories(self, **params):
        import asyncio
        from .export_settings import list_export_directories
        return await asyncio.to_thread(list_export_directories, params.get("directory"))

    @ui_call
    async def set_export_directory(self, **params):
        from .export_settings import save_export_directory
        return {"directory": save_export_directory(params.get("directory"))}

    @ui_call
    async def choose_export_directory(self, **params):
        from .export_settings import start_directory_picker
        return start_directory_picker()

    @ui_call
    async def poll_export_directory(self, **params):
        from .export_settings import poll_directory_picker
        return poll_directory_picker()

    @ui_call
    async def load_appearance(self, **params):
        path = PROJECTS_DIR / "appearance.json"
        if not path.is_file():
            return {"settings": None}
        if path.stat().st_size > 4096:
            raise ValueError("Файл оформления повреждён.")
        return {"settings": json.loads(path.read_text(encoding="utf-8"))}

    @ui_call
    async def save_appearance(self, **params):
        data = params.get("settings")
        if not isinstance(data, dict):
            raise ValueError("Не получены настройки оформления.")
        settings = {}
        mode = data.get("mode", "astra")
        if mode not in ("astra", "custom"):
            raise ValueError("Неверный режим оформления.")
        settings["mode"] = mode
        for key, low, high in [("opacity", 10, 100), ("radius", 0, 36), ("blur", 0, 24)]:
            value = data.get(key)
            if type(value) not in (int, float) or not low <= value <= high:
                raise ValueError("Неверное значение оформления.")
            settings[key] = round(value)
        if type(data.get("glass")) is not bool or data.get("font") not in ("pixel", "regular", "hand"):
            raise ValueError("Неверные настройки оформления.")
        if not isinstance(data.get("color"), str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", data["color"]):
            raise ValueError("Неверный цвет текста.")
        for key, default in {"panelColor": "#411622", "controlColor": "#ff7775", "toggleColor": "#cf1c29",
                             "secondaryColor": "#2c2c30", "buttonColor": "#ffffff"}.items():
            value = data.get(key, default)
            if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
                raise ValueError("Неверный цвет оформления.")
            settings[key] = value
        opacity = data.get("buttonOpacity", 8)
        if type(opacity) not in (int, float) or not 0 <= opacity <= 100:
            raise ValueError("Неверная непрозрачность кнопок.")
        settings.update(glass=data["glass"], font=data["font"], color=data["color"], buttonOpacity=round(opacity))
        write_text_atomic(PROJECTS_DIR / "appearance.json", json.dumps(settings, ensure_ascii=False))
        return {"ok": True}

    @ui_call
    async def list_astra_2d(self, **params):
        from .astra_library import list_library
        return list_library()

    @ui_call
    async def preview_astra_2d(self, **params):
        from .astra_library import preview_clip
        return preview_clip(params.get("characterId"), params.get("clipKey"), pack_id=params.get("packId"))

    @ui_call
    async def export_gif(self, **params):
        from .gif_export import save_gif_file
        return save_gif_file(params)

    @ui_call
    async def export_apng(self, **params):
        from .apng_export import save_apng_file
        return save_apng_file(params)

    @ui_call
    async def export_mp4(self, **params):
        from .mp4_export import save_mp4_file
        return save_mp4_file(params)

    @ui_call
    async def export_webm(self, **params):
        from .webm_export import save_webm_file
        return save_webm_file(params)

    @ui_call
    async def save_png(self, **params):
        data_url = params.get("data_url", "")
        prefix = "data:image/png;base64,"

        if not isinstance(data_url, str) or not data_url.startswith(prefix):
            raise ValueError("Не получены данные PNG.")

        encoded = data_url[len(prefix):]
        if len(encoded) > 100_000_000:
            raise ValueError("PNG слишком большой для одного запроса.")

        try:
            png = base64.b64decode(encoded, validate=True)
        except (ValueError, binascii.Error) as error:
            raise ValueError("Данные PNG повреждены.") from error

        if not png.startswith(b"\x89PNG\r\n\x1a\n"):
            raise ValueError("Полученные данные не являются PNG.")

        from .export_settings import get_export_directory
        downloads = get_export_directory()
        downloads.mkdir(parents=True, exist_ok=True)

        number = 1
        while True:
            filename = (
                "astrapixelart.png"
                if number == 1
                else f"astrapixelart-{number}.png"
            )
            path = downloads / filename

            try:
                with path.open("xb") as file:
                    file.write(png)
                break
            except FileExistsError:
                number += 1

        return {"path": str(path)}

    @ui_call
    async def save_project(self, **params):
        project = params.get("project")

        if not isinstance(project, dict):
            raise ValueError("Не получены данные проекта.")

        project_id = project.get("id")
        path = project_path(project_id)
        size = project.get("size")
        layers = project.get("layers")
        colors = project.get("usedColors")

        if size not in (8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096):
            raise ValueError("Недопустимый размер холста.")
        if not isinstance(layers, list) or not 1 <= len(layers) <= 20:
            raise ValueError("Допускается от 1 до 20 слоёв.")
        if not isinstance(colors, list) or len(colors) > 45:
            raise ValueError("Неверная палитра проекта.")

        for layer in layers:
            if not isinstance(layer, dict):
                raise ValueError("Повреждён слой.")
            data = layer.get("data", "")
            if not isinstance(data, str) or not data.startswith(
                "data:image/png;base64,"
            ):
                raise ValueError("Повреждено изображение слоя.")

        text = json.dumps(project, ensure_ascii=False)
        encoded = text.encode("utf-8")
        if len(encoded) > MAX_PROJECT_BYTES:
            raise ValueError("Проект слишком большой для сохранения.")

        write_bytes_atomic(path, encoded)
        write_text_atomic(ACTIVE_FILE, project_id)

        return {"ok": True, "id": project_id, "version": hashlib.sha256(encoded).hexdigest()}

    @ui_call
    async def save_animation(self, **params):
        animation = params.get("animation")
        if not isinstance(animation, dict):
            raise ValueError("Не получены данные анимации.")
        animation_id = animation.get("id")
        if not isinstance(animation_id, str) or not VALID_ID.fullmatch(animation_id):
            raise ValueError("Неверный номер анимации.")
        size = animation.get("size")
        frames = animation.get("frames")
        layout = animation.get("format")
        fixed = {2, 4, 6, 8, 9, 10, 12, 15, 16, 20, 21}
        if size not in (8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096):
            raise ValueError("Недопустимый размер кадра.")
        if layout not in fixed and layout != "custom":
            raise ValueError("Недопустимый формат анимации.")
        if not isinstance(frames, list) or not 1 <= len(frames) <= 1200:
            raise ValueError("Допускается от 1 до 1200 кадров (20 секунд при 60 FPS).")
        if layout in fixed and len(frames) != layout:
            raise ValueError("Число кадров не соответствует формату.")
        for frame in frames:
            if not isinstance(frame, dict):
                raise ValueError("Повреждён кадр.")
            layers = frame.get("layers")
            if not isinstance(layers, list) or not 1 <= len(layers) <= 20:
                raise ValueError("В кадре должно быть от 1 до 20 слоёв.")
            for layer in layers:
                if not isinstance(layer, dict) or not isinstance(layer.get("data"), str):
                    raise ValueError("Повреждён слой кадра.")
                if not layer["data"].startswith("data:image/png;base64,"):
                    raise ValueError("Неверное изображение слоя кадра.")
        text = json.dumps(animation, ensure_ascii=False)
        if len(text.encode("utf-8")) > MAX_PROJECT_BYTES:
            raise ValueError("Анимация слишком большая для сохранения.")
        path = PROJECTS_DIR / f"animation-{animation_id}.json"
        write_text_atomic(path, text)
        return {"ok": True, "id": animation_id}

    @ui_call
    async def load_animation(self, **params):
        animation_id = params.get("id")
        if not isinstance(animation_id, str) or not VALID_ID.fullmatch(animation_id):
            raise ValueError("Неверный номер анимации.")
        path = PROJECTS_DIR / f"animation-{animation_id}.json"
        if not path.is_file():
            raise ValueError("Анимация не найдена.")
        if path.stat().st_size > MAX_PROJECT_BYTES:
            raise ValueError("Файл анимации слишком большой.")
        return {"animation": json.loads(path.read_text(encoding="utf-8"))}

    @ui_call
    async def list_animations(self, **params):
        PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
        items = []
        for path in PROJECTS_DIR.glob("animation-*.json"):
            animation_id = path.stem.removeprefix("animation-")
            if not VALID_ID.fullmatch(animation_id):
                continue
            try:
                if path.stat().st_size > MAX_PROJECT_BYTES:
                    continue
                data = json.loads(path.read_text(encoding="utf-8"))
                items.append({
                    "id": animation_id,
                    "name": str(data.get("name", "Без названия"))[:80],
                    "size": data.get("size"),
                    "frames": len(data.get("frames", [])),
                    "updated": path.stat().st_mtime,
                })
            except (OSError, ValueError, TypeError):
                continue
        items.sort(key=lambda item: item["updated"], reverse=True)
        return {"animations": items}
    @ui_call
    async def rename_saved_item(self, **params):
        kind = params.get("kind")
        item_id = params.get("id")
        name = params.get("name")
        if kind not in ("project", "animation"):
            raise ValueError("Неизвестный вид работы.")
        if not isinstance(item_id, str) or not VALID_ID.fullmatch(item_id):
            raise ValueError("Неверный номер работы.")
        if not isinstance(name, str):
            raise ValueError("Укажи название.")
        name = name.strip()
        if not name or len(name) > 80 or any(ord(char) < 32 for char in name):
            raise ValueError("Название должно содержать от 1 до 80 символов.")

        path = (
            project_path(item_id) if kind == "project"
            else PROJECTS_DIR / f"animation-{item_id}.json"
        )
        if not path.is_file():
            raise ValueError("Работа не найдена.")
        if path.stat().st_size > MAX_PROJECT_BYTES:
            raise ValueError("Файл слишком большой.")

        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or data.get("id") != item_id:
            raise ValueError("Файл работы повреждён.")
        data["name"] = name
        text = json.dumps(data, ensure_ascii=False)
        if len(text.encode("utf-8")) > MAX_PROJECT_BYTES:
            raise ValueError("Файл слишком большой.")
        write_text_atomic(path, text)
        return {"ok": True, "id": item_id, "name": name}
    @ui_call
    async def delete_saved_item(self, **params):
        kind = params.get("kind")
        item_id = params.get("id")
        if kind not in ("project", "animation"):
            raise ValueError("Неизвестный вид работы.")
        if not isinstance(item_id, str) or not VALID_ID.fullmatch(item_id):
            raise ValueError("Неверный номер работы.")

        if kind == "project":
            path = project_path(item_id)
            try:
                active_id = ACTIVE_FILE.read_text(encoding="utf-8").strip()
            except OSError:
                active_id = ""
            if active_id == item_id:
                raise ValueError("Сначала открой другой Art-проект.")
        else:
            path = PROJECTS_DIR / f"animation-{item_id}.json"

        if not path.is_file():
            raise ValueError("Работа не найдена.")

        trash = PROJECTS_DIR / ".trash"
        trash.mkdir(parents=True, exist_ok=True)
        destination = trash / f"{path.stem}-{uuid.uuid4().hex}.json"
        os.replace(path, destination)
        return {"ok": True}

    @ui_call
    async def list_projects(self, **params):
        import asyncio

        page = params.get("startupPage")
        if isinstance(page, str) and LIFECYCLE_TAG.fullmatch(page):
            DIAGNOSTICS.info("APA lifecycle event=ui_start page=%s backend=%s", page, BACKEND_INSTANCE)
        return await asyncio.to_thread(list_project_files)

    @ui_call
    async def load_project(self, **params):
        project_id = params.get("id")
        path = project_path(project_id)

        if not path.is_file():
            raise ValueError("Проект не найден.")

        if path.stat().st_size > MAX_PROJECT_BYTES:
            raise ValueError("Файл проекта слишком большой.")

        encoded = path.read_bytes()
        project = json.loads(encoded.decode("utf-8"))
        if not isinstance(project, dict) or project.get("id") != project_id:
            raise ValueError("Неверный номер проекта в файле.")
        return {"project": project, "version": hashlib.sha256(encoded).hexdigest()}

    @ui_call
    async def activate_project(self, **params):
        project_id = params.get("id")
        if not project_path(project_id).is_file():
            raise ValueError("Проект не найден.")
        try:
            active_id = ACTIVE_FILE.read_text(encoding="utf-8").strip()
        except (FileNotFoundError, UnicodeDecodeError):
            active_id = None
        if active_id != project_id:
            write_text_atomic(ACTIVE_FILE, project_id)
        return {"ok": True}

    @ui_call
    async def project_preview(self, **params):
        import asyncio
        from .project_thumbnail import project_thumbnail

        path = project_path(params.get("id"))
        return {"dataUrl": await asyncio.to_thread(project_thumbnail, path)}

    @ui_call
    async def begin_frame_cache(self, **params):
        from .frame_cache import begin
        return begin(PROJECTS_DIR)

    @ui_call
    async def append_frame_cache(self, **params):
        import asyncio
        from .frame_cache import append
        return await asyncio.to_thread(append, params.get("token"), params.get("chunk"))

    @ui_call
    async def finish_frame_cache(self, **params):
        import asyncio
        from .frame_cache import finish
        return await asyncio.to_thread(finish, params.get("token"))

    @ui_call
    async def read_frame_cache(self, **params):
        import asyncio
        from .frame_cache import read
        return await asyncio.to_thread(read, params.get("token"), params.get("offset", 0))

    @ui_call
    async def delete_frame_cache(self, **params):
        import asyncio
        from .frame_cache import remove
        return await asyncio.to_thread(remove, params.get("token"))

    @ui_call
    async def begin_history_cache(self, **params):
        from .frame_cache import begin
        return begin(PROJECTS_DIR, "history")

    @ui_call
    async def append_history_cache(self, **params):
        import asyncio
        from .frame_cache import append
        return await asyncio.to_thread(append, params.get("token"), params.get("chunk"), "history")

    @ui_call
    async def finish_history_cache(self, **params):
        import asyncio
        from .frame_cache import finish
        return await asyncio.to_thread(finish, params.get("token"), "history")

    @ui_call
    async def read_history_cache(self, **params):
        import asyncio
        from .frame_cache import read
        return await asyncio.to_thread(read, params.get("token"), params.get("offset", 0), "history")

    @ui_call
    async def delete_history_cache(self, **params):
        import asyncio
        from .frame_cache import remove
        return await asyncio.to_thread(remove, params.get("token"), "history")

    @ui_call
    async def begin_large_ui_upload(self, **params):
        from .large_ui_upload import begin
        return begin(PROJECTS_DIR, params.get("operation"))

    @ui_call
    async def append_large_ui_upload(self, **params):
        import asyncio
        from .large_ui_upload import append
        return await asyncio.to_thread(append, params.get("token"), params.get("chunk"))

    @ui_call
    async def finish_large_ui_upload(self, **params):
        import asyncio
        from .large_ui_upload import finish
        from .apng_export import save_apng_file
        from .gif_export import save_gif_file
        from .mp4_export import save_mp4_file
        from .webm_export import save_webm_file

        operation, value = await asyncio.to_thread(finish, params.get("token"))
        handlers = {
            "save_animation": lambda **data: self.save_animation(**data),
            "export_apng": lambda **data: save_apng_file(data),
            "export_gif": lambda **data: save_gif_file(data),
            "export_mp4": lambda **data: save_mp4_file(data),
            "export_webm": lambda **data: save_webm_file(data),
            "save_png": lambda **data: self.save_png(**data),
        }
        handler = handlers[operation]
        if operation == "save_png":
            return await handler(**value)
        from .export_jobs import start
        return start(operation, handler, value, PROJECTS_DIR)

    @ui_call
    async def cancel_large_ui_upload(self, **params):
        import asyncio
        from .large_ui_upload import cancel
        return await asyncio.to_thread(cancel, params.get("token"))

    @ui_call
    async def poll_large_ui_upload(self, **params):
        import asyncio
        from .export_jobs import poll
        return await asyncio.to_thread(poll, params.get("job"), PROJECTS_DIR)


# @ui_page добавляет вкладку в этот список. Включаем прозрачность
# у созданной вкладки, не меняя обработчики сохранения и проектов.
Astrapixelart._astra_ui_contributions[0] = replace(
    Astrapixelart._astra_ui_contributions[0],
    transparent=True,
)


if __name__ == "__main__":
    Astrapixelart().run()