import asyncio
import base64
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, Optional

from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

import telephony
from voice import media_stream
from fastapi import Depends, FastAPI, Header, HTTPException, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from llm.gemini import GeminiClient
from llm.ollama import OllamaClient
from config_store import AssistantConfigStore
from improvement_loop import ImprovementLoop
from llm_orchestrator import VoiceAgent
from rag.retriever import GroundedKnowledgeBase
from semantic_cache import SemanticPromptCache
from session_store import make_store
from tools.client import ToolClient

KB_DIR = Path(__file__).parent / "knowledge_base"
_gemini = GeminiClient()
_ollama = OllamaClient()
llm = _gemini if _gemini.available else _ollama
kb = GroundedKnowledgeBase(KB_DIR, embedder=llm if llm.available else None)
tool_client = ToolClient()
store = make_store()
config_store = AssistantConfigStore()
prompt_cache = SemanticPromptCache(embedder=llm if llm.available else None)
improvement_loop = ImprovementLoop(kb_dir=KB_DIR, backend_url=tool_client.backend_url)
agent = VoiceAgent(kb=kb, tools=tool_client, llm=llm, cache=prompt_cache)
telephony.init(agent, store)
media_stream.init(agent, store)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if os.getenv("APP_ENV") == "production" and not os.getenv("ADMIN_API_KEY"):
        raise RuntimeError("ADMIN_API_KEY must be set in production")
    await kb.build_index()
    yield


app = FastAPI(title="AI Voice Agent Runtime", version="2.0.0", lifespan=lifespan)
_raw_origins = [o.strip().rstrip("/") for o in os.getenv("CORS_ORIGIN", "*").split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_raw_origins or ["*"],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(telephony.router)
app.include_router(media_stream.router)


def require_admin(x_admin_key: Optional[str] = Header(default=None)):
    expected = os.getenv("ADMIN_API_KEY", "")
    if expected and x_admin_key != expected:
        raise HTTPException(status_code=401, detail="Unauthorized")


class RagUploadRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=120)
    content: Optional[str] = Field(default=None, max_length=200_000)
    content_base64: Optional[str] = Field(default=None, max_length=10_000_000)


class RagQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)


class AssistantProfilePatch(BaseModel):
    name: Optional[str] = None
    persona_instructions: Optional[str] = None
    temperature: Optional[float] = None
    tts_voice: Optional[str] = None
    tags: Optional[list[str]] = None


class CustomToolCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=64)
    description: str = Field(..., min_length=1, max_length=300)
    url: str = Field(..., min_length=8, max_length=500)
    method: str = "POST"


class WebhookCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    url: str = Field(..., min_length=8, max_length=500)
    events: list[str] = ["call.completed", "handoff.triggered"]


def _safe_filename(name: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9._-]", "_", Path(name).name.strip())
    return base if base.endswith((".md", ".txt", ".pdf")) else base + ".md"


@app.api_route("/", methods=["GET", "HEAD"])
async def root():
    return {"status": "ok", "service": "ai-voice-agent"}


@app.get("/health")
async def health():
    return {
        "status": "ok",
        "service": "ai-voice-agent",
        "llm": agent.llm_available,
        "llm_model": llm.model_fast if agent.llm_available else None,
        "retrieval_mode": kb.mode,
        "kb_chunks": len(kb.chunks),
        "session_store": store.kind,
        "session_store_ok": await store.ping(),
        "prompt_cache": prompt_cache.stats(),
        "voice_stream": media_stream.voice_providers(),
        "mode": "llm" if agent.llm_available else "degraded (no GEMINI_API_KEY or OLLAMA_MODEL)",
    }


# --- RAG knowledge base management (admin) ---
@app.get("/api/rag/documents", dependencies=[Depends(require_admin)])
def list_rag_documents():
    return {"total_chunks": len(kb.chunks), "retrieval_mode": kb.mode, "documents": kb.list_documents()}


