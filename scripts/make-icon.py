"""Draws assets/icon.png (512x512) with the standard library only."""
import math, struct, zlib
N = 512
def px(x, y):
    # rounded square
    r, m = 96, 16
    dx, dy = max(m + r - x, x - (N - m - r), 0), max(m + r - y, y - (N - m - r), 0)
    if math.hypot(dx, dy) > r: return (0, 0, 0, 0)
    bg, fg = (25, 26, 28, 255), (51, 140, 237, 255)
    cx, cy = 256, 330
    d = math.hypot(x - cx, y - cy)
    if d < 34: return (236, 236, 236, 255)
    a = abs(math.degrees(math.atan2(x - cx, cy - y)))
    if a < 48 and any(abs(d - k) < 17 for k in (100, 170, 240)): return fg
    return bg
raw = b''.join(b'\0' + b''.join(bytes(px(x, y)) for x in range(N)) for y in range(N))
chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
open('assets/icon.png', 'wb').write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', N, N, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))
