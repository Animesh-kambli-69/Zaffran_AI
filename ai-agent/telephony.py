"""
Phone (PSTN) channel via Twilio Programmable Voice webhooks.

Twilio does STT (<Gather input="speech dtmf">) and TTS (<Say>); the LLM agent decides each reply.
Call state lives in the shared session store (Redis in production), so any replica can serve any turn.

Point the Twilio number's "A call comes in" webhook at:  POST {PUBLIC_BASE_URL}/twilio/voice
and "Call status changes" at:                              POST {PUBLIC_BASE_URL}/twilio/status
"""
import base64
import hashlib
import hmac
import os
import re
import time
from typing import Dict, Optional
from urllib.parse import parse_qs
from xml.sax.saxutils import escape

from fastapi import APIRouter, HTTPException, Request, Response

from llm_orchestrator import VoiceAgent
from session_store import MemoryStore

router = APIRouter(prefix="/twilio", tags=["telephony"])

PUBLIC_BASE_URL = os.getenv("PUBLIC_BASE_URL", "").rstrip("/")
TWILIO_VOICE = os.getenv("TWILIO_VOICE", "Polly.Joanna")

_agent: Optional[VoiceAgent] = None
_store = MemoryStore()

NUMBER_WORDS = {"zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4",
                "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9"}


def init(agent: VoiceAgent, store) -> None:
    global _agent, _store
    _agent, _store = agent, store


def normalize_speech(text: str) -> str:
    """'five five five zero one nine nine' -> '5550199' so numbers survive speech recognition."""
    out, digits = [], []

    def flush():
        if digits:
            out.append("".join(digits))
            digits.clear()

    for w in text.replace("-", " ").split():
        key = re.sub(r"[^a-z]", "", w.lower())
        if key in NUMBER_WORDS and not (key == "oh" and not digits):
            digits.append(NUMBER_WORDS[key])
        elif re.fullmatch(r"\d+", w):
            digits.append(w)
        else:
            flush()
            out.append(w)
    flush()
    return " ".join(out)


def _validate_signature(request: Request, form: Dict[str, str]) -> None:
    token = os.getenv("TWILIO_AUTH_TOKEN", "")
    if not token:
        if os.getenv("APP_ENV", "development") == "production":
            raise HTTPException(status_code=503, detail="TWILIO_AUTH_TOKEN must be set in production")
        return  # development only
    base = PUBLIC_BASE_URL or str(request.base_url).rstrip("/")
    url = base + request.url.path + (f"?{request.url.query}" if request.url.query else "")
    data = url + "".join(f"{k}{form[k]}" for k in sorted(form))
    expected = base64.b64encode(hmac.new(token.encode(), data.encode(), hashlib.sha1).digest()).decode()
    if not hmac.compare_digest(expected, request.headers.get("X-Twilio-Signature", "")):
        raise HTTPException(status_code=403, detail="Invalid Twilio signature")


def _twiml(body: str) -> Response:
    return Response(content=f'<?xml version="1.0" encoding="UTF-8"?><Response>{body}</Response>', media_type="application/xml")


def _say(text: str) -> str:
    return f'<Say voice="{TWILIO_VOICE}">{escape(text)}</Say>'


def _gather(prompt: str) -> str:
    return (
        '<Gather input="speech dtmf" action="/twilio/gather" method="POST" speechTimeout="auto" speechModel="phone_call" '
        f'enhanced="true" language="en-US" finishOnKey="#" actionOnEmptyResult="true">{_say(prompt)}</Gather>'
    )


async def _form(request: Request) -> Dict[str, str]:
    raw = (await request.body()).decode("utf-8", errors="ignore")
    return {k: v[0] for k, v in parse_qs(raw, keep_blank_values=True).items()}


@router.post("/voice")
async def incoming_call(request: Request):
    form = await _form(request)
    _validate_signature(request, form)
    assert _agent is not None

    # Real-time streaming mode (Twilio Media Streams WebSocket + free/cloud STT & TTS)
    if os.getenv("USE_MEDIA_STREAMS", "").lower() == "true":
        base = PUBLIC_BASE_URL or str(request.base_url).rstrip("/")
        ws_url = base.replace("https://", "wss://").replace("http://", "ws://") + "/twilio/stream"
        caller = escape(form.get("From", ""))
        return _twiml(f'<Connect><Stream url="{escape(ws_url)}"><Parameter name="from" value="{caller}"/></Stream></Connect>')

    sid = form.get("CallSid") or f"local-{int(time.time())}"
    state, obs = _agent.create_session(channel="phone", caller_number=form.get("From"), call_id=sid)
    settings = await _agent.settings()
    greeting = settings.get("greeting") or "Hello! How can I help you today?"
    state.transcript.append({"role": "agent", "text": greeting})
    await _store.save(state, obs)
    await _agent._report(state, obs)
    return _twiml(_gather(greeting) + _say("I didn't hear anything. Goodbye.") + "<Hangup/>")


@router.post("/gather")
async def gather(request: Request):
    form = await _form(request)
    _validate_signature(request, form)
    assert _agent is not None
    sid = form.get("CallSid", "")
    loaded = await _store.load(sid)
    if not loaded:
        return _twiml(_say("Sorry, your session has expired. Please call again.") + "<Hangup/>")
    state, obs = loaded
    heard = (form.get("SpeechResult") or form.get("Digits") or "").strip()
    settings = await _agent.settings()

    if not heard:
        state.silence_count += 1
        await _store.save(state, obs)
        if state.silence_count > int(settings.get("max_silence_retries", 2)):
            return _twiml(_say("I'm having trouble hearing you. Please call back anytime. Goodbye.") + "<Hangup/>")
        return _twiml(_gather("Sorry, I didn't catch that. Could you say it again?"))

    state.silence_count = 0
    result = await _agent.handle_turn(normalize_speech(heard), state, obs)
    await _store.save(state, obs)
    reply = result["reply"]

    if result["handoff_status"] == "transferring":
        number = settings.get("human_transfer_number") or ""
        if number:
            ticket = result.get("handoff_ticket") or ""
            return _twiml(_say(reply) + f'<Dial timeout="25" action="/twilio/transfer-result?ticket={escape(ticket)}">{escape(number)}</Dial>')
    if result["ended"] or result["handoff_status"] in ("fallback_callback", "failed", "transferring"):
        return _twiml(_say(reply) + "<Hangup/>")
    return _twiml(_gather(reply))


@router.post("/transfer-result")
async def transfer_result(request: Request):
    form = await _form(request)
    _validate_signature(request, form)
    assert _agent is not None
    ticket = request.query_params.get("ticket", "")
    ok = form.get("DialCallStatus") == "completed"
    if ticket:
        await _agent.tools.update_handoff(ticket, "completed" if ok else "failed_callback_scheduled")
    if ok:
        return _twiml("<Hangup/>")
    return _twiml(_say("I'm sorry, no one was available to take your call. Your request and summary have been saved, and we will call you back shortly. Goodbye.") + "<Hangup/>")


@router.post("/status")
async def call_status(request: Request):
    form = await _form(request)
    _validate_signature(request, form)
    await _store.delete(form.get("CallSid", ""))
    return Response(status_code=204)
