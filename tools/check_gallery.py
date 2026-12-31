"""Read existing gallery without saving. Never invoke save methods."""
import asyncio
import base64
import hashlib
import io
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from src.plugin import Astrapixelart, PROJECTS_DIR


def hashes():
    return {p.name: hashlib.sha256(p.read_bytes()).digest() for p in PROJECTS_DIR.iterdir() if p.is_file()}


async def check():
    assert PROJECTS_DIR.is_dir()
    before = hashes()
    app = Astrapixelart()
    projects = await app.list_projects()
    animations = await app.list_animations()
    print('listed', len(projects['projects']), len(animations['animations']))
    for item in sorted(projects['projects'], key=lambda p: p['size']):
        thumb = await app.gallery_thumbnail(id=item['id'])
        with Image.open(io.BytesIO(base64.b64decode(thumb['dataUrl'].split(',')[1]))) as im:
            assert im.size == (96, 96)
            print('thumbnail', item['size'], 'visible' if im.getbbox() else 'transparent')
    for kind, items in [('project', projects['projects']), ('animation', animations['animations'])]:
        for item in items:
            if item['size'] <= 512 or (kind == 'project' and item['id'] != projects['activeId']):
                continue
            result = (await app.gallery_copy(id=item['id'], kind=kind))[kind]
            assert 'id' not in result and result['size'] == 512
            print('copy', kind, item['size'], len(result.get('frames', [])))
    assert before == hashes()
    print('unchanged files', len(before))


if __name__ == '__main__':
    asyncio.run(check())