@app.get("/api/rag/documents/{filename}", dependencies=[Depends(require_admin)])
def get_rag_document(filename: str):
    target = KB_DIR / Path(filename).name
    if not target.exists():
        raise HTTPException(status_code=404, detail=f"Document '{target.name}' not found.")
    is_pdf = target.suffix.lower() == ".pdf"
    content = kb._read_text(target)
    return {
        "filename": target.name,
        "content": content,
        "editable": not is_pdf,
        "size_bytes": target.stat().st_size,
    }


@app.post("/api/rag/documents", dependencies=[Depends(require_admin)])
async def upload_rag_document(payload: RagUploadRequest):
    safe = _safe_filename(payload.filename)
    target = KB_DIR / safe
    if payload.content_base64:
        try:
            raw = base64.b64decode(payload.content_base64)
        except Exception as exc:
            raise HTTPException(status_code=400, detail="Invalid base64 file content.") from exc
        target.write_bytes(raw)
    elif payload.content:
        target.write_text(payload.content, encoding="utf-8")
    else:
        raise HTTPException(status_code=400, detail="Either content or content_base64 is required.")
    total = kb.reload()
    mode = await kb.build_index()
    prompt_cache.bump_version()
    return {"status": "indexed", "filename": safe, "total_chunks": total, "retrieval_mode": mode, "documents": kb.list_documents()}


@app.delete("/api/rag/documents/{filename}", dependencies=[Depends(require_admin)])
async def delete_rag_document(filename: str):
    target = KB_DIR / Path(filename).name
    if not target.exists():
        raise HTTPException(status_code=404, detail=f"Document '{target.name}' not found.")
    target.unlink()
    total = kb.reload()
    mode = await kb.build_index()
    prompt_cache.bump_version()
    return {"status": "deleted", "filename": target.name, "total_chunks": total, "retrieval_mode": mode, "documents": kb.list_documents()}


@app.post("/api/rag/query", dependencies=[Depends(require_admin)])
async def test_rag_query(payload: RagQueryRequest):
    hits = await kb.search(payload.query, k=3)
    if not hits:
        return {"matched": False, "score": 0.0, "mode": kb.mode, "message": "No grounded match found, so the agent will not answer from memory."}
    h = hits[0]
    return {"matched": True, "score": h["score"], "mode": h["mode"], "source": h["source"], "title": h["title"], "body": h["text"]}


# --- Assistant Profile, Custom Tools & Event Webhooks (inspired by api/assistant-api & endpoint-api) ---
@app.get("/api/assistant/config", dependencies=[Depends(require_admin)])
def get_assistant_config():
    return {
        "profile": config_store.get_profile(),
        "custom_tools": config_store.list_tools(),
        "webhooks": config_store.list_webhooks(),
        "webhook_logs": config_store.list_webhook_logs(),
    }


@app.put("/api/assistant/config", dependencies=[Depends(require_admin)])
def update_assistant_config(payload: AssistantProfilePatch):
    prof = config_store.update_profile(payload.model_dump(exclude_none=True))
    # Live-update free edge-tts voice if changed
    if prof.get("tts_voice"):
        media_stream._tts.edge_voice = prof["tts_voice"]
    return {"profile": prof}


@app.post("/api/assistant/tools", dependencies=[Depends(require_admin)])
def create_custom_tool(payload: CustomToolCreate):
    tool = config_store.add_tool(payload.name, payload.description, payload.url, payload.method)
    return {"tool": tool, "custom_tools": config_store.list_tools()}


@app.delete("/api/assistant/tools/{tool_id}", dependencies=[Depends(require_admin)])
def remove_custom_tool(tool_id: str):
    if not config_store.delete_tool(tool_id):
        raise HTTPException(status_code=404, detail="Tool not found")
    return {"status": "deleted", "custom_tools": config_store.list_tools()}


