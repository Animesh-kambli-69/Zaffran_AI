# System Architecture — Zaffran & Clay AI Voice Platform

This document explains how the entire **Zaffran & Clay** AI Voice Concierge platform works in plain, simple English — from the moment a guest speaks into their microphone (or calls on a phone) to the moment a table is booked in PostgreSQL and verified at the restaurant door.

---

## 1. The Big Picture (4 Independent Apps)

Instead of putting everything into one giant project, the system is split into **4 small, independent apps** that talk to each other over the internet:

1. **Guest Website (`restaurant-frontend/`)** — What diners open on their phone or laptop to browse the menu, see the live floor plan, talk to the AI receptionist, scan the booking QR, and view their reservation pass.
2. **Admin Host Ledger (`frontend/`)** — What restaurant staff and managers open to check in guests using their 6-digit Entry ID, add/delete tables, mark holidays, view the waitlist, edit the Knowledge Base, and monitor call costs (in ₹).
3. **AI Voice Brain (`ai-agent/`)** — The Python FastAPI server that handles live voice conversations, converts text to natural Indian voices (English, Hindi, Marathi), searches the Knowledge Base (RAG), talks to Gemini 2.5 Flash (or local Ollama), and calls backend tools.
4. **Backend & Database Server (`backend/`)** — The Node.js Express server connected to PostgreSQL (Neon in production, embedded PGlite locally). It is the **single source of truth** for tables, bookings, holidays, waitlist, guest accounts, audit logs, and Twilio SMS.

```mermaid
flowchart LR
  Guest["1. Guest Website<br/>(restaurant-frontend · Vercel)"]
  Admin["2. Admin Dashboard<br/>(frontend · Vercel)"]
  Phone["Phone Caller<br/>(Twilio Voice)"]
  AI["3. AI Voice Brain<br/>(ai-agent · Render US)"]
  Backend["4. Backend & MCP Server<br/>(backend · Render)"]
  DB[("PostgreSQL Database<br/>(Neon / PGlite)")]

  Guest <-->|"Live Chat & Neural Audio (WebSocket + HTTP)"| AI
  Guest <-->|"Login, Floor Plan & Reservations (REST)"| Backend
  Admin <-->|"Bookings, Tables, Holidays, Audit (REST)"| Backend
  Admin <-->|"Edit Menu/FAQ & Approve AI Fixes (REST)"| AI
  Phone <-->|"Live Phone Audio (Twilio Media Streams)"| AI
  AI <-->|"Tool Calls: Check/Book/Cancel (MCP)"| Backend
  Backend <-->|"Read/Write Rows & Locks (SQL)"| DB
```

**Why 4 separate folders?**
- Each folder has its own `.env.example` and `Dockerfile`.
- You can host the 2 React frontends for free on **Vercel** and the 2 backend servers on **Render** without them getting tangled together.

---

## 2. How a Voice Conversation Works (Step-by-Step)

Here is exactly what happens when a guest taps the orb and says: *"Book Table M2 for 4 guests tomorrow at 8 PM."*

```mermaid
sequenceDiagram
  participant G as Guest Browser
  participant AI as AI Voice Brain (FastAPI)
  participant KB as RAG Knowledge Base
  participant BE as Backend MCP Server
  participant DB as PostgreSQL (Neon)

  G->>G: Browser mic captures speech (SpeechRecognition)
  G->>AI: Sends text over WebSocket (/ws/public-call)
  AI->>KB: Checks semantic cache & RAG docs if menu/FAQ asked
  AI->>BE: Calls MCP tool: restaurant_check_availability
  BE->>DB: Checks holidays + 120-min turnover window (90m dining + 30m cleaning)
  DB-->>BE: Returns Table M2 is available
  BE-->>AI: Tool result: available = true
  AI->>AI: Calls generate_booking_qr immediately (no waiting for "yes")
  AI-->>G: Sends reply text + QR Pass payload over WebSocket
  G->>AI: Requests natural voice audio (POST /api/tts/speak)
  AI-->>G: Streams Microsoft Neural MP3 (en-IN / hi-IN / mr-IN)
  G->>G: Plays audio & shows QR code on screen
```

