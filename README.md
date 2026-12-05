# Zaffran & Clay — AI Voice Concierge & Restaurant Receptionist

A production-ready, multilingual **AI Voice Restaurant Receptionist & Admin Platform** for **Zaffran & Clay (Bandra West, Mumbai)**. Guests can speak naturally in **English (`en-IN`), Hindi (`hi-IN`), Marathi (`mr-IN`), or Hinglish** to explore the ₹-priced Indian menu, filter Jain/Pure Veg/Halal/Gluten-Free dishes, view a live PostgreSQL floor plan, and book or cancel tables—backed by **Model Context Protocol (MCP)** tools and code-enforced safety guardrails.

---

## The Big Picture (In 10 Seconds)

| Folder | Stack | Local Port | What It Does |
| :--- | :--- | :---: | :--- |
| **`restaurant-frontend/`** | React JSX + Vite + Tailwind | `3001` | **Guest Website**: Video landing page, Guest Login, Editorial Concierge Desk with reactive Breathing Orb, EN/HI/MR/Hinglish voice, Live 4-Zone Floor Plan, Smart Dietary Menu, and Digital Reservation Pass (`.ics`). |
| **`frontend/`** | React JSX + Vite | `3000` | **Admin Dashboard**: Live KPIs, Call Logs & Transcripts, Appointments, RAG Knowledge Base (`.md`/`.txt`/`.pdf` upload), Assistant & Webhooks config, Test Console, and Settings. |
| **`ai-agent/`** | Python + FastAPI | `8002` | **AI Voice Brain**: WebSocket voice runtime (`/ws/public-call`, `/ws/call`), Gemini or free local Ollama LLM, Semantic RAG, Twilio Media Streams (`faster-whisper` + `edge-tts`), Redis sessions, and Reply/Confirmation Guardrails. |
| **`backend/`** | Node.js + Express + PostgreSQL | `8000` | **Backend & MCP Server**: Deterministic REST API, JSON-RPC 2.0 MCP server (`POST /mcp`), 90-minute overlap & `FOR UPDATE` double-booking protection, Guest Auth, OTP verification, and Twilio SMS confirmations. |
| **`docs/`** | Markdown + Mermaid | — | Full documentation: [Architecture](docs/architecture.md), [API & MCP Reference](docs/api-reference.md), [Project Plan](docs/project-plan.md), [Procedures](docs/procedures.md), [Deployment](docs/deployment.md). |

---

## Quick Start (Local Development)

Each service has its own `.env.example` so you can deploy them on separate servers.

### 1. Express Backend + PostgreSQL (`:8000`)
```powershell
cd backend
copy .env.example .env      # Set DATABASE_URL (or leave blank for local PGlite)
npm install
node --env-file-if-exists=.env src/db/seed-restaurant.js   # Seeds Mumbai tables & demo guest
npm run dev
```

### 2. Python AI Voice Agent (`:8002`)
```powershell
# From project root (uses .venv)
copy ai-agent\.env.example ai-agent\.env   # Set GEMINI_API_KEY (or OLLAMA_MODEL for zero API key)
.\.venv\Scripts\uvicorn.exe server:app --app-dir ai-agent --host 127.0.0.1 --port 8002 --reload
```

### 3. Admin Dashboard (`:3000`)
```powershell
cd frontend
copy .env.example .env      # VITE_BACKEND_URL=http://127.0.0.1:8000, VITE_AGENT_URL=http://127.0.0.1:8002
npm install
npm run dev
```

### 4. Zaffran & Clay Guest Website (`:3001`)
```powershell
cd restaurant-frontend
copy .env.example .env      # VITE_BACKEND_URL=http://127.0.0.1:8000, VITE_AGENT_URL=http://127.0.0.1:8002
npm install
npm run dev
```

- **Guest Site**: http://localhost:3001 *(Demo Login: `aarav@zaffranandclay.in` / `password123`)*
- **Admin UI**: http://localhost:3000
- **Agent Health**: http://127.0.0.1:8002/health

---

## Automated Tests

```powershell
# Backend PostgreSQL, OTP & MCP restaurant edge-case tests (13 tests)
npm --prefix backend test

# Python AI Agent, Reply Guard, Semantic RAG & Telephony tests (34 tests)
.\.venv\Scripts\pytest.exe -c ai-agent/pytest.ini -q
```
