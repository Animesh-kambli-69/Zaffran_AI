# Deployment & Phone Number Setup

## 1. Phone number (Twilio)
The agent answers real phone calls through Twilio Programmable Voice. Twilio handles speech-to-text and text-to-speech; the Python agent (`ai-agent/telephony.py`) decides each reply.

1. Create a Twilio account, buy (or verify) a voice-capable number.
2. Put the number in `.env` as `TWILIO_PHONE_NUMBER` (or in the admin **Settings** page).
3. Make the agent reachable over public HTTPS:
   - Production: deploy behind a domain with TLS, set `PUBLIC_BASE_URL=https://agent.example.com`.
   - Local testing: `ngrok http 8002`, then use the ngrok URL as `PUBLIC_BASE_URL`.
4. Twilio Console → Phone Numbers → *your number* → Voice Configuration:
   - **A call comes in**: Webhook, `POST`, `{PUBLIC_BASE_URL}/twilio/voice`
   - **Call status changes**: `POST`, `{PUBLIC_BASE_URL}/twilio/status`
5. Set `TWILIO_AUTH_TOKEN` so every webhook's `X-Twilio-Signature` is verified (requests without a valid signature get 403).
6. Set `HUMAN_TRANSFER_NUMBER` so "talk to a human" dials a real person. If it's empty or nobody answers, the agent says so honestly and logs a callback ticket instead of pretending a transfer happened.

Note: Twilio trial accounts can only call verified numbers and play a trial message.

## 2. Run with Docker
```bash
cp .env.example .env     # fill in values
docker compose up --build -d
```
- Admin UI: http://localhost:3000, Backend: :8000, Agent: :8002.
- Put a reverse proxy (Caddy/nginx) with TLS in front of `agent` (:8002) and `backend` (:8000).

## 3. Production checklist
- [ ] `TWILIO_AUTH_TOKEN` set (webhook signature validation on)
- [ ] `ADMIN_API_KEY` set and `CORS_ORIGIN` restricted to your admin UI origin
- [ ] HTTPS everywhere; admin UI not exposed publicly without auth at the proxy (basic auth/SSO)
- [ ] Persistent volumes for `backend/data.json` and `ai-agent/knowledge_base`
- [ ] Replace the JSON file store with PostgreSQL for multi-instance scale (the data layer is isolated in `backend/db.js`)
- [ ] Upgrade the rule-based orchestrator to an LLM + embeddings RAG for open-ended phrasing (see Limitations)
- [ ] Monitor `/health` on backend and agent

## 4. Known limitations (be aware before going live)
- Conversation logic is rule/keyword based, not an LLM. It handles the scripted workflows reliably but not free-form phrasing; slot choice by spoken slot ID is awkward on phone ("the first one" works).
- Identity check is name + phone number only. For real patient data add OTP/DOB verification.
- Retrieval is keyword/TF-IDF, not semantic embeddings.
- Sessions for phone calls are in memory; running multiple agent replicas needs a shared session store (Redis) or sticky routing.
- Cost figures are estimates from unit prices in `observability/tracker.py`, not Twilio billing.
