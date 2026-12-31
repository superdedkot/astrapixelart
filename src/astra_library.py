"""Experimental, read-only view of Astra's local companion library index."""

import base64
import hashlib
import json
import os
import tempfile
import tomllib
from pathlib import Path
from functools import lru_cache


MAX_INDEX_BYTES = 16 * 1024 * 1024
MAX_IMAGE_BYTES = 20 * 1024 * 1024
BUILTIN_CACHE_DIR = Path.home() / "AstraPixelArtProjects" / ".builtin-png-cache"
BUILTIN_INDEX = Path(__file__).resolve().parents[1] / "assets" / "builtin-png-index.json"


def companion_directory():
    return Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming")) / "astra" / "astra" / "config" / "companion"


def read_index(directory):
    path = directory / "library.json"
    if not path.is_file():
        raise ValueError("Индекс библиотеки Astra не найден. Откройте раздел моделей Astra и повторите обновление.")
    if path.stat().st_size > MAX_INDEX_BYTES:
        raise ValueError("Индекс библиотеки слишком большой.")
    stat = path.stat()
    return _read_index(path, stat.st_mtime_ns, stat.st_size, stat.st_ino)


@lru_cache(maxsize=1)
def _read_index(path, modified, size, inode):
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or data.get("schema") != 1:
        raise ValueError("Версия индекса Astra пока не поддерживается.")
    return data


def pixel_character(data, character_id):
    return next((item for item in data.get("characters", [])
                 if item.get("kind") == "pixel" and item.get("id") == character_id), None)


def builtin_sources(data, pack):
    """Identify the builtin ancestor from provenance or explicit asset refs."""
    manifest = pack.get("manifest", {}).get("animpack", {})
    references = [pack.get("duplicated_from"), manifest.get("duplicated_from"),
                  manifest.get("patches"), pack.get("patches")]
    for group in ("clips", "overlay_clips"):
        for clip in pack.get(group, []):
            reference = clip.get("file", "")
            if isinstance(reference, str) and reference.startswith("builtin:") and "/" in reference:
                references.append(reference.split("/", 1)[0])
    seen = {pack.get("id")}
    for reference in references:
        if not isinstance(reference, str) or not reference.startswith("builtin:") or reference in seen:
            continue
        seen.add(reference)
        source = next((item for item in data.get("animsets", [])
                       if item.get("id") == reference and item.get("kind") == "pixel"), None)
        if source:
            yield source


def character_clips(data, character, pack_id=None):
    packs = ([{"id": pack_id}] if pack_id else
             character.get("packs", {}).get("effective") or [{"id": character.get("animset")}])
    result = []
    resolved = []
    for reference in packs:
        pack = next((p for p in data.get("animsets", []) if p.get("id") == reference.get("id")), None)
        if not pack:
            continue
        if pack_id and pack.get("kind") != "pixel":
            continue
        resolved.append(pack)
        for group, settings in (("clips", "sprite"), ("overlay_clips", "overlay")):
            for index, clip in enumerate(pack.get(group, [])):
                result.append((pack, group, index, clip, pack.get(settings, {})))
    # Old materialized copies do not acquire clips added in an Astra update.
    # Supplement the read-only browser, not the user's files or active pack.
    # Existing clips (including addon overrides) always win by group and name.
    names = {(group, clip.get("name")) for _, group, _, clip, _ in result}
    for pack in resolved:
        for source in builtin_sources(data, pack):
            for group, settings in (("clips", "sprite"), ("overlay_clips", "overlay")):
                for index, clip in enumerate(source.get(group, [])):
                    identity = group, clip.get("name")
                    if identity not in names:
                        result.append((source, group, index, clip, source.get(settings, {})))
                        names.add(identity)
    return result


def list_library(directory=None):
    directory = Path(directory) if directory is not None else companion_directory()
    data = read_index(directory)
    profiles = []
    for character in data.get("characters", []):
        if character.get("kind") != "pixel":
            continue
        clips = []
        for pack, group, index, clip, settings in character_clips(data, character):
            clips.append({
                "key": f"{pack['id']}|{group}|{index}",
                "name": clip.get("name", "Без названия"),
                "file": clip.get("file", ""),
                "pack": pack.get("name", pack["id"]),
                "overlay": group == "overlay_clips",
                "fps": clip.get("fps_milli", settings.get("fps_milli", 10000)) / 1000,
                "frame": settings.get("frame", 64),
            })
        profiles.append({"id": character["id"], "name": character.get("name", character["id"]),
                         "builtin": bool(character.get("is_builtin")),
                         "active": character["id"] == data.get("active_id"), "clips": clips})
    packs = []
    for pack in data.get("animsets", []):
        if pack.get("kind") != "pixel":
            continue
        character = {"animset": pack["id"]}
        entries = []
        for current, group, index, clip, settings in character_clips(data, character):
            entries.append({"key": f"{current['id']}|{group}|{index}",
                            "name": clip.get("name", "Без названия"),
                            "overlay": group == "overlay_clips",
                            "fps": clip.get("fps_milli", settings.get("fps_milli", 10000)) / 1000})
        packs.append({"id": pack["id"], "name": pack.get("name", pack["id"]), "clips": entries})
    stamp = (directory / 'library.json').stat()
    revision = f'{stamp.st_mtime_ns}-{stamp.st_size}-{stamp.st_ino}'
    if directory == companion_directory() and os.environ.get('LOCALAPPDATA'):
        try:
            engine = (Path(os.environ['LOCALAPPDATA']) / 'Programs/Astra/astra-avatar-engine.exe').stat()
            revision += f'-{engine.st_mtime_ns}-{engine.st_size}-{engine.st_ino}'
        except OSError:
            pass
    return {"profiles": profiles, "packs": packs, "revision": revision, "source": str(directory / "library.json"),
            "notice": "Просмотр локального индекса с новыми клипами встроенного пакета. Пользовательские замены сохранены; файлы Astra не изменяются. Встроенные PNG могут быть недоступны."}


