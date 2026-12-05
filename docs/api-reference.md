# API, WebSocket & MCP Reference

Complete reference for every REST endpoint, WebSocket protocol, and Model Context Protocol (MCP) tool exposed by `backend/` (`:8000`) and `ai-agent/` (`:8002`).

---

## 1. Authentication Headers

| Header | Used By | Controlled By |
| :--- | :--- | :--- |
| `X-Admin-Key` | Admin Dashboard (`frontend/`) → `backend` & `ai-agent` | `ADMIN_API_KEY` |
| `X-Internal-Key` | AI Agent (`ai-agent/`) → `backend` (`/mcp`, `/api/calls`, `/api/settings`) | `INTERNAL_API_KEY` |
| `Authorization: Bearer <token>` | Guest Website (`restaurant-frontend/`) → `backend` (`/api/guest/*`) | Issued by `/api/auth/login` |

*(In local development, leaving `ADMIN_API_KEY` / `INTERNAL_API_KEY` blank disables key enforcement.)*

---

## 2. Express Backend REST API (`http://127.0.0.1:8000`)

### Public & Guest Portal Routes (`/api/auth/*`, `/api/guest/*`)

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Database ping (`SELECT 1`) and DB mode (`postgres` / `pglite`). |
| `POST` | `/api/auth/register` | Public | Register a new guest (`name`, `email`, `phone`, `password`). |
| `POST` | `/api/auth/login` | Public | Sign in and receive a 14-day Bearer session token. |
| `POST` | `/api/auth/logout` | Bearer | Revoke current guest session token. |
| `GET` | `/api/auth/me` | Bearer | Fetch current guest profile, preferences & upcoming table. |
| `POST` | `/api/auth/change-password` | Bearer | Update guest password (`currentPassword`, `newPassword`). |
| `GET` | `/api/guest/resort-info` | Public | Returns Zaffran & Clay ₹-priced Indian menu & dining zone catalog. |
| `GET` | `/api/guest/floor-plan` | Public | Returns all `dining_tables` (`M1`–`M2`, `C1`–`C2`, `S1`, `A1`) with live booking status. |
| `GET` | `/api/guest/availability` | Public | Check open tables (`party_size`, `reservation_time`, optional `zone`). |
| `GET` | `/api/guest/profile` | Bearer | Guest profile + preferences + upcoming reservation. |
| `GET` / `POST` / `DELETE` | `/api/guest/preferences[/:id]` | Bearer | List, add, or remove dietary/seating preferences. |
| `GET` / `POST` | `/api/guest/bookings` | Bearer | List guest's table reservations or create a new one. |
| `GET` / `POST` | `/api/guest/service-requests` | Bearer | List or submit special dining/allergy/celebration requests. |

