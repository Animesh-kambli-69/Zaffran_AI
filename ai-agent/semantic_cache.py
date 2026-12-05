"""Two-tier Exact + Semantic Prompt Cache for FAQ turns (Redis in prod, Memory in dev).

Strictly bypasses transactional, booking, cancellation, identity, and short multi-turn replies
so live PostgreSQL state is NEVER served from cache.
"""
import hashlib
import json
import math
import os
import re
import time
from typing import Any, Dict, List, Optional, Tuple

TRANSACTIONAL_RE = re.compile(
    r"\b(book|reserve|reservation|cancel|reschedule|table|slot|available|availability|yes|yeah|yep|no|nope|confirm|proceed|otp|code|verify|dob|birth|human|transfer|agent|tbl-\d+|bk-\d+|बुक|टेबल|कैंसल|रद्द|बदला)\b",
    re.I,
)
CRITICAL_DIETARY = ("jain", "halal", "vegan", "vegetarian", "gluten", "nut", "allergy", "spicy")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")


def _cosine(a: List[float], b: List[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def _dietary_sig(text: str) -> str:
    low = text.lower()
    return ",".join(k for k in CRITICAL_DIETARY if k in low)


class SemanticPromptCache:
    def __init__(self, embedder=None, threshold: Optional[float] = None, ttl_seconds: int = 86400):
        self.embedder = embedder
        self.threshold = threshold if threshold is not None else float(os.getenv("SEMANTIC_CACHE_THRESHOLD", "0.92"))
        self.ttl = ttl_seconds
        self.version = "v1"
        self.hits = 0
        self.misses = 0

        url = os.getenv("REDIS_URL", "").strip()
        if url:
            import redis.asyncio as redis

            self._redis = redis.from_url(url, decode_responses=True)
            self.backend = "redis"
        else:
            self._redis = None
            self.backend = "memory"
            self._exact_mem: Dict[str, Tuple[float, str]] = {}
            self._vec_mem: Dict[str, List[Dict[str, Any]]] = {}

    def bump_version(self) -> None:
        """Called whenever RAG documents are uploaded or deleted to invalidate stale FAQ answers."""
        self.version = f"v{int(time.time())}"
        if self._redis is None:
            self._exact_mem.clear()
            self._vec_mem.clear()

    def is_cacheable(self, query: str, state: Any) -> bool:
        if state.active_workflow or state.pending_action or state.awaiting_otp_phone:
            return False
        if len(query.split()) < 3:
            return False
        if TRANSACTIONAL_RE.search(query):
            return False
        return True

    def _bucket(self, channel: str, query: str) -> str:
        script = "dev" if DEVANAGARI_RE.search(query) else "lat"
        diet = _dietary_sig(query)
        return f"semcache:{self.version}:{channel}:{script}:{diet}"

    def _exact_key(self, bucket: str, query: str) -> str:
        return f"{bucket}:exact:{hashlib.sha256(_norm(query).encode()).hexdigest()}"

    async def lookup(self, query: str, channel: str) -> Tuple[Optional[str], Optional[str], Optional[List[float]]]:
        """Returns (reply, hit_kind, query_vector). hit_kind is 'exact', 'semantic(0.95)', or None."""
        bucket = self._bucket(channel, query)
        ekey = self._exact_key(bucket, query)

        # 1. Exact normalized lookup (< 2ms)
        if self._redis:
            try:
                val = await self._redis.get(ekey)
                if val:
                    self.hits += 1
                    return val, "exact", None
            except Exception:
                pass
        else:
            row = self._exact_mem.get(ekey)
            if row and (time.time() - row[0]) < self.ttl:
                self.hits += 1
                return row[1], "exact", None

        # 2. Semantic vector lookup (if embedder available)
        q_vec: Optional[List[float]] = None
        if self.embedder and getattr(self.embedder, "available", False):
            try:
                q_vec = (await self.embedder.embed([query], "RETRIEVAL_QUERY"))[0]
            except Exception:
                q_vec = None

        if q_vec:
            entries: List[Dict[str, Any]] = []
            if self._redis:
                try:
                    raw_map = await self._redis.hgetall(bucket)
                    entries = [json.loads(v) for v in raw_map.values()]
                except Exception:
                    entries = []
            else:
                entries = [e for e in self._vec_mem.get(bucket, []) if (time.time() - e["ts"]) < self.ttl]

            best_reply, best_sim = None, 0.0
            for item in entries:
                sim = _cosine(q_vec, item["vec"])
                if sim > best_sim:
                    best_sim, best_reply = sim, item["reply"]
            if best_reply and best_sim >= self.threshold:
                self.hits += 1
                return best_reply, f"semantic({best_sim:.3f})", q_vec

        self.misses += 1
        return None, None, q_vec

    async def store(self, query: str, channel: str, reply: str, q_vec: Optional[List[float]] = None) -> None:
        bucket = self._bucket(channel, query)
        ekey = self._exact_key(bucket, query)

        if self._redis:
            try:
                await self._redis.set(ekey, reply, ex=self.ttl)
                if q_vec:
                    await self._redis.hset(bucket, ekey, json.dumps({"vec": q_vec, "reply": reply, "ts": time.time()}))
                    await self._redis.expire(bucket, self.ttl)
            except Exception:
                pass
        else:
            self._exact_mem[ekey] = (time.time(), reply)
            if q_vec:
                arr = self._vec_mem.setdefault(bucket, [])
                arr.append({"vec": q_vec, "reply": reply, "ts": time.time()})
                if len(arr) > 200:
                    del arr[:-200]

    def stats(self) -> Dict[str, Any]:
        total = self.hits + self.misses
        return {
            "backend": self.backend,
            "version": self.version,
            "hits": self.hits,
            "misses": self.misses,
            "hit_rate": round(self.hits / total, 3) if total else 0.0,
        }
