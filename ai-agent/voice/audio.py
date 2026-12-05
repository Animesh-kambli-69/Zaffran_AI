"""Pure-Python G.711 mu-law <-> PCM16 codec, simple resampler, and energy VAD.
Works on all Python versions (including 3.13+ where stdlib audioop was removed).
"""
import math
import struct
from typing import List

# Precompute mu-law (0..255) -> signed 16-bit PCM lookup table
_MULAW_DECODE: List[int] = []
for _b in range(256):
    _u = ~_b & 0xFF
    _sign = _u & 0x80
    _exp = (_u >> 4) & 0x07
    _man = _u & 0x0F
    _val = ((_man << 3) + 0x84) << _exp
    _val -= 0x84
    _MULAW_DECODE.append(-_val if _sign else _val)


def mulaw_to_pcm16(mulaw_bytes: bytes) -> bytes:
    """Decode 8kHz G.711 mu-law bytes to little-endian signed 16-bit PCM."""
    samples = (_MULAW_DECODE[b] for b in mulaw_bytes)
    return struct.pack(f"<{len(mulaw_bytes)}h", *samples)


def _linear_to_mulaw_sample(sample: int) -> int:
    BIAS = 0x84
    CLIP = 32635
    sign = 0x80 if sample < 0 else 0
    if sample < 0:
        sample = -sample
    if sample > CLIP:
        sample = CLIP
    sample += BIAS
    exp = 7
    mask = 0x4000
    while exp > 0 and not (sample & mask):
        exp -= 1
        mask >>= 1
    man = (sample >> (exp + 3)) & 0x0F
    return (~(sign | (exp << 4) | man)) & 0xFF


def pcm16_to_mulaw(pcm_bytes: bytes) -> bytes:
    """Encode little-endian signed 16-bit PCM to 8kHz G.711 mu-law."""
    n = len(pcm_bytes) // 2
    samples = struct.unpack(f"<{n}h", pcm_bytes[: n * 2])
    return bytes(_linear_to_mulaw_sample(s) for s in samples)


def rms_energy(pcm_bytes: bytes) -> float:
    """Compute RMS amplitude (0..32768) of PCM16 audio for VAD / barge-in."""
    n = len(pcm_bytes) // 2
    if n == 0:
        return 0.0
    samples = struct.unpack(f"<{n}h", pcm_bytes[: n * 2])
    return math.sqrt(sum(s * s for s in samples) / n)


def upsample_8k_to_16k(pcm_8k: bytes) -> bytes:
    """Linear-interpolation 2x upsample (8kHz -> 16kHz) for Whisper STT."""
    n = len(pcm_8k) // 2
    if n < 2:
        return pcm_8k
    samples = struct.unpack(f"<{n}h", pcm_8k[: n * 2])
    out: List[int] = []
    for i in range(n - 1):
        out.append(samples[i])
        out.append((samples[i] + samples[i + 1]) // 2)
    out.append(samples[-1])
    out.append(samples[-1])
    return struct.pack(f"<{len(out)}h", *out)


def downsample_to_8k(pcm: bytes, src_rate: int) -> bytes:
    """Simple decimation downsample from src_rate (e.g. 16000 or 24000) to 8000 Hz."""
    if src_rate == 8000:
        return pcm
    step = max(1, round(src_rate / 8000))
    n = len(pcm) // 2
    samples = struct.unpack(f"<{n}h", pcm[: n * 2])
    decimated = samples[::step]
    return struct.pack(f"<{len(decimated)}h", *decimated)
