from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from routes.deps import require_admin


class ApproveProposalRequest(BaseModel):
    content: Optional[str] = None


def create_improvement_router(improvement_loop, kb, prompt_cache) -> APIRouter:
    router = APIRouter(prefix="/api/improvement", dependencies=[Depends(require_admin)])

    async def _refresh_kb():
        kb.reload()
        await kb.build_index()
        prompt_cache.bump_version()

    @router.get("/proposals")
    def list_proposals():
        return {"proposals": improvement_loop.list_proposals()}

    @router.post("/analyze")
    async def analyze_failed_calls():
        created = await improvement_loop.analyze_and_propose()
        return {"created": len(created), "proposals": improvement_loop.list_proposals()}

    @router.post("/proposals/{proposal_id}/approve")
    async def approve_proposal(proposal_id: str, payload: ApproveProposalRequest):
        try:
            prop = improvement_loop.approve(proposal_id, payload.content)
        except KeyError:
            raise HTTPException(status_code=404, detail="Proposal not found")
        await _refresh_kb()
        return {"proposal": prop, "proposals": improvement_loop.list_proposals()}

    @router.post("/proposals/{proposal_id}/rollback")
    async def rollback_proposal(proposal_id: str):
        try:
            prop = improvement_loop.rollback(proposal_id)
        except KeyError:
            raise HTTPException(status_code=404, detail="Proposal not found")
        await _refresh_kb()
        return {"proposal": prop, "proposals": improvement_loop.list_proposals()}

    return router
