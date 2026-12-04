"""Chunked UI upload assembles JSON and cleans failed sessions."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from src import large_ui_upload


class LargeUiUploadTests(unittest.TestCase):
    def test_round_trip_and_operation(self):
        with TemporaryDirectory() as directory:
            token = large_ui_upload.begin(Path(directory), "export_apng")["token"]
            value = {"frames": ["x" * 1000], "fps": 12}
            text = json.dumps(value)
            for offset in range(0, len(text), 100):
                large_ui_upload.append(token, text[offset:offset + 100])
            operation, restored = large_ui_upload.finish(token)
            self.assertEqual(operation, "export_apng")
            self.assertEqual(restored, value)
            with self.assertRaises(ValueError):
                large_ui_upload.append(token, "{}");

    def test_rejects_bad_operation_and_cleans_cancelled_upload(self):
        with TemporaryDirectory() as directory:
            with self.assertRaises(ValueError):
                large_ui_upload.begin(Path(directory), "unknown")
            token = large_ui_upload.begin(Path(directory), "save_animation")["token"]
            self.assertEqual(large_ui_upload.cancel(token), {"ok": True})
            with self.assertRaises(ValueError):
                large_ui_upload.cancel(token)


if __name__ == "__main__":
    unittest.main()