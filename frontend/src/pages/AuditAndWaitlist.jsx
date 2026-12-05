import React, { useEffect, useState } from "react";
import { backend, fmtTime } from "../api.js";

export default function AuditAndWaitlist() {
  const [events, setEvents] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [actionFilter, setActionFilter] = useState("ALL");
  const [error, setError] = useState("");

  async function load() {
    try {
      const [aud, wl] = await Promise.all([
        backend("/api/audit"),
        backend("/api/admin/restaurant/waitlist"),
      ]);
      setEvents(aud.events || []);
      setWaitlist(wl.waitlist || []);
      setError("");
    } catch (e) {
      setError(e.message);
    }
  }

  useEffect(() => {
    load();
    const id = setInterval(load, 10000);
    return () => clearInterval(id);
  }, []);

  async function cancelWaitlist(id) {
    try {
      await backend(`/api/admin/restaurant/waitlist/${id}/cancel`, { method: "POST" });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  const actionTypes = ["ALL", ...Array.from(new Set(events.map((e) => e.action)))];
  const filteredEvents = actionFilter === "ALL" ? events : events.filter((e) => e.action === actionFilter);

  return (
    <div className="grid">
      {/* Left: Security & Booking Audit Log */}
      <section className="card">
        <div className="card-header">
          <h2>Audit Log ({filteredEvents.length})</h2>
          <div className="controls" style={{ marginBottom: 0 }}>
            <select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)}>
              {actionTypes.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
            <button className="btn btn-small" onClick={load}>Refresh</button>
          </div>
        </div>
        {error && <p className="err">{error}</p>}
        <table className="table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Action</th>
              <th>Actor</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {filteredEvents.length === 0 ? (
              <tr><td colSpan="4" className="muted">No audit events recorded yet.</td></tr>
            ) : (
              filteredEvents.map((ev) => (
                <tr key={ev.id}>
                  <td>{fmtTime(ev.created_at)}</td>
                  <td><strong>{ev.action}</strong></td>
                  <td>{ev.actor}</td>
                  <td className="muted">{typeof ev.detail === "string" ? ev.detail : JSON.stringify(ev.detail || {})}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      {/* Right: Restaurant Waitlist */}
      <aside className="card">
        <div className="card-header">
          <h2>Restaurant Waitlist ({waitlist.length})</h2>
          <button className="btn btn-small" onClick={load}>Refresh</button>
        </div>
        <ul className="log-list" style={{ maxHeight: 460 }}>
          {waitlist.length === 0 ? (
            <li className="muted">No guests on the waitlist right now.</li>
          ) : (
            waitlist.map((w) => (
              <li key={w.id} className="rag-doc-item">
                <div>
                  <strong>WL-{w.id} · {w.customer_name}</strong> ({w.party_size} guests)
                  <div className="muted">
                    {w.customer_phone} • {w.zone || "Any zone"} • {fmtTime(w.preferred_time)}
                  </div>
                  <div className={w.status === "notified" ? "ok" : w.status === "cancelled" ? "err" : "muted"}>
                    Status: {w.status.toUpperCase()}
                  </div>
                </div>
                {w.status === "waiting" && (
                  <button className="btn btn-danger-small" onClick={() => cancelWaitlist(w.id)}>
                    Remove
                  </button>
                )}
              </li>
            ))
          )}
        </ul>
      </aside>
    </div>
  );
}
