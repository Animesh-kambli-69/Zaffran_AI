"""Thin async client for the Gemini REST API (generateContent with function calling + embeddings).

Uses plain HTTP so there is no SDK dependency. Model names are configurable via env:
  GEMINI_API_KEY, GEMINI_MODEL_FAST, GEMINI_MODEL_STRONG, GEMINI_EMBED_MODEL
"""
import asyncio
import os
from typing import Any, Dict, List, Optional

import httpx

BASE = "https://generativelanguage.googleapis.com/v1beta"


class LLMError(Exception):
    pass


class GeminiClient:
    def __init__(
        self,
        api_key: Optional[str] = None,
        model_fast: Optional[str] = None,
        model_strong: Optional[str] = None,
        embed_model: Optional[str] = None,
        timeout: float = 20.0,
    ):
        self.api_key = api_key if api_key is not None else os.getenv("GEMINI_API_KEY", "")
        self.model_fast = model_fast or os.getenv("GEMINI_MODEL_FAST", "gemini-2.5-flash")
        self.model_strong = model_strong or os.getenv("GEMINI_MODEL_STRONG", "gemini-2.5-pro")
        self.embed_model = embed_model or os.getenv("GEMINI_EMBED_MODEL", "gemini-embedding-001")
        self.timeout = timeout
        self._client: Optional[httpx.AsyncClient] = None

    @property
    def available(self) -> bool:
        return bool(self.api_key)

    def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=self.timeout, headers={"x-goog-api-key": self.api_key})
        return self._client

    async def _post(self, path: str, body: Dict[str, Any]) -> Dict[str, Any]:
        last: Optional[Exception] = None
        for attempt in range(3):
            try:
                r = await self._http().post(f"{BASE}/{path}", json=body)
                if r.status_code in (429, 500, 502, 503, 504):
                    last = LLMError(f"Gemini HTTP {r.status_code}")
                    await asyncio.sleep(0.4 * (attempt + 1))
                    continue
                if r.status_code >= 400:
                    raise LLMError(f"Gemini HTTP {r.status_code}: {r.text[:300]}")
                return r.json()
            except httpx.HTTPError as exc:
                last = LLMError(f"Gemini network error: {exc}")
                await asyncio.sleep(0.4 * (attempt + 1))
        raise last or LLMError("Gemini request failed")

    async def generate(
        self,
        system: str,
        contents: List[Dict[str, Any]],
        tools: List[Dict[str, Any]],
        strong: bool = False,
        temperature: float = 0.2,
    ) -> Dict[str, Any]:
        model = self.model_strong if strong else self.model_fast
        body: Dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": contents,
            "tools": [{"functionDeclarations": tools}],
            "generationConfig": {"temperature": temperature, "maxOutputTokens": 600},
        }
        data = await self._post(f"models/{model}:generateContent", body)
        cands = data.get("candidates") or []
        if not cands or "content" not in cands[0] or not cands[0]["content"].get("parts"):
            raise LLMError(f"Empty Gemini response (finishReason={cands[0].get('finishReason') if cands else 'none'})")
        content = cands[0]["content"]
        content.setdefault("role", "model")
        parts = content["parts"]
        calls = [
            {"name": p["functionCall"]["name"], "args": p["functionCall"].get("args", {}) or {}}
            for p in parts
            if "functionCall" in p
        ]
        text = "".join(p.get("text", "") for p in parts if "text" in p and not p.get("thought")).strip()
        usage = data.get("usageMetadata", {})
        return {
            "content": content,  # keep raw (incl. thought signatures) for the next request
            "calls": calls,
            "text": text,
            "model": model,
            "usage": {
                "in": int(usage.get("promptTokenCount", 0)),
                "out": int(usage.get("candidatesTokenCount", 0)) + int(usage.get("thoughtsTokenCount", 0)),
            },
        }

    async def embed(self, texts: List[str], task_type: str = "RETRIEVAL_DOCUMENT") -> List[List[float]]:
        out: List[List[float]] = []
        model_ref = f"models/{self.embed_model}"
        for i in range(0, len(texts), 50):
            batch = texts[i : i + 50]
            body = {
                "requests": [
                    {"model": model_ref, "content": {"parts": [{"text": t}]}, "taskType": task_type}
                    for t in batch
                ]
            }
            data = await self._post(f"{model_ref}:batchEmbedContents", body)
            out.extend(e["values"] for e in data["embeddings"])
        return out
