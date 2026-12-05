import os
from typing import Any, Dict, Optional

import httpx

MCP_URL = os.getenv("MCP_URL", "http://127.0.0.1:8000/mcp")
BACKEND_URL = os.getenv("BACKEND_URL", "http://127.0.0.1:8000")


class ToolClient:
    """
    Calls backend tools over the Model Context Protocol (JSON-RPC 2.0).
    Returns {ok, status_code, data|error}. A failed call is never reported as success.
    """

    def __init__(self, mcp_url: str = MCP_URL, backend_url: str = BACKEND_URL, timeout: float = 4.5):
        self.mcp_url = mcp_url
        self.backend_url = backend_url
        self.timeout = timeout
        self._rpc_id = 0
        self._client: Optional[httpx.AsyncClient] = None

    def _headers(self) -> Dict[str, str]:
        key = os.getenv("INTERNAL_API_KEY", "")
        return {"X-Internal-Key": key} if key else {}

    def _http(self) -> httpx.AsyncClient:
        if self._client is None:
            self._client = httpx.AsyncClient(timeout=self.timeout)
        return self._client

    async def call_mcp_tool(self, tool_name: str, arguments: Dict[str, Any], simulate_fault: Optional[str] = None) -> Dict[str, Any]:
        self._rpc_id += 1
        args = dict(arguments)
        if simulate_fault:
            args["simulate_fault"] = simulate_fault
        payload = {"jsonrpc": "2.0", "id": self._rpc_id, "method": "tools/call", "params": {"name": tool_name, "arguments": args}}
        try:
            resp = await self._http().post(self.mcp_url, json=payload, headers=self._headers())
            if resp.status_code == 401:
                return {"ok": False, "via": "mcp", "status_code": 401, "error": "Backend rejected the agent's credentials."}
            data = resp.json()
        except httpx.TimeoutException:
            return {"ok": False, "via": "mcp", "status_code": 504, "error": "The scheduling system timed out."}
        except Exception as exc:  # connection refused, bad JSON, ...
            return {"ok": False, "via": "mcp", "status_code": 503, "error": f"The scheduling system is unreachable ({type(exc).__name__})."}
        if "error" in data:
            return {"ok": False, "via": "mcp", "status_code": 400, "error": data["error"].get("message", "MCP error")}
        result = data.get("result", {})
        if result.get("isError"):
            return {"ok": False, "via": "mcp", "status_code": result.get("statusCode", 500), "error": result.get("content", {}).get("detail", "Tool failed")}
        return {"ok": True, "via": "mcp", "data": result.get("content", {})}

    async def _rest(self, method: str, path: str, **kw) -> Optional[Dict[str, Any]]:
        try:
            r = await self._http().request(method, f"{self.backend_url}{path}", headers=self._headers(), **kw)
            return r.json() if r.status_code < 400 else None
        except Exception:
            return None

    async def get_settings(self) -> Dict[str, Any]:
        return await self._rest("GET", "/api/settings") or {}

    async def report_call(self, payload: Dict[str, Any]) -> None:
        await self._rest("POST", "/api/calls", json=payload)

    async def update_handoff(self, ticket_id: str, transfer_status: str) -> None:
        await self._rest("PATCH", f"/api/handoffs/{ticket_id}", json={"transfer_status": transfer_status})
