import base64
import hashlib
import hmac

from fastapi import FastAPI
from fastapi.testclient import TestClient

import telephony
from helpers import FakeBackend, ScriptedLLM, call, make_agent, run_async, say
from rag.retriever import GroundedKnowledgeBase
from session import SessionState
from session_store import MemoryStore
from tests.helpers import KB_DIR, FakeEmbedder  # noqa: F401  (package-style import also works)


def client_for(llm, backend=None, store=None):
    agent, backend = make_agent(llm, backend)
    store = store or MemoryStore()
    telephony.init(agent, store)
    app = FastAPI()
    app.include_router(telephony.router)
    return TestClient(app), backend, store


def test_normalize_spoken_digits():
    assert telephony.normalize_speech("Jane Doe five five five zero one nine nine") == "Jane Doe 5550199"


def test_incoming_call_greets_and_stores_session():
    c, backend, store = client_for(ScriptedLLM())
    r = c.post("/twilio/voice", data={"CallSid": "CA1", "From": "+14155550123"})
    assert "<Gather" in r.text and "dtmf" in r.text and "Hi from test clinic" in r.text
    assert run_async(store.load("CA1")) is not None


def test_turn_is_served_from_shared_store_not_process_memory():
    llm = ScriptedLLM(say("We open at eight thirty."))
    c, backend, store = client_for(llm)
    c.post("/twilio/voice", data={"CallSid": "CA2", "From": "+1"})
    # simulate a different replica: new agent + same store
    c2, _, _ = client_for(ScriptedLLM(say("We open at eight thirty.")), backend, store)
    r = c2.post("/twilio/gather", data={"CallSid": "CA2", "SpeechResult": "when do you open"})
    assert "eight thirty" in r.text and "<Gather" in r.text


def test_dtmf_digits_are_accepted():
    llm = ScriptedLLM(say("Thanks."))
    c, backend, store = client_for(llm)
    c.post("/twilio/voice", data={"CallSid": "CA3", "From": "+1"})
    r = c.post("/twilio/gather", data={"CallSid": "CA3", "Digits": "123456"})
    assert "Thanks" in r.text


def test_silence_retries_then_hangs_up():
    c, backend, store = client_for(ScriptedLLM())
    c.post("/twilio/voice", data={"CallSid": "CA4", "From": "+1"})
    r1 = c.post("/twilio/gather", data={"CallSid": "CA4", "SpeechResult": ""})
    assert "<Gather" in r1.text
    c.post("/twilio/gather", data={"CallSid": "CA4", "SpeechResult": ""})
    r3 = c.post("/twilio/gather", data={"CallSid": "CA4", "SpeechResult": ""})
    assert "<Hangup/>" in r3.text


def test_live_transfer_dials_and_result_updates_ticket():
    backend = FakeBackend({"human_transfer_number": "+15550001111", "greeting": "hi"})
    llm = ScriptedLLM(call("transfer_to_human", reason="asked", summary="wants a person"), say("Connecting you now."))
    c, backend, store = client_for(llm, backend)
    c.post("/twilio/voice", data={"CallSid": "CA5", "From": "+14155550123"})
    r = c.post("/twilio/gather", data={"CallSid": "CA5", "SpeechResult": "talk to a human"})
    assert "<Dial" in r.text and "+15550001111" in r.text
    ticket = next(iter(backend.tickets))
    assert backend.tickets[ticket] == "requested"
    c.post(f"/twilio/transfer-result?ticket={ticket}", data={"CallSid": "CA5", "DialCallStatus": "no-answer"})
    assert backend.tickets[ticket] == "failed_callback_scheduled"
    c.post(f"/twilio/transfer-result?ticket={ticket}", data={"CallSid": "CA5", "DialCallStatus": "completed"})
    assert backend.tickets[ticket] == "completed"


def test_goodbye_ends_the_call():
    llm = ScriptedLLM(call("end_call"), say("Goodbye!"))
    c, backend, store = client_for(llm)
    c.post("/twilio/voice", data={"CallSid": "CA6", "From": "+1"})
    r = c.post("/twilio/gather", data={"CallSid": "CA6", "SpeechResult": "bye"})
    assert "<Hangup/>" in r.text


def test_unknown_session_hangs_up():
    c, _, _ = client_for(ScriptedLLM())
    assert "<Hangup/>" in c.post("/twilio/gather", data={"CallSid": "NOPE", "SpeechResult": "hi"}).text


def test_webhook_signature_is_enforced_when_token_set(monkeypatch):
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "secret")
    c, _, _ = client_for(ScriptedLLM())
    form = {"CallSid": "CA7", "From": "+1"}
    assert c.post("/twilio/voice", data=form).status_code == 403
    url = "http://testserver/twilio/voice"
    sig = base64.b64encode(hmac.new(b"secret", (url + "".join(f"{k}{form[k]}" for k in sorted(form))).encode(), hashlib.sha1).digest()).decode()
    assert c.post("/twilio/voice", data=form, headers={"X-Twilio-Signature": sig}).status_code == 200


# ---------------- sessions & retrieval ----------------
def test_session_state_round_trips_through_the_store():
    store = MemoryStore()
    agent, _ = make_agent(ScriptedLLM())
    state, obs = agent.create_session(channel="phone", caller_number="+1")
    state.verified, state.verification_token = True, "tok"
    state.history = [{"role": "user", "parts": [{"text": "hi"}]}]
    obs.turn_latencies_ms = [100.0, 200.0]
    run_async(store.save(state, obs))
    s2, o2 = run_async(store.load(state.call_id))
    assert s2.to_dict() == state.to_dict() and o2.turn_latencies_ms == [100.0, 200.0]
    assert SessionState.from_dict({**state.to_dict(), "unknown_future_field": 1}).call_id == state.call_id


def test_semantic_retrieval_uses_embeddings_threshold_and_cache(tmp_path):
    kb = GroundedKnowledgeBase(KB_DIR, embedder=FakeEmbedder(), min_similarity=0.15, cache_path=tmp_path / "e.json")
    assert run_async(kb.build_index()) == "semantic"
    hits = run_async(kb.search("do you take Aetna insurance", k=2))
    assert hits and hits[0]["source"] == "faqs.md" and hits[0]["mode"] == "semantic"
    assert run_async(kb.search("spacecraft parts on mars", k=2)) == []
    assert (tmp_path / "e.json").exists()


def test_retrieval_falls_back_to_keyword_when_embeddings_fail(tmp_path):
    class Boom(FakeEmbedder):
        async def embed(self, *a, **k):
            raise RuntimeError("down")

    kb = GroundedKnowledgeBase(KB_DIR, embedder=Boom(), cache_path=tmp_path / "e.json")
    assert run_async(kb.build_index()) == "keyword"
    hits = run_async(kb.search("What are your operating hours?"))
    assert hits and hits[0]["mode"] == "keyword"