@app.post("/api/assistant/webhooks", dependencies=[Depends(require_admin)])
def create_webhook(payload: WebhookCreate):
    wh = config_store.add_webhook(payload.name, payload.url, payload.events)
    return {"webhook": wh, "webhooks": config_store.list_webhooks()}


@app.delete("/api/assistant/webhooks/{wh_id}", dependencies=[Depends(require_admin)])
def remove_webhook(wh_id: str):
    if not config_store.delete_webhook(wh_id):
        raise HTTPException(status_code=404, detail="Webhook not found")
    return {"status": "deleted", "webhooks": config_store.list_webhooks()}


@app.post("/api/assistant/webhooks/{wh_id}/test", dependencies=[Depends(require_admin)])
async def test_webhook(wh_id: str):
    wh = next((w for w in config_store.list_webhooks() if w["id"] == wh_id), None)
    if not wh:
        raise HTTPException(status_code=404, detail="Webhook not found")
    log = await config_store.fire_webhook(wh, "webhook.test", {"message": "Test event from AI Voice Agent"})
    return {"log": log, "webhook_logs": config_store.list_webhook_logs()}


# --- Grand Prize: Controlled Self-Improving Voice Agent Loop (Operator Approval + Rollback) ---
class ApproveProposalRequest(BaseModel):
    content: Optional[str] = None


@app.get("/api/improvement/proposals", dependencies=[Depends(require_admin)])
def list_improvement_proposals():
    return {"proposals": improvement_loop.list_proposals()}


@app.post("/api/improvement/analyze", dependencies=[Depends(require_admin)])
async def analyze_failed_calls():
    created = await improvement_loop.analyze_and_propose()
    return {"created": len(created), "proposals": improvement_loop.list_proposals()}


@app.post("/api/improvement/proposals/{proposal_id}/approve", dependencies=[Depends(require_admin)])
async def approve_proposal(proposal_id: str, payload: ApproveProposalRequest):
    try:
        prop = improvement_loop.approve(proposal_id, payload.content)
    except KeyError:
        raise HTTPException(status_code=404, detail="Proposal not found")
    kb.reload()
    await kb.build_index()
    prompt_cache.bump_version()
    return {"proposal": prop, "proposals": improvement_loop.list_proposals()}


@app.post("/api/improvement/proposals/{proposal_id}/rollback", dependencies=[Depends(require_admin)])
async def rollback_proposal(proposal_id: str):
    try:
        prop = improvement_loop.rollback(proposal_id)
    except KeyError:
        raise HTTPException(status_code=404, detail="Proposal not found")
    kb.reload()
    await kb.build_index()
    prompt_cache.bump_version()
    return {"proposal": prop, "proposals": improvement_loop.list_proposals()}


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=700)
    lang: str = "auto"


MARATHI_HINTS = ("आहे", "आहेत", "करा", "वाजता", "जणांसाठी", "तुमची", "तुम्हाला", "कृपया", "संध्याकाळी", "धन्यवाद")


def _pick_neural_voice(text: str, lang: str) -> str:
    if lang == "mr-IN":
        return "mr-IN-AarohiNeural"
    if lang == "hi-IN":
        return "hi-IN-SwaraNeural"
    if lang == "en-IN":
        return "en-IN-NeerjaNeural"
    # Auto-detect script & Marathi vs Hindi
    if re.search(r"[\u0900-\u097F]", text):
        if any(w in text for w in MARATHI_HINTS):
            return "mr-IN-AarohiNeural"
        return "hi-IN-SwaraNeural"
    return "en-IN-NeerjaNeural"


@app.post("/api/tts/speak")
async def synthesize_neural_tts(payload: TtsRequest):
    """Free Microsoft Neural TTS (en-IN-NeerjaNeural, hi-IN-SwaraNeural, mr-IN-AarohiNeural)."""
    try:
        import edge_tts

        voice = _pick_neural_voice(payload.text, payload.lang)
        comm = edge_tts.Communicate(payload.text, voice)
        audio = bytearray()
        async for msg in comm.stream():
            if msg["type"] == "audio":
                audio.extend(msg["data"])
        return Response(content=bytes(audio), media_type="audio/mpeg")
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Neural TTS unavailable: {exc}") from exc


