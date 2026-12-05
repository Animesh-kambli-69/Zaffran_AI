import json

from helpers import TOKEN, ScriptedLLM, call, calls, make_agent, run_async, say


def turn(agent, state, obs, text, **kw):
    return run_async(agent.handle_turn(text, state, obs, **kw))


def verified_session(agent, llm):
    """Drive a real verification (details -> OTP) through the gates."""
    state, obs = agent.create_session()
    llm.push(call("verify_identity_details", full_name="Jane Doe", phone_number="4155550199", date_of_birth="1990-04-12"),
             say("I've sent a code. Please read it to me."))
    turn(agent, state, obs, "Jane Doe, four one five five five five zero one nine nine, born April 12 1990")
    llm.push(call("submit_otp", code="123456"), say("Thanks, you're verified."))
    turn(agent, state, obs, "123456")
    return state, obs


# ---------------- identity gate ----------------
def test_account_tools_blocked_until_verified():
    llm = ScriptedLLM(call("cancel_appointment", booking_id="BK-1001"), call("get_my_appointments"),
                      say("I need to verify who you are first. What is your full name?"))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    r = turn(agent, state, obs, "cancel my appointment BK-1001")
    assert backend.mutating_calls() == []
    assert not any(n == "booking_list_mine" for n, _ in backend.log)
    assert "verify" in r["reply"].lower()
    assert r["verified"] is False


def test_verification_issues_token_that_never_reaches_the_model():
    llm = ScriptedLLM()
    agent, backend = make_agent(llm)
    state, obs = verified_session(agent, llm)
    assert state.identity_valid() and state.customer_name == "Jane Doe"
    assert state.verification_token == TOKEN
    leaked = [r for r in llm.requests if TOKEN in json.dumps(r["contents"]) or TOKEN in r["system"]]
    assert leaked == [], "verification token leaked into the LLM context"


def test_wrong_otp_does_not_verify_and_locks_after_three_failures():
    llm = ScriptedLLM(call("verify_identity_details", full_name="Jane Doe", phone_number="4155550199", date_of_birth="1990-04-12"), say("Please read the code."))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    turn(agent, state, obs, "details")
    for _ in range(3):
        llm.push(call("submit_otp", code="000000"), say("That code didn't work."))
        turn(agent, state, obs, "000000")
    assert state.identity_valid() is False and state.failed_verifications == 3
    llm.push(call("verify_identity_details", full_name="Jane Doe", phone_number="4155550199", date_of_birth="1990-04-12"), say("Let me get a person."))
    before = len(backend.log)
    turn(agent, state, obs, "try again")
    assert len(backend.log) == before, "locked sessions must not hit the backend"


# ---------------- confirmation gate ----------------
def test_full_cancel_flow_requires_separate_confirmation_turn():
    llm = ScriptedLLM()
    agent, backend = make_agent(llm)
    state, obs = verified_session(agent, llm)
    llm.push(call("get_my_appointments"), call("propose_action", action="cancel", booking_id="BK-1001", summary="Cancel Thursday 9am"),
             say("You have BK-1001 Thursday at nine. Shall I cancel it?"))
    turn(agent, state, obs, "I want to cancel")
    assert backend.mutating_calls() == []
    llm.push(call("cancel_appointment", booking_id="BK-1001"), say("Done. BK-1001 has been cancelled."))
    r = turn(agent, state, obs, "yes please go ahead")
    assert backend.mutating_calls() == ["booking_cancel"]
    assert obs.resolved and "cancelled" in state.mutations
    assert r["reply"].startswith("Done")


def test_cannot_propose_and_execute_in_the_same_turn():
    llm = ScriptedLLM()
    agent, backend = make_agent(llm)
    state, obs = verified_session(agent, llm)
    llm.push(call("get_my_appointments"),
             calls(("propose_action", {"action": "cancel", "booking_id": "BK-1001", "summary": "x"}), ("cancel_appointment", {"booking_id": "BK-1001"})),
             say("Shall I cancel BK-1001?"))
    turn(agent, state, obs, "cancel it")
    assert backend.mutating_calls() == []


def test_hesitant_or_negative_reply_blocks_the_action():
    llm = ScriptedLLM()
    agent, backend = make_agent(llm)
    state, obs = verified_session(agent, llm)
    llm.push(call("get_my_appointments"), call("propose_action", action="cancel", booking_id="BK-1001", summary="x"), say("Shall I cancel BK-1001?"))
    turn(agent, state, obs, "cancel")
    llm.push(call("cancel_appointment", booking_id="BK-1001"), say("Okay, I won't cancel it."))
    turn(agent, state, obs, "hmm, no wait, not sure")
    assert backend.mutating_calls() == []


