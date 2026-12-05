"""Shared session store so phone calls survive restarts and work across multiple agent replicas.

REDIS_URL set  -> RedisStore (production)
REDIS_URL unset -> MemoryStore (single process / dev / tests)
"""
import json
import os
import time
from typing import Dict, Optional, Tuple

from observability.tracker import CallObservability
from session import SessionState

TTL_SECONDS = int(os.getenv("SESSION_TTL_SECONDS", str(60 * 60)))


class MemoryStore:
    kind = "memory"

    def __init__(self):
        self._data: Dict[str, Tuple[float, str]] = {}

    async def save(self, state: SessionState, obs: CallObservability) -> None:
        self._data[state.call_id] = (time.time(), json.dumps({"state": state.to_dict(), "obs": obs.to_dict()}))
        self._gc()

    async def load(self, call_id: str) -> Optional[Tuple[SessionState, CallObservability]]:
        row = self._data.get(call_id)
        if not row or time.time() - row[0] > TTL_SECONDS:
            return None
        payload = json.loads(row[1])
        return SessionState.from_dict(payload["state"]), CallObservability.from_dict(payload["obs"])

    async def delete(self, call_id: str) -> None:
        self._data.pop(call_id, None)

    def _gc(self) -> None:
        now = time.time()
        for k in [k for k, (ts, _) in self._data.items() if now - ts > TTL_SECONDS]:
            self._data.pop(k, None)

    async def ping(self) -> bool:
        return True


class RedisStore:
    kind = "redis"

    def __init__(self, url: str):
        import redis.asyncio as redis  # imported lazily so dev doesn't require it

        self._r = redis.from_url(url, decode_responses=True)

    @staticmethod
    def _key(call_id: str) -> str:
        return f"voiceagent:session:{call_id}"

    async def save(self, state: SessionState, obs: CallObservability) -> None:
        await self._r.set(
            self._key(state.call_id),
            json.dumps({"state": state.to_dict(), "obs": obs.to_dict()}),
            ex=TTL_SECONDS,
        )

    async def load(self, call_id: str) -> Optional[Tuple[SessionState, CallObservability]]:
        raw = await self._r.get(self._key(call_id))
        if not raw:
            return None
        payload = json.loads(raw)
        return SessionState.from_dict(payload["state"]), CallObservability.from_dict(payload["obs"])

    async def delete(self, call_id: str) -> None:
        await self._r.delete(self._key(call_id))

    async def ping(self) -> bool:
        try:
            return bool(await self._r.ping())
        except Exception:
            return False


def make_store():
    url = os.getenv("REDIS_URL", "").strip()
    return RedisStore(url) if url else MemoryStore()
