"""Duplicate a pixel profile without editing the source manifests."""
import copy
import json
import os
import re
import shutil
import tempfile
import threading
import tomllib
import uuid
from pathlib import Path

from .astra_library import MAX_INDEX_BYTES, companion_directory, pixel_character, read_index

_lock = threading.Lock()


def _copy_pngs(source, destination):
    for path in source.iterdir():
        if path.is_symlink() or path.resolve().parent != source.resolve():
            raise ValueError('Ссылки внутри пакета не поддерживаются.')
        target = destination / path.name
        if path.is_dir():
            target.mkdir()
            _copy_pngs(path, target)
        elif path.suffix.lower() == '.png':
            shutil.copyfile(path, target)


def _manifest(item, parent, target, kind, changes):
    text = f'[{kind}]\nkind = "pixel"\n'
    if item.get('dir'):
        source = Path(item['dir']).resolve(strict=True)
        if source.parent != parent.resolve() or source.name != item['id']:
            raise ValueError('Нестандартное расположение пакета Astra.')
        _copy_pngs(source, target)
        text = (source / f'{kind}.toml').read_text(encoding='utf-8-sig')
    elif not item['id'].startswith('builtin:'):
        raise ValueError('Не найдена папка исходного профиля или пакета.')
    # Preserve comments, state machines, sprite settings and clip tables verbatim.
    lines = text.splitlines(keepends=True)
    header = next((i for i, line in enumerate(lines) if line.split('#')[0].strip() == f'[{kind}]'), None)
    if header is None:
        raise ValueError(f'В манифесте отсутствует раздел {kind}.')
    end = next((i for i in range(header + 1, len(lines)) if lines[i].lstrip().startswith('[')), len(lines))
    keys = re.compile(r'^\s*(?:' + '|'.join(changes) + r')\s*=')
    body = ''.join(line for line in lines[header+1:end] if not keys.match(line))
    fields = ''.join(f'{key} = {json.dumps(value, ensure_ascii=False)}\n' for key, value in changes.items())
    lines[header:end] = [f'[{kind}]\n', fields, body]
    text = ''.join(lines)
    manifest = tomllib.loads(text)
    if manifest[kind]['kind'] != 'pixel':
        raise ValueError('Ожидался пиксельный пакет.')
    (target / f'{kind}.toml').write_text(text, encoding='utf-8')
    return manifest


def clone_character(source_id, name, directory=None):
    directory = Path(directory) if directory else companion_directory()
    name = name.strip() if isinstance(name, str) else ''
    if not 1 <= len(name) <= 80 or any(ord(c) < 32 or ord(c) == 127 for c in name):
        raise ValueError('Введи имя от 1 до 80 символов.')
    with _lock, tempfile.TemporaryDirectory(dir=directory) as tmp:
        path = directory / 'library.json'
        original = path.stat()
        data = copy.deepcopy(read_index(directory))
        source = pixel_character(data, source_id)
        if not source:
            raise ValueError('2D-персонаж не найден.')
        packs = copy.deepcopy(source.get('packs') or {})
        base = packs.get('base') or source.get('animset')
        pack = next((p for p in data['animsets'] if p['id'] == base and p['kind'] == 'pixel'), None)
        if not pack:
            raise ValueError('Базовый пакет персонажа не найден.')
        root = directory / 'pack'
        chars, animations = root / 'characters', root / 'animpacks'
        for folder in (chars, animations):
            if not folder.resolve().is_relative_to(directory.resolve()):
                raise ValueError('Папка за пределами библиотеки.')
            folder.mkdir(parents=True, exist_ok=True)
        cid = 'apa-' + uuid.uuid4().hex[:16]
        pid, uid = cid + '-anims', 'user.' + uuid.uuid4().hex[:16]
        char_dir, pack_dir = chars / cid, animations / pid
        stage = Path(tmp)
        (stage / cid).mkdir()
        (stage / pid).mkdir()
        fields = {'name': name, 'animpack': pid}
        if source_id.startswith('builtin:'):
            fields['model'] = source_id
        _manifest(source, chars, stage / cid, 'character', fields)
        fields = {'name': name, 'uid': uid}
        builtin = base.startswith('builtin:')
        if builtin:
            fields['patches'] = base
        manifest = _manifest(pack, animations, stage / pid, 'animpack', fields)
        new_pack = {'clips': [], 'overlay_clips': [], 'patches': base} if builtin else copy.deepcopy(pack)
        for key in ('fingerprint', 'expected', 'rev', 'followers', 'worn_by', 'wearers'):
            new_pack.pop(key, None)
        new_pack.update(id=pid, kind='pixel', uid=uid, name=name, dir=str(pack_dir),
                        editable=True, source='user', origin='user', manifest=manifest)
        packs['base'] = pid
        packs['effective'] = [{'id': pid, 'role': 'base'}] + [ref for ref in packs.get('effective', []) if ref['id'] != base]
        data['characters'].append(dict(source, id=cid, name=name, source='user', is_builtin=False,
                                       dir=str(char_dir), animset=pid, packs=packs))
        data['animsets'].append(new_pack)
        pending = stage / 'library.json'
        pending.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
        if pending.stat().st_size > MAX_INDEX_BYTES:
            raise ValueError('Недостаточно места в индексе Astra.')
        published = []
        try:
            for target in (pack_dir, char_dir):
                (stage / target.name).rename(target)
                published.append(target)
            current = path.stat()
            if any(getattr(original, k) != getattr(current, k) for k in ('st_ino', 'st_size', 'st_mtime_ns')):
                raise ValueError('Библиотека изменилась. Обнови список и повтори копирование.')
            os.replace(pending, path)
        except Exception:
            for target in reversed(published):
                target.rename(stage / target.name)
            raise
        return {'ok': True, 'characterId': cid, 'name': name, 'active': False}