# System Architecture — Zaffran & Clay AI Voice Concierge

This document explains **how the entire system fits together**, **what every folder and file does**, and **how a voice call flows from start to finish** in simple, clear terms.

---

## 1. The Big Picture (In 10 Seconds)

The project is split into **4 independent apps** so each one can be developed, scaled, or hosted on its own server:

1. **Guest Website (`restaurant-frontend/`, Port `3001`)** — What diners see. They browse **Zaffran & Clay (Mumbai)**, pick **EN | हिंदी | मराठी | Auto**, tap the breathing orb to speak, watch the live floor plan update, and get a digital reservation pass.
2. **Admin Dashboard (`frontend/`, Port `3000`)** — What restaurant staff see. They upload menu/policy PDFs to the Knowledge Base, inspect call transcripts, view latency/cost KPIs, and manage bookings & webhooks.
3. **AI Voice Brain (`ai-agent/`, Port `8002`)** — Python FastAPI server. It listens over WebSocket, searches approved RAG documents, calls **Gemini** (or free local **Ollama**), enforces safety guardrails, and calls backend tools via **MCP**.
4. **Backend & Database (`backend/`, Port `8000`)** — Node.js Express server + **PostgreSQL**. It is the single source of truth for dining tables, bookings, guest accounts, OTP verification, SMS notifications, and analytics.

> **Core Design Rule:** Static facts (menu, prices, Jain/Halal policies, hours) live in **RAG**. Live changing data (which tables are free, bookings, guest profiles) lives in **PostgreSQL**. The AI never guesses live availability and never claims a booking succeeded without PostgreSQL confirmation.

---

## 2. System Architecture Diagram

```mermaid
flowchart TB
    subgraph Users["1. Frontends (Browser & Phone)"]
        Guest["Guest Website (:3001)\nrestaurant-frontend/\nVoice Orb · EN/HI/MR · Floor Plan"]
        Admin["Admin Dashboard (:3000)\nfrontend/\nKPIs · Call Logs · RAG PDF Upload"]
        Phone["Phone Caller (Optional)\nTwilio Voice / Media Streams"]
    end

    subgraph AI["2. AI Voice Agent (:8002 · Python FastAPI)"]
        Gateway["WebSocket & Telephony Gateway\n/ws/public-call · /ws/call · /twilio/stream"]
        Guard["Orchestrator + Code Guardrails\nReply Guard · Confirmation Gate · Identity Gate"]
        LLM["LLM Engine\nGemini 2.5 Flash/Pro\nor Free Local Ollama"]
        RAG["Grounded RAG\n.md / .txt / .pdf\nCached Embeddings + TF-IDF"]
        Voice["Voice Pipeline (Phone)\nfaster-whisper + edge-tts (Free)\nor Deepgram + Cartesia/ElevenLabs"]
        Sessions["Session Store\nRedis (Prod) / Memory (Dev)"]
    end

    subgraph Core["3. Express Backend & MCP (:8000 · Node.js)"]
        MCP["MCP Server (JSON-RPC 2.0)\nPOST /mcp"]
        REST["REST API\n/api/auth · /api/guest · /api/admin"]
        SMS["Twilio SMS\nOTP & Booking Confirmations"]
        DB[("PostgreSQL (Neon / Prod)\nor PGlite (Local Dev)")]
    end

    Guest <-->|"WebSocket (Voice/Text)"| Gateway
    Guest <-->|"HTTPS REST (Auth, Floor Plan, Menu)"| REST
    Admin <-->|"HTTPS REST (X-Admin-Key)"| REST
    Admin <-->|"HTTPS REST (RAG & Assistant Config)"| Gateway
    Phone <-->|"Twilio Webhooks / Media Stream"| Gateway

    Gateway <--> Guard
    Gateway <--> Voice
    Guard <--> LLM
    Guard <--> RAG
    Guard <--> Sessions
    Guard <-->|"JSON-RPC 2.0 (X-Internal-Key)"| MCP

    MCP <-->|"SQL Transactions (FOR UPDATE)"| DB
    REST <--> DB
    REST --> SMS
```

