"""Exercise a new and then replaced sheet without the shipped resource map."""
import base64
import io
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src import astra_library as lib


def fixture(color, shift):
    # Inert, partial file layout for the read-only parser, not a runnable app.
    image = bytearray(4096 + shift)
    image[:2] = b'MZ'
    struct.pack_into('<I', image, 60, 128)
    struct.pack_into('<6sH', image, 128, b'PE\0\0\x64\x86', 2)
    for pos, name, start in [(152, b'.text', 512), (192, b'.rdata', 2048)]:
        struct.pack_into('<8sIIII', image, pos, name, 1536, start, 1536, start)

    def put(start, value):
        image[start:start+len(value)] = value

    def ref(field, target):
        struct.pack_into('<i', image, field, target-field-4)

    put(2048, b'builtin:nayu-2d-anims')
    put(2112, b'clips/nova77.png')
    stream = io.BytesIO()
    Image.new('RGBA', (72, 36), color).save(stream, 'PNG')
    png = stream.getvalue()
    put(2304 + shift, png)
    pos = 600 + shift
    put(pos, bytes.fromhex('f30f6f01f30f6f4905660f740d'))
    ref(pos+13, 2053)
    put(pos+17, bytes.fromhex('660f7405'))
    ref(pos+21, 2048)
    pos += 64
    put(pos, bytes.fromhex('f3410f6f00660f7405'))
    ref(pos+9, 2112)
    put(pos+13, bytes.fromhex('660fd7c03dffff00000f84'))
    ref(pos+24, pos+40)
    put(pos+40, bytes.fromhex('488d05'))
    ref(pos+43, 2304 + shift)
    put(pos+47, b'\xba' + struct.pack('<I', len(png)) + b'\xc3')
    return image, png


def simulated_update():
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {'LOCALAPPDATA': tmp, 'APPDATA': tmp}), \
            patch.object(lib, 'BUILTIN_INDEX', Path(tmp)/'absent.json'), \
            patch.object(lib, 'BUILTIN_CACHE_DIR', Path(tmp)/'cache'):
        engine = Path(tmp)/'Programs/Astra/astra-avatar-engine.exe'
        engine.parent.mkdir(parents=True)
        directory = lib.companion_directory()
        directory.mkdir(parents=True)
        pack = {'id': 'builtin:nayu-2d-anims', 'kind': 'pixel', 'clips': [],
                'manifest': {'clips': [{'name': 'nova77', 'sheet': {'cell': [36, 36]}}]}}
        data = {'schema': 1, 'characters': [{'id': 'copy', 'kind': 'pixel', 'animset': 'old'}],
                'animsets': [pack, {'id': 'old', 'kind': 'pixel', 'duplicated_from': pack['id']}]}
        path = directory/'library.json'
        path.write_text(json.dumps(data), encoding='utf-8')
        if lib.list_library()['profiles'][0]['clips']:
            raise AssertionError('Expected an empty initial pack')
        pack['clips'].append({'name': 'nova77', 'file': 'clips/nova77.png', 'fps_milli': 7000})
        path.write_text(json.dumps(data), encoding='utf-8')
        for color, shift in [('red', 0), ('blue', 128)]:
            image, png = fixture(color, shift)
            engine.write_bytes(image)
            clip, = lib.list_library()['profiles'][0]['clips']
            result = lib.preview_clip('copy', clip['key'])
            if base64.b64decode(result['dataUrl'].split(',')[1]) != png:
                raise AssertionError('Stale or incorrect sheet')
        return clip, result


class UpdateTests(unittest.TestCase):
    def test_new_and_replaced_clip(self):
        clip, result = simulated_update()
        self.assertEqual(clip['name'], 'nova77')
        self.assertEqual(result['cell'], [36, 36])
        self.assertEqual(result['fps'], 7)


if __name__ == '__main__':
    unittest.main()