def test_changed_parameters_after_proposal_are_rejected():
    llm = ScriptedLLM()
    agent, backend = make_agent(llm)
    state, obs = verified_session(agent, llm)
    llm.push(call("get_my_appointments"), call("propose_action", action="reschedule", booking_id="BK-1001", slot_id="S-A", summary="x"), say("Move to Friday ten thirty?"))
    turn(agent, state, obs, "reschedule")
    llm.push(call("reschedule_appointment", booking_id="BK-1001", new_slot_id="S-B"), say("Sorry, let me re-confirm."))
    turn(agent, state, obs, "yes")
    assert backend.mutating_calls() == []


def test_new_patient_booking_flow():
    llm = ScriptedLLM(call("check_availability", service_type="consultation"),
                      call("propose_action", action="book", slot_id="S-A", summary="Consultation Friday 10:30"),
                      say("I have Friday at ten thirty with Dr. Rivera. Shall I book it?"))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    turn(agent, state, obs, "I'd like a consultation Friday")
    llm.push(call("book_appointment", slot_id="S-A", full_name="Sam New", phone_number="4155550000", date_of_birth="1995-01-01"),
             say("You're booked. Your booking id is BK-2042."))
    r = turn(agent, state, obs, "yes")
    assert backend.mutating_calls() == ["booking_create"]
    assert "BK-2042" in r["reply"] and obs.resolved


# ---------------- recovery & honesty ----------------
def test_backend_failure_is_never_reported_as_success():
    llm = ScriptedLLM(call("check_availability"), call("propose_action", action="book", slot_id="S-A", summary="x"), say("Shall I book Friday ten thirty?"))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    turn(agent, state, obs, "book me in")
    backend.fail_next["booking_create"] = {"status_code": 504, "error": "The scheduling system timed out."}
    llm.push(call("book_appointment", slot_id="S-A", full_name="Sam New", phone_number="4155550000"),
             say("Sorry, that did not go through because the system timed out. Want me to try again?"))
    r = turn(agent, state, obs, "yes")
    assert obs.resolved is False and state.mutations == []
    assert "did not go through" in r["reply"]
    fn_resp = [p for c in state.history for p in c["parts"] if "functionResponse" in p][-1]["functionResponse"]["response"]
    assert fn_resp["error"] and "did NOT happen" in fn_resp["hint"]


def test_slot_conflict_hint_is_returned_to_model():
    llm = ScriptedLLM(call("propose_action", action="book", slot_id="S-A", summary="x"), say("Shall I book it?"))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    turn(agent, state, obs, "book S-A")
    backend.fail_next["booking_create"] = {"status_code": 409, "error": "That slot is already booked."}
    llm.push(call("book_appointment", slot_id="S-A", full_name="Sam New", phone_number="4155550000"), say("That time was just taken. I have another option."))
    turn(agent, state, obs, "yes")
    resp = [p for c in state.history for p in c["parts"] if "functionResponse" in p][-1]["functionResponse"]["response"]
    assert resp["status_code"] == 409 and "check_availability" in resp["hint"]


# ---------------- reply guard ----------------
def test_guard_blocks_false_booking_confirmation_and_regenerates():
    llm = ScriptedLLM(say("Great news, your appointment BK-9999 has been booked!"), say("Let me check what times are open first."))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    r = turn(agent, state, obs, "book me something")
    assert "BK-9999" not in r["reply"] and obs.guard_blocks == 1
    assert llm.requests[1]["strong"] is True  # retried on the stronger model


def test_guard_falls_back_to_safe_reply_if_model_insists():
    llm = ScriptedLLM(say("Your appointment has been booked."), say("It is booked, I promise."))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    r = turn(agent, state, obs, "hi")
    assert "team member" in r["reply"] and obs.guard_blocks == 2


def test_guard_blocks_unverified_claims_and_ungrounded_prices():
    llm = ScriptedLLM(say("Thanks, you're verified now."), say("What is your date of birth?"))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    r = turn(agent, state, obs, "I'm Jane")
    assert "verified" not in r["reply"].lower()
    llm.push(say("A consultation costs $500."), say("I'm not sure about pricing; let me check."))
    r2 = turn(agent, state, obs, "how much is a consultation?")
    assert "$500" not in r2["reply"]


