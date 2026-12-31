import copy
import json
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

from src import astra_library as lib
from src.astra_clone import clone_character


class CloneTest(unittest.TestCase):
    def test_installed_profiles_in_sandbox(self):
        real = lib.companion_directory()
        if not (real / 'library.json').is_file():
            self.skipTest('No installed library')
        data = copy.deepcopy(lib.read_index(real))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for collection, kind in [('characters', 'character'), ('animsets', 'animpack')]:
                for item in data[collection]:
                    if item['kind'] != 'pixel' or not item.get('dir'):
                        continue
                    source = Path(item['dir'])
                    target = root / 'pack' / (kind + 's') / source.name
                    for path in [source / (kind + '.toml'), *source.rglob('*.png')]:
                        dest = target / path.relative_to(source)
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.write_bytes(path.read_bytes())
                    item['dir'] = str(target)
            index = root / 'library.json'
            index.write_text(json.dumps(data), encoding='utf8')
            with patch.object(lib, 'companion_directory', return_value=root), patch.object(lib, 'BUILTIN_CACHE_DIR', root/'cache'):
                for profile in lib.list_library(root)['profiles']:
                    result = clone_character(profile['id'], 'Тест — копия', root)
                    cid = result['characterId']
                    char = lib.pixel_character(lib.read_index(root), cid)
                    config = tomllib.loads((Path(char['dir'])/'character.toml').read_text(encoding='utf8'))['character']
                    self.assertEqual(config['animpack'], char['animset'])
                    self.assertEqual(config['name'], 'Тест — копия')
                    self.assertEqual(lib.read_index(root)['active_id'], data['active_id'])
                    cloned = lib.list_library(root)['profiles'][-1]['clips']
                    self.assertEqual(len(cloned), len(profile['clips']))
                    for orig, new in zip(profile['clips'], cloned):
                        self.assertEqual(orig['name'], new['name'])
                        a = lib.preview_clip(profile['id'], orig['key'], root)
                        b = lib.preview_clip(cid, new['key'], root)
                        self.assertTrue(b['available'], new['name'])
                        self.assertEqual(a['dataUrl'], b['dataUrl'])
                    print('Clone verified', profile['id'], len(cloned))