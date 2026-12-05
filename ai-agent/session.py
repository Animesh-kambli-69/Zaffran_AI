import time
import uuid
from dataclasses import asdict, dataclass, field, fields
from typing import Any, Dict, List, Optional

VERIFY_TTL_SECONDS = 15 * 60


@dataclass
class SessionState:
    call_id: str = field(default_factory=lambda: f"CALL-{uuid.uuid4().hex[:8].upper()}")
    channel: str = "web"  # web | phone
    caller_number: Optional[str] = None
    turn_index: int = 0
    silence_count: int = 0
    # identity (token is NEVER shown to the LLM; it lives only here)
    verified: bool = False
    verification_token: Optional[str] = None
    verified_at: float = 0.0
    customer_name: Optional[str] = None
    awaiting_otp_phone: Optional[str] = None
    failed_verifications: int = 0
    # safety gating
    pending_action: Optional[Dict[str, Any]] = None
    known_ids: List[str] = field(default_factory=list)
    mutations: List[str] = field(default_factory=list)  # booked | rescheduled | cancelled (backend-confirmed only)
    known_amounts: List[str] = field(default_factory=list)  # $ amounts seen in approved knowledge results
    tool_failures: int = 0
    # outcomes
    active_workflow: Optional[str] = None
    handoff_status: Optional[str] = None  # transferring | fallback_callback | failed
    handoff_ticket: Optional[str] = None
    pending_qr: Optional[Dict[str, Any]] = None
    entry_id: Optional[str] = None
    ended: bool = False
    # conversation
    history: List[Dict[str, Any]] = field(default_factory=list)  # raw LLM contents
    transcript: List[Dict[str, str]] = field(default_factory=list)

    def identity_valid(self) -> bool:
        return bool(
            self.verified and self.verification_token and (time.time() - self.verified_at) < VERIFY_TTL_SECONDS
        )

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "SessionState":
        names = {f.name for f in fields(cls)}
        return cls(**{k: v for k, v in data.items() if k in names})
