import math
import os
import time
from dataclasses import asdict, dataclass, field, fields
from typing import Any, Dict, List, Optional

# Unit prices are ESTIMATES. Override with env vars to match your real provider invoices.
STT_COST_PER_MIN = float(os.getenv("COST_STT_PER_MIN", "0.0043"))
LLM_INPUT_COST_PER_1K = float(os.getenv("COST_LLM_INPUT_PER_1K", "0.0003"))
LLM_OUTPUT_COST_PER_1K = float(os.getenv("COST_LLM_OUTPUT_PER_1K", "0.0025"))
TTS_COST_PER_1K_CHARS = float(os.getenv("COST_TTS_PER_1K_CHARS", "0.015"))


@dataclass
class CallObservability:
    call_id: str
    started_at: float = field(default_factory=time.time)
    turn_latencies_ms: List[float] = field(default_factory=list)
    stt_seconds: float = 0.0
    llm_input_tokens: int = 0
    llm_output_tokens: int = 0
    llm_calls: int = 0
    tts_chars: int = 0
    guard_blocks: int = 0
    resolved: bool = False
    tool_logs: List[Dict[str, Any]] = field(default_factory=list)

    def record_turn(self, user_text: str, agent_text: str, latency_ms: float, llm_in: Optional[int] = None, llm_out: Optional[int] = None):
        self.turn_latencies_ms.append(round(latency_ms, 2))
        user_words = max(1, len(user_text.split()))
        self.stt_seconds += user_words / 2.5  # speech duration estimate
        if llm_in is None or llm_out is None:  # no real usage available -> estimate
            llm_in = int(user_words * 1.3) + 180
            llm_out = int(max(1, len(agent_text.split())) * 1.3)
        self.llm_input_tokens += llm_in
        self.llm_output_tokens += llm_out
        self.tts_chars += len(agent_text)

    def record_tool(self, tool_name: str, via: str, ok: bool, latency_ms: float, detail: str = ""):
        self.tool_logs.append({"tool": tool_name, "via": via, "ok": ok, "latency_ms": round(latency_ms, 2), "detail": detail})

    @property
    def p95_latency_ms(self) -> float:
        if not self.turn_latencies_ms:
            return 0.0
        ordered = sorted(self.turn_latencies_ms)
        return ordered[max(0, math.ceil(0.95 * len(ordered)) - 1)]

    @property
    def total_cost_usd(self) -> float:
        stt = (self.stt_seconds / 60.0) * STT_COST_PER_MIN
        llm = (self.llm_input_tokens / 1000.0) * LLM_INPUT_COST_PER_1K + (self.llm_output_tokens / 1000.0) * LLM_OUTPUT_COST_PER_1K
        tts = (self.tts_chars / 1000.0) * TTS_COST_PER_1K_CHARS
        return round(stt + llm + tts, 6)

    def summary(self) -> Dict[str, Any]:
        return {
            "call_id": self.call_id,
            "resolved": self.resolved,
            "turn_count": len(self.turn_latencies_ms),
            "last_latency_ms": self.turn_latencies_ms[-1] if self.turn_latencies_ms else 0.0,
            "p95_latency_ms": self.p95_latency_ms,
            "stt_seconds": round(self.stt_seconds, 2),
            "llm_input_tokens": self.llm_input_tokens,
            "llm_output_tokens": self.llm_output_tokens,
            "llm_calls": self.llm_calls,
            "tts_chars": self.tts_chars,
            "guard_blocks": self.guard_blocks,
            "total_cost_usd": self.total_cost_usd,
            "tool_logs": self.tool_logs[-10:],
        }

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "CallObservability":
        names = {f.name for f in fields(cls)}
        return cls(**{k: v for k, v in data.items() if k in names})
