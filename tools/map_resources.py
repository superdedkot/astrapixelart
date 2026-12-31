"""Offline development helper: index PNG resources in the installed engine.

Only reads disassembly and bytes; never executes or modifies the engine.
The resulting map contains offsets and checksums, not bundled artwork.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess


def main():
    engine = Path(os.environ['LOCALAPPDATA']) / 'Programs/Astra/astra-avatar-engine.exe'
    image = engine.read_bytes()
    pe = struct.unpack_from('<I', image, 60)[0]
    optional = pe + 24
    base = struct.unpack_from('<Q', image, optional + 24)[0]
    table = optional + struct.unpack_from('<H', image, pe + 20)[0]
    sections = [struct.unpack_from('<IIII', image, table + i * 40 + 8)
                for i in range(struct.unpack_from('<H', image, pe + 6)[0])]

    def offset(address):
        for _, virtual, size, raw in sections:
            if virtual <= address - base < virtual + size:
                return raw + address - base - virtual
        raise ValueError('Address outside sections')

    dumpbin = next(Path('C:/Program Files/Microsoft Visual Studio/2022/Community/VC/Tools/MSVC')
                   .glob('*/bin/Hostx64/x64/dumpbin.exe'))
    text = subprocess.check_output([str(dumpbin), '/nologo', '/disasm',
                                   '/range:0x1405E13A0,0x1405E3000', str(engine)]).decode(errors='replace')
    instructions = {}
    for line in text.splitlines():
        match = re.match(r'\s*([0-9A-F]{16}): (?:[0-9A-F]{2} +)+\s+([a-z][a-z0-9]*)[ \t]*(.*)', line)
        if match:
            instructions[int(match[1], 16)] = match[2], match[3].strip()
    addresses = sorted(instructions)

    def png(address):
        if address not in instructions:
            return None
        pointer = size = None
        start = addresses.index(address)
        for current in addresses[start:start + 12]:
            op, operands = instructions[current]
            match = re.match(r'r(?:ax|cx),\[([0-9A-F]+)h\]', operands)
            if op == 'lea' and match:
                pointer = offset(int(match[1], 16))
            match = re.match(r'edx,([0-9A-F]+)h', operands)
            if op == 'mov' and match:
                size = int(match[1], 16)
            if op == 'ret':
                break
        if pointer is None or not size:
            return None
        content = image[pointer:pointer + size]
        if content.startswith(bytes.fromhex('89504e470d0a1a0a')) and content.endswith(bytes.fromhex('49454e44ae426082')):
            return {'offset': pointer, 'length': size, 'sha256': hashlib.sha256(content).hexdigest()}
        return None

    result, loads, name_bytes = {}, {}, {}
    scalar = {}
    for index, address in enumerate(addresses):
        op, operands = instructions[address]
        # Reassemble both overlapping parts of short paths. The last case
        # in each length bucket uses cmove instead of a jump.
        match = re.fullmatch(r'(r[acd]x),([0-9A-F]+)h', operands)
        if op == 'mov' and match:
            scalar[match[1]] = int(match[2], 16)
        if op == 'add' and match and match[1] in scalar:
            scalar[match[1]] += int(match[2], 16)
        match = re.fullmatch(r'rdx,\[rcx\+([0-9A-F]+)h\]', operands)
        if op == 'lea' and match and 'rcx' in scalar:
            scalar['rdx'] = scalar['rcx'] + int(match[1], 16)
        match = re.fullmatch(r'(r[acd]x),qword ptr \[r8(?:\+([0-9A-F]+)h?)?\]', operands)
        if match and op in ('xor', 'mov'):
            start = int(match[2] or '0', 16)
            reg = match[1] if op == 'xor' else 'rcx'
            if not start:
                name_bytes, loads = {}, {}
            if reg in scalar:
                for i, value in enumerate(scalar[reg].to_bytes(8, 'little'), start):
                    if name_bytes.setdefault(i, value) != value:
                        raise ValueError('Inconsistent resource name')
        if op == 'movdqu' and operands == 'xmm0,xmmword ptr [r8]':
            loads, name_bytes = {'xmm0': (0, 16)}, {}
        match = re.match(r'xmm1,(?:xmmword|mmword) ptr \[r8\+([0-9A-F]+)h?\]', operands)
        if op in ('movdqu', 'movq') and match:
            loads['xmm1'] = int(match[1], 16), 16 if op == 'movdqu' else 8
        match = re.match(r'xmm1,dword ptr \[r8\+([0-9A-F]+)h?\]', operands)
        if op in ('movd', 'movss') and match:
            loads['xmm1'] = int(match[1], 16), 4
        match = re.match(r'eax,(byte|word) ptr \[r8\+([0-9A-F]+)h?\]', operands)
        if op == 'movzx' and match:
            loads['xmm1'] = int(match[2], 16), 1 if match[1] == 'byte' else 2
        match = re.match(r'eax,dword ptr \[r8\+([0-9A-F]+)h?\]', operands)
        if op == 'mov' and match:
            loads['xmm1'] = int(match[1], 16), 4
        match = re.match(r'(xmm[01]),xmmword ptr \[([0-9A-F]+)h\]', operands)
        if op == 'pcmpeqb' and match and match[1] in loads:
            start, length = loads[match[1]]
            pointer = offset(int(match[2], 16))
            name_bytes.update({start + i: v for i, v in enumerate(image[pointer:pointer + length])})
        target = int(operands, 16) if op == 'je' else addresses[index - 1] if op == 'cmove' else None
        if target and name_bytes:
            name = bytes(name_bytes.get(i, 0) for i in range(max(name_bytes) + 1))
            if re.fullmatch(rb'clips/[a-z0-9_]+\.png', name):
                entry = png(target)
                if entry:
                    if result.setdefault(name.decode(), entry) != entry:
                        raise ValueError(f'Ambiguous PNG for {name}')
            name_bytes, loads = {}, {}
    if not result or len({v['offset'] for v in result.values()}) != len(result):
        raise ValueError('Missing or overlapping PNG assignments')
    data = json.loads((Path(os.environ['APPDATA']) / 'astra/astra/config/companion/library.json').read_text(encoding='utf-8'))
    pack = next(p for p in data['animsets'] if p['id'] == 'builtin:nayu-2d-anims')
    for group, defaults in [('clips', 'sprite'), ('overlay_clips', 'overlay')]:
        meta = {c['name']: c for c in pack['manifest'][group]}
        for clip in pack[group]:
            path = clip['file']
            entry = result[path]
            w, h = struct.unpack_from('>II', image, entry['offset'] + 16)
            info = meta[clip['name']]
            cw, ch = info.get('sheet', {}).get('cell', [pack[defaults]['frame']] * 2)
            if w % cw or h % ch or (clip.get('frames') or 1) > (w // cw) * (h // ch):
                raise ValueError((path, w, h, cw, ch))
    destination = Path(__file__).resolve().parents[1] / 'assets/builtin-png-index.json'
    destination.write_text(json.dumps({'engine_sha256': hashlib.sha256(image).hexdigest(),
                                       'namespace': 'nayu-2d-anims', 'files': result}, indent=2), encoding='utf-8')
    print('Verified PNG mappings:', len(result))
    print('New emotions:', [n for n in result if any(t in n for t in ('think', 'joy', 'upset'))])


if __name__ == '__main__':
    main()