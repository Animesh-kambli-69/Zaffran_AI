"""
Safety & Truthfulness Guardrails for VoiceAgent replies.
- Prevents the AI from claiming a booking/cancellation/verification that no backend tool confirmed.
- Blocks fabricated booking IDs or ungrounded currency amounts.
- Redacts PII (phone digits, dates) before persisting transcripts.
"""

import re
from typing import List

SAFE_REPLY = "I want to be sure I give you accurate information, so let me connect you with a team member who can confirm that."
LLM_DOWN_REPLY = "I'm having a technical problem right now. I can connect you with a team member. Would you like that?"

NEGATIVE_PATTERN = re.compile(r"\b(no|nope|nah|don'?t|do not|stop|wait|hold on|never ?mind|not)\b", re.I)
AFFIRMATIVE_PATTERN = re.compile(
    r"\b(yes|yeah|yep|yup|sure|correct|confirm|confirmed|go ahead|please do|do it|okay|ok|absolutely|that'?s right|sounds good|proceed)\b",
    re.I,
)
BOOKING_ID_PATTERN = re.compile(r"\b(?:BK|TBL)-\d+\b", re.I)
AMOUNT_PATTERN = re.compile(r"(?:₹|\$)\s?\d[\d,]*(?:\.\d+)?")
DIGITS_RUN = re.compile(r"\d[\d\s\-().]{4,}\d")
ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}/\d{1,2}/\d{2,4}\b")

MUTATION_CLAIMS = {
    "booked": re.compile(r"\b(?:has been|have been|is now|is|are|was|i'?ve|i have)\s+(?:just\s+|successfully\s+)*booked\b|\bi(?:'ve| have)\s+booked\b", re.I),
    "rescheduled": re.compile(r"\b(?:has been|have been|is now|was|i'?ve|i have)\s+(?:just\s+|successfully\s+)*rescheduled\b|\bi(?:'ve| have)\s+rescheduled\b", re.I),
    "cancelled": re.compile(r"\b(?:has been|have been|is now|was|i'?ve|i have)\s+(?:just\s+|successfully\s+)*cancel+ed\b|\bi(?:'ve| have)\s+cancel+ed\b", re.I),
}
VERIFIED_CLAIM = re.compile(
    r"\b(?:you(?:'re| are| have been)|you'?ve been|identity (?:is|has been)|thanks for verifying[, ]+you(?:'re| are))\s+(?:now\s+|successfully\s+)*verified\b",
    re.I,
)


def is_affirmative(text: str) -> bool:
    """Returns True only when the caller clearly agreed and did not include a negation."""
    return bool(AFFIRMATIVE_PATTERN.search(text)) and not NEGATIVE_PATTERN.search(text)


def redact(text: str) -> str:
    """Replaces phone numbers, OTP codes, and dates before saving transcripts."""
    return ISO_DATE.sub("[date]", DIGITS_RUN.sub("[digits]", text))


def sanitize_for_speech(text: str) -> str:
    """Strips markdown symbols and trims long replies so TTS sounds natural."""
    cleaned = re.sub(r"[*_`#>]+", "", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:700]


def check_reply_truthfulness(reply: str, state) -> List[str]:
    """Returns a list of truthfulness violations if the AI claimed something unconfirmed."""
    problems: List[str] = []

    known_ids = {item.upper() for item in state.known_ids}
    for booking_id in BOOKING_ID_PATTERN.findall(reply):
        if booking_id.upper() not in known_ids:
            problems.append(f"booking id {booking_id} was never returned by a tool")

    for mutation_kind, pattern in MUTATION_CLAIMS.items():
        if pattern.search(reply) and mutation_kind not in state.mutations:
            problems.append(f"claims an appointment was {mutation_kind} but no tool confirmed that")

    if VERIFIED_CLAIM.search(reply) and not state.identity_valid():
        problems.append("claims the caller is verified but verification is not complete")

    known_amounts = {amt.replace(" ", "") for amt in state.known_amounts}
    for amount in AMOUNT_PATTERN.findall(reply):
        if amount.replace(" ", "") not in known_amounts:
            problems.append(f"amount {amount} is not in the approved knowledge base results")

    return problems