### Key Voice Features Explained Simply
- **Natural Indian Voices (`ai-agent/routes/tts.py`)**: Uses free Microsoft Neural TTS (`edge-tts`) with `en-IN-NeerjaNeural` (Indian English), `hi-IN-SwaraNeural` (Hindi), and `mr-IN-AarohiNeural` (Marathi). If `edge-tts` is unreachable, the browser automatically falls back to built-in `speechSynthesis`.
- **Instant Barge-In**: If the guest interrupts while the AI is talking, the browser immediately pauses the audio, cancels speech, and sends a `barge_in` signal so the AI stops and listens.
- **Hands-Free Mode & 1-Minute Auto-Hangup**: After the AI finishes speaking, the mic turns back on automatically. If the guest stays silent for **60 seconds** (while the AI isn't thinking or speaking), the call automatically disconnects cleanly.
- **3-Minute Chat Memory**: Active messages, QR passes, and confirmed passes are saved in `sessionStorage` for 3 minutes. If the guest switches to the Reservations tab to check their ID and comes back, the chat is still there and the AI does **not** greet them again.
- **No Mic Conflict**: The animated `BreathingOrb` uses pure CSS (never `getUserMedia`) so it never fights with Chrome's `SpeechRecognition` over microphone access.

---

## 3. Core Business Workflows

### A. Table Booking, Turnover Buffer & 6-Digit Entry ID
1. **Holiday Check**: Before checking tables, the backend looks up `restaurant_holidays`. If the restaurant is marked closed on that date (e.g., *Diwali* or *Private Event*), booking is blocked immediately.
2. **Cinema-Style 120-Minute Turnover**: Every reservation gets **90 minutes** for dining plus a mandatory **30-minute cleaning buffer** (`120 minutes` total). No two bookings on the same table can overlap that 2-hour window.
3. **QR Confirmation**: As soon as a table is open, the AI shows a QR code on screen (with an offline-safe inline SVG fallback if the external QR image fails) and tells the guest their booking will be confirmed once scanned.
4. **Zero Double-Booking (`FOR UPDATE`)**: When the guest says *"Scanned"* (or clicks the button), the backend opens a PostgreSQL transaction, locks the table row with `SELECT ... FOR UPDATE`, re-checks conflicts, inserts the booking, and returns a unique **6-digit Entry ID** (e.g., `#482910`).
5. **Door Check-In**: At the restaurant entrance, the host enters `#482910` in **Admin → Reservations & Check-In** to verify the guest and mark them checked in.

### B. Cancellation (15% Fee) & Automatic Waitlist Alert
1. A guest can cancel using **either** their Booking ID (`TBL-5`) **or** their **6-digit Entry ID** (`797938`).
2. The AI always discloses the **15% cancellation fee** first and waits for an explicit *"Yes"* before calling `cancel_table_booking`.
3. Once cancelled in PostgreSQL, the backend automatically looks up the oldest `waiting` guest in `restaurant_waitlist` whose party size and zone fit the freed table, changes their status to **`notified`**, and sends them an SMS alert.

### C. Grounded RAG Knowledge Base (Zero Hallucinations)
- Menu items, ₹ prices, Jain/Halal/Gluten-Free options, spice levels, hours, and policies live as `.md`, `.txt`, or `.pdf` files in `ai-agent/knowledge_base/`.
- Staff can upload new files or **view and edit** existing `.md`/`.txt` files directly inside **Admin → Menu & Knowledge**.
- Saving a file immediately re-indexes the chunks and bumps the `SemanticPromptCache` version so the AI uses the updated facts on the very next question.
- If a question has no match in the Knowledge Base, the AI refuses to guess.

### D. Self-Improving Voice Agent Loop (Human-Approved)
- In **Admin → Self-Improvement**, staff can click **Analyze Failed/Escalated Calls**.
- `ai-agent/improvement_loop.py` reads failed/escalated call logs from the backend, groups recurring gaps, and creates a **draft** Knowledge Base fix.
- Nothing is ever silently pushed to production — an operator must review and click **Approve** to publish it to RAG, and can click **Rollback** at any time to undo it.

---

## 4. Twilio Integration (Real Phone Calls + SMS)

The platform supports **both** real phone calls and SMS messages through Twilio (and works cleanly without Twilio keys during local development):

- **Inbound Phone Calls (`ai-agent/telephony.py` + `ai-agent/voice/media_stream.py`)**:
  - Twilio sends incoming calls to `POST /twilio/voice`, which replies with TwiML connecting the call to `WSS /ws/twilio-stream`.
  - Inbound 8kHz μ-law phone audio is transcribed by **`faster-whisper`** (STT), processed by the exact same AI orchestrator and MCP tools, and spoken back using **`edge-tts`**.
  - Supports warm transfer to a human phone number or creates a callback handoff ticket if transfer fails.
- **SMS Notifications (`backend/src/services/sms.service.js`)**:
  - Sends booking confirmations (with 6-digit Entry ID), automatic waitlist alerts, and OTP verification codes.
  - SMS delivery runs **after** the database transaction commits and is **non-blocking** — if Twilio rejects an unverified Trial number or credentials are omitted, the booking still succeeds cleanly.

---

## 5. Folder-by-Folder Map (Where Every File Lives)

### `backend/src/` (Node.js + Express + PostgreSQL)
| Folder / File | What It Does |
| :--- | :--- |
| `app.js`, `server.js` | Starts Express, configures CORS, runs database migrations on boot. |
| `db/index.js` | Connects to Neon PostgreSQL (`DATABASE_URL`, normalizing `sslmode=verify-full`) or local embedded PGlite. |
| `db/ddl.js`, `db/seed.js`, `db/schema.js` | SQL table definitions (`ddl.js`), default tables & slots (`seed.js`), and `migrate()` (`schema.js`). |
| `utils/helpers.js` | Shared helpers: phone cleanup, date formatting, audit logging, fault injection, DB error mapping, SMS wrapper. |
| `middleware/` | Admin API key & Guest token auth (`auth.js`), async error wrapper (`asyncHandler.js`), unified error handler. |
| `routes/` | Small Express routers: `admin`, `guest`, `mcp`, `calls`, `handoffs`, `audit`, `stats`, `settings`, `health`. |
| `services/index.js` | Barrel file re-exporting all services so imports stay short and stable. |
| `services/restaurant/` | `booking.service.js` (availability, book, cancel, check-in), `waitlist.service.js` (join & auto-notify), `admin.service.js` (manage bookings, tables, holidays). |
| `services/guest/` | `auth.service.js` (signup/login/sessions), `portal.service.js` (profile, bookings, preferences, requests), `catalog.data.js` (Mumbai menu data). |
| `services/mcp.service.js` | JSON-RPC 2.0 MCP server (`POST /mcp`) exposing backend tools cleanly to the AI agent. |
| `services/ops.service.js` | Human handoff tickets, call logs, dashboard KPIs, and audit log queries. |
| `services/identity.service.js`, `booking.service.js`, `settings.service.js`, `sms.service.js` | OTP identity verification, clinic slot bookings, settings, and Twilio SMS sender. |

### `ai-agent/` (Python + FastAPI)
| Folder / File | What It Does |
| :--- | :--- |
| `server.py` | FastAPI app setup, CORS, `/`, `/health`, and shared `_run_ws_loop` for `/ws/call` and `/ws/public-call`. |
| `routes/` | `rag.py` (KB upload/view/edit/delete/query), `tts.py` (Neural TTS), `improvement.py` (self-improve), `assistant.py` (config/tools/webhooks), `deps.py` (admin auth). |
| `llm_orchestrator.py` | Core brain: runs multi-turn Gemini/Ollama calls, confirmation gates, truthfulness checks, and parallel MCP tool calls. |
| `llm/` | `gemini.py` (Gemini 2.5 Flash client), `ollama.py` (local free LLM client), `prompts.py` (system instructions & workflows), `tools_schema.py` (tool definitions). |
| `rag/retriever.py`, `semantic_cache.py` | Loads `.md`/`.txt`/`.pdf` knowledge base files, performs semantic search, and caches repeated FAQ answers. |
| `telephony.py`, `voice/media_stream.py` | Twilio Voice webhook and real-time audio streaming pipeline. |
| `improvement_loop.py` | Generates draft KB fixes from failed calls with operator approval & rollback. |

### `restaurant-frontend/src/` (Guest Website · React + Vite)
| Folder / File | What It Does |
| :--- | :--- |
| `hooks/useVoiceConcierge.js` | Manages the entire voice call state: WebSocket, mic listening, barge-in, 60s auto-hangup, and 3-min chat storage. |
| `utils/conciergeAudio.js` | Neural TTS playback with browser fallback, dial tone, timer formatter, and dietary intent detection. |
| `components/concierge/` | `BreathingOrb.jsx`, `LiveCaptions.jsx`, `QrPassCard.jsx`, `ReservationPass.jsx`, `FloorPlan.jsx`, `DietaryMenuPanel.jsx`, `McpInspector.jsx`, `ResortInfoCard.jsx`. |
| `pages/` | `LandingPage.jsx`, `LoginPage.jsx`, `GuestHome.jsx`, `VoiceConciergePage.jsx`, `GuestRequests.jsx`, `GuestProfilePage.jsx`. |

### `frontend/src/` (Admin Host Ledger · React + Vite)
| Folder / File | What It Does |
| :--- | :--- |
| `App.jsx` | Streamlined 6-tab operator sidebar (`Overview`, `Reservations & Check-In`, `Waitlist & Audit`, `Call History`, `Menu & Knowledge`, `Self-Improvement`). |
| `pages/Appointments.jsx` + `components/appointments/` | Reservations table + modular `HostCheckInCard.jsx`, `FloorTablesCard.jsx`, and `HolidaysCard.jsx`. |
| `pages/` | `Dashboard.jsx` (KPIs & cost in ₹), `AuditAndWaitlist.jsx`, `Calls.jsx`, `KnowledgeBase.jsx`, `SelfImprove.jsx`. |

---

## 6. Security, Reliability & Cloud Hosting Summary

- **Zero False Confirmations**: The AI is blocked by prompt + orchestrator guardrails from claiming a booking or cancellation succeeded unless the backend tool returned confirmed status.
- **Strict CORS**: Both `backend` and `ai-agent` allow only trusted Vercel / localhost origins and reject untrusted origins (`400 Disallowed CORS origin`).
- **Mobile-First UI**: Zero horizontal scrolling at 360px/390px (`overflow-x: clip`, CSS-class responsive grids, wrapping badges, 16px mobile inputs).
- **Cloud Hosting**:
  - **Neon**: Managed PostgreSQL database.
  - **Render**: Hosts `backend` (Node `npm start`) and `ai-agent` (Python `uvicorn`, US region so Gemini API is never geo-blocked; exposes `GET /`, `HEAD /`, and `/health` returning `200 OK`).
  - **Vercel**: Hosts `restaurant-frontend` and `frontend` with `vercel.json` SPA rewrites so refreshing any route never 404s.
