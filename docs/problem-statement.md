# Campaign Brief & Problem Statement

## Problem Statement

Build an **AI-powered Voice Agent** that can interact with users through natural conversations, understand their intent, and efficiently handle tasks such as appointment booking and related queries while remaining **fast, reliable, and cost-effective**.

---

## Detailed Brief

The challenge is to build a **production-minded AI voice agent** — not merely a chatbot that speaks. Your agent should understand callers, retrieve accurate business information from a knowledge base, execute real workflows through APIs, verify that actions succeeded, recover gracefully from errors, and hand off to a human with context when necessary. It must **never** invent information or claim an action succeeded without backend confirmation.

### Core Lifecycle Pillars

| Step | Pillar | Description |
| :--- | :--- | :--- |
| **01** | **Understand** | Recognize natural speech, intent, interruptions (barge-in), and multi-turn context. |
| **02** | **Act** | Query approved knowledge bases and execute real booking/rescheduling/cancellation APIs. |
| **03** | **Verify** | Confirm backend success before speaking — **zero false booking confirmations**. |
| **04** | **Recover** | Handle API timeouts, unavailable slots, and failed transfers gracefully. |
| **05** | **Improve** | Measure latency, cost per resolved call, and regression-test edge cases. |

---

## Functional Scope: Required Agent Capabilities

1. **Core Voice — Natural Voice & Barge-In**
   - Accept inbound voice (telephony or real-time browser WebRTC).
   - Stream responses for low first-audio latency.
   - Stop speaking immediately when the caller interrupts (barge-in).

2. **Grounded AI — Knowledge Base & Intent**
   - Answer business queries using approved knowledge sources (RAG/docs) without hallucinating unsupported answers.

3. **Tool Calling — Real Workflow Execution**
   - Complete at least **3 end-to-end workflows** (e.g., book, reschedule, cancel appointments) backed by deterministic APIs and database persistence.

4. **Safety — Safety & Identity Verification**
   - Verify caller identity before modifying records.
   - Ask for explicit confirmation before destructive changes.
   - Never claim success without backend confirmation.

5. **Resilience — Human Handoff & Recovery**
   - Escalate to a human agent with a concise call summary.
   - Offer a clear fallback if APIs time out or transfers fail.

6. **Metrics — Cost & Latency Observability**
   - Track turn latency, token/TTS usage, and compute **Cost per Successfully Resolved Call** with logs and traces.

7. **MCP — MCP Tool Integration**
   - Be capable of calling **Model Context Protocol (MCP)** tools to securely receive context and share structured data across external services.

---

## Technical Blueprint

### Modular Voice Pipeline — 6 Core Layers

1. **Caller Interface & Audio**: Receive/deliver audio & manage session lifecycle *(Browser WebRTC, Phone / SIP gateway, real-time media)*.
2. **Speech Input (STT + VAD)**: Speech recognition, voice activity & semantic turn detection *(Deepgram or equivalent streaming STT + VAD)*.
3. **Agent Orchestration**: Intent, conversation state, policy, model routing *(LiveKit Agents, Pipecat, or custom modular runtime)*.
4. **Knowledge & Tool Execution**: Approved facts retrieval + deterministic backend APIs *(RAG / Document store + Booking, CRM, Messaging APIs)*.
5. **Speech Output (TTS)**: Generate & stream natural audio with barge-in support *(Cartesia, ElevenLabs, or equivalent low-latency TTS)*.
6. **Quality & Observability**: Trace calls, evaluate scenarios, monitor latency & cost *(Call transcripts, tool logs, regression suite, cost tracker)*.

### Suggested Technology Choices (Platform-Agnostic)

- **Voice-Agent Runtime**: LiveKit Agents or Pipecat (modular real-time voice pipelines).
- **Speech-to-Text (STT)**: Deepgram or equivalent streaming STT (evaluate recognition quality, languages, and streaming latency).
- **LLM & Routing**: Fast general model + optional stronger model (route routine turns to fast models and complex turns to stronger ones).
- **Text-to-Speech (TTS)**: Cartesia, ElevenLabs, or equivalent (compare naturalness, first-audio latency, and cost per minute).
- **Data & Sandbox APIs**: PostgreSQL + Mock Calendar / CRM / Messaging APIs (keep business rules deterministic and testable).

---

## Expected Deliverables & Performance Targets

### Team Deliverables

- [ ] A working AI voice agent with a live or recorded demonstration.
- [ ] Source code repository with clear setup instructions.
- [ ] A working business knowledge base and connected sandbox tools.
- [ ] At least three complete business workflows (e.g., book, reschedule, cancel).
- [ ] A simulated caller test suite + demonstration of at least one failure & recovery.
- [ ] A performance & cost report (including **Cost per Successfully Resolved Call**).
- [ ] A short architecture explanation and description of latency/cost optimizations.

### Suggested Performance Targets

| Metric | Criteria | Target |
| :--- | :--- | :--- |
| **Task Completion** | Across agreed main caller scenarios | **≥ 85%** |
| **False Booking Confirmations** | Claiming booking without backend confirmation is a critical failure | **0** |
| **Unsupported Hallucinations** | Tested against questions outside the knowledge base | **≤ 2%** |
| **P95 Turn Latency** | End-of-user-turn to first agent audio response | **≤ 2.0 sec** |
| **Transfer Success Rate** | Clean human handoff with context summary (with fallback on failure) | **Tracked & Verified** |
