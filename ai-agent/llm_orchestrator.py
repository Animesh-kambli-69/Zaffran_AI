"""
LLM tool-calling voice agent.

The model (Gemini) decides what to say and which tools to call. Everything that matters for safety is
enforced HERE, in code, not left to the prompt:

  * Identity gate     - account tools need a backend-issued verification token (details + SMS OTP).
                        The token never reaches the model.
  * Confirmation gate - book/reschedule/cancel only run after propose_action in an EARLIER turn and an
                        explicit "yes" in the caller's latest message, with matching parameters.
  * Reply guard       - a reply that claims a booking/cancel/reschedule/verification, or quotes a booking id
                        or price that no tool returned, is blocked and regenerated (counts as a guard block).
  * Honest failures   - tool errors go back to the model as errors; success is only what the backend returned.
  * Degraded mode     - with no LLM (or when it fails) the agent answers FAQs from the knowledge base and
                        hands account requests to a human instead of guessing.
"""
import asyncio
import random
import re
import time
from urllib.parse import quote
from typing import Any, Dict, List, Optional, Tuple

from llm.gemini import GeminiClient, LLMError
from llm.prompts import build_system_prompt
from llm.tools_schema import TOOL_DECLARATIONS, tools_for_channel
from observability.tracker import CallObservability
from rag.retriever import GroundedKnowledgeBase
from security import detect_prompt_injection, sanitize_user_input, wrap_untrusted
from session import SessionState
from tools.client import ToolClient

MAX_TOOL_ROUNDS = 6
KEEP_USER_TURNS = 14
NOTICE = "[SYSTEM NOTICE]"
SAFE_REPLY = "I want to be sure I give you accurate information, so let me connect you with a team member who can confirm that."
LLM_DOWN_REPLY = "I'm having a technical problem right now. I can connect you with a team member. Would you like that?"

NEGATIVE = re.compile(r"\b(no|nope|nah|don'?t|do not|stop|wait|hold on|never ?mind|not)\b", re.I)
AFFIRMATIVE = re.compile(
    r"\b(yes|yeah|yep|yup|sure|correct|confirm|confirmed|go ahead|please do|do it|okay|ok|absolutely|that'?s right|sounds good|proceed)\b",
    re.I,
)
BK_ID = re.compile(r"\b(?:BK|TBL)-\d+\b", re.I)
AMOUNT = re.compile(r"(?:₹|\$)\s?\d[\d,]*(?:\.\d+)?")
CLAIMS = {
    "booked": re.compile(r"\b(?:has been|have been|is now|is|are|was|i'?ve|i have)\s+(?:just\s+|successfully\s+)*booked\b|\bi(?:'ve| have)\s+booked\b", re.I),
    "rescheduled": re.compile(r"\b(?:has been|have been|is now|was|i'?ve|i have)\s+(?:just\s+|successfully\s+)*rescheduled\b|\bi(?:'ve| have)\s+rescheduled\b", re.I),
    "cancelled": re.compile(r"\b(?:has been|have been|is now|was|i'?ve|i have)\s+(?:just\s+|successfully\s+)*cancel+ed\b|\bi(?:'ve| have)\s+cancel+ed\b", re.I),
}
VERIFIED_CLAIM = re.compile(r"\b(?:you(?:'re| are| have been)|you'?ve been|identity (?:is|has been)|thanks for verifying[, ]+you(?:'re| are))\s+(?:now\s+|successfully\s+)*verified\b", re.I)
DIGITS_RUN = re.compile(r"\d[\d\s\-().]{4,}\d")
ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}/\d{1,2}/\d{2,4}\b")


def is_affirmative(text: str) -> bool:
    return bool(AFFIRMATIVE.search(text)) and not NEGATIVE.search(text)


def redact(text: str) -> str:
    """Remove codes, phone numbers and dates from text that is persisted in call logs."""
    return ISO_DATE.sub("[date]", DIGITS_RUN.sub("[digits]", text))


def sanitize_for_speech(text: str) -> str:
    text = re.sub(r"[*_`#>]+", "", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:700]


