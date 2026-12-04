"""Verify partial Art uploads against temporary project files only."""
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from src import plugin  # noqa: E402


class ProjectDeltaTest(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.root = Path(directory)
        self.enterContext(patch.multiple(plugin, PROJECTS_DIR=self.root, ACTIVE_FILE=self.root / "active.txt"))
        self.client = plugin.Astrapixelart()
        self.base = {"id": "a" * 32, "size": 4096, "name": "Проект", "usedColors": [],
                     "layers": [{"name": name, "data": "data:image/png;base64," + value}
                                for name, value in (("A", "QQ=="), ("B", "Qg=="))]}
        self.path = plugin.project_path(self.base["id"])
        self.version = (await self.client.save_project(project=self.base))["version"]

    async def upload(self, layers, version):
        token = (await self.client.begin_project_upload())["token"]
        await self.client.append_project_upload(token=token, chunk=json.dumps(self.base | {"layers": layers}))
        try:
            return await self.client.finish_project_upload(token=token, baseVersion=version)
        finally:
            self.assertFalse(list((self.root / ".uploads").glob("*.part")))

    async def test_reorder_add_and_remove(self):
        self.assertEqual(hashlib.sha256(self.path.read_bytes()).hexdigest(), self.version)
        layers = [{"name": "B renamed", "fromLayer": 1}, {"name": "A", "fromLayer": 0},
                  {"name": "New", "data": "data:image/png;base64,Qw=="}]
        result = await self.upload(layers, self.version)
        saved = json.loads(self.path.read_bytes())
        self.assertEqual([layer["data"] for layer in saved["layers"]],
                         [self.base["layers"][1]["data"], self.base["layers"][0]["data"], layers[2]["data"]])
        self.assertTrue(all("fromLayer" not in layer for layer in saved["layers"]))
        self.assertEqual(hashlib.sha256(self.path.read_bytes()).hexdigest(), result["version"])
        await self.upload([{"name": "Only new", "fromLayer": 2}], result["version"])
        self.assertEqual(json.loads(self.path.read_bytes())["layers"], [layers[2] | {"name": "Only new"}])

    async def test_open_returns_file_version_and_activation_does_not_rewrite_project(self):
        original = self.path.read_bytes() + b"\r\n"
        self.path.write_bytes(original)
        before = self.path.stat().st_mtime_ns
        active = self.root / "active.txt"
        active.write_text("b" * 32, encoding="utf-8")
        opened = await self.client.load_project(id=self.base["id"])
        self.assertEqual(opened["project"], self.base)
        self.assertEqual(opened["version"], hashlib.sha256(original).hexdigest())
        self.assertEqual(active.read_text(encoding="utf-8"), "b" * 32)
        await self.client.activate_project(id=self.base["id"])
        self.assertEqual(active.read_text(encoding="utf-8"), self.base["id"])
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(self.path.stat().st_mtime_ns, before)
        with patch.object(plugin, "write_text_atomic") as write:
            await self.client.activate_project(id=self.base["id"])
            write.assert_not_called()
        with self.assertRaises(ValueError):
            await self.client.activate_project(id="b" * 32)
        self.assertEqual(active.read_text(encoding="utf-8"), self.base["id"])
        result = await self.upload([{"fromLayer": 1}], opened["version"])
        self.assertTrue(result["ok"])

    async def test_stale_or_missing_base_does_not_write(self):
        self.path.write_bytes(self.path.read_bytes() + b"\n")
        old = self.path.read_bytes()
        layers = [{"fromLayer": 0}]
        self.assertEqual(await self.upload(layers, self.version), {"ok": False, "needFull": True})
        self.assertEqual(self.path.read_bytes(), old)
        self.path.unlink()
        self.assertEqual(await self.upload(layers, self.version), {"ok": False, "needFull": True})
        self.assertFalse(self.path.exists())

    async def test_invalid_references_leave_project_untouched(self):
        old = self.path.read_bytes()
        for layer in ({"fromLayer": True}, {"fromLayer": -1}, {"fromLayer": 2},
                      {"fromLayer": 0, "data": self.base["layers"][0]["data"]}):
            with self.subTest(layer=layer), self.assertRaises(ValueError):
                await self.upload([layer], self.version)
            self.assertEqual(self.path.read_bytes(), old)


if __name__ == "__main__":
    unittest.main()