---

## 3. Complete File Structure (What Every File Does)

```text
Voice assistent proj/
├── README.md                                  # Quick-start guide for the whole repo
├── .gitignore                                 # Ignores .env, node_modules, .venv, dist, caches
│
├── backend/                                   # NODE.JS + EXPRESS + POSTGRESQL (Port 8000)
│   ├── .env.example                           # Backend-only env vars (DATABASE_URL, keys, Twilio SMS)
│   ├── package.json                           # Scripts: npm run dev, npm start, npm test
│   ├── Dockerfile                             # Standalone container image for backend
│   ├── src/
│   │   ├── server.js                          # Entry point: runs migrations, starts HTTP server
│   │   ├── app.js                             # Express app, CORS (localhost + CORS_ORIGIN), headers
│   │   ├── db/
│   │   │   ├── index.js                       # Connects to PostgreSQL (pg) or local PGlite
│   │   │   ├── schema.js                      # All SQL tables, unique double-booking indexes, zones
│   │   │   └── seed-restaurant.js             # Seeds Zaffran & Clay (Mumbai) tables, guests & bookings
│   │   ├── middleware/
│   │   │   ├── auth.js                        # Checks X-Admin-Key (admin) & X-Internal-Key (agent)
│   │   │   ├── asyncHandler.js                # Clean async error wrapper for Express routes
│   │   │   └── errorHandler.js                # Maps HttpError to clean JSON responses
│   │   ├── routes/
│   │   │   ├── index.js                       # Mounts all route modules
│   │   │   ├── mcp.routes.js                  # POST /mcp (JSON-RPC 2.0 Model Context Protocol)
│   │   │   ├── guest.routes.js                # /api/auth/* & /api/guest/* (login, floor-plan, menu, bookings)
│   │   │   ├── admin.routes.js                # /api/admin/* (slots, clinic & restaurant bookings)
│   │   │   ├── calls.routes.js                # /api/calls (save & list call transcripts + tool logs)
│   │   │   ├── handoffs.routes.js             # /api/handoffs (human escalation tickets)
│   │   │   ├── settings.routes.js             # /api/settings (clinic/restaurant name, greeting, phone)
│   │   │   ├── stats.routes.js                # /api/stats (P95 latency, resolution rate, cost/call)
│   │   │   ├── audit.routes.js                # /api/audit (security & booking audit trail)
│   │   │   └── health.routes.js               # GET /health (DB ping & service status)
│   │   ├── services/
│   │   │   ├── index.js                       # Core booking, 90-min overlap check, OTP, handoff & stats logic
│   │   │   ├── guest.service.js               # Guest auth (scrypt), preferences, Indian menu catalog
│   │   │   ├── mcp.service.js                 # MCP tool schemas & JSON-RPC 2.0 dispatcher
│   │   │   └── sms.service.js                 # Sends Twilio SMS (or console log in dev)
│   │   └── utils/
│   │       ├── crypto.js                      # sha256 & timing-safe comparison
│   │       └── httpError.js                   # Typed HTTP error class
│   └── tests/
│       └── services.test.js                   # 13 automated PostgreSQL, OTP & MCP edge-case tests
│
├── ai-agent/                                  # PYTHON + FASTAPI + LLM + RAG (Port 8002)
│   ├── .env.example                           # Agent-only env vars (GEMINI_API_KEY / OLLAMA, Redis, Twilio)
│   ├── requirements.txt                       # FastAPI, uvicorn, httpx, pypdf, redis, faster-whisper, edge-tts
│   ├── pytest.ini                             # Pytest configuration
│   ├── Dockerfile                             # Standalone container image for AI agent
│   ├── server.py                              # FastAPI app: /ws/public-call, /ws/call, /api/rag/*, /api/assistant/*
│   ├── llm_orchestrator.py                    # Multi-turn LLM tool loop + Reply Guard + Confirmation Gate
│   ├── session.py                             # SessionState dataclass (identity, history, mutations, known IDs)
│   ├── session_store.py                       # RedisStore (prod) / MemoryStore (dev) for shared call state
│   ├── config_store.py                        # Saves assistant persona, custom HTTP tools & event webhooks
│   ├── telephony.py                           # Twilio Voice webhooks (/twilio/voice, /gather, /status)
│   ├── llm/
│   │   ├── gemini.py                          # Async Gemini REST client (function calling + embeddings)
│   │   ├── ollama.py                          # Zero-API-key local Ollama client (chat + embeddings)
│   │   ├── prompts.py                         # System prompts (Multilingual Zaffran & Clay + Clinic)
│   │   └── tools_schema.py                    # JSON schemas for all LLM-callable tools
│   ├── rag/
│   │   └── retriever.py                       # Loads .md/.txt/.pdf, caches embeddings, TF-IDF fallback
│   ├── voice/
│   │   ├── audio.py                           # Pure-Python G.711 mu-law <-> PCM16 codec & RMS VAD
│   │   ├── stt.py                             # Deepgram Nova-2 OR free local faster-whisper
│   │   ├── tts.py                             # Cartesia / ElevenLabs OR free edge-tts neural voices
│   │   └── media_stream.py                    # /twilio/stream WebSocket with instant barge-in (`clear`)
│   ├── tools/
│   │   └── client.py                          # Async MCP JSON-RPC client calling backend POST /mcp
│   ├── observability/
│   │   └── tracker.py                         # Tracks P95 latency, tokens, TTS chars & cost per call
│   ├── knowledge_base/                        # Approved RAG documents (auto-indexed on startup)
│   │   ├── restaurant_kb.md                   # Zaffran & Clay menu (₹), Jain/Halal tags, dining zones
│   │   ├── faqs.md                            # Jain, Halal, gluten-free & valet parking FAQs
│   │   ├── hours_and_locations.md             # 14 Pali Hill Rd, Bandra West, Mumbai + IST hours
│   │   └── policies.md                        # Dress code, cancellation & Maharaja Alcove policies
│   └── tests/                                 # 34 automated agent, guardrail, RAG & telephony tests
│
├── restaurant-frontend/                       # STANDALONE GUEST WEBSITE (Port 3001 · React + Tailwind)
│   ├── .env.example                           # VITE_BACKEND_URL & VITE_AGENT_URL
│   ├── package.json & vite.config.js          # Vite + React + Tailwind v4 on port 3001
│   ├── Dockerfile                             # Nginx production container
│   └── src/
│       ├── App.jsx & AuthContext.jsx          # Router & Guest JWT/Bearer session context
│       ├── lib/api.js                         # REST helper & /ws/public-call URL builder
│       ├── components/
│       │   ├── layout/Navbar.jsx              # Glassmorphic top bar for Landing & Login
│       │   ├── layout/GuestLayout.jsx         # Editorial portal header & navigation tabs
│       │   └── concierge/
│       │       ├── BreathingOrb.jsx           # Web Audio API reactive mic orb + barge-in trigger
│       │       ├── FloorPlan.jsx              # 4-zone live PostgreSQL floor plan (M1-M2, C1-C2, S1, A1)
│       │       ├── ReservationPass.jsx        # Apple Wallet-style pass + one-click .ics calendar export
│       │       ├── CategoryChips.jsx          # Menu category filter pills
│       │       └── ResortInfoCard.jsx         # Menu dish & policy cards
│       └── pages/
│           ├── LandingPage.jsx                # Looping video hero, Zaffran AI headline & marquee
│           ├── LoginPage.jsx                  # Guest Sign In, Sign Up & 1-Click Demo Login
│           ├── GuestHome.jsx                  # Greeting, upcoming table, dynamic offer & menu guide
│           ├── VoiceConciergePage.jsx         # Split-view Concierge Desk (EN/HI/MR + Floor Plan + Menu)
│           ├── GuestRequests.jsx              # Live confirmed reservations + special dining requests
│           └── GuestProfilePage.jsx           # Profile, editable dietary preferences & password modal
│
├── frontend/                                  # ADMIN DASHBOARD (Port 3000 · React + Vite)
│   ├── .env.example                           # VITE_BACKEND_URL & VITE_AGENT_URL
│   ├── Dockerfile                             # Nginx production container
│   └── src/
│       ├── App.jsx & api.js                   # Admin navigation + 401 Admin Sign In modal
│       └── pages/
│           ├── Dashboard.jsx                  # Live KPIs vs targets (completion %, P95, cost/call)
│           ├── Calls.jsx                      # Full call logs, redacted transcripts & tool traces
│           ├── Appointments.jsx               # View, book & cancel appointments
│           ├── KnowledgeBase.jsx              # Drag-and-drop .md/.txt/.pdf RAG uploader & live tester
│           ├── AssistantConfig.jsx            # Edit persona, voice, custom HTTP tools & webhooks
│           ├── VoiceConsole.jsx               # Developer voice test console + fault injection
│           └── Settings.jsx                   # Phone number, transfer number, greeting & handoffs
│
└── docs/                                      # Documentation (README, architecture, project-plan, procedures, deployment)
```