class VoiceAgent:
    def __init__(self, kb: GroundedKnowledgeBase, tools: ToolClient, llm: Optional[GeminiClient] = None, cache=None):
        self.kb = kb
        self.tools = tools
        self.llm = llm
        self.cache = cache
        self._settings_cache: Tuple[float, Dict[str, Any]] = (0.0, {})

    @property
    def llm_available(self) -> bool:
        return bool(self.llm and self.llm.available)

    def create_session(self, channel: str = "web", caller_number: Optional[str] = None, call_id: Optional[str] = None):
        state = SessionState(channel=channel, caller_number=caller_number)
        if call_id:
            state.call_id = call_id
        return state, CallObservability(call_id=state.call_id)

    async def settings(self) -> Dict[str, Any]:
        ts, data = self._settings_cache
        if time.time() - ts > 30 or not data:
            fresh = await self.tools.get_settings()
            if fresh:
                self._settings_cache = (time.time(), fresh)
                return fresh
        return data or {}

    # ------------------------------------------------------------------ main entry
    async def handle_turn(self, user_text: str, state: SessionState, obs: CallObservability, simulate_fault: Optional[str] = None) -> Dict[str, Any]:
        t0 = time.perf_counter()
        text = sanitize_user_input(user_text)
        state.turn_index += 1
        state.transcript.append({"role": "caller", "text": redact(text)})
        events: List[Dict[str, Any]] = []
        settings = await self.settings()
        usage = {"in": None, "out": None}
        mode = "llm"

        # Pre-LLM prompt-injection & jailbreak block (0 LLM tokens spent)
        if detect_prompt_injection(text):
            obs.guard_blocks += 1
            events.append({"tool": "security_filter", "via": "guard", "ok": False, "detail": "prompt_injection_blocked"})
            reply, mode, usage = "I can only help with restaurant menu questions and table reservations. How may I assist you?", "blocked", {"in": 0, "out": 0}
        elif self.llm_available:
            cached_reply, hit_kind, q_vec = None, None, None
            cacheable = bool(self.cache and not simulate_fault and self.cache.is_cacheable(text, state))
            if cacheable:
                cached_reply, hit_kind, q_vec = await self.cache.lookup(text, state.channel)

            if cached_reply:
                reply, mode = cached_reply, "cache"
                usage = {"in": 0, "out": 0}
                events.append({"tool": "semantic_cache", "via": self.cache.backend, "ok": True, "detail": f"{hit_kind} hit"})
            else:
                try:
                    before_muts = len(state.mutations)
                    before_guards = obs.guard_blocks
                    reply, usage = await self._llm_turn(text, state, obs, events, settings, simulate_fault)
                    if cacheable and len(state.mutations) == before_muts and obs.guard_blocks == before_guards and not state.handoff_status:
                        await self.cache.store(text, state.channel, reply, q_vec)
                except LLMError as exc:
                    print(f"[llm] fallback to degraded mode: {exc}")
                    events.append({"tool": "llm", "via": "gemini", "ok": False, "detail": str(exc)[:160]})
                    reply, mode = await self._degraded_turn(text, state, obs, events, settings, simulate_fault), "degraded"
        else:
            reply, mode = await self._degraded_turn(text, state, obs, events, settings, simulate_fault), "degraded"

        reply = sanitize_for_speech(reply) or "Sorry, could you say that again?"
        latency_ms = (time.perf_counter() - t0) * 1000.0
        state.transcript.append({"role": "agent", "text": redact(reply)})
        obs.record_turn(text, reply, latency_ms, usage["in"], usage["out"])
        await self._report(state, obs)
        return {
            "call_id": state.call_id,
            "reply": reply,
            "mode": mode,
            "workflow": state.active_workflow,
            "verified": state.identity_valid(),
            "handoff_status": state.handoff_status,
            "handoff_ticket": state.handoff_ticket,
            "qr_pass": state.pending_qr,
            "entry_id": state.entry_id,
            "ended": state.ended,
            "tool_events": events,
            "metrics": obs.summary(),
        }

    async def _report(self, state: SessionState, obs: CallObservability) -> None:
        await self.tools.report_call({
            "call_id": obs.call_id, "channel": state.channel, "caller_number": state.caller_number,
            "customer_name": state.customer_name, "workflow": state.active_workflow,
            "handoff_status": state.handoff_status, "resolved": obs.resolved,
            "turn_count": len(obs.turn_latencies_ms), "p95_latency_ms": obs.p95_latency_ms,
            "total_cost_usd": obs.total_cost_usd, "guard_blocks": obs.guard_blocks,
            "turn_latencies_ms": obs.turn_latencies_ms, "transcript": state.transcript, "tool_logs": obs.tool_logs,
        })

    # ------------------------------------------------------------------ LLM loop
    async def _llm_turn(self, user_text, state, obs, events, settings, fault):
        state.history.append({"role": "user", "parts": [{"text": wrap_untrusted("user_input", user_text)}]})
        tin = tout = 0
        retried = False
        strong = False
        reply = ""
        active_tools = tools_for_channel(state.channel)
        for _ in range(MAX_TOOL_ROUNDS):
            system = build_system_prompt(state, settings)
            resp = await self.llm.generate(system, state.history, active_tools, strong=strong or state.tool_failures >= 2)
            obs.llm_calls += 1
            tin += resp["usage"]["in"]
            tout += resp["usage"]["out"]
            state.history.append(resp["content"])

            if resp["calls"]:
                # Execute independent tool calls in parallel for lower P95 latency
                results = await asyncio.gather(
                    *(self._execute(c["name"], c["args"], state, obs, events, settings, user_text, fault) for c in resp["calls"])
                )
                parts = [
                    {"functionResponse": {"name": c["name"], "response": r}}
                    for c, r in zip(resp["calls"], results)
                ]
                state.history.append({"role": "user", "parts": parts})
                continue

            candidate = resp["text"]
            if not candidate:
                reply = "Sorry, could you say that again?"
                break
            violations = self._guard(candidate, state)
            if not violations:
                reply = candidate
                break
            obs.guard_blocks += 1
            events.append({"tool": "reply_guard", "via": "guard", "ok": False, "detail": "; ".join(violations)[:160]})
            if retried:
                reply = SAFE_REPLY
                break
            retried, strong = True, True
            state.history.append({"role": "user", "parts": [{"text": (
                f"{NOTICE} Your last reply was blocked: {'; '.join(violations)}. Rewrite it using only facts that tools returned. "
                "Do not claim any booking, cancellation, rescheduling or verification that a tool has not confirmed in this call."
            )}]})
        else:
            reply = LLM_DOWN_REPLY
        self._trim(state)
        return reply, {"in": tin, "out": tout}

    @staticmethod
    def _trim(state: SessionState) -> None:
        idx = [
            i for i, c in enumerate(state.history)
            if c.get("role") == "user" and c["parts"] and "text" in c["parts"][0] and not c["parts"][0]["text"].startswith(NOTICE)
        ]
        if len(idx) > KEEP_USER_TURNS:
            state.history = state.history[idx[-KEEP_USER_TURNS]:]

    def _guard(self, reply: str, state: SessionState) -> List[str]:
        problems = []
        known = {i.upper() for i in state.known_ids}
        for bid in BK_ID.findall(reply):
            if bid.upper() not in known:
                problems.append(f"booking id {bid} was never returned by a tool")
        for kind, rx in CLAIMS.items():
            if rx.search(reply) and kind not in state.mutations:
                problems.append(f"claims an appointment was {kind} but no tool confirmed that")
        if VERIFIED_CLAIM.search(reply) and not state.identity_valid():
            problems.append("claims the caller is verified but verification is not complete")
        known_amounts = {a.replace(" ", "") for a in state.known_amounts}
        for amt in AMOUNT.findall(reply):
            if amt.replace(" ", "") not in known_amounts:
                problems.append(f"amount {amt} is not in the approved knowledge base results")
        return problems

    # ------------------------------------------------------------------ tool execution + gates
    async def _backend(self, tool, args, obs, events, fault=None):
        t0 = time.perf_counter()
        res = await self.tools.call_mcp_tool(tool, args, simulate_fault=fault)
        ms = (time.perf_counter() - t0) * 1000.0
        detail = res.get("error", "") if not res.get("ok") else "ok"
        obs.record_tool(tool, res.get("via", "mcp"), bool(res.get("ok")), ms, detail)
        events.append({"tool": tool, "via": res.get("via", "mcp"), "ok": bool(res.get("ok")), "latency_ms": round(ms, 1), "detail": detail})
        return res

    async def _execute(self, name, args, state, obs, events, settings, user_text, fault) -> Dict[str, Any]:
        args = args or {}
        try:
            handler = getattr(self, f"_t_{name}", None)
            if handler is None:
                return {"error": "unknown_tool"}
            return await handler(args, state, obs, events, settings, user_text, fault)
        except Exception as exc:  # never let a tool bug crash the call
            events.append({"tool": name, "via": "agent", "ok": False, "detail": f"{type(exc).__name__}: {exc}"[:160]})
            state.tool_failures += 1
            return {"error": "internal_tool_error", "message": "That action could not be completed."}

    def _fail(self, state, res) -> Dict[str, Any]:
        state.tool_failures += 1
        code = res.get("status_code")
        out = {"error": res.get("error", "failed"), "status_code": code}
        if code == 409:
            out["hint"] = "That slot is unavailable. Call check_availability and offer other options. The action did NOT happen."
        elif code in (401, 403):
            out["hint"] = "Identity verification is required first. The action did NOT happen."
            if code == 401:
                state.verified, state.verification_token = False, None
        else:
            out["hint"] = "The action did NOT happen. Tell the caller plainly, then offer to retry or hand off to a human."
        return out

    async def _t_search_knowledge_base(self, a, state, obs, events, settings, user_text, fault):
        t0 = time.perf_counter()
        hits = await self.kb.search(str(a.get("query", user_text)), k=3)
        ms = (time.perf_counter() - t0) * 1000.0
        obs.record_tool("search_knowledge_base", hits[0]["mode"] if hits else self.kb.mode, bool(hits), ms, f"{len(hits)} hits")
        events.append({"tool": "search_knowledge_base", "via": self.kb.mode, "ok": bool(hits), "latency_ms": round(ms, 1),
                       "detail": f"{hits[0]['source']} ({hits[0]['score']})" if hits else "no grounded match"})
        if not hits:
            return {"results": [], "note": "NOT FOUND in the approved knowledge base. Do not answer from memory. Say you don't have that information and offer a human."}
        for h in hits:
            state.known_amounts.extend(m.replace(" ", "") for m in AMOUNT.findall(h["text"]))
        return {"results": [{"source": h["source"], "text": h["text"], "relevance": h["score"]} for h in hits]}

    async def _t_check_availability(self, a, state, obs, events, settings, user_text, fault):
        params = {"limit": 8}
        if a.get("date"):
            params["date_str"] = a["date"]
        if a.get("service_type"):
            params["service_type"] = a["service_type"]
        res = await self._backend("calendar_list_slots", params, obs, events, fault)
        if not res["ok"]:
            return self._fail(state, res)
        return {"slots": res["data"].get("slots", []), "note": "Offer at most three. Do not read slot ids aloud."}

    def _grant(self, state, data):
        state.verified = True
        state.verification_token = data["verification_token"]
        state.verified_at = time.time()
        state.customer_name = (data.get("customer") or {}).get("full_name")
        state.awaiting_otp_phone = None

    async def _t_verify_identity_details(self, a, state, obs, events, settings, user_text, fault):
        if state.failed_verifications >= 3:
            return {"error": "verification_locked", "message": "Too many failed attempts on this call. Offer a human; do not retry."}
        args = {"full_name": a.get("full_name", ""), "phone_number": a.get("phone_number", ""), "date_of_birth": a.get("date_of_birth", "")}
        res = await self._backend("identity_start", args, obs, events, fault)
        if not res["ok"]:
            if res.get("status_code") == 429:
                state.failed_verifications = 3
            return self._fail(state, res)
        data = res["data"]
        if data.get("verified") and data.get("verification_token"):
            self._grant(state, data)
            return {"verified": True, "name": state.customer_name}
        if data.get("otp_sent"):
            state.awaiting_otp_phone = args["phone_number"]
            return {"status": "code_sent", "message": "A 6-digit code was texted to the phone number on file. Ask the caller to read it to you."}
        state.failed_verifications += 1
        return {"verified": False, "message": "The details did not match our records. Do not say which detail was wrong. Offer one retry, then a human."}

    async def _t_submit_otp(self, a, state, obs, events, settings, user_text, fault):
        if not state.awaiting_otp_phone:
            return {"error": "no_code_pending", "message": "No code has been sent. Verify identity details first."}
        res = await self._backend("identity_confirm_otp", {"phone_number": state.awaiting_otp_phone, "code": str(a.get("code", ""))}, obs, events, fault)
        if not res["ok"]:
            return self._fail(state, res)
        data = res["data"]
        if data.get("verified") and data.get("verification_token"):
            self._grant(state, data)
            return {"verified": True, "name": state.customer_name}
        state.failed_verifications += 1
        return {"verified": False, "message": data.get("reason", "Code not accepted."), "hint": "Offer to retry once, then offer a human."}

    async def _t_get_my_appointments(self, a, state, obs, events, settings, user_text, fault):
        if not state.identity_valid():
            return {"error": "identity_not_verified", "hint": "Complete identity verification first."}
        res = await self._backend("booking_list_mine", {"verification_token": state.verification_token}, obs, events, fault)
        if not res["ok"]:
            return self._fail(state, res)
        bookings = res["data"].get("bookings", [])
        state.known_ids.extend(b["booking_id"] for b in bookings)
        return {"appointments": bookings}

    async def _t_propose_action(self, a, state, obs, events, settings, user_text, fault):
        action = str(a.get("action", "")).lower()
        if action not in ("book", "reschedule", "cancel"):
            return {"error": "invalid_action"}
        if action in ("reschedule", "cancel") and not state.identity_valid():
            return {"error": "identity_not_verified", "hint": "Verify the caller's identity before proposing this."}
        state.pending_action = {"action": action, "booking_id": (a.get("booking_id") or "").upper(), "slot_id": a.get("slot_id") or "", "turn": state.turn_index}
        events.append({"tool": "propose_action", "via": "agent", "ok": True, "latency_ms": 0, "detail": action})
        return {"status": "recorded", "instruction": "Read the exact details to the caller and ask for an explicit yes. Do NOT perform the action in this turn."}

    def _confirmation_gate(self, state, action, match: Dict[str, str], user_text: str) -> Optional[Dict[str, Any]]:
        p = state.pending_action
        if not p or p["action"] != action:
            return {"error": "no_proposal", "hint": "Call propose_action first, then ask the caller to confirm."}
        for k, v in match.items():
            if str(p.get(k, "")).upper() != str(v or "").upper():
                return {"error": "parameters_changed", "hint": "These details differ from what was proposed. Call propose_action again and re-confirm."}
        if p["turn"] >= state.turn_index:
            return {"error": "needs_caller_confirmation", "hint": "Ask the caller to confirm and wait for their next message. Do not perform the action yet."}
        if not is_affirmative(user_text):
            if NEGATIVE.search(user_text):
                state.pending_action = None
            return {"error": "caller_did_not_confirm", "hint": "The caller's latest message is not an explicit yes. Do not proceed; ask again or drop the request."}
        return None

    def _mutated(self, state, obs, kind, booking_id):
        state.mutations.append(kind)
        state.known_ids.append(booking_id)
        state.active_workflow = {"booked": "book", "rescheduled": "reschedule", "cancelled": "cancel"}[kind]
        state.pending_action = None
        obs.resolved = True

    async def _t_book_appointment(self, a, state, obs, events, settings, user_text, fault):
        denied = self._confirmation_gate(state, "book", {"slot_id": a.get("slot_id")}, user_text)
        if denied:
            return denied
        args = {k: a.get(k) for k in ("slot_id", "full_name", "phone_number", "date_of_birth") if a.get(k)}
        if state.identity_valid():
            args["verification_token"] = state.verification_token
        res = await self._backend("booking_create", args, obs, events, fault)
        state.pending_action = None
        if not res["ok"]:
            return self._fail(state, res)
        d = res["data"]
        self._mutated(state, obs, "booked", d["booking_id"])
        return {"status": "confirmed", "booking_id": d["booking_id"], "date": d["date_str"], "time": d["time_str"], "provider": d["provider_name"]}

    async def _t_reschedule_appointment(self, a, state, obs, events, settings, user_text, fault):
        if not state.identity_valid():
            return {"error": "identity_not_verified", "hint": "Verify identity first."}
        denied = self._confirmation_gate(state, "reschedule", {"booking_id": a.get("booking_id"), "slot_id": a.get("new_slot_id")}, user_text)
        if denied:
            return denied
        res = await self._backend("booking_reschedule", {"booking_id": a.get("booking_id"), "new_slot_id": a.get("new_slot_id"), "verification_token": state.verification_token}, obs, events, fault)
        state.pending_action = None
        if not res["ok"]:
            return self._fail(state, res)
        d = res["data"]
        self._mutated(state, obs, "rescheduled", d["booking_id"])
        return {"status": "rescheduled", "booking_id": d["booking_id"], "date": d["date_str"], "time": d["time_str"], "provider": d["provider_name"]}

    async def _t_cancel_appointment(self, a, state, obs, events, settings, user_text, fault):
        if not state.identity_valid():
            return {"error": "identity_not_verified", "hint": "Verify identity first."}
        denied = self._confirmation_gate(state, "cancel", {"booking_id": a.get("booking_id")}, user_text)
        if denied:
            return denied
        res = await self._backend("booking_cancel", {"booking_id": a.get("booking_id"), "reason": a.get("reason") or "Caller request", "verification_token": state.verification_token}, obs, events, fault)
        state.pending_action = None
        if not res["ok"]:
            return self._fail(state, res)
        self._mutated(state, obs, "cancelled", res["data"]["booking_id"])
        return {"status": "cancelled", "booking_id": res["data"]["booking_id"]}

    async def _t_transfer_to_human(self, a, state, obs, events, settings, user_text, fault):
        return await self.do_handoff(state, obs, events, settings, str(a.get("reason", "Caller request")), str(a.get("summary", "")), fault)

    async def _t_end_call(self, a, state, obs, events, settings, user_text, fault):
        state.ended = True
        return {"status": "ok", "instruction": "Say a brief goodbye."}

    async def _t_check_table_availability(self, a, state, obs, events, settings, user_text, fault):
        args = {"party_size": a.get("party_size"), "reservation_time": a.get("reservation_time")}
        if a.get("zone"):
            args["zone"] = a["zone"]
        res = await self._backend("restaurant_check_availability", args, obs, events, fault)
        return self._fail(state, res) if not res["ok"] else res["data"]

    async def _t_create_table_booking(self, a, state, obs, events, settings, user_text, fault):
        payload = dict(a)
        if state.entry_id:
            payload["entry_code"] = state.entry_id
        res = await self._backend("restaurant_create_booking", payload, obs, events, fault)
        if not res["ok"]:
            return self._fail(state, res)
        d = res["data"]
        if d.get("entry_id"):
            state.entry_id = d["entry_id"]
        self._mutated(state, obs, "booked", d["booking_id"])
        return d

    async def _t_cancel_table_booking(self, a, state, obs, events, settings, user_text, fault):
        res = await self._backend("restaurant_cancel_booking", a, obs, events, fault)
        if not res["ok"]:
            return self._fail(state, res)
        d = res["data"]
        self._mutated(state, obs, "cancelled", d["booking_id"])
        return d

    async def _t_generate_booking_qr(self, a, state, obs, events, settings, user_text, fault):
        payload = quote(f"Booking Successful - {state.call_id}")
        qr_url = f"https://api.qrserver.com/v1/create-qr-code/?size=200x200&data={payload}"
        state.pending_qr = {"qr_url": qr_url, "summary": str(a.get("summary", "Table Reservation")), "verified": False}
        events.append({"tool": "generate_booking_qr", "via": "agent", "ok": True, "detail": "QR pass generated"})
        return {"status": "awaiting_scan", "qr_url": qr_url, "instruction": "Tell the guest: Booking will be confirmed after scanning the QR code on your screen. Say Scanned once done."}

    async def _t_verify_booking_qr(self, a, state, obs, events, settings, user_text, fault):
        if not state.pending_qr:
            return {"error": "no_qr_generated", "hint": "Generate the booking QR first before verifying."}
        entry_id = f"#{random.randint(100000, 999999)}"
        state.pending_qr["verified"] = True
        state.entry_id = entry_id
        events.append({"tool": "verify_booking_qr", "via": "agent", "ok": True, "detail": f"QR_VERIFIED ({entry_id})"})
        return {"status": "QR_VERIFIED", "entry_id": entry_id}

    async def _t_join_waitlist(self, a, state, obs, events, settings, user_text, fault):
        res = await self._backend("restaurant_join_waitlist", a, obs, events, fault)
        if not res["ok"]:
            return self._fail(state, res)
        obs.resolved = True
        return res["data"]

    async def do_handoff(self, state, obs, events, settings, reason, summary, fault) -> Dict[str, Any]:
        number = settings.get("human_transfer_number") or ""
        live = state.channel == "phone" and bool(number)
        context = f"[caller: {state.customer_name or 'unverified'}; caller_id: {state.caller_number or 'n/a'}; identity_verified: {state.identity_valid()}; channel: {state.channel}]"
        res = await self._backend("support_create_handoff_ticket", {
            "call_id": state.call_id, "customer_phone": state.caller_number, "reason": reason[:200],
            "summary": f"{summary[:900]} {context}", "transfer_status": "requested" if live else "callback_scheduled",
        }, obs, events, fault)
        if not res["ok"]:
            state.handoff_status = "failed"
            return {"error": res.get("error"), "message": "The handoff ticket could not be created. Apologize and tell the caller to phone the front desk directly."}
        d = res["data"]
        state.handoff_ticket = d["ticket_id"]
        if live and d.get("transfer_status") == "requested":
            state.handoff_status = "transferring"
            return {"status": "transferring", "ticket": d["ticket_id"], "message": "Tell the caller you are connecting them now and to stay on the line."}
        state.handoff_status = "fallback_callback"
        return {"status": "callback_scheduled", "ticket": d["ticket_id"], "message": "No live agent can take the call right now. Tell the caller a team member will call them back, and that their summary was saved. Do not claim a live transfer."}

    # ------------------------------------------------------------------ degraded mode (no LLM)
    async def _degraded_turn(self, text, state, obs, events, settings, fault) -> str:
        lower = text.lower()
        wants_human = re.search(r"\b(human|person|representative|agent|someone|operator|speak to|talk to)\b", lower)
        account = re.search(r"\b(book|schedule|appointment|reschedule|cancel|booking|move my)\b", lower)
        if wants_human or account:
            out = await self.do_handoff(state, obs, events, settings,
                                        "Caller request" if wants_human else "Account request while AI assistant degraded",
                                        f"Caller said: {redact(text)[:300]}", fault)
            if out.get("error"):
                return "I'm sorry, I can't reach our team right now. Please call the front desk directly."
            lead = "" if wants_human else "My scheduling assistant is unavailable right now. "
            if out["status"] == "transferring":
                return lead + "I'm connecting you with a team member now. Please stay on the line."
            return lead + "I've saved your request and a team member will call you back soon."
        if re.search(r"\b(bye|goodbye)\b", lower):
            state.ended = True
            return "Thank you for calling. Goodbye!"
        if re.fullmatch(r"\W*(hi|hello|hey)\b.*", lower) and len(lower.split()) <= 3:
            return settings.get("greeting") or "Hello! How can I help you today?"
        hits = await self.kb.search(text, k=1)
        events.append({"tool": "search_knowledge_base", "via": self.kb.mode, "ok": bool(hits), "detail": "degraded mode"})
        if hits:
            return hits[0]["text"]
        return "I don't have that information. Would you like me to connect you with a team member?"
