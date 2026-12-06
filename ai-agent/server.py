import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, Tuple

from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")

import telephony
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from config_store import AssistantConfigStore
from improvement_loop import ImprovementLoop
from llm.gemini import GeminiClient
from llm.ollama import OllamaClient
from llm_orchestrator import VoiceAgent
from rag.retriever import GroundedKnowledgeBase
from routes.assistant import create_assistant_router
from routes.improvement import create_improvement_router
from routes.rag import create_rag_router
from routes.tts import router as tts_router
from semantic_cache import SemanticPromptCache
from session_store import make_store
from tools.client import ToolClient
from voice import media_stream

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
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$|^https://[a-z0-9-]+\.vercel\.app$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(telephony.router)
app.include_router(media_stream.router)
app.include_router(create_rag_router(kb, KB_DIR, prompt_cache))
app.include_router(create_assistant_router(config_store, media_stream))
app.include_router(create_improvement_router(improvement_loop, kb, prompt_cache))
app.include_router(tts_router)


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


async def _run_ws_loop(ws: WebSocket, state, obs, greeting: str, result_keys: Tuple[str, ...], allow_fault: bool = False):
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
            fault = msg.get("simulate_fault") if allow_fault else None
            result = await agent.handle_turn(text, state, obs, simulate_fault=fault)
            sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", result["reply"]) if s.strip()]
            for i, chunk in enumerate(sentences):
                await ws.send_json({"type": "agent_chunk", "chunk_index": i, "text": chunk, "is_final": i == len(sentences) - 1})
                await asyncio.sleep(0)
            await ws.send_json({"type": "turn_complete", **{k: result[k] for k in result_keys}})
    except WebSocketDisconnect:
        pass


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
    keys = ("call_id", "reply", "mode", "workflow", "verified", "handoff_status", "tool_events", "metrics")
    await _run_ws_loop(ws, state, obs, greeting, keys, allow_fault=True)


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
    keys = ("call_id", "reply", "mode", "workflow", "verified", "handoff_status", "qr_pass", "entry_id", "tool_events", "metrics")
    await _run_ws_loop(ws, state, obs, greeting, keys)
