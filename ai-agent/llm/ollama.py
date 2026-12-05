"""Local Ollama client (zero API key required) supporting tool calling and embeddings.

Set OLLAMA_MODEL (e.g., qwen2.5:7b or llama3.1:8b) and optionally OLLAMA_BASE_URL (default http://127.0.0.1:11434)
and OLLAMA_EMBED_MODEL (default nomic-embed-text).
"""
import os
from typing import Any, Dict, List, Optional

import httpx

from llm.gemini import LLMError


def _to_ollama_tools(declarations: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out = []
    for d in declarations:
        params = d.get("parameters") or {"type": "object", "properties": {}}
        props = {k: {pk.lower(): (pv.lower() if pk.lower() == "type" else pv) for pk, pv in v.items()} for k, v in (params.get("properties") or {}).items()}
        out.append({
            "type": "function",
            "function": {
                "name": d["name"],
                "description": d.get("description", ""),
                "parameters": {"type": "object", "properties": props, "required": params.get("required", [])},
            },
        })
    return out


def _to_ollama_messages(system: str, contents: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    msgs: List[Dict[str, Any]] = [{"role": "system", "content": system}]
    for c in contents:
        role = "assistant" if c.get("role") == "model" else "user"
        parts = c.get("parts") or []
        tool_calls = []
        texts = []
        for p in parts:
            if "text" in p:
                texts.append(p["text"])
            elif "functionCall" in p:
                fc = p["functionCall"]
                tool_calls.append({"function": {"name": fc["name"], "arguments": fc.get("args", {})}})
            elif "functionResponse" in p:
                fr = p["functionResponse"]
                msgs.append({"role": "tool", "content": str(fr.get("response", {}))})
        if texts or tool_calls:
            m: Dict[str, Any] = {"role": role, "content": "\n".join(texts)}
            if tool_calls:
                m["tool_calls"] = tool_calls
            msgs.append(m)
    return msgs


class OllamaClient:
    def __init__(
        self,
        base_url: Optional[str] = None,
        model: Optional[str] = None,
        embed_model: Optional[str] = None,
        timeout: float = 45.0,
    ):
        self.base_url = (base_url or os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434")).rstrip("/")
        self.model_fast = model or os.getenv("OLLAMA_MODEL", "")
        self.model_strong = os.getenv("OLLAMA_MODEL_STRONG", self.model_fast)
        self.embed_model = embed_model or os.getenv("OLLAMA_EMBED_MODEL", "nomic-embed-text")
        self.timeout = timeout
        self._client: Optional[httpx.AsyncClient] = None

    @property
    def available(self) -> bool:
        return bool(self.model_fast)

    def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=self.timeout)
        return self._client

    async def generate(
        self,
        system: str,
        contents: List[Dict[str, Any]],
        tools: List[Dict[str, Any]],
        strong: bool = False,
        temperature: float = 0.2,
    ) -> Dict[str, Any]:
        model = self.model_strong if strong else self.model_fast
        body = {
            "model": model,
            "messages": _to_ollama_messages(system, contents),
            "tools": _to_ollama_tools(tools),
            "stream": False,
            "options": {"temperature": temperature},
        }
        try:
            r = await self._http().post(f"{self.base_url}/api/chat", json=body)
            if r.status_code >= 400:
                raise LLMError(f"Ollama HTTP {r.status_code}: {r.text[:200]}")
            data = r.json()
        except httpx.HTTPError as exc:
            raise LLMError(f"Ollama unreachable: {exc}") from exc

        msg = data.get("message") or {}
        text = (msg.get("content") or "").strip()
        raw_calls = msg.get("tool_calls") or []
        calls = [{"name": tc["function"]["name"], "args": tc["function"].get("arguments") or {}} for tc in raw_calls]
        parts: List[Dict[str, Any]] = []
        if text:
            parts.append({"text": text})
        for c in calls:
            parts.append({"functionCall": {"name": c["name"], "args": c["args"]}})
        return {
            "content": {"role": "model", "parts": parts or [{"text": ""}]},
            "calls": calls,
            "text": text,
            "model": model,
            "usage": {
                "in": int(data.get("prompt_eval_count", 0)),
                "out": int(data.get("eval_count", 0)),
            },
        }

    async def embed(self, texts: List[str], task_type: str = "RETRIEVAL_DOCUMENT") -> List[List[float]]:
        r = await self._http().post(f"{self.base_url}/api/embed", json={"model": self.embed_model, "input": texts})
        if r.status_code >= 400:
            raise LLMError(f"Ollama embed HTTP {r.status_code}")
        return r.json()["embeddings"]
