"""
Free Microsoft Neural Text-to-Speech (edge-tts) route.
Automatically selects a natural Indian voice for English, Hindi, or Marathi.
"""

import re

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

# Common Marathi words used to distinguish Marathi from Hindi when script is Devanagari
MARATHI_HINTS = ("आहे", "आहेत", "करा", "वाजता", "जणांसाठी", "तुमची", "तुम्हाला", "कृपया", "संध्याकाळी", "धन्यवाद")


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=700)
    lang: str = "auto"


def pick_neural_voice(text: str, lang: str) -> str:
    """Chooses the best neural voice based on selected language or script detection."""
    if lang == "mr-IN":
        return "mr-IN-AarohiNeural"
    if lang == "hi-IN":
        return "hi-IN-SwaraNeural"
    if lang == "en-IN":
        return "en-IN-NeerjaNeural"

    # Auto-detect Devanagari script (Hindi vs Marathi)
    has_devanagari = bool(re.search(r"[\u0900-\u097F]", text))
    if has_devanagari:
        is_marathi = any(word in text for word in MARATHI_HINTS)
        return "mr-IN-AarohiNeural" if is_marathi else "hi-IN-SwaraNeural"

    return "en-IN-NeerjaNeural"


router = APIRouter(prefix="/api/tts")


@router.post("/speak")
async def synthesize_neural_tts(payload: TtsRequest):
    """Converts text to natural MP3 audio using Microsoft Neural voices (with 1 automatic retry)."""
    import asyncio
    import edge_tts

    voice_name = pick_neural_voice(payload.text, payload.lang)
    last_error = None

    for attempt in range(2):
        try:
            communicator = edge_tts.Communicate(payload.text, voice_name)
            audio_bytes = bytearray()
            async for chunk in communicator.stream():
                if chunk["type"] == "audio":
                    audio_bytes.extend(chunk["data"])
            if audio_bytes:
                return Response(content=bytes(audio_bytes), media_type="audio/mpeg")
            raise RuntimeError("Empty audio stream returned by edge-tts")
        except Exception as error:
            last_error = error
            print(f"[tts] attempt {attempt + 1} failed ({voice_name}): {error}")
            if attempt == 0:
                await asyncio.sleep(0.25)

    raise HTTPException(status_code=503, detail=f"Neural TTS unavailable: {last_error}")
