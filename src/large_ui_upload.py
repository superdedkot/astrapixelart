"""Bounded JSON uploads for UI calls larger than Astra's gRPC envelope."""

import json
import re
import tempfile
import threading
import uuid
from pathlib import Path


CHUNK_CHARS = 1_000_000
MAX_JSON_BYTES = 1_500_000_000
TOKEN = re.compile(r"[0-9a-f]{32}\Z")
_lock = threading.RLock()
_uploads = {}


def _get(token):
    if not isinstance(token, str) or not TOKEN.fullmatch(token) or token not in _uploads:
        raise ValueError("Загрузка данных не найдена.")
    return _uploads[token]


def begin(projects_dir, operation):
    if operation not in {"save_animation", "export_gif", "export_apng", "export_mp4", "export_webm", "save_png"}:
        raise ValueError("Недопустимая операция загрузки.")
    with _lock:
        projects_dir.mkdir(parents=True, exist_ok=True)
        directory = Path(tempfile.mkdtemp(prefix="ui-upload-", dir=projects_dir))
        token = uuid.uuid4().hex
        path = directory / "payload.json.part"
        path.touch()
        _uploads[token] = {"path": path, "directory": directory, "operation": operation, "size": 0}
        return {"token": token, "chunkChars": CHUNK_CHARS}


def append(token, chunk):
    with _lock:
        entry = _get(token)
        if not isinstance(chunk, str) or not chunk or len(chunk) > CHUNK_CHARS:
            raise ValueError("Недопустимый размер части.")
        encoded = len(chunk.encode("utf-8"))
        if entry["size"] + encoded > MAX_JSON_BYTES:
            raise ValueError("Данные слишком велики для одного экспорта.")
        with entry["path"].open("a", encoding="utf-8") as output:
            output.write(chunk)
        entry["size"] += encoded
        return {"ok": True}


def finish(token):
    with _lock:
        entry = _get(token)
        try:
            if not entry["size"]:
                raise ValueError("Пустая загрузка.")
            value = json.loads(entry["path"].read_text(encoding="utf-8"))
            if not isinstance(value, dict):
                raise ValueError("Ожидался объект данных.")
            return entry["operation"], value
        finally:
            entry["path"].unlink(missing_ok=True)
            entry["directory"].rmdir()
            _uploads.pop(token, None)


def cancel(token):
    with _lock:
        entry = _get(token)
        entry["path"].unlink(missing_ok=True)
        entry["directory"].rmdir()
        _uploads.pop(token, None)
        return {"ok": True}