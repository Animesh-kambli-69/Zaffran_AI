# Zaffran & Clay — AI Voice Concierge & Restaurant Operations Platform

> **Dimensity Labs / GDG VCET PS-01 · AI Voice Agent Challenge**  
> **Understand · Act · Verify · Recover · Improve**

A production-ready, multilingual **AI Voice Restaurant Receptionist & Host Operations Platform** for **Zaffran & Clay (Bandra West, Mumbai)**. Guests speak naturally in **Indian English (`en-IN`), Hindi (`hi-IN`), Marathi (`mr-IN`), or Hinglish** via browser voice or phone (Twilio) to ask grounded menu/FAQ questions, check live PostgreSQL table availability, book or cancel reservations, join the waitlist, and receive a **6-digit Entry ID** — backed by **Model Context Protocol (MCP)** tools, deterministic database locking, and an operator-approved **Self-Improving Loop**.

---

## System Architecture (4 Independently Deployable Services)

```mermaid
flowchart LR
  subgraph Clients
    Guest["Guest Web App<br/>(restaurant-frontend · Vercel)"]
    Admin["Admin Host Ledger<br/>(frontend · Vercel)"]
    Phone["Inbound Phone Caller<br/>(Twilio Voice & Media Streams)"]
  end

  subgraph AI["AI Voice Runtime (ai-agent · Render)"]
    WS["WebSocket & Twilio Stream<br/>/ws/public-call · /ws/twilio-stream"]
    TTS["Microsoft Neural TTS<br/>en-IN / hi-IN / mr-IN (edge-tts)"]
    LLM["Orchestrator + Guardrails<br/>Gemini 2.5 Flash / Ollama"]
    RAG["Semantic RAG + Prompt Cache<br/>.md / .txt / .pdf"]
    Loop["Self-Improving Loop<br/>Draft -> Approve -> Rollback"]
  end

  subgraph Core["Deterministic Backend & MCP (backend · Render)"]
    MCP["JSON-RPC 2.0 MCP Server<br/>POST /mcp"]
    REST["Admin & Guest REST API<br/>/api/admin/* · /api/guest/*"]
    SMS["Twilio SMS Alerts<br/>OTP · Confirmations · Waitlist"]
    PG[("PostgreSQL (Neon / PGlite)<br/>Tables · Bookings · Holidays · Audit")]
  end

  Guest <-->|WS + Neural Audio| WS
  Guest <-->|REST + Auth| REST
  Admin <-->|REST| REST
  Admin <-->|RAG + Self-Improve| RAG
  Phone <-->|TwiML + μ-law Audio| WS
  WS --> LLM
  LLM --> TTS
  LLM --> RAG
  LLM -->|MCP Tool Calls| MCP
  MCP --> PG
  REST --> PG
  REST --> SMS
  Loop --> RAG
```

| Service | Stack | Local Port | Deployment | Responsibility |
| :--- | :--- | :---: | :---: | :--- |
| **`restaurant-frontend/`** | React + Vite + Tailwind v4 | `3001` | Vercel | Guest landing page, Guest Auth + 1-click Demo Login, Editorial Voice Concierge (Breathing Orb, Hands-Free Mode, Barge-In, EN/HI/MR), Live 4-Zone Floor Plan, Smart Dietary Menu (₹), QR Pass & Apple Wallet Pass (`.ics`), 3-min chat persistence, 60s inactivity auto-hangup. |
| **`frontend/`** | React + Vite | `3000` | Vercel | **Admin Host Ledger**: Overview KPIs (Cost per Resolved Call in ₹, P95 Latency), Reservations & 6-Digit Entry ID Check-In, Add/Delete Floor Plan Tables, Holidays & Closed Dates, Waitlist & Audit Log, Call History & Transcripts, Live RAG Knowledge Base Editor, Self-Improvement Approval & 1-Click Rollback. |
| **`ai-agent/`** | Python 3.11 + FastAPI | `8002` | Render (US) | WebSocket voice runtime, Gemini 2.5 Flash / Ollama LLM, Semantic RAG, Semantic Prompt Cache, Prompt-Injection Pre-Filter, Channel-Scoped MCP Tool Execution, Free Microsoft Neural TTS (`POST /api/tts/speak`), Twilio Voice & Media Streams (`faster-whisper` + `edge-tts`), Self-Improving Loop. |
| **`backend/`** | Node.js + Express + PostgreSQL | `8000` | Render | Deterministic REST API, JSON-RPC 2.0 MCP Server (`POST /mcp`), 120-min turnover (`90 min` dining + `30 min` cleaning buffer) & `FOR UPDATE` double-booking guard, Holiday closure enforcement, Waitlist auto-notification, Guest Auth, OTP verification, Twilio SMS, Audit Log. |
| **`docs/`** | Markdown + Text | — | Repo | [Architecture](docs/architecture.md), [API & MCP Reference](docs/api-reference.md), [Project Plan](docs/project-plan.md), [Procedures](docs/procedures.md), [Deployment](docs/deployment.md), [Performance Report](docs/performance-report.md), [5-Min Demo Script](docs/demo-script.txt). |

