import base64
import re
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from routes.deps import require_admin


class RagUploadRequest(BaseModel):
    filename: str = Field(..., min_length=1, max_length=120)
    content: Optional[str] = Field(default=None, max_length=200_000)
    content_base64: Optional[str] = Field(default=None, max_length=10_000_000)


class RagQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)


def _safe_filename(name: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9._-]", "_", Path(name).name.strip())
    return base if base.endswith((".md", ".txt", ".pdf")) else base + ".md"


def create_rag_router(kb, kb_dir: Path, prompt_cache) -> APIRouter:
    router = APIRouter(prefix="/api/rag", dependencies=[Depends(require_admin)])

    @router.get("/documents")
    def list_documents():
        return {"total_chunks": len(kb.chunks), "retrieval_mode": kb.mode, "documents": kb.list_documents()}

    @router.get("/documents/{filename}")
    def get_document(filename: str):
        target = kb_dir / Path(filename).name
        if not target.exists():
            raise HTTPException(status_code=404, detail=f"Document '{target.name}' not found.")
        return {
            "filename": target.name,
            "content": kb._read_text(target),
            "editable": target.suffix.lower() != ".pdf",
            "size_bytes": target.stat().st_size,
        }

    @router.post("/documents")
    async def upload_document(payload: RagUploadRequest):
        safe = _safe_filename(payload.filename)
        target = kb_dir / safe
        if payload.content_base64:
            try:
                raw = base64.b64decode(payload.content_base64)
            except Exception as exc:
                raise HTTPException(status_code=400, detail="Invalid base64 file content.") from exc
            target.write_bytes(raw)
        elif payload.content:
            target.write_text(payload.content, encoding="utf-8")
        else:
            raise HTTPException(status_code=400, detail="Either content or content_base64 is required.")
        total = kb.reload()
        mode = await kb.build_index()
        prompt_cache.bump_version()
        return {"status": "indexed", "filename": safe, "total_chunks": total, "retrieval_mode": mode, "documents": kb.list_documents()}

    @router.delete("/documents/{filename}")
    async def delete_document(filename: str):
        target = kb_dir / Path(filename).name
        if not target.exists():
            raise HTTPException(status_code=404, detail=f"Document '{target.name}' not found.")
        target.unlink()
        total = kb.reload()
        mode = await kb.build_index()
        prompt_cache.bump_version()
        return {"status": "deleted", "filename": target.name, "total_chunks": total, "retrieval_mode": mode, "documents": kb.list_documents()}

    @router.post("/query")
    async def test_query(payload: RagQueryRequest):
        hits = await kb.search(payload.query, k=3)
        if not hits:
            return {"matched": False, "score": 0.0, "mode": kb.mode, "message": "No grounded match found, so the agent will not answer from memory."}
        top = hits[0]
        return {"matched": True, "score": top["score"], "mode": top["mode"], "source": top["source"], "title": top["title"], "body": top["text"]}

    return router
