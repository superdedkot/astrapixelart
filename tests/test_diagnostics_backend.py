"""Structured plugin diagnostics contain no project contents or arbitrary text."""
import asyncio
import base64
import logging
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from src.plugin import Astrapixelart  # noqa: E402


class Capture(logging.Handler):
    def __init__(self):
        super().__init__()
        self.messages = []

    def emit(self, record):
        self.messages.append(record.getMessage())


class DiagnosticsTest(unittest.TestCase):
    def test_page_start_lifecycle(self):
        plugin = Astrapixelart()
        first, second = "a" * 16, "b" * 16
        with patch("src.plugin.list_project_files", return_value={"projects": []}):
            with self.assertLogs("astrapixelart.diagnostics", level="INFO") as logs:
                for tag in (first, None, "not a tag", second):
                    result = asyncio.run(plugin.list_projects(startupPage=tag))
                    self.assertEqual(result, {"projects": []})
        self.assertEqual(len(logs.records), 2)
        backends = []
        for record, tag in zip(logs.records, (first, second)):
            message = record.getMessage()
            self.assertRegex(message, rf"^APA lifecycle event=ui_start page={tag} backend=[0-9a-f]{{16}}$")
            backends.append(message.split("backend=")[1])
        self.assertEqual(backends[0], backends[1])

    def test_repeat_pixel_reads(self):
        plugin = Astrapixelart()
        data = dict(operation="pixel_probe", variant="repeat_256", event="stage",
                    elapsedMs=1, canvasSize=4096)
        for index in range(1, 6):
            with self.assertLogs("astrapixelart.diagnostics") as logs:
                asyncio.run(plugin.record_diagnostic(stage=f"read_{index}", **data))
            self.assertIn(f"stage=read_{index}", logs.output[0])
        with self.assertRaises(ValueError):
            asyncio.run(plugin.record_diagnostic(stage="read_6", **data))

    def test_pixel_bridge_probe(self):
        plugin = Astrapixelart()
        for size in (128, 256, 384):
            count = size * size * 4
            chunk = base64.b64encode(bytes(count)).decode("ascii")
            result = asyncio.run(plugin.probe_pixel_bridge(size=size, chunk=chunk))
            self.assertEqual(result["bytes"], count)
            self.assertGreaterEqual(result["decodeMs"], 0)
        for size, chunk in ((4096, "AAAA"), (128, "AAAA"),
                            (384, "!" * len(chunk)), (384, chunk[:-2] + "==")):
            with self.subTest(size=size, length=len(chunk)), self.assertRaises(ValueError):
                asyncio.run(plugin.probe_pixel_bridge(size=size, chunk=chunk))
        for stage in ("read", "pack", "bridge_roundtrip", "decode"):
            with self.assertLogs("astrapixelart.diagnostics") as logs:
                asyncio.run(plugin.record_diagnostic(operation="pixel_probe", variant="tile_384",
                            event="stage", stage=stage, elapsedMs=12, canvasSize=4096))
            self.assertIn(f"stage={stage}", logs.output[0])

    def test_logged_through_sdk_logger_without_content(self):
        logger = logging.getLogger("astrapixelart.diagnostics")
        capture = Capture()
        previous_level = logger.level
        logger.setLevel(logging.INFO)
        logger.addHandler(capture)
        try:
            result = asyncio.run(Astrapixelart().record_diagnostic(
                operation="rotate", event="stage", stage="compute",
                elapsedMs=17.25, canvasSize=4096, project="private pixels"))
            self.assertEqual(result, {"ok": True})
            self.assertIn("run=0 operation=rotate variant=none event=stage stage=compute", capture.messages[0])
            self.assertNotIn("private pixels", capture.messages[0])
        finally:
            logger.removeHandler(capture)
            logger.setLevel(previous_level)

    def test_rejects_untrusted_text(self):
        plugin = Astrapixelart()
        for changes in ({"operation": "project contents"}, {"stage": "file/path"},
                        {"elapsedMs": True}, {"elapsedMs": float("nan")},
                        {"canvasSize": 9999}, {"runId": "bad"},
                        {"variant": "secret filename.png"}, {"stage": "layer_draw_21"}):
            data = dict(operation="rotate", event="start", stage="prepare",
                        elapsedMs=0, canvasSize=4096)
            data.update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                asyncio.run(plugin.record_diagnostic(**data))

    def test_eraser_timing_stages(self):
        logger = logging.getLogger("astrapixelart.diagnostics")
        capture = Capture()
        previous_level = logger.level
        logger.setLevel(logging.INFO)
        logger.addHandler(capture)
        try:
            for stage in ("step", "event", "redraw", "frame"):
                self.assertEqual(asyncio.run(Astrapixelart().record_diagnostic(
                    operation="paint", variant="eraser", event="stage",
                    stage=stage, elapsedMs=12.5, canvasSize=4096, runId=123)),
                    {"ok": True})
            self.assertEqual(len(capture.messages), 4)
            self.assertTrue(all("operation=paint variant=eraser" in item
                                for item in capture.messages))
        finally:
            logger.removeHandler(capture)
            logger.setLevel(previous_level)

    def test_layer_draw_timing_stages(self):
        plugin = Astrapixelart()
        for stage in ("canvas_clear", "restored_draw", "layer_draw_1", "layer_draw_20",
                      "undo_raf_first", "undo_raf_next"):
            with self.subTest(stage=stage), self.assertLogs("astrapixelart.diagnostics") as logs:
                self.assertEqual(asyncio.run(plugin.record_diagnostic(
                    operation="history", variant="undo_delete", event="stage", stage=stage,
                    elapsedMs=15, canvasSize=4096)), {"ok": True})
                self.assertIn(f"stage={stage} elapsed_ms=15.0", logs.output[0])

    def test_interaction_timing_stages(self):
        plugin = Astrapixelart()
        for operation, variant, stages in (
            ("open", "art", ("project_list", "project_load", "decode", "restore", "redraw",
                             "canvas_clear", "layer_draw_1", "layer_draw_20", "display", "layer_list",
                             "editor_controls", "png_cache_seed", "activate", "gallery", "migration",
                             "raf_first", "raf_next")),
            ("tab", "art", ("input_delay", "handler", "raf_first", "raf_next")),
            ("paint", "pen", ("history_setup", "first_redraw", "outside_down_delay")),
        ):
            for stage in stages:
                with self.subTest(stage=stage), self.assertLogs("astrapixelart.diagnostics") as logs:
                    self.assertEqual(asyncio.run(plugin.record_diagnostic(
                        operation=operation, variant=variant, event="stage", stage=stage,
                        elapsedMs=12, canvasSize=2048)), {"ok": True})
                    self.assertIn(f"operation={operation} variant={variant} event=stage stage={stage}",
                                  logs.output[0])


    def test_deleted_layer_cache_stages(self):
        for stage in ("snapshot_sync", "png_wait", "upload_wait", "verify"):
            with self.subTest(stage=stage), self.assertLogs("astrapixelart.diagnostics") as logs:
                self.assertEqual(asyncio.run(Astrapixelart().record_diagnostic(
                    operation="history", variant="cache_delete", event="stage", stage=stage,
                    elapsedMs=15, canvasSize=4096)), {"ok": True})
                self.assertIn(f"variant=cache_delete event=stage stage={stage}", logs.output[0])


    def test_save_snapshot_layer_counts(self):
        plugin = Astrapixelart()
        data = dict(operation="save", variant="art", event="stage", stage="snapshot_sync",
                    elapsedMs=15, canvasSize=4096, cachedLayers=3, encodedLayers=1)
        with self.assertLogs("astrapixelart.diagnostics") as logs:
            self.assertEqual(asyncio.run(plugin.record_diagnostic(**data)), {"ok": True})
        self.assertIn("cached_layers=3 encoded_layers=1", logs.output[0])
        for changes in ({"cachedLayers": True}, {"encodedLayers": -1},
                        {"cachedLayers": 20}, {"stage": "png_wait"}, {"encodedLayers": None}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                asyncio.run(plugin.record_diagnostic(**(data | changes)))


    def test_fill_area_metadata(self):
        plugin = Astrapixelart()
        data = dict(operation="fill", variant="layer", event="stage", stage="write",
                    elapsedMs=8, canvasSize=4096, changedPixels=12, dirtyWidth=5,
                    dirtyHeight=3, canvasReplaced=False)
        with self.assertLogs("astrapixelart.diagnostics") as logs:
            self.assertEqual(asyncio.run(plugin.record_diagnostic(**data)), {"ok": True})
        self.assertIn("changed_pixels=12 dirty_width=5 dirty_height=3 canvas_replaced=0", logs.output[0])
        for changes in ({"dirtyWidth": 4097}, {"changedPixels": 16},
                        {"canvasReplaced": 1}, {"stage": "compute"}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                asyncio.run(plugin.record_diagnostic(**(data | changes)))


if __name__ == "__main__":
    unittest.main()