def safe_asset(base, relative):
    if not isinstance(relative, str) or not relative or ":" in relative or "\\" in relative:
        return None
    base = Path(base).resolve()
    target = (base / relative).resolve()
    if not target.is_relative_to(base) or target.suffix.lower() != ".png":
        return None
    return target if target.is_file() else None


def embedded_engine_asset(directory, relative):
    """Materialize a verified builtin PNG into Pixel Art's private cache.

    Astra keeps the current builtin animpack inside its avatar engine rather
    than materializing every PNG under companion/pack. The cache belongs to
    this plugin; Astra's installation and companion files remain untouched.
    """
    if not isinstance(relative, str) or not relative.startswith("builtin:"):
        return None
    # The engine fallback is only valid for Astra's real companion index.
    # Test fixtures and imported indexes must remain self-contained and must
    # never accidentally read the user's installed Astra engine.
    if Path(directory).resolve() != companion_directory().resolve():
        return None
    namespace, separator, filename = relative[len("builtin:"):].partition("/")
    key = f"clips/{filename}" if separator and not filename.startswith("clips/") else filename
    try:
        from .astra_resources import current_files, PATH, PACK
        if (not separator or namespace != PACK.decode().split(':', 1)[1] or
                not PATH.fullmatch(key.encode('utf-8'))):
            return None
        engine = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Astra" / "astra-avatar-engine.exe"
        if not engine.is_file():
            return None
        stat = engine.stat()
        entry = current_files(engine, stat.st_mtime_ns, stat.st_size, stat.st_ino).get(key)
        if entry is None and BUILTIN_INDEX.is_file():
            index = _resource_index(BUILTIN_INDEX, BUILTIN_INDEX.stat().st_mtime_ns)
            if namespace == index.get('namespace'):
                entry = index.get('files', {}).get(key)
        if not entry:
            return None
        start, length = entry.get("offset"), entry.get("length")
        if type(start) is not int or start < 0 or type(length) is not int or not 0 < length <= MAX_IMAGE_BYTES:
            return None
        # Verify the actual sheet, including after an engine update that
        # relocates unchanged PNGs. Never pick an image by size or order.
        with engine.open('rb') as stream:
            stream.seek(start)
            content = stream.read(length)
            if hashlib.sha256(content).hexdigest() != entry['sha256']:
                stat = engine.stat()
                position = _png_positions(engine, stat.st_mtime_ns, stat.st_size, stat.st_ino).get(entry['sha256'])
                if position is None:
                    return None
                stream.seek(position)
                content = stream.read(length)
        if (not content.startswith(b"\x89PNG\r\n\x1a\n") or
                not content.endswith(b"IEND\xaeB`\x82") or
                hashlib.sha256(content).hexdigest() != entry.get("sha256")):
            return None
        cache = BUILTIN_CACHE_DIR
        cache.mkdir(parents=True, exist_ok=True)
        target = cache / Path(filename).name
        if not target.is_file() or target.stat().st_size != len(content) or target.read_bytes() != content:
            with tempfile.NamedTemporaryFile(dir=cache, delete=False) as stream:
                temporary = Path(stream.name)
                stream.write(content)
            try:
                os.replace(temporary, target)
            finally:
                temporary.unlink(missing_ok=True)
        return target, "Встроенный PNG Astra (копия в кеше Pixel Art)"
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        return None


@lru_cache(maxsize=1)
def _resource_index(path, modified):
    return json.loads(path.read_text(encoding='utf-8'))


@lru_cache(maxsize=1)
def _png_positions(engine, modified, size, inode):
    import mmap
    signature = bytes.fromhex('89504e470d0a1a0a0000000d49484452')
    end = bytes.fromhex('0000000049454e44ae426082')
    positions = {}
    with engine.open('rb') as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as image:
        start = image.find(signature)
        while start >= 0:
            stop = image.find(end, start, start + MAX_IMAGE_BYTES)
            if stop >= 0:
                positions[hashlib.sha256(image[start:stop + len(end)]).hexdigest()] = start
            start = image.find(signature, start + len(signature))
    return positions


