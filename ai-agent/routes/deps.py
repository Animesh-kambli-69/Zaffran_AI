import os
from typing import Optional
from fastapi import Header, HTTPException


def require_admin(x_admin_key: Optional[str] = Header(default=None)):
    expected = os.getenv("ADMIN_API_KEY", "")
    if expected and x_admin_key != expected:
        raise HTTPException(status_code=401, detail="Unauthorized")
