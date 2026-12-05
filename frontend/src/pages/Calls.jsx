import React, { useEffect, useState } from "react";
import { backend, fmtTime } from "../api.js";

export default function Calls() {
  const [calls, setCalls] = useState([]);
  const [selected, setSelected] = useState(null);
  const [filter, setFilter] = useState("all");
  const [error, setError] = useState("");

  async function load() {
    try {
      const d = await backend("/api/calls");
      setCalls(d.calls || []);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }
  useEffect(() => {
    load();
    const t = setInterval(load, 8000);
    return () => clearInterval(t);
  }, []);

  const shown = calls.filter((c) => filter === "all" || c.channel === filter || (filter === "handoff" && c.handoff_status));

  return (
    <div className="grid">
      <section className="card">
        <div className="card-header">
          <h2>Call Logs ({shown.length})</h2>
          <div className="controls">
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">All</option>
              <option value="phone">Phone</option>
              <option value="web">Web</option>
              <option value="handoff">Handoffs</option>
            </select>
            <button className="btn btn-small" onClick={load}>Refresh</button>
          </div>
        </div>
        {error && <p className="err">{error}</p>}
        <table className="table">
          <thead><tr><th>When</th><th>Channel</th><th>Caller</th><th>Turns</th><th>Outcome</th></tr></thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan="5" className="muted">No calls yet.</td></tr>}
            {shown.map((c) => (
              <tr key={c.call_id} className={`row-click ${selected?.call_id === c.call_id ? "row-active" : ""}`} onClick={() => setSelected(c)}>
                <td>{fmtTime(c.updated_at)}</td>
                <td>{c.channel || "web"}</td>
                <td>{c.customer_name || c.caller_number || "Unknown"}</td>
                <td>{c.turn_count ?? 0}</td>
                <td className={c.resolved ? "ok" : ""}>{c.handoff_status ? `handoff: ${c.handoff_status}` : c.resolved ? "resolved" : "open"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <aside className="card">
        <h2>Transcript</h2>
        {!selected ? <p className="muted">Select a call to view its transcript and tool trace.</p> : (
          <>
            <p className="muted">{selected.call_id} • P95 {selected.p95_latency_ms ?? 0} ms • ₹{(Number(selected.total_cost_usd || 0) * 85).toFixed(2)}</p>
            <div className="transcript transcript-small">
              {(selected.transcript || []).map((m, i) => <div key={i} className={`msg ${m.role === "caller" ? "caller" : "agent"}`}>{m.text}</div>)}
            </div>
            <h3>Tool calls</h3>
            <ul className="log-list">
              {(selected.tool_logs || []).map((t, i) => (
                <li key={i}><span className={t.ok ? "ok" : "err"}>[{t.ok ? "OK" : "ERR"}]</span> {t.tool} — {t.latency_ms} ms {t.detail && `• ${t.detail}`}</li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}
