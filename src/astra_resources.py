"""Read the Nayu PNG lookup in Windows x64 Astra builds, without running the image.

Only accept complete path comparisons followed by a direct PNG result. Unknown
layouts are skipped. No dependency on a particular build's addresses or VS.
"""
import hashlib
import mmap
import re
import struct
from functools import lru_cache

MAX_BYTES = 20 * 1024 * 1024
PATH = re.compile(rb'clips/[a-zA-Z0-9_.-]+\.png')
PACK = b'builtin:nayu-2d-anims'
HEADER = bytes.fromhex('f30f6f01f30f6f4905660f740d')
VECTOR = bytes.fromhex('f3410f6f00')
TAILS = {bytes.fromhex(prefix): size for prefix, size in (
    ('f3410f6f48', 16), ('f3410f7e48', 8), ('66410f6e48', 4),
    ('410fb640', 1), ('410fb740', 2))}


def _sections(image):
    pe = struct.unpack_from('<I', image, 60)[0]
    if image[:2] != b'MZ' or image[pe:pe+6] != b'PE\0\0\x64\x86':
        return []
    count = struct.unpack_from('<H', image, pe+6)[0]
    table = pe + 24 + struct.unpack_from('<H', image, pe+20)[0]
    result = []
    for i in range(min(count, 96)):
        at = table + 40*i
        rva, size, raw = struct.unpack_from('<III', image, at+12)
        if raw + size <= len(image):
            result.append((image[at:at+8].rstrip(b'\0'), raw, raw+size, rva-raw))
    return result


def _overlap(first, tail, shift):
    if 0 <= shift <= len(first) and tail.startswith(first[shift:]):
        return first[:shift] + tail
    return b''


def _records(image, begin, end, resolve):
    # Short names are compared as two overlapping 8-byte strings. Longer
    # names use a 16-byte prefix and a suffix of 1, 2, 4, 8 or 16 bytes.
    base = None
    tokens = re.compile(rb'\x48\xb9|\x48[\xb8\xba]clips/|' + re.escape(VECTOR))
    for token in tokens.finditer(image, begin, end):
        p = token.start()
        if token.group() == b'\x48\xb9':
            base = int.from_bytes(image[p+2:p+10], 'little')
            continue
        if token.group() == VECTOR:
            q = p + len(VECTOR)
            parts = {0: (0, 16)}
            for marker, width in TAILS.items():
                if image[q:q+len(marker)] == marker:
                    q += len(marker)
                    parts[1] = image[q], width
                    q += 1 + (4 if width < 4 else 0)
                    break
            chunks = {}
            for _ in parts:
                if image[q:q+3] != b'\x66\x0f\x74' or image[q+3] not in (5, 13):
                    break
                slot = image[q+3] >> 3
                if slot not in parts:
                    break
                size = parts[slot][1]
                pos = resolve(q+4, size)
                if pos is None:
                    break
                chunks[slot] = image[pos:pos+size]
                q += 8
            if chunks.keys() != parts.keys():
                continue
            name = chunks[0] if 1 not in parts else _overlap(chunks[0], chunks[1], parts[1][0])
            match = re.compile(rb'(?:\x66\x0f\xdb[\xc1\xc8])?\x66\x0f\xd7[\xc0\xc1\xc8\xc9](?:\x3d|\x31\xc0\x81\xf9)\xff\xff\x00\x00').match(image, q)
            if not match:
                continue
            q = match.end()
        elif base is not None:
            q = p + 13
            if image[q:q+3] == b'\x49\x8b\x50':
                value, shift = base, image[q+3]
                q += 7
            elif image[q:q+3] in (b'\x48\x8d\x91', b'\x48\x81\xc1') and image[q+7:q+9] == b'\x49\x33':
                value = (base + struct.unpack_from('<i', image, q+3)[0]) % (1 << 64)
                shift = image[q+10]
                q += 11
            else:
                continue
            name = _overlap(image[p+2:p+10], value.to_bytes(8, 'little'), shift)
            if image[q:q+2] == b'\x31\xc0':
                q += 2
            if image[q:q+3] not in (b'\x48\x09\xc2', b'\x48\x09\xd1'):
                continue
            q += 3
        else:
            continue
        if not PATH.fullmatch(name):
            continue
        if image[q:q+2] == b'\x0f\x84':
            q += 6 + struct.unpack_from('<i', image, q+2)[0]
        if not begin <= q < end:
            continue
        if image[q:q+3] == b'\x48\x8d\x05':
            length_at = q + 7
        elif image[q:q+3] == b'\x48\x8d\x0d' and image[q+7:q+11] == b'\x48\x0f\x44\xc1':
            length_at = q + 11
        else:
            continue
        if image[length_at] != 0xba or image[length_at+5] != 0xc3:
            continue
        length = struct.unpack_from('<I', image, length_at+1)[0]
        if 32 <= length <= MAX_BYTES:
            start = resolve(q+3, length)
            if start is not None:
                yield name.decode('ascii'), start, length


def discover(image):
    sections = _sections(image)
    files = {}
    for section, low, high, delta in sections:
        if section != b'.text':
            continue

        def resolve(field, length):
            rva = field + 4 + delta + struct.unpack_from('<i', image, field)[0]
            return next((rva - d for kind, a, b, d in sections
                         if kind == b'.rdata' and a <= rva-d <= b-length), None)

        for hit in re.compile(re.escape(HEADER)).finditer(image, low, high):
            field = hit.end()
            suffix, prefix = resolve(field, 16), resolve(field+8, 16)
            if not suffix or not prefix or image[prefix:prefix+16] != PACK[:16] or image[suffix:suffix+16] != PACK[-16:]:
                continue
            limit = min(high, field + 65536)
            padding = image.find(b'\xcc'*4, field, limit)
            for key, start, length in _records(image, field, padding if padding >= 0 else limit, resolve):
                content = image[start:start+length]
                if not content.startswith(b'\x89PNG\r\n\x1a\n') or not content.endswith(b'IEND\xaeB`\x82'):
                    continue
                entry = dict(offset=start, length=length, sha256=hashlib.sha256(content).hexdigest())
                if files.setdefault(key, entry) != entry:
                    files[key] = None
    return {k: v for k, v in files.items() if v is not None}


@lru_cache(maxsize=1)
def current_files(engine, modified, size, inode):
    try:
        with engine.open('rb') as stream, mmap.mmap(stream.fileno(), 0, access=mmap.ACCESS_READ) as image:
            return discover(image)
    except (ValueError, IndexError, struct.error):
        return {}