---

## 4. End-to-End Voice Booking Flow (Step by Step)

```mermaid
sequenceDiagram
    participant G as Guest (Browser :3001)
    participant A as AI Agent (:8002)
    participant L as Gemini / Ollama
    participant M as Express MCP (:8000)
    participant D as PostgreSQL (Neon)

    G->>A: Speaks in EN/HI/MR: "Book Table M2 for 4 tomorrow at 8 PM"
    A->>L: System prompt + conversation + tool schemas
    L-->>A: Tool call: check_table_availability(party_size=4, time="...+05:30", zone="main_hall")
    A->>M: POST /mcp (restaurant_check_availability)
    M->>D: Check capacity >= 4 & no 90-min overlap
    D-->>M: Table M2 available
    M-->>A: { available: true, tables: [M2] }
    A->>L: Tool result
    L-->>A: "Table M2 in the Main Dining Hall is open for 4 at 8 PM. Shall I reserve it?"
    A-->>G: Streams reply -> Browser speaks + Floor Plan highlights M2

    G->>A: "Yes, please book it"
    A->>L: Caller confirmed
    L-->>A: Tool call: create_table_booking(table_id, name, phone, party_size=4, time)
    A->>M: POST /mcp (restaurant_create_booking)
    M->>D: BEGIN -> SELECT FOR UPDATE -> INSERT -> COMMIT (TBL-12)
    D-->>M: Confirmed TBL-12
    M-->>A: { status: "confirmed", booking_id: "TBL-12" }
    A->>A: Reply Guard verifies TBL-12 came from backend
    A-->>G: "Namaste! Your table M2 is confirmed. Code TBL-12." -> Shows Digital Pass (.ics)
```

