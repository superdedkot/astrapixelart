"""Local integration check for every profile and pack in the installed Astra."""
import base64
import io
import json
import sys
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from src.astra_library import list_library, preview_clip


def check():
    data = list_library()
    cases, failures = {}, []
    for group in ('profiles', 'packs'):
        for item in data[group]:
            profile = item['id'] if group == 'profiles' else data['profiles'][0]['id']
            pack = None if group == 'profiles' else item['id']
            passed = 0
            for clip in item['clips']:
                try:
                    result = preview_clip(profile, clip['key'], pack_id=pack)
                    if not result['available']:
                        raise ValueError('unavailable')
                    with Image.open(io.BytesIO(base64.b64decode(result['dataUrl'].split(',')[1]))) as im:
                        im.load()
                        w, h = result['cell']
                        capacity = im.width // w * (im.height // h)
                        count = capacity if result['frames'] is None else result['frames']
                        if (im.width % w or im.height % h or max(w, h) > 512 or
                                not 1 <= count <= min(300, capacity) or not 0 < result['fps'] <= 240):
                            raise ValueError((im.size, w, h, count, result['fps']))
                        if not im.convert('RGBA').getbbox():
                            raise ValueError('empty PNG')
                    cases[clip['key']] = result
                    passed += 1
                except Exception as exc:
                    failures.append((item['id'], clip['name'], str(exc)))
            print(group, item['id'], passed, '/', len(item['clips']), flush=True)
    print('Unique keys', len(cases), 'failures', failures, flush=True)
    if failures or not cases:
        raise SystemExit(1)
    return data, cases


if __name__ == '__main__':
    check()