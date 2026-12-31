"""Nya Pixel Art."""

import base64
import binascii
import json
import os
import re
import uuid
from dataclasses import replace
from pathlib import Path
import struct

from astra_plugin_sdk import Plugin, ui_call, ui_page


PROJECTS_DIR = Path.home() / "AstraPixelArtProjects"
ACTIVE_FILE = PROJECTS_DIR / "active.txt"
VALID_ID = re.compile(r"^[0-9a-f]{32}$")
MAX_PROJECT_BYTES = 30_000_000


def project_path(project_id):
    if not isinstance(project_id, str) or not VALID_ID.fullmatch(project_id):
        raise ValueError("Неверный номер проекта.")
    return PROJECTS_DIR / f"{project_id}.json"


def write_text_atomic(path, text):
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + ".tmp")
    temporary.write_text(text, encoding="utf-8")
    os.replace(temporary, path)


def _companion_dir():
    return Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming")) / "astra" / "astra" / "config" / "companion"


def _read_companion():
    path = _companion_dir() / "library.json"
    if not path.is_file() or path.stat().st_size > 16 * 1024 * 1024:
        raise ValueError("Индекс библиотеки Astra не найден или слишком большой.")
    return path, json.loads(path.read_text(encoding="utf-8"))


def _write_companion(path, data):
    write_text_atomic(path, json.dumps(data, ensure_ascii=False, indent=2))


def _png_size(content):
    if not content.startswith(b"\x89PNG\r\n\x1a\n") or len(content) < 24:
        raise ValueError("Файл кадра не является PNG.")
    return struct.unpack_from(">II", content, 16)


def _update_pack_toml(pack_dir, group, name, filename, size, fps):
    """Update the durable TOML source that Astra rereads after a restart."""
    manifest = pack_dir / "animpack.toml"
    if not manifest.is_file():
        raise ValueError("У пользовательского пакета нет animpack.toml.")
    lines = manifest.read_text(encoding="utf-8-sig").splitlines(keepends=True)
    marker = f"[[{group}]]"
    start = next((i for i, line in enumerate(lines) if line.strip() == marker), None)
    while start is not None:
        end = next((i for i in range(start + 1, len(lines))
                    if lines[i].lstrip().startswith("[[")), len(lines))
        block = lines[start:end]
        if any(line.split("#", 1)[0].strip() == f'name = "{name}"' for line in block):
            found = False
            sheet_found = False
            for i, line in enumerate(block):
                stripped = line.lstrip()
                if stripped.startswith("file ="):
                    block[i] = f'file = "clips/{filename}"\n'; found = True
                elif stripped.startswith("fps =") or stripped.startswith("fps  ="):
                    block[i] = f'fps = {fps:g}\n'
                elif stripped.startswith("cell =") and sheet_found:
                    block[i] = f'cell = [{size}, {size}]\n'
                elif stripped.startswith(f"[{group}.sheet]"):
                    sheet_found = True
            if not found:
                block.append(f'file = "clips/{filename}"\n')
            if not sheet_found:
                block.extend([f'\n[{group}.sheet]\n', f'cell = [{size}, {size}]\n'])
            temporary = manifest.with_suffix('.toml.tmp')
            temporary.write_text(''.join(lines[:start] + block + lines[end:]), encoding='utf-8')
            os.replace(temporary, manifest)
            return
        start = next((i for i in range(end, len(lines)) if lines[i].strip() == marker), None)
    raise ValueError(f'Клип «{name}» не найден в animpack.toml.')


