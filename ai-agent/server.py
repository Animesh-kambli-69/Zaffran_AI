"""
AI Voice Agent Runtime (FastAPI)
- Connects browser guests (/ws/public-call), admin testers (/ws/call), and Twilio phone calls.
- Coordinates Gemini/Ollama LLM, Semantic RAG, Prompt Cache, Neural TTS, and Self-Improvement.
"""

import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Dict, Tuple

from dotenv import load_dotenv

# Load local ai-agent/.env when running without --env-file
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

# 1. Initialize core components (LLM, Knowledge Base, Tool Client, Session Store)
KB_DIR = Path(__file__).parent / "knowledge_base"
gemini_client = GeminiClient()
ollama_client = OllamaClient()
llm = gemini_client if gemini_client.available else ollama_client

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
    """Builds the semantic RAG index when the server starts up."""
    if os.getenv("APP_ENV") == "production" and not os.getenv("ADMIN_API_KEY"):
        raise RuntimeError("ADMIN_API_KEY must be set in production")
    await kb.build_index()
    yield


# 2. Configure FastAPI app & CORS
app = FastAPI(title="AI Voice Agent Runtime", version="2.0.0", lifespan=lifespan)
allowed_origins = [origin.strip().rstrip("/") for origin in os.getenv("CORS_ORIGIN", "*").split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins or ["*"],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$|^https://[a-z0-9-]+\.vercel\.app$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 3. Mount modular HTTP & telephony routers
app.include_router(telephony.router)
app.include_router(media_stream.router)
app.include_router(create_rag_router(kb, KB_DIR, prompt_cache))
app.include_router(create_assistant_router(config_store, media_stream))
app.include_router(create_improvement_router(improvement_loop, kb, prompt_cache))
app.include_router(tts_router)


# 4. Health endpoints (Render checks GET / and HEAD /)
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


# 5. Shared WebSocket voice conversation loop
async def run_voice_websocket(
    ws: WebSocket,
    state,
    obs,
    greeting: str,
    result_keys: Tuple[str, ...],
    allow_fault_injection: bool = False,
):
    """Handles greeting, user turns, sentence streaming, and barge-in over one WebSocket."""
    state.transcript.append({"role": "agent", "text": greeting})
    await ws.send_json({
        "type": "session_started",
        "call_id": state.call_id,
        "mode": "llm" if agent.llm_available else "degraded",
        "greeting": greeting,
    })

    try:
        while True:
            message: Dict = await ws.receive_json()
            msg_type = message.get("type")

            if msg_type == "barge_in":
                await ws.send_json({"type": "barge_in_ack", "call_id": state.call_id})
                continue

            if msg_type != "user_turn":
                continue

            user_text = (message.get("text") or "").strip()
            if not user_text:
                continue

            fault = message.get("simulate_fault") if allow_fault_injection else None
            result = await agent.handle_turn(user_text, state, obs, simulate_fault=fault)

            # Stream the reply sentence-by-sentence for responsive UI updates
            sentences = [part.strip() for part in re.split(r"(?<=[.!?])\s+", result["reply"]) if part.strip()]
            for index, sentence in enumerate(sentences):
                await ws.send_json({
                    "type": "agent_chunk",
                    "chunk_index": index,
                    "text": sentence,
                    "is_final": index == len(sentences) - 1,
                })
                await asyncio.sleep(0)

            payload = {key: result[key] for key in result_keys}
            await ws.send_json({"type": "turn_complete", **payload})
    except WebSocketDisconnect:
        pass


@app.websocket("/ws/call")
async def admin_voice_websocket(ws: WebSocket):
    """Admin test console WebSocket (protected by ADMIN_API_KEY when configured)."""
    expected_key = os.getenv("ADMIN_API_KEY", "")
    if expected_key and ws.query_params.get("key") != expected_key:
        await ws.close(code=4401)
        return

    await ws.accept()
    state, obs = agent.create_session(channel="web")
    settings = await agent.settings()
    greeting = settings.get("greeting") or "Hello! How can I help you today?"
    keys = ("call_id", "reply", "mode", "workflow", "verified", "handoff_status", "tool_events", "metrics")
    await run_voice_websocket(ws, state, obs, greeting, keys, allow_fault_injection=True)


@app.websocket("/ws/public-call")
async def guest_voice_websocket(ws: WebSocket):
    """Public guest concierge WebSocket used by the Zaffran & Clay website."""
    await ws.accept()
    guest_name = (ws.query_params.get("guest_name") or "").strip() or None
    guest_phone = (ws.query_params.get("guest_phone") or "").strip() or None

    state, obs = agent.create_session(channel="restaurant_web", caller_number=guest_phone)
    if guest_name:
        state.customer_name = guest_name

    first_name = guest_name.split()[0] if guest_name else None
    if first_name:
        greeting = (
            f"Namaste {first_name}! Welcome back to Zaffran and Clay in Bandra West. "
            "You can speak to me in English, Hindi, or Marathi to reserve a table or explore tonight's menu."
        )
    else:
        greeting = (
            "Namaste! Welcome to Zaffran and Clay in Bandra West, Mumbai. "
            "Speak to me in English, Hindi, or Marathi to explore our menu or reserve a table."
        )

    keys = ("call_id", "reply", "mode", "workflow", "verified", "handoff_status", "qr_pass", "entry_id", "tool_events", "metrics")
    await run_voice_websocket(ws, state, obs, greeting, keys)
