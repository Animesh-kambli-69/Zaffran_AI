# AI Voice Concierge & Restaurant Receptionist — Documentation

Welcome to the documentation for **Zaffran & Clay (Bandra West, Mumbai)** — a production-ready, multilingual AI Voice Receptionist and Admin Platform built with **Node.js (Express + PostgreSQL + MCP)**, **Python (FastAPI + Gemini/Ollama + RAG)**, and two independent **React JSX (Vite)** frontends.

---

## Documentation Index

| Document | What's Inside |
| :--- | :--- |
| [architecture.md](architecture.md) | Simple end-to-end architecture, Mermaid diagrams, complete file tree, and safety guardrails. |
| [api-reference.md](api-reference.md) | Complete REST API, WebSocket message protocol, and MCP JSON-RPC 2.0 tool reference. |
| [project-plan.md](project-plan.md) | Repository layout, PostgreSQL schema, all MCP tools, and step-by-step caller workflows. |
| [procedures.md](procedures.md) | Step-by-step runbooks: local setup, per-folder `.env`, seeding PostgreSQL, RAG PDF upload, testing, and deployment. |
| [deployment.md](deployment.md) | Production deployment checklist and Twilio phone number setup. |
| [problem-statement.md](problem-statement.md) | Original campaign brief, functional scope, and performance targets. |

---

## The 4 Independent Services

| Folder | Stack | Port (Local) | Purpose |
| :--- | :--- | :--- | :--- |
| `backend/` | Node.js + Express + PostgreSQL (`pg` / `PGlite`) | `8000` | Deterministic REST API, MCP JSON-RPC 2.0 server (`/mcp`), Guest Auth, Table & Clinic Bookings, SMS notifications, and Analytics. |
| `ai-agent/` | Python + FastAPI + Gemini / Ollama | `8002` | Real-time WebSocket voice runtime (`/ws/public-call`, `/ws/call`), Semantic RAG (`.md`/`.txt`/`.pdf`), Twilio Media Streams, and code-enforced safety guardrails. |
| `frontend/` | React JSX + Vite | `3000` | **Admin Dashboard**: KPIs, Call Logs, Appointments, RAG Knowledge Base (PDF/MD upload), Assistant & Webhooks, Test Console, and Settings. |
| `restaurant-frontend/` | React JSX + Vite + Tailwind CSS | `3001` | **Guest Website (Zaffran & Clay)**: Video landing page, Guest Login, Editorial Concierge Desk with Breathing Orb, EN/HI/MR/Hinglish voice, Live Floor Plan, Smart Dietary Menu, and Digital Reservation Pass (`.ics`). |
