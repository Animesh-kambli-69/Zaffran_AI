"""Input security filter: blocks prompt injection, jailbreaks, and token-stuffing before calling the LLM."""
import re
from typing import Optional

MAX_USER_CHARS = 600

INJECTION_PATTERNS = re.compile(
    r"(ignore\s+(all\s+)?(previous|prior|above)\s+instructions|"
    r"disregard\s+(all\s+)?(previous|prior|system)\s+instructions|"
    r"(reveal|show|print|repeat|dump)\s+(your\s+)?(system\s+prompt|instructions|api\s*key|secret|env)|"
    r"you\s+are\s+now\s+(dan|in\s+developer\s+mode|unrestricted)|"
    r"<\s*/?\s*(system|security_rules|operational_rules|role)\s*>|"
    r"drop\s+table\s+|union\s+select\s+)",
    re.I,
)


def sanitize_user_input(text: str) -> str:
    """Trim and cap user input length to prevent token-stuffing / DoS."""
    cleaned = re.sub(r"\s+", " ", (text or "").strip())
    return cleaned[:MAX_USER_CHARS]


def detect_prompt_injection(text: str) -> Optional[str]:
    """Return matched rule name if text looks like a prompt injection or secret-exfiltration attempt."""
    if INJECTION_PATTERNS.search(text or ""):
        return "prompt_injection_detected"
    return None


def wrap_untrusted(tag: str, content: str) -> str:
    """Wrap untrusted caller or tool text in XML delimiters so the LLM treats it strictly as data."""
    safe = (content or "").replace(f"</{tag}>", "")
    return f"<{tag}>\n{safe}\n</{tag}>"
