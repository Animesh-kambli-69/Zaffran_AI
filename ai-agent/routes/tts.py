import re

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field

MARATHI_HINTS = ("आहे", "आहेत", "करा", "वाजता", "जणांसाठी", "तुमची", "तुम्हाला", "कृपया", "संध्याकाळी", "धन्यवाद")


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=700)
    lang: str = "auto"


def pick_neural_voice(text: str, lang: str) -> str:
    if lang == "mr-IN":
        return "mr-IN-AarohiNeural"
    if lang == "hi-IN":
        return "hi-IN-SwaraNeural"
    if lang == "en-IN":
        return "en-IN-NeerjaNeural"
    if re.search(r"[\u0900-\u097F]", text):
        return "mr-IN-AarohiNeural" if any(w in text for w in MARATHI_HINTS) else "hi-IN-SwaraNeural"
    return "en-IN-NeerjaNeural"


router = APIRouter(prefix="/api/tts")


@router.post("/speak")
async def synthesize_neural_tts(payload: TtsRequest):
    """Free Microsoft Neural TTS (en-IN-NeerjaNeural, hi-IN-SwaraNeural, mr-IN-AarohiNeural)."""
    try:
        import edge_tts

        voice = pick_neural_voice(payload.text, payload.lang)
        comm = edge_tts.Communicate(payload.text, voice)
        audio = bytearray()
        async for msg in comm.stream():
            if msg["type"] == "audio":
                audio.extend(msg["data"])
        return Response(content=bytes(audio), media_type="audio/mpeg")
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Neural TTS unavailable: {exc}") from exc
