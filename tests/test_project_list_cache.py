"""Art gallery metadata cache, using only temporary projects."""
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src import plugin


class ProjectListCacheTest(unittest.IsolatedAsyncioTestCase):
    async def test_repeated_list_and_file_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            active = root / "active.txt"
            first, second = "a" * 32, "b" * 32
            path = root / f"{first}.json"
            other = root / f"{second}.json"
            active.write_text(first, encoding="utf-8")
            with patch.multiple(plugin, PROJECTS_DIR=root, ACTIVE_FILE=active):
                client = plugin.Astrapixelart()
                project = {"id": first, "name": "Before", "size": 4096, "usedColors": [],
                           "layers": [{"data": "data:image/png;base64," + "A" * 4096}]}
                await client.save_project(project=project)
                other.write_text("[]", encoding="utf-8")
                cold = await client.list_projects()
                self.assertEqual(cold["activeId"], first)
                self.assertEqual([item["name"] for item in cold["projects"]], ["Before"])
                other.unlink()
                with patch.object(plugin.json, "load", side_effect=AssertionError("reparsed project")):
                    self.assertEqual(await client.list_projects(), cold)

                # A different file of the same length and mtime is still a new revision.
                info = path.stat()
                temporary = path.with_suffix(".tmp")
                temporary.write_bytes(path.read_bytes().replace(b"Before", b"After!"))
                os.utime(temporary, ns=(info.st_atime_ns, info.st_mtime_ns))
                os.replace(temporary, path)
                self.assertEqual((await client.list_projects())["projects"][0]["name"], "After!")

                await client.rename_saved_item(kind="project", id=first, name="Renamed")
                self.assertEqual((await client.list_projects())["projects"][0]["name"], "Renamed")
                await client.save_project(project=project | {"size": 2048})
                self.assertEqual((await client.list_projects())["projects"][0]["size"], 2048)
                await client.save_project(project=project | {"id": second})
                await client.delete_saved_item(kind="project", id=first)
                with patch.object(plugin.json, "load", wraps=json.load) as parse:
                    listed = await client.list_projects()
                    self.assertEqual(listed["activeId"], second)
                    self.assertEqual([item["id"] for item in listed["projects"]], [second])
                    parse.assert_called_once()