---

## Core Workflows

### 1. Grounded RAG Knowledge Base (Zero Hallucinations)
- Staff can upload `.md`, `.txt`, or `.pdf` files, or **view and edit** existing documents directly in **Admin → Menu & Knowledge**.
- Saving a document immediately re-indexes semantic chunks and invalidates the semantic prompt cache so the AI reflects new specials, prices (₹), or policies on the very next turn.
- Out-of-scope questions are refused politely without fabricating facts.

### 2. Multilingual Indian Neural Voice & Barge-In
- Supports **Indian English** (`en-IN-NeerjaNeural`), **Hindi** (`hi-IN-SwaraNeural`), **Marathi** (`mr-IN-AarohiNeural`), and **Hinglish** via free Microsoft Neural TTS (`POST /api/tts/speak`) with automatic browser `speechSynthesis` fallback.
- **Instant Barge-In**: Tapping the orb or speaking mid-response immediately cancels active audio and sends a `barge_in` event.
- **Hands-Free Continuous Call Mode**: Plays a subtle dial tone, auto-resumes listening after each AI turn, persists chat/passes for **3 minutes** across tab switches (without repeating the greeting), and automatically ends the call after **1 minute (60s)** of user inactivity.

### 3. Deterministic Table Booking Workflow (90m Dining + 30m Cleaning Turnover)
1. **Availability & Holiday Check**: `check_table_availability` (via MCP) checks PostgreSQL for:
   - Marked **Holidays / Closed Dates** (`restaurant_holidays`) — blocks bookings and informs the caller.
   - **Cinema-style 120-minute turnover**: `90 minutes` dining + mandatory `30 minutes` cleaning buffer before the next seating on the same table.
   - Party size up to **12 seats** (Maharaja Alcove `A1`, expandable up to 20 seats from Admin).
2. **Immediate QR Pass (Zero False Confirmations)**: As soon as an open table is found, the agent calls `generate_booking_qr` in the same turn (with an offline-safe SVG QR fallback) and says: *"Your booking will be confirmed after scanning the QR code on your screen — say Scanned once done."*
3. **Commit & 6-Digit Entry ID**: Only after the guest confirms *"Scanned"*, the agent calls `verify_booking_qr` and `create_table_booking` (protected by PostgreSQL `SELECT ... FOR UPDATE`). On backend confirmation, it issues a **6-digit Entry ID (`#XXXXXX`)**, renders an **Apple Wallet Reservation Pass** (with `.ics` calendar export), persists it in **Guest → Reservations**, and triggers an SMS confirmation.

### 4. Clean 2-Step Cancellation Workflow (15% Cancellation Fee + Waitlist Auto-Notify)
1. **Verify & Disclose Fee**: Accepts **either** a Booking ID (`TBL-5`) **or** a **6-digit Entry ID** (`#797938` / `797938`), clearly discloses the **15% cancellation fee**, and asks for explicit guest confirmation.
2. **Cancel & Auto-Notify Waitlist**: Only after explicit confirmation, calls `cancel_table_booking` in PostgreSQL, marks the reservation `cancelled`, logs to the Audit Trail, and automatically finds & notifies the next matching `waiting` guest on the **Waitlist** (updating their status to `notified` and sending an SMS alert).

### 5. Host Desk Operations (Admin Dashboard)
- **Reservations & Check-In**: View all reservations with 6-digit Entry IDs, verify arrivals at the door via the **6-Digit Entry ID Check-In** box, **Cancel** or **Delete** bookings, **Add/Delete Floor Plan Tables**, and manage **Holidays & Closed Dates**.
- **Waitlist & Audit**: Monitor live waitlisted guests (with phone numbers for direct outreach) and an immutable audit log of every booking, check-in, cancellation, and waitlist alert.
- **Overview & Call History**: Track **Cost per Successfully Resolved Call (₹)**, **Total Cost (₹)**, **P95 Turn Latency**, resolution rate, full call transcripts, and per-turn MCP tool traces.

### 6. Controlled Self-Improving Voice Agent Loop (Innovation Track)
- Analyzes failed, degraded, or escalated call transcripts from the backend, groups recurring knowledge gaps into themes, and generates draft KB/prompt proposals in **Admin → Self-Improvement**.
- **Human-in-the-Loop Safety**: Production behavior is never silently overwritten — every draft requires explicit operator **Approval** to deploy into the RAG index and supports **1-Click Rollback**.

