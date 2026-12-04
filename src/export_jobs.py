"""Short bridge calls for long-running animation saves and exports."""

import asyncio
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import threading
import time
import uuid


_executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="apa-export")
_lock = threading.RLock()
_jobs = {}
_record_paths = {}
RESULT_TTL_SECONDS = 600
MAX_JOBS = 32


def _write_record(record, data):
    record.parent.mkdir(parents=True, exist_ok=True)
    temporary = record.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    temporary.replace(record)


def _run(callable_, params, record):
    try:
        result = callable_(**params)
        if asyncio.iscoroutine(result):
            result = asyncio.run(result)
        _write_record(record, {"state": "completed", "result": result})
        return result
    except Exception as error:
        _write_record(record, {"state": "failed", "error": str(error)})
        raise


def start(operation, callable_, params, projects_dir=None):
    token = uuid.uuid4().hex
    with _lock:
        _prune()
        if len(_jobs) >= MAX_JOBS:
            raise ValueError("Слишком много незавершённых заданий экспорта.")
        root = Path(projects_dir) if projects_dir else Path.cwd()
        record = root / ".export-jobs" / f"{token}.json"
        _record_paths[token] = record
        _write_record(record, {"state": "running", "operation": operation})
        future = _executor.submit(_run, callable_, params, record)
        _jobs[token] = {"future": future, "completed_at": None, "record": record}
    return {"pending": True, "job": token}


def _prune():
    now = time.monotonic()
    for token, entry in list(_jobs.items()):
        if (entry["completed_at"] is not None and
                now - entry["completed_at"] >= RESULT_TTL_SECONDS):
            del _jobs[token]


def poll(token, projects_dir=None):
    with _lock:
        _prune()
        entry = _jobs.get(token)
        if entry is None:
            # The UI bridge may have outlived the in-memory plugin state.
            candidates = []
            if token in _record_paths:
                candidates.append(_record_paths[token])
            roots = [Path.cwd(), Path.home() / "AstraPixelArtProjects"]
            if projects_dir is not None:
                roots.insert(0, Path(projects_dir))
            candidates.extend(root / ".export-jobs" / f"{token}.json" for root in roots)
            for record in candidates:
                if record.is_file():
                    data = json.loads(record.read_text(encoding="utf-8"))
                    if data.get("state") == "running": return {"pending": True}
                    if data.get("state") == "failed": raise ValueError(data.get("error", "Экспорт не удался."))
                    return {"pending": False, "result": data["result"]}
            raise ValueError("Задание экспорта не найдено.")
        future = entry["future"]
        if not future.done():
            return {"pending": True}
        if entry["completed_at"] is None:
            entry["completed_at"] = time.monotonic()
        # A response can be lost at the Bridge. Let retries see the same
        # result (or the same error) without executing the export twice.
        return {"pending": False, "result": future.result()}