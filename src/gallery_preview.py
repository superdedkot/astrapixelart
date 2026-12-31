"""Read-only gallery rendering. Keep large layer bitmaps out of the WebView."""
import base64
import io
import json
import struct
import threading
from functools import lru_cache

from PIL import Image

MAX_READ = 96 * 1024 * 1024
PREFIX = 'data:image/png;base64,'
_render = threading.Lock()


def _png(image):
    stream = io.BytesIO()
    image.save(stream, 'PNG')
    return PREFIX + base64.b64encode(stream.getvalue()).decode('ascii')


def _layer(layer, size, output):
    url = layer['data']
    if not url.startswith(PREFIX):
        raise ValueError('Ожидался PNG-слой.')
    raw = base64.b64decode(url[len(PREFIX):], validate=True)
    if raw[:8] != b'\x89PNG\r\n\x1a\n' or raw[12:16] != b'IHDR':
        raise ValueError('Неверный PNG.')
    width, height = struct.unpack_from('>II', raw, 16)
    if width != height or width not in (size, size * 3):
        raise ValueError('Размер слоя не соответствует проекту.')
    offset = size if width == size * 3 else 0
    box = (offset, offset, offset + size, offset + size)
    with Image.open(io.BytesIO(raw), formats=['PNG']) as image:
        if image.size != (width, height):
            raise ValueError('Размер PNG изменился.')
        # Crop before RGBA conversion/resampling: avoid a second 12288² buffer.
        cropped = image.crop(box)
    return cropped.convert('RGBA').resize((output, output), Image.Resampling.BOX)


def _read(path):
    with path.open('rb') as stream:
        content = stream.read(MAX_READ + 1)
    if len(content) > MAX_READ:
        raise ValueError('Файл больше 96 МиБ. Открой его в Nya Art Studio.')
    data = json.loads(content)
    if not isinstance(data, dict) or type(data.get('size')) is not int or not 1 <= data['size'] <= 4096:
        raise ValueError('Размер работы вне диапазона 1–4096.')
    return data


@lru_cache(maxsize=100)
def _thumbnail(path, modified, length, inode):
    data = _read(path)
    layers = data['layers']
    if not isinstance(layers, list) or not 1 <= len(layers) <= 20:
        raise ValueError('Некорректные слои.')
    thumb = Image.new('RGBA', (96, 96))
    for layer in reversed(layers):
        if layer.get('visible') is False:
            continue
        image = _layer(layer, data['size'], 96)
        opacity = max(0, min(100, float(layer.get('opacity', 100)))) / 100
        image.putalpha(image.getchannel('A').point(lambda value: round(value * opacity)))
        thumb.alpha_composite(image)
    return _png(thumb)


def thumbnail(path):
    with _render:
        stat = path.stat()
        return _thumbnail(path, stat.st_mtime_ns, stat.st_size, stat.st_ino)


def reduced_copy(path, kind, preview=False):
    with _render:
        data = _read(path)
        size = data['size']
        frames = data['frames'] if kind == 'animation' else [data]
        if not isinstance(frames, list) or not 1 <= len(frames) <= 300:
            raise ValueError('Неверное количество кадров.')
        output = 128 if preview else 512
        total = 0
        for frame in frames:
            layers = frame['layers']
            if not isinstance(layers, list) or not 1 <= len(layers) <= 20:
                raise ValueError('Неверное количество слоёв.')
            total += len(layers)
        if total * output ** 2 > 8 * 1024 * 1024:
            raise ValueError('Слишком много слоёв для копии. Открой работу в Nya Art Studio.')
        for frame in frames:
            for layer in frame['layers']:
                layer['data'] = _png(_layer(layer, size, output))
        data.pop('id', None)
        data['size'] = output
        data['name'] = ('Копия ' + str(data.get('name', 'Без названия')))[:80]
        if kind == 'animation':
            data['format'] = 'custom'
        return data