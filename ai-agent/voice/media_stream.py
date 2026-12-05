"""Twilio Media Streams bidirectional WebSocket handler (/twilio/stream).

Provides:
  * Real-time 8kHz mu-law audio streaming in/out
  * Energy-based VAD for end-of-turn detection
  * Instant barge-in: cancels in-flight TTS and sends Twilio `clear` event when caller speaks
  * Pluggable STT (Deepgram or free local faster-whisper) & TTS (Cartesia/ElevenLabs or free edge-tts)
"""
import asyncio
import base64
import json
import os
from typing import Optional

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from llm_orchestrator import VoiceAgent
from telephony import normalize_speech
from voice.audio import mulaw_to_pcm16, rms_energy
from voice.stt import SpeechToText
from voice.tts import TextToSpeech

router = APIRouter(tags=["media-streams"])

VAD_SPEECH_THRESHOLD = float(os.getenv("VAD_SPEECH_THRESHOLD", "450"))
SILENCE_FRAMES_END_TURN = int(os.getenv("VAD_SILENCE_FRAMES", "30"))  # ~600ms (20ms/frame)
BARGE_IN_FRAMES = int(os.getenv("VAD_BARGE_IN_FRAMES", "5"))          # ~100ms of caller speech

_agent: Optional[VoiceAgent] = None
_store = None
_stt = SpeechToText()
_tts = TextToSpeech()


def init(agent: VoiceAgent, store) -> None:
    global _agent, _store
    _agent, _store = agent, store


def voice_providers() -> dict:
    return {"stt": _stt.provider, "tts": _tts.provider}


@router.websocket("/twilio/stream")
async def twilio_media_stream(ws: WebSocket):
    await ws.accept()
    assert _agent is not None

    stream_sid: Optional[str] = None
    call_sid: Optional[str] = None
    state = None
    obs = None

    speech_buf = bytearray()
    in_speech = False
    silence_frames = 0
    barge_frames = 0
    tts_task: Optional[asyncio.Task] = None

    async def cancel_tts():
        nonlocal tts_task
        if tts_task and not tts_task.done():
            tts_task.cancel()
            try:
                await tts_task
            except asyncio.CancelledError:
                pass
            tts_task = None
            if stream_sid:
                await ws.send_json({"event": "clear", "streamSid": stream_sid})

    async def speak(text: str):
        if not stream_sid or not text.strip():
            return
        async for chunk in _tts.stream_mulaw(text):
            await ws.send_json({
                "event": "media",
                "streamSid": stream_sid,
                "media": {"payload": base64.b64encode(chunk).decode("ascii")},
            })

    async def handle_utterance(pcm_8k: bytes):
        nonlocal tts_task
        transcript = await _stt.transcribe_pcm8k(pcm_8k)
        if not transcript or state is None or obs is None:
            return
        result = await _agent.handle_turn(normalize_speech(transcript), state, obs)
        await _store.save(state, obs)
        await cancel_tts()
        tts_task = asyncio.create_task(speak(result["reply"]))

    try:
        while True:
            raw = await ws.receive_text()
            msg = json.loads(raw)
            event = msg.get("event")

            if event == "start":
                start = msg.get("start") or {}
                stream_sid = start.get("streamSid")
                call_sid = start.get("callSid") or stream_sid
                caller = (start.get("customParameters") or {}).get("from")
                state, obs = _agent.create_session(channel="phone", caller_number=caller, call_id=call_sid)
                settings = await _agent.settings()
                greeting = settings.get("greeting") or "Hello! How can I help you today?"
                state.transcript.append({"role": "agent", "text": greeting})
                await _store.save(state, obs)
                tts_task = asyncio.create_task(speak(greeting))

            elif event == "media":
                payload = (msg.get("media") or {}).get("payload")
                if not payload:
                    continue
                pcm = mulaw_to_pcm16(base64.b64decode(payload))
                energy = rms_energy(pcm)

                # Instant barge-in while agent is speaking
                if tts_task and not tts_task.done():
                    if energy >= VAD_SPEECH_THRESHOLD:
                        barge_frames += 1
                        if barge_frames >= BARGE_IN_FRAMES:
                            await cancel_tts()
                            in_speech = True
                            silence_frames = 0
                            speech_buf.extend(pcm)
                    else:
                        barge_frames = 0
                    continue

                barge_frames = 0
                if energy >= VAD_SPEECH_THRESHOLD:
                    in_speech = True
                    silence_frames = 0
                    speech_buf.extend(pcm)
                elif in_speech:
                    speech_buf.extend(pcm)
                    silence_frames += 1
                    if silence_frames >= SILENCE_FRAMES_END_TURN:
                        utterance = bytes(speech_buf)
                        speech_buf.clear()
                        in_speech = False
                        silence_frames = 0
                        asyncio.create_task(handle_utterance(utterance))

            elif event == "stop":
                await cancel_tts()
                if call_sid:
                    await _store.delete(call_sid)
                break
    except WebSocketDisconnect:
        await cancel_tts()