# --- Browser test console ---
@app.websocket("/ws/call")
async def websocket_call(ws: WebSocket):
    expected = os.getenv("ADMIN_API_KEY", "")
    if expected and ws.query_params.get("key") != expected:
        await ws.close(code=4401)
        return
    await ws.accept()
    state, obs = agent.create_session(channel="web")
    settings = await agent.settings()
    greeting = settings.get("greeting") or "Hello! How can I help you today?"
    state.transcript.append({"role": "agent", "text": greeting})
    await ws.send_json({"type": "session_started", "call_id": state.call_id, "mode": "llm" if agent.llm_available else "degraded", "greeting": greeting})
    try:
        while True:
            msg: Dict = await ws.receive_json()
            if msg.get("type") == "barge_in":
                await ws.send_json({"type": "barge_in_ack", "call_id": state.call_id})
                continue
            if msg.get("type") != "user_turn":
                continue
            text = (msg.get("text") or "").strip()
            if not text:
                continue
            result = await agent.handle_turn(text, state, obs, simulate_fault=msg.get("simulate_fault"))
            sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", result["reply"]) if s.strip()]
            for i, chunk in enumerate(sentences):
                await ws.send_json({"type": "agent_chunk", "chunk_index": i, "text": chunk, "is_final": i == len(sentences) - 1})
                await asyncio.sleep(0)
            await ws.send_json({"type": "turn_complete", **{k: result[k] for k in ("call_id", "reply", "mode", "workflow", "verified", "handoff_status", "tool_events", "metrics")}})
    except WebSocketDisconnect:
        pass


# --- Public Guest Voice Concierge WebSocket (used by standalone restaurant-frontend) ---
@app.websocket("/ws/public-call")
async def websocket_public_call(ws: WebSocket):
    await ws.accept()
    guest_name = (ws.query_params.get("guest_name") or "").strip() or None
    guest_phone = (ws.query_params.get("guest_phone") or "").strip() or None
    state, obs = agent.create_session(channel="restaurant_web", caller_number=guest_phone)
    if guest_name:
        state.customer_name = guest_name
    first_name = guest_name.split()[0] if guest_name else None
    greeting = (
        f"Namaste {first_name}! Welcome back to Zaffran and Clay in Bandra West. You can speak to me in English, Hindi, or Marathi to reserve a table or explore tonight's menu."
        if first_name
        else "Namaste! Welcome to Zaffran and Clay in Bandra West, Mumbai. Speak to me in English, Hindi, or Marathi to explore our menu or reserve a table."
    )
    state.transcript.append({"role": "agent", "text": greeting})
    await ws.send_json({
        "type": "session_started",
        "call_id": state.call_id,
        "mode": "llm" if agent.llm_available else "degraded",
        "greeting": greeting,
    })
    try:
        while True:
            msg: Dict = await ws.receive_json()
            if msg.get("type") == "barge_in":
                await ws.send_json({"type": "barge_in_ack", "call_id": state.call_id})
                continue
            if msg.get("type") != "user_turn":
                continue
            text = (msg.get("text") or "").strip()
            if not text:
                continue
            result = await agent.handle_turn(text, state, obs)
            sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", result["reply"]) if s.strip()]
            for i, chunk in enumerate(sentences):
                await ws.send_json({"type": "agent_chunk", "chunk_index": i, "text": chunk, "is_final": i == len(sentences) - 1})
                await asyncio.sleep(0)
            await ws.send_json({
                "type": "turn_complete",
                **{k: result[k] for k in ("call_id", "reply", "mode", "workflow", "verified", "handoff_status", "qr_pass", "entry_id", "tool_events", "metrics")},
            })
    except WebSocketDisconnect:
        pass