def test_grounded_price_from_knowledge_base_is_allowed():
    llm = ScriptedLLM(call("search_knowledge_base", query="services offered consultation price"), say("A general consultation is $75."))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    r = turn(agent, state, obs, "how much is a consultation?")
    assert "$75" in r["reply"] and obs.guard_blocks == 0


def test_unanswerable_question_gets_no_kb_results():
    llm = ScriptedLLM(call("search_knowledge_base", query="spacecraft parts on mars"), say("I don't have that information. Would you like a team member?"))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    turn(agent, state, obs, "do you sell spacecraft parts on mars")
    resp = [p for c in state.history for p in c["parts"] if "functionResponse" in p][-1]["functionResponse"]["response"]
    assert resp["results"] == [] and "NOT FOUND" in resp["note"]


# ---------------- handoff ----------------
def test_phone_handoff_with_number_starts_live_transfer():
    backend = __import__("helpers").FakeBackend({"human_transfer_number": "+15550001111", "greeting": "hi"})
    llm = ScriptedLLM(call("transfer_to_human", reason="asked", summary="wants a person"), say("Connecting you now, please stay on the line."))
    agent, _ = make_agent(llm, backend)
    state, obs = agent.create_session(channel="phone", caller_number="+14155550123")
    r = turn(agent, state, obs, "let me talk to a human")
    assert r["handoff_status"] == "transferring"
    assert backend.tickets[r["handoff_ticket"]] == "requested"


def test_handoff_without_number_is_honest_callback():
    llm = ScriptedLLM(call("transfer_to_human", reason="asked", summary="x"), say("Nobody is free, so a team member will call you back."))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session(channel="phone", caller_number="+1")
    r = turn(agent, state, obs, "human please")
    assert r["handoff_status"] == "fallback_callback"
    assert backend.tickets[r["handoff_ticket"]] == "callback_scheduled"


# ---------------- degraded mode ----------------
def test_degraded_mode_answers_faq_and_hands_off_account_requests():
    agent, backend = make_agent(llm=None)
    state, obs = agent.create_session()
    r = turn(agent, state, obs, "What are your hours?")
    assert r["mode"] == "degraded" and "8:30" in r["reply"]
    r2 = turn(agent, state, obs, "I want to cancel my appointment")
    assert backend.mutating_calls() == [] and r2["handoff_status"] == "fallback_callback"
    r3 = turn(agent, state, obs, "do you sell spacecraft parts on mars")
    assert "don't have that information" in r3["reply"]


def test_llm_outage_falls_back_instead_of_crashing():
    from llm.gemini import LLMError

    class Broken(ScriptedLLM):
        async def generate(self, *a, **k):
            raise LLMError("boom")

    agent, backend = make_agent(Broken())
    state, obs = agent.create_session()
    r = turn(agent, state, obs, "what are your hours")
    assert r["mode"] == "degraded" and "8:30" in r["reply"]


# ---------------- logging hygiene & metrics ----------------
def test_transcript_logs_redact_codes_phones_and_dates():
    llm = ScriptedLLM(say("Okay."))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    turn(agent, state, obs, "my code is 123456 and my number is 415 555 0199 born 1990-04-12")
    logged = json.dumps(backend.reports[-1]["transcript"])
    assert "123456" not in logged and "0199" not in logged and "1990-04-12" not in logged


def test_real_token_usage_drives_cost_and_latency_is_recorded():
    llm = ScriptedLLM(say("Hello there."))
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    turn(agent, state, obs, "hello")
    assert obs.llm_input_tokens == 100 and obs.llm_output_tokens == 20
    assert obs.total_cost_usd > 0 and len(obs.turn_latencies_ms) == 1
    assert backend.reports[-1]["turn_latencies_ms"] == obs.turn_latencies_ms


def test_history_is_trimmed_without_orphaning_tool_responses():
    from llm_orchestrator import KEEP_USER_TURNS
    llm = ScriptedLLM()
    agent, backend = make_agent(llm)
    state, obs = agent.create_session()
    for i in range(KEEP_USER_TURNS + 6):
        llm.push(call("check_availability"), say("ok"))
        turn(agent, state, obs, f"turn {i}")
    users = [c for c in state.history if c["role"] == "user" and "text" in c["parts"][0]]
    assert len(users) == KEEP_USER_TURNS
    assert state.history[0]["role"] == "user" and "text" in state.history[0]["parts"][0]