---

## Twilio Integration (Voice Telephony + SMS)

The platform supports **real phone calls** and **SMS notifications** via Twilio out of the box (and falls back cleanly to browser WebRTC + simulated local SMS when Twilio keys are left blank):

### A. Inbound Phone Calls (Twilio Voice + Media Streams)
- **Webhook Endpoint**: `POST https://<your-ai-agent>/twilio/voice` (returns TwiML connecting the call to the bidirectional Media Stream).
- **Audio Stream Endpoint**: `WSS wss://<your-ai-agent>/ws/twilio-stream`
  - Decodes inbound 8kHz μ-law RTP audio from Twilio.
  - Transcribes speech with **`faster-whisper`** STT + VAD.
  - Runs the exact same MCP orchestrator, RAG knowledge base, and safety guardrails (with `channel="phone"` scoping).
  - Synthesizes replies with **`edge-tts`** Neural TTS and streams μ-law audio back to the caller with barge-in support.
- **Human Escalation**: Supports warm transfer to `HUMAN_ESCALATION_PHONE` with a concise call summary, and falls back to creating a callback handoff ticket if the transfer fails.

### B. Transactional SMS (Twilio Messaging API)
Configured in `backend/.env` via `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_FROM_NUMBER`:
- **Booking Confirmations**: Sends table number, zone, Booking ID (`TBL-X`), and **6-digit Entry ID (`#XXXXXX`)**.
- **Waitlist Auto-Alerts**: Automatically texts the next matching waitlisted guest when a table opens up due to a cancellation.
- **OTP Identity Verification**: Sends 6-digit one-time codes for protected record lookups/modifications.
- **Non-Blocking Fallback**: If Twilio rejects a message (e.g., unverified number on a Twilio Trial account) or credentials are omitted, bookings still succeed and the SMS is logged safely without failing the reservation.

---

## Quick Start (Local Development)

Each service has its own `.env.example` and `Dockerfile`.

### 1. Backend + MCP Server (`:8000`)
```powershell
cd backend
copy .env.example .env      # Set DATABASE_URL (Neon) or leave blank for embedded PGlite
npm install
node --env-file-if-exists=.env src/db/seed-restaurant.js
npm run dev
```

### 2. Python AI Voice Agent (`:8002`)
```powershell
copy ai-agent\.env.example ai-agent\.env   # Set GEMINI_API_KEY (or OLLAMA_MODEL for local LLM)
.\.venv\Scripts\uvicorn.exe server:app --app-dir ai-agent --host 127.0.0.1 --port 8002 --reload
```

### 3. Admin Host Ledger (`:3000`)
```powershell
cd frontend
copy .env.example .env      # VITE_BACKEND_URL=http://127.0.0.1:8000, VITE_AGENT_URL=http://127.0.0.1:8002
npm install
npm run dev
```

### 4. Guest Website & Voice Concierge (`:3001`)
```powershell
cd restaurant-frontend
copy .env.example .env
npm install
npm run dev
```
- **Demo Guest Login**: `aarav@zaffranandclay.in` / `password123` (or click **1-Click Demo Login**).

---

## Cloud Deployment (Render + Vercel + Neon)

1. **PostgreSQL**: Host on [Neon](https://neon.tech) and seed once via `backend/src/db/seed-restaurant.js`.
2. **`backend` on Render**: Root Directory `backend`, Build `npm install`, Start `npm start`. Set `DATABASE_URL`, `JWT_SECRET`, `ADMIN_API_KEY`, `CORS_ORIGIN`.
3. **`ai-agent` on Render (US Region — Oregon/Ohio)**: Root Directory `ai-agent`, Build `pip install -r requirements.txt`, Start `uvicorn server:app --host 0.0.0.0 --port $PORT`. Set `BACKEND_URL`, `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-2.5-flash`, `GEMINI_MODEL_STRONG=gemini-2.5-flash`, `CORS_ORIGIN`, `PYTHON_VERSION=3.11.9`.
4. **`restaurant-frontend` & `frontend` on Vercel**: Import the repo twice with Root Directory `restaurant-frontend` and `frontend` respectively (both include `vercel.json` SPA rewrites). Set `VITE_BACKEND_URL`, `VITE_AGENT_URL`, `VITE_AGENT_WS_URL` (and `VITE_ADMIN_API_KEY` on `frontend`).

---

## Automated Tests & Evaluation

```powershell
# Backend & MCP deterministic tests (13/13 passing)
npm --prefix backend test

# AI Agent orchestration, safety guardrails, RAG & self-improvement tests (34/34 passing)
.\.venv\Scripts\pytest.exe -q

# Regenerate performance & cost evaluation report (docs/performance-report.md)
.\.venv\Scripts\python.exe ai-agent/eval_report.py
```