def find_builtin_copy(directory, data, pack, group, clip, settings):
    """Read matching materialized assets; never modify or restore Astra packages."""
    reference = clip.get("file", "")
    if reference.startswith("builtin:"):
        namespace, separator, filename = reference[len("builtin:"):].partition("/")
        if not separator:
            return None
    elif str(pack.get("id", "")).startswith("builtin:"):
        namespace = pack["id"][len("builtin:"):]
        filename = Path(reference).name
    else:
        return None
    original = next((item for item in data.get("animsets", [])
                     if item.get("id") == f"builtin:{namespace}" and item.get("kind") == "pixel"), None)
    if original is None or "/" in filename or "\\" in filename or ":" in filename:
        return None
    original_clip = next((item for item in original.get(group, [])
                          if item.get("name") == clip.get("name") and
                          Path(item.get("file", "")).name == filename), None)
    if original_clip is None:
        return None
    root = Path(directory) / "pack"
    # Active materializations outrank archived/deleted copies. Bound discovery to
    # immediate package folders, not arbitrary recursive filesystem searches.
    containers = [(root / "animpacks", "Локальная копия")]
    containers += [(path / "animsets", "Резервная копия до миграции")
                   for path in sorted(root.glob(".pre-migration-*")) if path.is_dir()]
    containers.append((root / ".trash" / "animpacks", "Копия из корзины Astra"))
    settings_key = "overlay" if group == "overlay_clips" else "sprite"
    for container, label in containers:
        if not container.is_dir():
            continue
        for folder in sorted(container.iterdir()):
            if not folder.name.startswith(f"builtin-{namespace}-copy"):
                continue
            if not folder.is_dir() or not folder.resolve().is_relative_to(root.resolve()):
                continue
            manifest = folder / "animpack.toml"
            if not manifest.is_file() or manifest.stat().st_size > MAX_INDEX_BYTES:
                continue
            try:
                candidate = tomllib.loads(manifest.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            if candidate.get("animpack", {}).get("kind") != "pixel":
                continue
            if candidate.get(settings_key, {}).get("frame", 64) != settings.get("frame", 64):
                continue
            for entry in candidate.get(group, []):
                relative = entry.get("file", "")
                if entry.get("name") != clip.get("name") or Path(relative).name != filename:
                    continue
                asset = safe_asset(folder, relative)
                if asset:
                    return asset, f"{label}: {asset}. Это сохранённая версия, она может отличаться от встроенной."
    return None


def preview_clip(character_id, clip_key, directory=None, pack_id=None):
    directory = Path(directory) if directory is not None else companion_directory()
    data = read_index(directory)
    character = pixel_character(data, character_id)
    if not character:
        raise ValueError("2D-профиль не найден. Обновите список.")
    entry = next((item for item in character_clips(data, character, pack_id)
                  if f"{item[0]['id']}|{item[1]}|{item[2]}" == clip_key), None)
    if entry is None:
        raise ValueError("Анимация не найдена. Обновите список.")
    pack, group, index, clip, settings = entry
    relative = clip.get("file", "")
    # Only paths named by the index, never arbitrary paths from the UI.
    asset = None
    source = ""
    builtin = str(pack.get("id", "")).startswith("builtin:")
    for base in ((pack.get("dir"),) if pack_id or builtin else
                 (character.get("dir"), pack.get("dir"))):
        if base:
            asset = safe_asset(base, relative)
            if asset:
                break
    if asset is not None:
        source = f"Локальный PNG: {asset}"
    else:
        reference = (f"{pack['id']}/{relative}" if builtin and not relative.startswith('builtin:') else relative)
        fallback = embedded_engine_asset(directory, reference)
        if not fallback:
            fallback = find_builtin_copy(directory, data, pack, group, clip, settings)
        if fallback:
            asset, source = fallback
    if asset is None:
        return {"available": False, "message": "Изображение встроено в Astra или отсутствует на диске. Выберите выше пакет с локальной копией PNG: копия профиля может всё ещё ссылаться на встроенный пакет. Воспроизведение и копирование доступны после загрузки изображения."}
    if asset.stat().st_size > MAX_IMAGE_BYTES:
        raise ValueError("PNG больше 20 МБ.")
    content = asset.read_bytes()
    if len(content) > MAX_IMAGE_BYTES or not content.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("Неподходящий PNG.")
    manifest_clip = next((item for item in pack.get("manifest", {}).get(group, [])
                          if item.get("name") == clip.get("name")), {})
    sheet = clip.get("sheet", manifest_clip.get("sheet", {}))
    cell = sheet.get("cell", [settings.get("frame", 64)] * 2)
    if (not isinstance(cell, list) or len(cell) != 2 or
            any(type(value) is not int or not 1 <= value <= 2048 for value in cell)):
        raise ValueError("Некорректный размер ячейки спрайта Astra.")
    return {"available": True, "source": source, "dataUrl": "data:image/png;base64," + base64.b64encode(content).decode("ascii"),
            "frame": cell[0], "cell": cell,
            "frames": clip.get("frames", manifest_clip.get("frames")),
            "fps": clip.get("fps_milli", settings.get("fps_milli", 10000)) / 1000 * clip.get("speed_pct", 100) / 100,
            "loops": clip.get("loops", True)}