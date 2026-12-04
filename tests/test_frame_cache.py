"""Chunked temporary frame cache is recoverable and never overwrites originals."""

import base64
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

from src import frame_cache


class FrameCacheTests(unittest.TestCase):
    @staticmethod
    def png(color):
        from io import BytesIO
        output = BytesIO()
        Image.new("RGBA", (16, 16), color).save(output, format="PNG")
        return output.getvalue()

    def test_round_trip_and_isolation(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            raw = self.png("red")
            encoded = base64.b64encode(raw).decode("ascii")
            first = frame_cache.begin(root)["token"]
            second = frame_cache.begin(root)["token"]
            for offset in range(0, len(encoded), 900_000):
                frame_cache.append(first, encoded[offset:offset + 900_000])
            frame_cache.append(second, base64.b64encode(self.png("blue")).decode())
            self.assertEqual(frame_cache.finish(first)["bytes"], len(raw))
            frame_cache.finish(second)
            chunks = []
            offset = 0
            while offset < len(raw):
                result = frame_cache.read(first, offset)
                chunks.append(result["chunk"])
                offset = result["nextOffset"]
            self.assertEqual(base64.b64decode("".join(chunks)), raw)
            with self.assertRaises(ValueError):
                frame_cache.read(first, 1)
            frame_cache.remove(first)
            with self.assertRaises(ValueError):
                frame_cache.read(first)
            self.assertTrue(frame_cache.read(second)["chunk"])
            frame_cache.remove(second)

    def test_incomplete_corrupt_and_invalid_tokens(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            token = frame_cache.begin(root)["token"]
            with self.assertRaises(ValueError):
                frame_cache.finish(token)
            with self.assertRaises(ValueError):
                frame_cache.append(token, "!invalid")
            frame_cache.append(token, "AAAA")
            with self.assertRaises(ValueError):
                frame_cache.finish(token)
            frame_cache.remove(token)
            token = frame_cache.begin(root)["token"]
            frame_cache.append(token, base64.b64encode(b"\x89PNG\r\n\x1a\nnot a valid image").decode())
            with self.assertRaises((ValueError, OSError)):
                frame_cache.finish(token)
            frame_cache.remove(token)
            with self.assertRaises(ValueError):
                frame_cache.remove("../bad")

    def test_multi_chunk_png_round_trip(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            # Uncompressible bytes keep the PNG larger than the 750k read window.
            import random
            from io import BytesIO
            pixels = random.Random(42).randbytes(1024 * 1024 * 4)
            image = Image.frombytes("RGBA", (1024, 1024), pixels)
            output = BytesIO()
            image.save(output, format="PNG")
            raw = output.getvalue()
            self.assertGreater(len(raw), frame_cache.CHUNK_CHARS * 3 // 4)
            token = frame_cache.begin(root)["token"]
            encoded = base64.b64encode(raw).decode("ascii")
            for offset in range(0, len(encoded), 800_000):
                frame_cache.append(token, encoded[offset:offset + 800_000])
            self.assertEqual(frame_cache.finish(token)["bytes"], len(raw))
            chunks = []
            offset = 0
            while offset < len(raw):
                part = frame_cache.read(token, offset)
                self.assertLessEqual(len(part["chunk"]), frame_cache.CHUNK_CHARS)
                chunks.append(part["chunk"])
                offset = part["nextOffset"]
            self.assertEqual(base64.b64decode("".join(chunks)), raw)
            frame_cache.remove(token)

    def test_modified_cache_file_is_rejected(self):
        with TemporaryDirectory() as directory:
            token = frame_cache.begin(Path(directory))["token"]
            frame_cache.append(token, base64.b64encode(self.png("red")).decode())
            frame_cache.finish(token)
            path = frame_cache._entries[token]["path"]
            with path.open("ab") as output:
                output.write(b"extra")
            with self.assertRaisesRegex(ValueError, "изменился"):
                frame_cache.read(token)
            frame_cache.remove(token)

    def test_same_size_same_timestamp_corruption_is_rejected(self):
        with TemporaryDirectory() as directory:
            token = frame_cache.begin(Path(directory))["token"]
            frame_cache.append(token, base64.b64encode(self.png("red")).decode())
            frame_cache.finish(token)
            path = frame_cache._entries[token]["path"]
            original = path.stat()
            with path.open("r+b") as output:
                output.seek(40)
                byte = output.read(1)
                output.seek(40)
                output.write(bytes([byte[0] ^ 1]))
            os.utime(path, ns=(original.st_atime_ns, original.st_mtime_ns))
            self.assertEqual(path.stat().st_size, original.st_size)
            self.assertEqual(path.stat().st_mtime_ns, original.st_mtime_ns)
            with self.assertRaisesRegex(ValueError, "повреждён"):
                frame_cache.read(token, 0)
            frame_cache.remove(token)

    def test_entry_limit(self):
        with TemporaryDirectory() as directory:
            tokens = []
            try:
                for _ in range(frame_cache.MAX_ENTRIES):
                    tokens.append(frame_cache.begin(Path(directory))["token"])
                with self.assertRaisesRegex(ValueError, "Слишком много"):
                    frame_cache.begin(Path(directory))
            finally:
                for token in tokens:
                    frame_cache.remove(token)

    def test_history_cache_has_separate_limit_and_tokens(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            frame = frame_cache.begin(root)["token"]
            history_tokens = []
            try:
                for _ in range(frame_cache.MAX_HISTORY_ENTRIES):
                    history_tokens.append(frame_cache.begin(root, "history")["token"])
                with self.assertRaisesRegex(ValueError, "Слишком много"):
                    frame_cache.begin(root, "history")
                extra_frame = frame_cache.begin(root)["token"]
                frame_cache.remove(extra_frame)
                token = history_tokens[0]
                encoded = base64.b64encode(self.png("red")).decode()
                for operation, args in ((frame_cache.append, (token, encoded)),
                                        (frame_cache.finish, (token,)),
                                        (frame_cache.read, (token,)),
                                        (frame_cache.remove, (token,))):
                    with self.assertRaises(ValueError):
                        operation(*args)
                frame_cache.append(token, encoded, "history")
                frame_cache.finish(token, "history")
                self.assertTrue(frame_cache.read(token, 0, "history")["chunk"])
                self.assertNotEqual(frame_cache._entries[frame]["path"].parent,
                                    frame_cache._entries[token]["path"].parent)
            finally:
                for token in history_tokens:
                    frame_cache.remove(token, "history")
                frame_cache.remove(frame)


if __name__ == "__main__":
    unittest.main()