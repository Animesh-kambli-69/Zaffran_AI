"""Persistent store for Assistant Profile, Custom Webhook Tools, and Event Webhooks.
Inspired by Rapida's assistant-api & endpoint-api.
"""
import json
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List

import httpx

CONFIG_FILE = Path(__file__).parent / ".cache" / "assistant_config.json"

DEFAULT_CONFIG: Dict[str, Any] = {
    "profile": {
        "name": "BrightCare Voice Assistant",
        "persona_instructions": "Be warm, concise, and helpful. Always confirm dates and times clearly.",
        "temperature": 0.2,
        "tts_voice": "en-US-AriaNeural",
        "tags": ["clinic", "appointments", "voice"],
    },
    "custom_tools": [],
    "webhooks": [],
    "webhook_logs": [],
}


class AssistantConfigStore:
    def __init__(self, path: Path = CONFIG_FILE):
        self.path = Path(path)
        self.data: Dict[str, Any] = self._load()

    def _load(self) -> Dict[str, Any]:
        if not self.path.exists():
            return json.loads(json.dumps(DEFAULT_CONFIG))
        try:
            loaded = json.loads(self.path.read_text(encoding="utf-8"))
            return {
                "profile": {**DEFAULT_CONFIG["profile"], **(loaded.get("profile") or {})},
                "custom_tools": loaded.get("custom_tools") or [],
                "webhooks": loaded.get("webhooks") or [],
                "webhook_logs": (loaded.get("webhook_logs") or [])[-100:],
            }
        except Exception:
            return json.loads(json.dumps(DEFAULT_CONFIG))

    def _save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.data["webhook_logs"] = self.data["webhook_logs"][-100:]
        self.path.write_text(json.dumps(self.data, indent=2), encoding="utf-8")

    # --- Assistant Profile ---
    def get_profile(self) -> Dict[str, Any]:
        return self.data["profile"]

    def update_profile(self, patch: Dict[str, Any]) -> Dict[str, Any]:
        prof = self.data["profile"]
        for k in ("name", "persona_instructions", "temperature", "tts_voice", "tags"):
            if k in patch and patch[k] is not None:
                prof[k] = patch[k]
        prof["temperature"] = max(0.0, min(1.0, float(prof["temperature"])))
        self._save()
        return prof

    # --- Custom HTTP Tools ---
    def list_tools(self) -> List[Dict[str, Any]]:
        return self.data["custom_tools"]

    def add_tool(self, name: str, description: str, url: str, method: str = "POST") -> Dict[str, Any]:
        clean_name = "".join(c if c.isalnum() or c == "_" else "_" for c in name.strip().lower())
        item = {
            "id": f"tool_{uuid.uuid4().hex[:8]}",
            "name": clean_name or f"custom_tool_{len(self.data['custom_tools']) + 1}",
            "description": description.strip(),
            "url": url.strip(),
            "method": method.upper() if method.upper() in ("GET", "POST") else "POST",
            "enabled": True,
        }
        self.data["custom_tools"].append(item)
        self._save()
        return item

    def delete_tool(self, tool_id: str) -> bool:
        before = len(self.data["custom_tools"])
        self.data["custom_tools"] = [t for t in self.data["custom_tools"] if t["id"] != tool_id]
        if len(self.data["custom_tools"]) != before:
            self._save()
            return True
        return False

    # --- Event Webhooks ---
    def list_webhooks(self) -> List[Dict[str, Any]]:
        return self.data["webhooks"]

    def add_webhook(self, name: str, url: str, events: List[str]) -> Dict[str, Any]:
        item = {
            "id": f"wh_{uuid.uuid4().hex[:8]}",
            "name": name.strip(),
            "url": url.strip(),
            "events": events or ["call.completed"],
            "enabled": True,
        }
        self.data["webhooks"].append(item)
        self._save()
        return item

    def delete_webhook(self, wh_id: str) -> bool:
        before = len(self.data["webhooks"])
        self.data["webhooks"] = [w for w in self.data["webhooks"] if w["id"] != wh_id]
        if len(self.data["webhooks"]) != before:
            self._save()
            return True
        return False

    def list_webhook_logs(self) -> List[Dict[str, Any]]:
        return list(reversed(self.data["webhook_logs"][-50:]))

    async def fire_webhook(self, wh: Dict[str, Any], event_name: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        t0 = time.perf_counter()
        status_code = 0
        ok = False
        detail = ""
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                r = await client.post(wh["url"], json={"event": event_name, "data": payload})
                status_code = r.status_code
                ok = 200 <= r.status_code < 300
                detail = r.text[:160]
        except Exception as exc:
            detail = f"{type(exc).__name__}: {exc}"[:160]
        entry = {
            "id": f"log_{uuid.uuid4().hex[:8]}",
            "webhook_id": wh["id"],
            "webhook_name": wh["name"],
            "event": event_name,
            "ok": ok,
            "status_code": status_code,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 1),
            "detail": detail,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        self.data["webhook_logs"].append(entry)
        self._save()
        return entry

    async def dispatch_event(self, event_name: str, payload: Dict[str, Any]) -> None:
        for wh in self.data["webhooks"]:
            if wh.get("enabled") and (event_name in wh.get("events", []) or "*" in wh.get("events", [])):
                await self.fire_webhook(wh, event_name, payload)