@ui_page(
    "main", "Nya Pixel Art", "index.html",
    icon_svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" '
             'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
             '<path d="m16 3 5 5L8 21H3v-5L16 3Z"/>'
             '<path d="m13 6 5 5M3 16l5 5"/></svg>',
)
class Astrapixelart(Plugin):
    """Редактор пиксель-арта."""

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
        if "followAstra" in data:
            if type(data["followAstra"]) is not bool:
                raise ValueError("Неверный режим оформления.")
            settings["followAstra"] = data["followAstra"]
        write_text_atomic(PROJECTS_DIR / "appearance.json", json.dumps(settings, ensure_ascii=False))
        return {"ok": True}

    @ui_call
    async def list_astra_2d(self, **params):
        from .astra_library import list_library
        return list_library()

    @ui_call
    async def preview_astra_2d(self, **params):
        import asyncio
        from .astra_library import preview_clip
        return await asyncio.to_thread(preview_clip, params.get("characterId"), params.get("clipKey"),
                                       pack_id=params.get("packId"))

    @ui_call
    async def set_astra_favorite(self, **params):
        key = params.get("key")
        if not isinstance(key, str) or not key or len(key) > 512:
            raise ValueError("Неверный клип.")
        path = PROJECTS_DIR / "astra-favorites.json"
        favorites = set()
        if path.is_file() and path.stat().st_size <= 2_000_000:
            try:
                value = json.loads(path.read_text(encoding="utf-8"))
                favorites = set(value.get("keys", [])) if isinstance(value, dict) else set()
            except (OSError, ValueError, TypeError):
                favorites = set()
        if params.get("favorite") is False:
            favorites.discard(key)
        else:
            favorites.add(key)
        write_text_atomic(path, json.dumps({"keys": sorted(favorites)}, ensure_ascii=False))
        return {"favorite": key in favorites, "keys": sorted(favorites)}

    @ui_call
    async def list_astra_favorites(self, **params):
        path = PROJECTS_DIR / "astra-favorites.json"
        if not path.is_file():
            return {"keys": []}
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
            keys = value.get("keys", []) if isinstance(value, dict) else []
            return {"keys": [key for key in keys if isinstance(key, str) and len(key) <= 512]}
        except (OSError, ValueError, TypeError):
            return {"keys": []}

    @ui_call
    async def clone_astra_character(self, **params):
        import asyncio
        from .astra_clone import clone_character
        return await asyncio.to_thread(clone_character, params.get('characterId'), params.get('name'))

    @ui_call
    async def activate_astra_character(self, **params):
        character_id = params.get("characterId")
        path, data = _read_companion()
        if not any(item.get("kind") == "pixel" and item.get("id") == character_id
                   for item in data.get("characters", [])):
            raise ValueError("2D-персонаж не найден.")
        data["active_id"] = character_id
        _write_companion(path, data)
        return {"ok": True, "activeId": character_id}

    @ui_call
    async def replace_astra_clip(self, **params):
        character_id = params.get("characterId")
        clip_key = params.get("clipKey")
        animation_id = params.get("animationId")
        path, data = _read_companion()
        character = next((item for item in data.get("characters", [])
                          if item.get("kind") == "pixel" and item.get("id") == character_id), None)
        if not character or not isinstance(clip_key, str) or not isinstance(animation_id, str):
            raise ValueError("Не выбран персонаж, клип или анимация.")
        from .astra_library import character_clips
        entry = next((item for item in character_clips(data, character)
                      if f"{item[0]['id']}|{item[1]}|{item[2]}" == clip_key), None)
        if not entry:
            raise ValueError("Клип не найден.")
        saved = PROJECTS_DIR / f"animation-{animation_id}.json"
        if not saved.is_file() or saved.stat().st_size > MAX_PROJECT_BYTES:
            raise ValueError("Анимация из галереи не найдена.")
        animation = json.loads(saved.read_text(encoding="utf-8"))
        frames = animation.get("frames")
        size = animation.get("size")
        if size not in (8, 16, 32, 64, 128, 256, 512) or not isinstance(frames, list) or not 1 <= len(frames) <= 300:
            raise ValueError("Анимация из галереи повреждена.")
        from PIL import Image
        images = []
        for frame in frames:
            layers = frame.get("layers") if isinstance(frame, dict) else None
            if not isinstance(layers, list) or not layers:
                raise ValueError("Кадр галереи повреждён.")
            output = Image.new("RGBA", (size, size), (0, 0, 0, 0))
            for layer in reversed(layers):
                encoded = layer.get("data", "") if isinstance(layer, dict) else ""
                if not isinstance(encoded, str) or not encoded.startswith("data:image/png;base64,"):
                    raise ValueError("Слой галереи повреждён.")
                try:
                    image = Image.open(__import__("io").BytesIO(base64.b64decode(encoded.split(",", 1)[1], validate=True))).convert("RGBA")
                except Exception as error:
                    raise ValueError("Не удалось прочитать слой галереи.") from error
                if image.size == (size * 3, size * 3):
                    image = image.crop((size, size, size * 2, size * 2))
                if image.size != (size, size):
                    raise ValueError("Размер слоя галереи не совпадает с кадром.")
                if layer.get("visible", True):
                    output.alpha_composite(image, (0, 0))
            images.append(output)
        pack_id = character.get("packs", {}).get("base") or character.get("animset")
        pack = next((item for item in data.get("animsets", []) if item.get("id") == pack_id), None)
        if not pack or not pack_id or str(pack_id).startswith("builtin:"):
            raise ValueError("Сначала скопируй персонажа, чтобы менять его анимации.")
        sheet = Image.new("RGBA", (size * len(images), size), (0, 0, 0, 0))
        for index, image in enumerate(images):
            sheet.paste(image, (index * size, 0), image)
        pack_dir = Path(pack.get("dir") or (_companion_dir() / "pack" / "animpacks" / pack_id))
        clip = entry[3]
        filename = Path(clip.get("file", f"clips/{clip.get('name', 'clip')}.png")).name
        if not filename.lower().endswith(".png"):
            filename = f"{clip.get('name', 'clip')}.png"
        target = pack_dir / "clips" / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = target.with_suffix(target.suffix + ".tmp")
        sheet.save(temporary, format="PNG")
        os.replace(temporary, target)
        group = entry[1]
        updated = dict(clip)
        updated.update(file=f"clips/{filename}", frames=len(images),
                      fps_milli=round(float(animation.get("fps", 8)) * 1000),
                      sheet={"cell": [size, size]})
        pack.setdefault(group, [])
        current_index = next((position for position, item in enumerate(pack[group])
                              if item.get("name") == updated.get("name")), None)
        if current_index is None:
            pack[group].append(updated)
        else:
            pack[group][current_index] = updated
        pack.setdefault("manifest", {}).setdefault(group, [])
        manifest_items = pack["manifest"][group]
        manifest_index = next((position for position, item in enumerate(manifest_items)
                               if item.get("name") == updated.get("name")), None)
        manifest_entry = {"name": updated.get("name"), "file": updated["file"],
                          "frames": len(images), "sheet": {"cell": [size, size]}}
        if manifest_index is None:
            manifest_items.append(manifest_entry)
        else:
            manifest_items[manifest_index] = dict(manifest_items[manifest_index], **manifest_entry)
        if group not in ("clips", "overlay_clips"):
            raise ValueError("Неизвестная группа клипов.")
        _update_pack_toml(pack_dir, group, updated.get("name"), filename, size,
                          float(animation.get("fps", 8)))
        _write_companion(path, data)
        # Read back the source index and verify that the durable file wins.
        refreshed_path, refreshed = _read_companion()
        refreshed_pack = next((item for item in refreshed.get("animsets", [])
                               if item.get("id") == pack_id), None)
        refreshed_clip = next((item for item in refreshed_pack.get(group, [])
                               if item.get("name") == updated.get("name")), None) if refreshed_pack else None
        if not refreshed_clip or refreshed_clip.get("file") != f"clips/{filename}":
            raise ValueError("Замена не прошла повторную проверку.")
            if not refreshed_clip or refreshed_clip.get("file") != f"clips/{filename}":
                raise ValueError("Замена не прошла повторную проверку.")
        return {"ok": True, "characterId": character_id, "clip": updated.get("name"), "path": str(target)}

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
        if len(encoded) > 2_000_000:
            raise ValueError("PNG слишком большой.")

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

        if size not in (8, 16, 32, 64, 128, 256, 512):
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
        if len(text.encode("utf-8")) > MAX_PROJECT_BYTES:
            raise ValueError("Проект слишком большой для сохранения.")

        write_text_atomic(path, text)
        write_text_atomic(ACTIVE_FILE, project_id)

        return {"ok": True, "id": project_id}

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
        if size not in (8, 16, 32, 64, 128, 256, 512):
            raise ValueError("Недопустимый размер кадра.")
        if layout not in fixed and layout != "custom":
            raise ValueError("Недопустимый формат анимации.")
        if not isinstance(frames, list) or not 1 <= len(frames) <= 300:
            raise ValueError("Допускается от 1 до 300 кадров.")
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
    async def gallery_thumbnail(self, **params):
        import asyncio
        from .gallery_preview import thumbnail
        return {"dataUrl": await asyncio.to_thread(thumbnail, project_path(params.get('id')))}

    @ui_call
    async def gallery_copy(self, **params):
        import asyncio
        from .gallery_preview import reduced_copy
        kind = params.get('kind')
        path = project_path(params.get('id'))
        if kind == 'animation':
            path = path.with_name('animation-' + path.name)
        elif kind != 'project':
            raise ValueError('Неизвестный вид работы.')
        return {kind: await asyncio.to_thread(reduced_copy, path, kind, params.get('preview') is True)}

    @ui_call
    async def list_animations(self, **params):
        import asyncio
        return await asyncio.to_thread(self._list_animations)

    def _list_animations(self):
        from .gallery_preview import MAX_READ
        PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
        items = []
        for path in PROJECTS_DIR.glob("animation-*.json"):
            animation_id = path.stem.removeprefix("animation-")
            if not VALID_ID.fullmatch(animation_id):
                continue
            try:
                if path.stat().st_size > MAX_READ:
                    continue
                data = json.loads(path.read_text(encoding="utf-8"))
                items.append({
                    "id": animation_id,
                    "oversized": path.stat().st_size > MAX_PROJECT_BYTES,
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
        return await asyncio.to_thread(self._list_projects)

    def _list_projects(self):
        from .gallery_preview import MAX_READ
        PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
        items = []

        for path in PROJECTS_DIR.glob("*.json"):
            if not VALID_ID.fullmatch(path.stem):
                continue

            try:
                if path.stat().st_size > MAX_READ:
                    continue
                with path.open("r", encoding="utf-8") as file:
                    project = json.load(file)

                items.append({
                    "id": path.stem,
                    "oversized": path.stat().st_size > MAX_PROJECT_BYTES,
                    "name": str(project.get("name", "Без названия"))[:80],
                    "size": project.get("size", 64),
                    "updated": path.stat().st_mtime,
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

    @ui_call
    async def load_project(self, **params):
        project_id = params.get("id")
        path = project_path(project_id)

        if not path.is_file():
            raise ValueError("Проект не найден.")

        if path.stat().st_size > MAX_PROJECT_BYTES:
            raise ValueError("Файл проекта слишком большой.")

        project = json.loads(path.read_text(encoding="utf-8"))
        return {"project": project}


# @ui_page добавляет вкладку в этот список. Включаем прозрачность
# у созданной вкладки, не меняя обработчики сохранения и проектов.
Astrapixelart._astra_ui_contributions[0] = replace(
    Astrapixelart._astra_ui_contributions[0],
    transparent=True,
)


if __name__ == "__main__":
    Astrapixelart().run()