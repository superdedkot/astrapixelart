"""Render small Art previews outside the Astra UI thread."""

import base64
import binascii
import json
from functools import lru_cache
from io import BytesIO

from PIL import Image


PREFIX = "data:image/png;base64,"
SIZES = {8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096}


def project_thumbnail(path):
    """Invalidate the bounded preview cache when a saved file changes."""
    stat = path.stat()
    return _cached_thumbnail(str(path), stat.st_mtime_ns, stat.st_size)


@lru_cache(maxsize=32)
def _cached_thumbnail(path, mtime_ns, file_size):
    if file_size > 200_000_000:
        raise ValueError("Файл проекта слишком большой.")
    with open(path, encoding="utf-8") as stream:
        project = json.load(stream)
    size = project.get("size")
    layers = project.get("layers")
    if size not in SIZES or not isinstance(layers, list) or not 1 <= len(layers) <= 20:
        raise ValueError("Файл проекта повреждён.")

    preview = Image.new("RGBA", (96, 96))
    for layer in reversed(layers):
        if not isinstance(layer, dict):
            raise ValueError("Повреждён слой проекта.")
        if layer.get("visible") is False:
            continue
        opacity = layer.get("opacity", 100)
        if type(opacity) not in (int, float):
            raise ValueError("Неверная непрозрачность слоя.")
        opacity = max(0, min(100, opacity))
        if not opacity:
            continue
        data = layer.get("data")
        if not isinstance(data, str) or not data.startswith(PREFIX):
            raise ValueError("Повреждено изображение слоя.")
        try:
            raw = base64.b64decode(data[len(PREFIX):], validate=True)
            with Image.open(BytesIO(raw)) as source:
                if source.format != "PNG" or source.size not in ((size, size), (size * 3, size * 3)):
                    raise ValueError("Недопустимый размер изображения слоя.")
                if source.size == (size * 3, size * 3):
                    image = source.crop((size, size, size * 2, size * 2))
                else:
                    image = source.copy()
                image = image.convert("RGBA").resize((96, 96), Image.Resampling.NEAREST)
        except (OSError, binascii.Error) as error:
            raise ValueError("Не удалось прочитать изображение слоя.") from error
        if opacity != 100:
            image.putalpha(image.getchannel("A").point(lambda alpha: round(alpha * opacity / 100)))
        preview.alpha_composite(image)

    output = BytesIO()
    preview.save(output, format="PNG")
    return PREFIX + base64.b64encode(output.getvalue()).decode("ascii")