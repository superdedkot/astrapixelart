import base64
import copy
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from src import astra_library as lib
from src.plugin import Astrapixelart, PROJECTS_DIR


class ReplaceTest(unittest.TestCase):
    def test_replace_survives_reload(self):
        real = lib.companion_directory()
        data = copy.deepcopy(lib.read_index(real))
        profile = next(p for p in data['characters'] if p.get('kind') == 'pixel' and p.get('id') == 'nya')
        pack_id = profile['packs']['base']
        pack = next(p for p in data['animsets'] if p['id'] == pack_id)
        source = Path(pack['dir'])
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            target = root / 'pack' / 'animpacks' / source.name
            target.mkdir(parents=True)
            for item in source.iterdir():
                if item.suffix.lower() == '.toml': target.joinpath(item.name).write_bytes(item.read_bytes())
            # Keep the real library index structure but point only this pack at the sandbox.
            sandbox = copy.deepcopy(data)
            next(p for p in sandbox['animsets'] if p['id'] == pack_id)['dir'] = str(target)
            next(p for p in sandbox['characters'] if p['id'] == 'nya')['dir'] = str(root / 'pack' / 'characters' / 'nya')
            (root / 'library.json').write_text(json.dumps(sandbox), encoding='utf8')
            projects = Path(tmp) / 'projects'; projects.mkdir()
            animation_id = '012345670123012301230123456789ab'
            image = Image.new('RGBA', (64, 64), (220, 30, 80, 255))
            stream = io.BytesIO(); image.save(stream, 'PNG')
            encoded = 'data:image/png;base64,' + base64.b64encode(stream.getvalue()).decode()
            (projects / f'animation-{animation_id}.json').write_text(json.dumps({
                'id': animation_id, 'name': 'replacement', 'size': 64, 'fps': 9,
                'format': 'custom', 'frames': [{'layers': [{'data': encoded, 'visible': True, 'opacity': 100}]}]
            }), encoding='utf8')
            clip = next(c for c in lib.character_clips(sandbox, next(c for c in sandbox['characters'] if c['id']=='nya')) if c[3].get('name') == 'idle')
            key = f"{clip[0]['id']}|{clip[1]}|{clip[2]}"
            with patch.object(lib, 'companion_directory', return_value=root), patch('src.plugin._companion_dir', return_value=root), patch('src.plugin.PROJECTS_DIR', projects):
                result = __import__('asyncio').run(Astrapixelart().replace_astra_clip(characterId='nya', clipKey=key, animationId=animation_id))
                self.assertTrue(result['ok'])
                reread = lib.read_index(root)
                new_pack = next(p for p in reread['animsets'] if p['id'] == pack_id)
                new_clip = next(c for c in new_pack['clips'] if c.get('name') == 'idle')
                self.assertEqual(new_clip['file'], 'clips/idle.png')
                manifest = (target / 'animpack.toml').read_text(encoding='utf8')
                self.assertIn('file = "clips/idle.png"', manifest)
                self.assertIn('cell = [64, 64]', manifest)