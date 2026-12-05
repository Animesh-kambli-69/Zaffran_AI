# Project Structure, Database Schema & Workflows

## 1. Repository Layout

```text
Voice assistent proj/
├── backend/                     # Express + PostgreSQL + MCP Server (Port 8000)
│   ├── src/
│   │   ├── app.js               # Express app, CORS, security headers
│   │   ├── server.js            # Startup, migrations, graceful shutdown
│   │   ├── db/
│   │   │   ├── index.js         # PostgreSQL (pg) / PGlite abstraction
│   │   │   ├── schema.js        # Normalized tables, indexes, constraints
│   │   │   └── seed-restaurant.js # Zaffran & Clay (Mumbai) seed script
│   │   ├── routes/              # admin, guest, auth, mcp, calls, stats, audit, settings
│   │   └── services/            # index.js, guest.service.js, mcp.service.js, sms.service.js
│   ├── tests/services.test.js   # 13 automated PostgreSQL & MCP tests
│   └── .env.example
├── ai-agent/                    # Python FastAPI Voice Agent (Port 8002)
│   ├── server.py                # /ws/public-call, /ws/call, /api/rag/*, /api/assistant/*
│   ├── llm_orchestrator.py      # Tool-calling loop + Reply Guard + Confirmation Gate
│   ├── config_store.py          # Assistant profile, custom HTTP tools, event webhooks
│   ├── telephony.py             # Twilio Voice webhooks (speech + DTMF + signature check)
│   ├── session.py & session_store.py # Redis / Memory shared call sessions
│   ├── llm/                     # gemini.py, ollama.py, prompts.py, tools_schema.py
│   ├── rag/retriever.py         # Semantic embeddings + TF-IDF + PDF/MD/TXT loader
│   ├── voice/                   # Twilio Media Streams + free faster-whisper & edge-tts
│   ├── knowledge_base/          # Zaffran & Clay RAG docs (restaurant_kb.md, faqs.md, etc.)
│   └── .env.example
├── frontend/                    # React JSX Admin Dashboard (Port 3000)
│   └── src/pages/               # Dashboard, Calls, Appointments, KnowledgeBase, AssistantConfig, VoiceConsole, Settings
├── restaurant-frontend/         # Standalone Zaffran & Clay Guest Website (Port 3001)
│   └── src/pages/               # LandingPage, LoginPage, GuestHome, VoiceConciergePage, GuestRequests, GuestProfilePage
└── docs/                        # Documentation
```

---

## 2. PostgreSQL Database Tables

- **`dining_tables`**: `id`, `table_number` (`M1`, `M2`, `C1`, `C2`, `S1`, `A1`), `capacity`, `zone` (`main_hall`, `courtyard`, `spice_counter`, `maharaja_alcove`).
- **`restaurant_bookings`**: `id`, `table_id`, `customer_name`, `customer_phone`, `party_size`, `reservation_time`, `duration_minutes` (90), `status` (`confirmed` | `cancelled`), `special_requests` — protected by `uniq_table_time_active`.
- **`guest_users`**, **`guest_sessions`**, **`guest_preferences`**, **`guest_service_requests`**: Guest accounts, scrypt password hashes, dietary/seating preferences, and special dining requests.
- **`customers`**, **`slots`**, **`appointments`**, **`otp_challenges`**, **`verified_sessions`**, **`verify_failures`**: Clinic appointment workflows with DOB + 6-digit SMS OTP verification.
- **`call_logs`**, **`handoff_tickets`**, **`settings`**, **`audit_log`**: Full call transcripts (with redacted PII), P95 latency, cost metrics, human escalations, and audit trail.

---

## 3. Registered MCP Tools (`POST /mcp`)

| MCP Tool | Purpose | Key Guardrails |
| :--- | :--- | :--- |
| `restaurant_check_availability` | Check open tables by `party_size`, ISO `reservation_time`, and optional `zone` | Rejects past/invalid dates; checks 90-min overlap; explains max table capacity (8). |
| `restaurant_create_booking` | Reserve a table (`TBL-X`) and send confirmation SMS | Transactional `FOR UPDATE` lock, capacity check, 90-min conflict check (`409`). |
| `restaurant_cancel_booking` | Cancel `TBL-X` by booking ID + phone number | Verifies phone ownership, updates status, logs audit, sends cancellation SMS. |
| `calendar_list_slots` | List open clinic appointment slots | Excludes past dates and booked slots. |
| `identity_start` & `identity_confirm_otp` | Verify Name + Phone + DOB → 6-digit SMS OTP | Generic error on mismatch; locks after 5 failures; issues short-lived token. |
| `booking_list_mine` / `booking_create` / `booking_reschedule` / `booking_cancel` | Manage verified clinic appointments | Requires valid `verification_token` and two-turn confirmation. |
| `support_create_handoff_ticket` | Escalate to human host/specialist with summary | Logs ticket + schedules callback fallback if live transfer fails. |

---

## 4. End-to-End Workflows

### Workflow 1: Multilingual Restaurant Table Booking (EN / HI / MR / Hinglish)
1. Guest selects **EN | हिंदी | मराठी | Auto** on **Zaffran & Clay** (`:3001/guest/concierge`) and speaks: *"आज रात 8 बजे 4 लोगों के लिए टेबल बुक करें"* or *"Table for 4 tonight at 8 PM"*.
2. AI converts the spoken time to standardized IST ISO (`YYYY-MM-DDT20:00:00+05:30`) and calls `restaurant_check_availability`.
3. Floor Plan highlights the available table (e.g., `M2` or `C1`). AI confirms details in the guest's language.
4. Guest confirms → AI calls `restaurant_create_booking` → PostgreSQL commits `TBL-X` → Confirmation SMS sent → **Apple Wallet-style Digital Reservation Pass** appears with `.ics` calendar export.

### Workflow 2: Grounded Menu & Dietary Q&A (Zero Hallucinations)
1. Guest asks *"Jain food options kya hain?"* or *"What is the price of Dal Bukhara?"*.
2. AI calls `search_knowledge_base` → retrieves approved `restaurant_kb.md` chunks (`₹620`, Jain available).
3. Right-side drawer automatically filters and highlights matching **Jain / Pure Veg / Halal / Gluten-Free** dishes.
4. Out-of-scope questions return no chunks → AI politely declines to guess and offers a human host.

### Workflow 3: Cancel Table Reservation
1. Guest says *"Cancel my reservation TBL-5"* (or taps **Cancel** on the Digital Reservation Pass).
2. AI calls `restaurant_cancel_booking` with `booking_id` and `customer_phone`.
3. Backend verifies ownership, marks `cancelled`, releases the table on the Floor Plan, and texts confirmation.

### Workflow 4: Human Handoff & Failure Recovery
1. Triggered when a guest asks for a human, requests a party larger than 8, or hits a backend timeout/error.
2. AI never claims a booking succeeded on error; it logs a `handoff_tickets` record with a concise summary and either transfers live or schedules a callback.
