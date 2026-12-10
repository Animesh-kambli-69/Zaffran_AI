"""Pluggable Text-to-Speech (TTS) returning 8kHz G.711 mu-law bytes for Twilio Media Streams.

Priority:
  1. Cartesia Sonic (if CARTESIA_API_KEY is set) — ultra-low-latency streaming mu-law
  2. ElevenLabs Turbo (if ELEVENLABS_API_KEY is set) — ulaw_8000 output
  3. edge-tts (100% FREE Microsoft neural voices, zero API key) — default fallback
"""
import asyncio
import io
import os
from typing import AsyncIterator

import httpx

from voice.audio import downsample_to_8k, pcm16_to_mulaw


class TextToSpeech:
    def __init__(self):
        self.cartesia_key = os.getenv("CARTESIA_API_KEY", "").strip()
        self.cartesia_voice = os.getenv("CARTESIA_VOICE_ID", "a0e99841-438c-4a64-b679-ae501e7d6091")
        self.eleven_key = os.getenv("ELEVENLABS_API_KEY", "").strip()
        self.eleven_voice = os.getenv("ELEVENLABS_VOICE_ID", "21m00Tcm4TlvDq8ikWAM")
        self.edge_voice = os.getenv("EDGE_TTS_VOICE", "en-US-AriaNeural")

    @property
    def provider(self) -> str:
        if self.cartesia_key:
            return "cartesia"
        if self.eleven_key:
            return "elevenlabs"
        return f"edge-tts ({self.edge_voice}, free)"

    async def stream_mulaw(self, text: str, chunk_size: int = 1600) -> AsyncIterator[bytes]:
        """Yields 8kHz mu-law audio chunks (1600 bytes = 200ms) for low-latency Twilio streaming."""
        if not text.strip():
            return
        if self.cartesia_key:
            async for c in self._cartesia(text, chunk_size):
                yield c
        elif self.eleven_key:
            async for c in self._elevenlabs(text, chunk_size):
                yield c
        else:
            async for c in self._edge_tts(text, chunk_size):
                yield c

    async def _cartesia(self, text: str, chunk_size: int) -> AsyncIterator[bytes]:
        body = {
            "model_id": "sonic-english",
            "transcript": text,
            "voice": {"mode": "id", "id": self.cartesia_voice},
            "output_format": {"container": "raw", "encoding": "pcm_mulaw", "sample_rate": 8000},
        }
        headers = {"X-API-Key": self.cartesia_key, "Cartesia-Version": "2024-06-10"}
        async with httpx.AsyncClient(timeout=20.0) as client:
            async with client.stream("POST", "https://api.cartesia.ai/tts/bytes", json=body, headers=headers) as r:
                async for chunk in r.aiter_bytes(chunk_size):
                    if chunk:
                        yield chunk

    async def _elevenlabs(self, text: str, chunk_size: int) -> AsyncIterator[bytes]:
        url = f"https://api.elevenlabs.io/v1/text-to-speech/{self.eleven_voice}/stream?output_format=ulaw_8000"
        headers = {"xi-api-key": self.eleven_key, "Content-Type": "application/json"}
        body = {"text": text, "model_id": "eleven_turbo_v2_5"}
        async with httpx.AsyncClient(timeout=20.0) as client:
            async with client.stream("POST", url, json=body, headers=headers) as r:
                async for chunk in r.aiter_bytes(chunk_size):
                    if chunk:
                        yield chunk

    async def _edge_tts(self, text: str, chunk_size: int) -> AsyncIterator[bytes]:
        """100% free neural TTS via edge-tts + PyAV (av) MP3->PCM16->8kHz mu-law decoding."""
        import av
        import edge_tts

        communicate = edge_tts.Communicate(text, self.edge_voice)
        mp3_buf = bytearray()
        async for msg in communicate.stream():
            if msg["type"] == "audio":
                mp3_buf.extend(msg["data"])

        def _decode_to_mulaw() -> bytes:
            resampler = av.AudioResampler(format="s16", layout="mono", rate=8000)
            pcm_out = bytearray()
            with av.open(io.BytesIO(bytes(mp3_buf)), mode="r") as container:
                for frame in container.decode(audio=0):
                    for rf in resampler.resample(frame):
                        pcm_out.extend(rf.to_ndarray().tobytes())
            return pcm16_to_mulaw(bytes(pcm_out))

        mulaw = await asyncio.to_thread(_decode_to_mulaw)
        for i in range(0, len(mulaw), chunk_size):
            yield mulaw[i : i + chunk_size]
            await asyncio.sleep(0)
