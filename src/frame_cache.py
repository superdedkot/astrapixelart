"""Temporary, chunked PNG cache for future inactive animation frames.

Cache entries are disposable and are never a replacement for saved animations.
The UI must keep a canvas until finish() confirms that its PNG is on disk.
"""

import atexit
import base64
import binascii
import hashlib
import re
import tempfile
import threading
import uuid
from pathlib import Path

from PIL import Image


CHUNK_CHARS = 1_000_000
MAX_PNG_BYTES = 200_000_000
MAX_ENTRIES = 64
MAX_HISTORY_ENTRIES = 40
TOKEN = re.compile(r"[0-9a-f]{32}\Z")
_lock = threading.RLock()
_directories = {}
_entries = {}


def _root(projects_dir, kind="frame"):
    projects_dir = Path(projects_dir).resolve()
    key = (projects_dir, kind)
    directory = _directories.get(key)
    if directory is None or not Path(directory.name).is_dir():
        projects_dir.mkdir(parents=True, exist_ok=True)
        directory = tempfile.TemporaryDirectory(prefix=f"{kind}-cache-", dir=projects_dir)
        _directories[key] = directory
        atexit.register(directory.cleanup)
    return Path(directory.name)


def _entry(token, kind="frame"):
    if not isinstance(token, str) or not TOKEN.fullmatch(token) or token not in _entries:
        raise ValueError("Кадр кеша не найден.")
    entry = _entries[token]
    if entry["kind"] != kind:
        raise ValueError("Запись другого типа кеша.")
    return entry


def begin(projects_dir, kind="frame"):
    """Allocate an entry; callers may upload base64 in bounded chunks."""
    with _lock:
        if kind not in ("frame", "history"):
            raise ValueError("Недопустимый тип кеша.")
        limit = MAX_ENTRIES if kind == "frame" else MAX_HISTORY_ENTRIES
        if sum(entry["kind"] == kind for entry in _entries.values()) >= limit:
            raise ValueError("Слишком много временных кадров. Повтори после очистки кеша.")
        root = _root(projects_dir, kind)
        token = uuid.uuid4().hex
        path = root / f"{token}.part"
        path.touch(exist_ok=False)
        _entries[token] = {"path": path, "size": 0, "complete": False, "kind": kind}
        return {"token": token, "chunkChars": CHUNK_CHARS}


def append(token, chunk, kind="frame"):
    with _lock:
        entry = _entry(token, kind)
        if entry["complete"] or not isinstance(chunk, str) or not chunk or len(chunk) > CHUNK_CHARS:
            raise ValueError("Недопустимая часть кадра.")
        # Base64 is ASCII; checking this also prevents malformed Unicode chunks.
        if not chunk.isascii() or not re.fullmatch(r"[A-Za-z0-9+/=]+", chunk):
            raise ValueError("Недопустимые данные кадра.")
        if entry["size"] + len(chunk) > (MAX_PNG_BYTES * 4 // 3 + 4):
            raise ValueError("Кадр слишком большой.")
        with entry["path"].open("ab") as output:
            output.write(chunk.encode("ascii"))
        entry["size"] += len(chunk)
        return {"ok": True}


def finish(token, kind="frame"):
    with _lock:
        entry = _entry(token, kind)
        if entry["complete"] or not entry["size"]:
            raise ValueError("Кадр кеша пуст или уже записан.")
        final = entry["path"].with_suffix(".png")
        written = 0
        digest = hashlib.sha256()
        try:
            with entry["path"].open("rb") as source, final.open("xb") as output:
                while encoded := source.read(CHUNK_CHARS):
                    raw = base64.b64decode(encoded, validate=True)
                    if written == 0 and not raw.startswith(b"\x89PNG\r\n\x1a\n"):
                        raise ValueError("Ожидался PNG кадра.")
                    written += len(raw)
                    if written > MAX_PNG_BYTES:
                        raise ValueError("Кадр слишком большой.")
                    output.write(raw)
                    digest.update(raw)
            with Image.open(final) as image:
                if image.format != "PNG" or image.width > 4096 * 3 or image.height > 4096 * 3:
                    raise ValueError("Неверный формат или размер кадра.")
                image.verify()
        except (binascii.Error, OSError) as error:
            final.unlink(missing_ok=True)
            raise ValueError("Повреждены данные кадра.") from error
        except Exception:
            final.unlink(missing_ok=True)
            raise
        entry["path"].unlink()
        entry.update(path=final, size=written, complete=True,
                     modified_ns=final.stat().st_mtime_ns, sha256=digest.digest())
        return {"ok": True, "bytes": written}


def read(token, offset=0, kind="frame"):
    with _lock:
        entry = _entry(token, kind)
        if not entry["complete"] or type(offset) is not int or offset < 0 or offset > entry["size"] or offset % 3:
            raise ValueError("Неверная позиция чтения кадра.")
        stat = entry["path"].stat()
        if (stat.st_size != entry["size"] or
                stat.st_mtime_ns != entry["modified_ns"]):
            raise ValueError("Кеш кадра изменился на диске.")
        # Verify the entire file once when a new read starts. Subsequent chunks
        # are guarded by size/mtime; no full-file hash per 750 kB response.
        if offset == 0:
            digest = hashlib.sha256()
            with entry["path"].open("rb") as source:
                for block in iter(lambda: source.read(CHUNK_CHARS), b""):
                    digest.update(block)
            if digest.digest() != entry["sha256"]:
                raise ValueError("Кеш кадра повреждён на диске.")
            # Detect replacement while we were hashing, too.
            verified = entry["path"].stat()
            if (verified.st_size != entry["size"] or
                    verified.st_mtime_ns != entry["modified_ns"]):
                raise ValueError("Кеш кадра изменился на диске.")
        with entry["path"].open("rb") as source:
            source.seek(offset)
            # 750k raw bytes produce no more than 1m base64 characters.
            raw = source.read(CHUNK_CHARS * 3 // 4)
        return {"chunk": base64.b64encode(raw).decode("ascii"),
                "nextOffset": offset + len(raw), "totalBytes": entry["size"]}


def remove(token, kind="frame"):
    with _lock:
        entry = _entry(token, kind)
        entry["path"].unlink(missing_ok=True)
        del _entries[token]
        return {"ok": True}