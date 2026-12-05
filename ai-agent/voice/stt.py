"""Pluggable Speech-to-Text (STT) for Twilio Media Streams.

Priority:
  1. Deepgram Nova-2 (if DEEPGRAM_API_KEY is set) — ultra-low-latency cloud STT
  2. faster-whisper (100% FREE local model, zero API key) — default fallback
"""
import asyncio
import io
import os
import wave
from typing import Optional

import httpx

from voice.audio import upsample_8k_to_16k

_whisper_model = None


def _pcm16_to_wav_bytes(pcm_16k: bytes, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_16k)
    return buf.getvalue()


class SpeechToText:
    def __init__(self):
        self.deepgram_key = os.getenv("DEEPGRAM_API_KEY", "").strip()
        self.whisper_size = os.getenv("WHISPER_MODEL", "base.en")

    @property
    def provider(self) -> str:
        return "deepgram" if self.deepgram_key else f"faster-whisper ({self.whisper_size}, free)"

    async def transcribe_pcm8k(self, pcm_8k: bytes) -> str:
        if not pcm_8k:
            return ""
        if self.deepgram_key:
            return await self._deepgram(pcm_8k)
        return await self._local_whisper(pcm_8k)

    async def _deepgram(self, pcm_8k: bytes) -> str:
        url = "https://api.deepgram.com/v1/listen?model=nova-2&encoding=linear16&sample_rate=8000&smart_format=true"
        async with httpx.AsyncClient(timeout=10.0) as client:
            r = await client.post(
                url,
                headers={"Authorization": f"Token {self.deepgram_key}", "Content-Type": "audio/raw"},
                content=pcm_8k,
            )
            if r.status_code >= 400:
                return ""
            data = r.json()
            alts = data.get("results", {}).get("channels", [{}])[0].get("alternatives", [{}])
            return (alts[0].get("transcript") or "").strip()

    async def _local_whisper(self, pcm_8k: bytes) -> str:
        """Runs faster-whisper locally in a worker thread (100% free, no API key)."""
        pcm_16k = upsample_8k_to_16k(pcm_8k)
        wav_bytes = _pcm16_to_wav_bytes(pcm_16k, 16000)

        def _run() -> str:
            global _whisper_model
            from faster_whisper import WhisperModel

            if _whisper_model is None:
                _whisper_model = WhisperModel(self.whisper_size, device="cpu", compute_type="int8")
            segments, _ = _whisper_model.transcribe(io.BytesIO(wav_bytes), beam_size=1, vad_filter=True)
            return " ".join(s.text.strip() for s in segments).strip()

        return await asyncio.to_thread(_run)
