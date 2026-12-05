# Standard Operating Procedures (SOPs) & Runbooks

Simple, step-by-step instructions to set up, run, test, and deploy all 4 services.

---

## 1. Environment Configuration (Separate `.env` per Folder)

Each folder has its own `.env.example` so you can host `backend/`, `ai-agent/`, `frontend/`, and `restaurant-frontend/` on separate servers:

1. **`backend/.env`** (copy from `backend/.env.example`):
   - Set `DATABASE_URL` (your Neon/PostgreSQL URL, or leave blank locally for embedded PGlite).
   - Set `ADMIN_API_KEY`, `INTERNAL_API_KEY`, and `OTP_PEPPER` (generate with `python -c "import secrets; print(secrets.token_urlsafe(32))"`).
   - Optional: Twilio SMS credentials (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_FROM`) for real OTP & confirmation SMS.

2. **`ai-agent/.env`** (copy from `ai-agent/.env.example`):
   - Set `BACKEND_URL=http://127.0.0.1:8000` and `MCP_URL=http://127.0.0.1:8000/mcp`.
   - Use the **same** `ADMIN_API_KEY` and `INTERNAL_API_KEY` as `backend/.env`.
   - **LLM Option A (Recommended)**: Set `GEMINI_API_KEY` (free key from Google AI Studio).
   - **LLM Option B (100% Local / Zero API Key)**: Leave `GEMINI_API_KEY` blank and set `OLLAMA_MODEL=qwen2.5:7b`.

3. **`frontend/.env`** (Admin Dashboard):
   - `VITE_BACKEND_URL=http://127.0.0.1:8000`
   - `VITE_AGENT_URL=http://127.0.0.1:8002`

4. **`restaurant-frontend/.env`** (Zaffran & Clay Guest Website):
   - `VITE_BACKEND_URL=http://127.0.0.1:8000`
   - `VITE_AGENT_URL=http://127.0.0.1:8002`

---

## 2. Seed PostgreSQL with Mumbai Restaurant Data

Populate **Zaffran & Clay** tables (`M1`, `M2`, `C1`, `C2`, `S1`, `A1`), Indian guests, and sample reservations (leaving `M2`, `C1`, and `S1` unreserved for live testing):

```powershell
node --env-file-if-exists=backend/.env backend/src/db/seed-restaurant.js
```

---

## 3. Running All 4 Services Locally

Open 4 terminals from the project root:

1. **Express Backend + MCP (`:8000`)**:
   ```powershell
   cd backend
   npm install
   npm run dev
   ```
2. **Python AI Voice Agent (`:8002`)**:
   ```powershell
   .\.venv\Scripts\uvicorn.exe server:app --app-dir ai-agent --host 127.0.0.1 --port 8002 --reload
   ```
   *(Verify health at `http://127.0.0.1:8002/health` — confirm `"llm": true` and `"retrieval_mode": "semantic"`.)*
3. **Admin Dashboard (`:3000`)**:
   ```powershell
   cd frontend
   npm install
   npm run dev
   ```
4. **Zaffran & Clay Guest Website (`:3001`)**:
   ```powershell
   cd restaurant-frontend
   npm install
   npm run dev
   ```

---

## 4. Managing RAG Knowledge Base (PDF / MD / TXT)

1. Open the Admin Dashboard at `http://localhost:3000/#/knowledge`.
2. Drag-and-drop any `.md`, `.txt`, or `.pdf` file (or paste text directly) — the Python AI agent saves it to `ai-agent/knowledge_base/` and immediately re-indexes embeddings.
3. Use the **Test Live RAG Retrieval** box to verify answers and confirm out-of-scope questions are blocked.

---

## 5. Testing Multilingual Voice & Floor Plan

1. Open **http://localhost:3001** → click **Login to Guest Portal** → use **1-Click Demo Login** (`aarav@zaffranandclay.in` / `password123`).
2. Go to **AI Voice** (`/guest/concierge`):
   - Switch between **EN | हिंदी | मराठी | Auto** in the header.
   - Tap the **Breathing Orb** and ask: *"Jain food options kya hain?"* (watch the Dietary Menu highlight Jain dishes).
   - Book an open table: *"Book Table M2 for 4 tomorrow at 8 PM"* (watch the Floor Plan highlight `M2` and generate a **Digital Reservation Pass** with `.ics` download).
   - Test **Barge-In**: Tap the orb while the AI is speaking to interrupt it immediately.

---

## 6. Running Automated Tests & Production Builds

```powershell
# Backend PostgreSQL + MCP + Restaurant edge-case tests (13 tests)
npm --prefix backend test

# Python AI Agent + Guardrails + Telephony + RAG tests (34 tests)
.\.venv\Scripts\pytest.exe -c ai-agent/pytest.ini -q

# Production frontend builds
npm --prefix frontend run build
npm --prefix restaurant-frontend run build
```