---

## 5. Key Safety & Engineering Guarantees

| Guarantee | How It Is Enforced in Code |
| :--- | :--- |
| **Zero False Confirmations** | `llm_orchestrator.py` (`_guard`) scans every LLM reply before speaking. If it mentions a booking ID (`TBL-X` / `BK-XXXX`) or claims a booking/cancellation that no backend tool confirmed, the reply is **blocked and regenerated**. |
| **Zero Hallucinated Prices** | Any `₹` or `$` amount in the AI's reply must match a price returned by `search_knowledge_base` in the current session, or the Reply Guard blocks it. |
| **Zero Double-Bookings** | `backend/src/services/index.js` uses PostgreSQL `SELECT ... FOR UPDATE` row locks, a 90-minute overlap query, and a database-level unique index (`uniq_table_time_active`). |
| **Instant Barge-In** | On the browser, tapping the Breathing Orb or speaking cancels `speechSynthesis` and sends `barge_in`. On phone calls (`media_stream.py`), RMS VAD cancels in-flight TTS and sends Twilio's `clear` event. |
| **Independent Hosting** | Every folder (`backend/`, `ai-agent/`, `frontend/`, `restaurant-frontend/`) has its own `.env.example`, `Dockerfile`, and `CORS_ORIGIN` / API-key boundaries. |
