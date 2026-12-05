import asyncio
import json
import math
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ai-agent"))

from llm_orchestrator import VoiceAgent  # noqa: E402
from rag.retriever import GroundedKnowledgeBase, _tokenize  # noqa: E402
from tools.client import ToolClient  # noqa: E402

KB_DIR = ROOT / "ai-agent" / "knowledge_base"
TOKEN = "TOKEN-SECRET-123"


def run_async(coro):
    loop = asyncio.SelectorEventLoop()
    try:
        return loop.run_until_complete(coro)
    finally:
        loop.close()


# ---------- scripted LLM ----------
def call(name: str, **args) -> Dict[str, Any]:
    part = {"functionCall": {"name": name, "args": args}}
    return {"content": {"role": "model", "parts": [part]}, "calls": [{"name": name, "args": args}], "text": "", "usage": {"in": 100, "out": 10}}


def calls(*pairs) -> Dict[str, Any]:
    cs = [{"name": n, "args": a} for n, a in pairs]
    return {"content": {"role": "model", "parts": [{"functionCall": c} for c in cs]}, "calls": cs, "text": "", "usage": {"in": 100, "out": 10}}


def say(text: str) -> Dict[str, Any]:
    return {"content": {"role": "model", "parts": [{"text": text}]}, "calls": [], "text": text, "usage": {"in": 100, "out": 20}}


class ScriptedLLM:
    available = True
    model_fast = "scripted"
    embed_model = "scripted-embed"

    def __init__(self, *steps):
        self.steps = list(steps)
        self.requests: List[Dict[str, Any]] = []

    def push(self, *steps):
        self.steps.extend(steps)

    async def generate(self, system, contents, tools, strong=False, temperature=0.2):
        self.requests.append({"system": system, "contents": json.loads(json.dumps(contents)), "strong": strong})
        assert self.steps, "LLM was called more times than scripted"
        return self.steps.pop(0)


# ---------- fake backend (mirrors the real MCP contract) ----------
class FakeBackend(ToolClient):
    def __init__(self, settings: Optional[Dict[str, Any]] = None):
        super().__init__()
        self.settings = settings or {"greeting": "Hi from test clinic", "clinic_name": "Test Clinic", "human_transfer_number": ""}
        self.slots = [
            {"id": "S-A", "date_str": "2026-12-04", "time_str": "10:30", "provider_name": "Dr. Rivera", "service_type": "consultation"},
            {"id": "S-B", "date_str": "2026-12-04", "time_str": "14:00", "provider_name": "Dr. Patel", "service_type": "consultation"},
        ]
        self.bookings = [{"booking_id": "BK-1001", "status": "confirmed", "customer_name": "Jane Doe", "slot_id": "S-0", "date_str": "2026-12-03", "time_str": "09:00", "provider_name": "Dr. Patel", "service_type": "consultation"}]
        self.log: List[tuple] = []
        self.tickets: Dict[str, str] = {}
        self.reports: List[Dict[str, Any]] = []
        self.fail_next: Dict[str, Dict[str, Any]] = {}

    def mutating_calls(self):
        return [n for n, _ in self.log if n in ("booking_create", "booking_cancel", "booking_reschedule")]

    async def call_mcp_tool(self, tool_name, arguments, simulate_fault=None):
        self.log.append((tool_name, dict(arguments)))
        if tool_name in self.fail_next:
            return {"ok": False, "via": "mcp", **self.fail_next.pop(tool_name)}
        a = arguments
        if tool_name == "calendar_list_slots":
            return {"ok": True, "via": "mcp", "data": {"slots": self.slots}}
        if tool_name == "identity_start":
            ok = "jane" in a["full_name"].lower() and a["phone_number"].endswith("0199") and a["date_of_birth"] == "1990-04-12"
            return {"ok": True, "via": "mcp", "data": {"verified": False, "otp_required": True, "otp_sent": True} if ok else {"verified": False, "reason": "no"}}
        if tool_name == "identity_confirm_otp":
            if a["code"] == "123456":
                return {"ok": True, "via": "mcp", "data": {"verified": True, "verification_token": TOKEN, "customer": {"full_name": "Jane Doe"}}}
            return {"ok": True, "via": "mcp", "data": {"verified": False, "reason": "That code is incorrect."}}
        if tool_name == "booking_list_mine":
            if a.get("verification_token") != TOKEN:
                return {"ok": False, "via": "mcp", "status_code": 401, "error": "identity_not_verified"}
            return {"ok": True, "via": "mcp", "data": {"bookings": self.bookings}}
        if tool_name == "booking_create":
            return {"ok": True, "via": "mcp", "data": {"status": "confirmed", "booking_id": "BK-2042", "date_str": "2026-12-04", "time_str": "10:30", "provider_name": "Dr. Rivera"}}
        if tool_name == "booking_reschedule":
            return {"ok": True, "via": "mcp", "data": {"status": "rescheduled", "booking_id": a["booking_id"], "date_str": "2026-12-04", "time_str": "14:00", "provider_name": "Dr. Patel"}}
        if tool_name == "booking_cancel":
            return {"ok": True, "via": "mcp", "data": {"status": "cancelled", "booking_id": a["booking_id"]}}
        if tool_name == "support_create_handoff_ticket":
            tid = f"TKT-{1000 + len(self.tickets)}"
            self.tickets[tid] = a["transfer_status"]
            return {"ok": True, "via": "mcp", "data": {"ticket_id": tid, "transfer_status": a["transfer_status"]}}
        return {"ok": False, "via": "mcp", "error": "unknown"}

    async def get_settings(self):
        return self.settings

    async def report_call(self, payload):
        self.reports.append(payload)

    async def update_handoff(self, ticket_id, transfer_status):
        self.tickets[ticket_id] = transfer_status


# ---------- fake embedder (bag of words) ----------
class FakeEmbedder:
    available = True
    embed_model = "fake-bow"

    def __init__(self):
        self.vocab: Dict[str, int] = {}

    def _vec(self, text):
        toks = _tokenize(text)
        for t in toks:
            self.vocab.setdefault(t, len(self.vocab))
        return toks

    async def embed(self, texts, task_type="RETRIEVAL_DOCUMENT"):
        bags = [self._vec(t) for t in texts]
        dim = 512
        out = []
        for toks in bags:
            v = [0.0] * dim
            for t in toks:
                v[hash(t) % dim] += 1.0
            out.append(v)
        return out


def make_agent(llm=None, backend=None, kb=None):
    backend = backend or FakeBackend()
    kb = kb or GroundedKnowledgeBase(KB_DIR)
    return VoiceAgent(kb=kb, tools=backend, llm=llm), backend
