from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from routes.deps import require_admin


class AssistantProfilePatch(BaseModel):
    name: Optional[str] = None
    persona_instructions: Optional[str] = None
    tts_voice: Optional[str] = None
    stt_model: Optional[str] = None
    language: Optional[str] = None


class CustomToolCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=60)
    description: str = Field(..., min_length=4, max_length=300)
    url: str = Field(..., min_length=8, max_length=300)
    method: str = "POST"


class WebhookCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    url: str = Field(..., min_length=8, max_length=300)
    events: list[str] = Field(default_factory=lambda: ["call.completed", "booking.created", "handoff.requested"])


def create_assistant_router(config_store, media_stream) -> APIRouter:
    router = APIRouter(prefix="/api/assistant", dependencies=[Depends(require_admin)])

    @router.get("/config")
    def get_config():
        return {
            "profile": config_store.get_profile(),
            "custom_tools": config_store.list_tools(),
            "webhooks": config_store.list_webhooks(),
            "webhook_logs": config_store.list_webhook_logs(),
        }

    @router.put("/config")
    def update_config(payload: AssistantProfilePatch):
        prof = config_store.update_profile(payload.model_dump(exclude_none=True))
        if prof.get("tts_voice"):
            media_stream._tts.edge_voice = prof["tts_voice"]
        return {"profile": prof}

    @router.post("/tools")
    def create_tool(payload: CustomToolCreate):
        tool = config_store.add_tool(payload.name, payload.description, payload.url, payload.method)
        return {"tool": tool, "custom_tools": config_store.list_tools()}

    @router.delete("/tools/{tool_id}")
    def remove_tool(tool_id: str):
        if not config_store.delete_tool(tool_id):
            raise HTTPException(status_code=404, detail="Tool not found")
        return {"status": "deleted", "custom_tools": config_store.list_tools()}

    @router.post("/webhooks")
    def create_webhook(payload: WebhookCreate):
        wh = config_store.add_webhook(payload.name, payload.url, payload.events)
        return {"webhook": wh, "webhooks": config_store.list_webhooks()}

    @router.delete("/webhooks/{wh_id}")
    def remove_webhook(wh_id: str):
        if not config_store.delete_webhook(wh_id):
            raise HTTPException(status_code=404, detail="Webhook not found")
        return {"status": "deleted", "webhooks": config_store.list_webhooks()}

    @router.post("/webhooks/{wh_id}/test")
    async def test_webhook(wh_id: str):
        wh = next((w for w in config_store.list_webhooks() if w["id"] == wh_id), None)
        if not wh:
            raise HTTPException(status_code=404, detail="Webhook not found")
        log = await config_store.fire_webhook(wh, "webhook.test", {"message": "Test event from AI Voice Agent"})
        return {"log": log, "webhook_logs": config_store.list_webhook_logs()}

    return router
