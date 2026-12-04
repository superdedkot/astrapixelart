"""Small backend Art previews preserve the editor's compositing rules."""

import base64
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image

from src.project_thumbnail import project_thumbnail


def layer_data(color, size=8, stored=False):
    image = Image.new("RGBA", (size * 3, size * 3) if stored else (size, size))
    if stored:
        image.paste(color, (size, size, size * 2, size * 2))
        image.putpixel((0, 0), (0, 255, 0, 255))
    else:
        image.paste(color, (0, 0, size, size))
    output = BytesIO()
    image.save(output, format="PNG")
    return "data:image/png;base64," + base64.b64encode(output.getvalue()).decode("ascii")


class ProjectThumbnailTests(unittest.TestCase):
    def test_center_crop_order_opacity_and_cache_invalidation(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "project.json"
            project = {"size": 8, "layers": [
                {"visible": True, "opacity": 50, "data": layer_data((255, 0, 0, 255))},
                {"visible": True, "opacity": 100, "data": layer_data((0, 0, 255, 255), stored=True)},
            ]}
            path.write_text(json.dumps(project), encoding="utf-8")
            first = project_thumbnail(path)
            self.assertLess(len(first), 100_000)
            self.assertEqual(project_thumbnail(path), first)
            with Image.open(BytesIO(base64.b64decode(first.split(",", 1)[1]))) as image:
                self.assertEqual(image.size, (96, 96))
                self.assertEqual(image.getpixel((0, 0)), (128, 0, 127, 255))
            project["layers"][0]["data"] = layer_data((0, 255, 0, 255))
            path.write_text(json.dumps(project), encoding="utf-8")
            self.assertNotEqual(project_thumbnail(path), first)

    def test_invalid_size_and_data(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "project.json"
            for project in ({"size": 4097, "layers": [{}]},
                            {"size": 8, "layers": [{"data": "bad"}]}):
                path.write_text(json.dumps(project), encoding="utf-8")
                with self.assertRaises(ValueError):
                    project_thumbnail(path)


if __name__ == "__main__":
    unittest.main()