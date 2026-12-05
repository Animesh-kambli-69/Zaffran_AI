import React, { useEffect, useRef, useState } from "react";
import { agentWsUrl, backend } from "../api.js";

export default function VoiceConsole() {
  const wsRef = useRef(null);
  const endRef = useRef(null);
  const [connected, setConnected] = useState(false);
  const [callId, setCallId] = useState("No Active Call");
  const [messages, setMessages] = useState([]);
  const [inputText, setInputText] = useState("");
  const [listening, setListening] = useState(false);
  const [fault, setFault] = useState("");
  const [toolLogs, setToolLogs] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [tableBookings, setTableBookings] = useState([]);
  const [metrics, setMetrics] = useState({ p95_latency_ms: 0, turn_count: 0, total_cost_usd: 0, resolved: false });

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);
  useEffect(() => {
    loadBookings();
    return () => {
      wsRef.current?.close();
    };
  }, []);

  async function loadBookings() {
    try {
      setBookings((await backend("/api/admin/bookings")).bookings || []);
    } catch {
      setBookings([]);
    }
    try {
      setTableBookings((await backend("/api/admin/restaurant/bookings")).bookings || []);
    } catch {
      setTableBookings([]);
    }
  }

  const addMessage = (role, text) =>
    setMessages((p) => [...p, { id: `${Date.now()}-${Math.random()}`, role, text }]);

  function speak(text) {
    if (!("speechSynthesis" in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.05;
    window.speechSynthesis.speak(u);
  }

  function bargeIn() {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify({ type: "barge_in" }));
    addMessage("system", "[Barge-In] Agent audio stopped immediately.");
  }

  function toggleCall() {
    if (wsRef.current?.readyState === WebSocket.OPEN) return wsRef.current.close();
    const ws = new WebSocket(agentWsUrl());
    wsRef.current = ws;
    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      setCallId("No Active Call");
    };
    ws.onmessage = (event) => {
      const d = JSON.parse(event.data);
      if (d.type === "session_started") {
        setCallId(d.call_id);
        addMessage("agent", d.greeting);
        speak(d.greeting);
      } else if (d.type === "agent_chunk") {
        speak(d.text);
      } else if (d.type === "turn_complete") {
        addMessage("agent", d.reply);
        if (d.metrics) setMetrics(d.metrics);
        if (d.tool_events?.length) setToolLogs((p) => [...[...d.tool_events].reverse(), ...p].slice(0, 20));
        loadBookings();
      }
    };
  }

  function sendTurn(text) {
    const t = text.trim();
    if (!t || wsRef.current?.readyState !== WebSocket.OPEN) return;
    if ("speechSynthesis" in window && window.speechSynthesis.speaking) bargeIn();
    addMessage("caller", t);
    wsRef.current.send(JSON.stringify({ type: "user_turn", text: t, simulate_fault: fault || null }));
  }

  function mic() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return addMessage("system", "SpeechRecognition not supported in this browser. Use text input.");
    bargeIn();
    const r = new SR();
    r.lang = "en-US";
    r.interimResults = false;
    setListening(true);
    r.onresult = (e) => sendTurn(e.results[0][0].transcript);
    r.onend = () => setListening(false);
    r.start();
  }

  return (
    <div className="grid">
      <section className="card">
        <div className="controls">
          <button className="btn btn-primary" onClick={toggleCall}>{connected ? "End Call" : "Start Call"}</button>
          <button className="btn btn-accent" disabled={!connected} onClick={mic}>{listening ? "Listening..." : "Click to Speak"}</button>
          <button className="btn btn-warn" disabled={!connected} onClick={bargeIn}>Interrupt (Barge-In)</button>
          <select value={fault} onChange={(e) => setFault(e.target.value)}>
            <option value="">Fault Injection: None</option>
            <option value="timeout">Simulate API Timeout</option>
            <option value="slot_conflict">Simulate Slot Conflict (409)</option>
            <option value="transfer_failure">Simulate Transfer Failure</option>
          </select>
          <span className="badge badge-info">{callId}</span>
        </div>
        <div className="transcript">
          {messages.map((m) => <div key={m.id} className={`msg ${m.role}`}>{m.text}</div>)}
          <div ref={endRef} />
        </div>
        <form className="text-input-row" onSubmit={(e) => { e.preventDefault(); sendTurn(inputText); setInputText(""); }}>
          <input type="text" value={inputText} onChange={(e) => setInputText(e.target.value)} placeholder="Type a caller utterance..." disabled={!connected} />
          <button type="submit" className="btn btn-primary" disabled={!connected}>Send</button>
        </form>
      </section>

      <aside className="side-stack">
        <section className="card">
          <h2>Live Call Observability</h2>
          <div className="metrics-grid">
            <Metric label="P95 Latency" value={`${metrics.p95_latency_ms} ms`} />
            <Metric label="Turn Count" value={metrics.turn_count} />
            <Metric label="Call Cost" value={`₹${(Number(metrics.total_cost_usd || 0) * 85).toFixed(2)}`} />
            <Metric label="Resolved" value={metrics.resolved ? "Yes" : "No"} />
          </div>
        </section>
        <section className="card">
          <h2>Tool & MCP Execution Trace</h2>
          <ul className="log-list">
            {toolLogs.map((ev, i) => (
              <li key={i}><span className={ev.ok ? "ok" : "err"}>[{ev.ok ? "OK" : "ERR"}]</span> <strong>{ev.tool}</strong> ({ev.via}) — {ev.detail || ""}</li>
            ))}
          </ul>
        </section>
        <section className="card">
          <div className="card-header"><h2>Restaurant Table Bookings</h2><button className="btn btn-small" onClick={loadBookings}>Refresh</button></div>
          <ul className="log-list">
            {tableBookings.length === 0 ? (
              <li className="muted">No table reservations yet. Ask the voice assistant to book a table!</li>
            ) : (
              tableBookings.map((tb) => (
                <li key={tb.id}>TBL-{tb.id} | {tb.table_number} ({tb.zone}) | {tb.customer_name} ({tb.party_size}p) | {new Date(tb.reservation_time).toLocaleString()}</li>
              ))
            )}
          </ul>
        </section>
        <section className="card">
          <div className="card-header"><h2>Clinic Bookings</h2><button className="btn btn-small" onClick={loadBookings}>Refresh</button></div>
          <ul className="log-list">
            {bookings.map((b) => <li key={b.booking_id}>{b.booking_id} | {b.status.toUpperCase()} | {b.customer_name} | {b.date_str} {b.time_str}</li>)}
          </ul>
        </section>
      </aside>
    </div>
  );
}

export function Metric({ label, value }) {
  return (
    <div className="metric">
      <span className="label">{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