### Admin & Internal Routes

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/mcp` | `X-Internal-Key` | Model Context Protocol (JSON-RPC 2.0) `tools/list` and `tools/call`. |
| `GET` / `PUT` | `/api/settings` | Internal / Admin | Read or update restaurant/clinic name, phone, transfer number & greeting. |
| `POST` / `GET` | `/api/calls` | Internal / Admin | Record or list call logs (with redacted transcripts & latency). |
| `GET` / `PATCH` | `/api/handoffs[/:id]` | Admin / Internal | List human escalation tickets or update `transfer_status`. |
| `GET` | `/api/stats` | Admin | Aggregate KPIs: task completion %, P95 latency, cost/resolved call, transfer rate. |
| `GET` | `/api/audit` | Admin | Latest 200 security & booking audit events. |
| `GET` | `/api/admin/slots` | Admin | List upcoming clinic slots. |
| `GET` / `POST` | `/api/admin/bookings` | Admin | List or manually create clinic bookings. |
| `POST` | `/api/admin/bookings/:id/cancel` | Admin | Staff cancellation of a clinic booking. |
| `GET` | `/api/admin/restaurant/bookings` | Admin | List all Zaffran & Clay table reservations. |

---

## 3. MCP JSON-RPC 2.0 Tools (`POST /mcp`)

Request envelope:
```json
{ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": "restaurant_check_availability", "arguments": { "party_size": 4, "reservation_time": "2026-12-05T20:00:00+05:30", "zone": "main_hall" } } }
```

| Tool Name | Required Arguments | Optional Arguments |
| :--- | :--- | :--- |
| `restaurant_check_availability` | `party_size`, `reservation_time` (ISO 8601) | `zone` (`main_hall`, `courtyard`, `spice_counter`, `maharaja_alcove`) |
| `restaurant_create_booking` | `table_id`, `customer_name`, `customer_phone`, `party_size`, `reservation_time` | `special_requests` |
| `restaurant_cancel_booking` | `booking_id` (`TBL-X`), `customer_phone` | — |
| `calendar_list_slots` | — | `date_str`, `service_type`, `limit` |
| `identity_start` | `full_name`, `phone_number`, `date_of_birth` | — |
| `identity_confirm_otp` | `phone_number`, `code` (6 digits) | — |
| `booking_list_mine` | `verification_token` | — |
| `booking_create` | `slot_id`, `full_name`, `phone_number` | `date_of_birth`, `verification_token` |
| `booking_reschedule` | `booking_id`, `new_slot_id`, `verification_token` | — |
| `booking_cancel` | `booking_id`, `verification_token` | `reason` |
| `support_create_handoff_ticket` | `call_id`, `reason`, `summary` | `customer_phone`, `transfer_status` |

---

## 4. Python AI Agent API & WebSockets (`http://127.0.0.1:8002`)

### REST Endpoints

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | LLM status, model, RAG mode (`semantic`/`keyword`), Redis status & voice providers. |
| `GET` | `/api/rag/documents` | `X-Admin-Key` | List indexed `.md`/`.txt`/`.pdf` knowledge base files & chunk counts. |
| `POST` | `/api/rag/documents` | `X-Admin-Key` | Upload text (`content`) or base64 PDF (`content_base64`) and re-index immediately. |
| `DELETE` | `/api/rag/documents/{filename}` | `X-Admin-Key` | Delete a document and re-index RAG. |
| `POST` | `/api/rag/query` | `X-Admin-Key` | Test live RAG retrieval with confidence score & anti-hallucination check. |
| `GET` / `PUT` | `/api/assistant/config` | `X-Admin-Key` | Read or update assistant name, persona, temperature, tags & free `edge-tts` voice. |
| `POST` / `DELETE` | `/api/assistant/tools[/{id}]` | `X-Admin-Key` | Register or remove custom external HTTP tools. |
| `POST` / `DELETE` | `/api/assistant/webhooks[/{id}]` | `X-Admin-Key` | Register, remove, or test (`/{id}/test`) post-call event webhooks. |
| `POST` | `/twilio/voice`, `/twilio/gather`, `/twilio/transfer-result`, `/twilio/status` | Twilio Signature | Twilio Programmable Voice webhook endpoints. |

### WebSocket Endpoints

- **`ws://127.0.0.1:8002/ws/public-call?guest_name=...&guest_phone=...`** — Public Guest Voice Concierge (`restaurant-frontend/`).
- **`ws://127.0.0.1:8002/ws/call?key=<ADMIN_API_KEY>`** — Admin Test Console (`frontend/`, supports `simulate_fault`).
- **`wss://<PUBLIC_BASE_URL>/twilio/stream`** — Bidirectional Twilio Media Streams audio WebSocket (8kHz μ-law + VAD barge-in).

#### Browser WebSocket Message Protocol
- **Client → Server**:
  - `{"type": "user_turn", "text": "Book Table M2 for 4 tomorrow at 8 PM"}`
  - `{"type": "barge_in"}`
- **Server → Client**:
  - `{"type": "session_started", "call_id": "CALL-...", "mode": "llm", "greeting": "Namaste!..."}`
  - `{"type": "agent_chunk", "chunk_index": 0, "text": "...", "is_final": true}`
  - `{"type": "turn_complete", "reply": "...", "workflow": "book", "tool_events": [...], "metrics": {...}}`
