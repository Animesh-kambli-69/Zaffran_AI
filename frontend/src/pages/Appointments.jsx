import React, { useEffect, useState } from "react";
import { backend } from "../api.js";

export default function Appointments() {
  const [bookings, setBookings] = useState([]);
  const [slots, setSlots] = useState([]);
  const [msg, setMsg] = useState("");
  const [form, setForm] = useState({ full_name: "", phone_number: "", slot_id: "" });
  const [entryCode, setEntryCode] = useState("");
  const [checkInResult, setCheckInResult] = useState(null);
  const [checkInError, setCheckInError] = useState("");

  async function load() {
    try {
      setBookings((await backend("/api/admin/bookings")).bookings || []);
      setSlots((await backend("/api/admin/slots")).slots || []);
    } catch (e) {
      setMsg(e.message);
    }
  }
  useEffect(() => { load(); }, []);

  async function cancel(b) {
    if (!window.confirm(`Cancel ${b.booking_id} for ${b.customer_name}?`)) return;
    try {
      await backend(`/api/admin/bookings/${encodeURIComponent(b.booking_id)}/cancel`, { method: "POST" });
      setMsg(`${b.booking_id} cancelled.`);
      load();
    } catch (e) {
      setMsg(`Cancel failed: ${e.message}`);
    }
  }

  async function create(e) {
    e.preventDefault();
    try {
      const r = await backend("/api/admin/bookings", { method: "POST", body: JSON.stringify(form) });
      setMsg(`Booked ${r.booking_id} on ${r.date_str} ${r.time_str}.`);
      setForm({ full_name: "", phone_number: "", slot_id: "" });
      load();
    } catch (e2) {
      setMsg(`Booking failed: ${e2.message}`);
    }
  }

  async function handleVerifyEntry(e) {
    e.preventDefault();
    setCheckInError("");
    setCheckInResult(null);
    try {
      const res = await backend("/api/admin/restaurant/check-in", {
        method: "POST",
        body: JSON.stringify({ entry_code: entryCode }),
      });
      setCheckInResult(res);
      setEntryCode("");
    } catch (err) {
      setCheckInError(err.message);
    }
  }

  return (
    <div className="grid">
      <section className="card">
        <div className="card-header"><h2>Appointments ({bookings.length})</h2><button className="btn btn-small" onClick={load}>Refresh</button></div>
        {msg && <p className="status-line">{msg}</p>}
        <table className="table">
          <thead><tr><th>ID</th><th>Patient</th><th>Phone</th><th>When</th><th>Provider</th><th>Status</th><th /></tr></thead>
          <tbody>
            {bookings.map((b) => (
              <tr key={b.booking_id}>
                <td>{b.booking_id}</td><td>{b.customer_name}</td><td>{b.phone_number}</td>
                <td>{b.date_str} {b.time_str}</td><td>{b.provider_name}</td>
                <td className={b.status === "cancelled" ? "err" : "ok"}>{b.status}</td>
                <td>{b.status !== "cancelled" && <button className="btn btn-danger-small" onClick={() => cancel(b)}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <aside className="side-stack">
        <section className="card">
          <h2>Host Desk: Verify 6-Digit Entry ID</h2>
          <form className="text-input-row" onSubmit={handleVerifyEntry} style={{ marginTop: 0 }}>
            <input
              type="text"
              placeholder="Enter 6-digit code (e.g. 482910)"
              value={entryCode}
              onChange={(e) => setEntryCode(e.target.value)}
              maxLength={7}
              required
            />
            <button className="btn btn-primary" type="submit">Check In</button>
          </form>
          {checkInError && <p className="err" style={{ marginTop: 8, fontSize: "0.85rem" }}>{checkInError}</p>}
          {checkInResult && (
            <div className="rag-result rag-hit" style={{ marginTop: 10 }}>
              <strong className="ok">
                {checkInResult.already_checked_in ? "ALREADY CHECKED IN" : "VERIFIED & CHECKED IN"} — {checkInResult.entry_id}
              </strong>
              <div style={{ marginTop: 4 }}>
                {checkInResult.customer_name} • Table {checkInResult.table_number} ({checkInResult.zone}) • {checkInResult.party_size} guests
              </div>
            </div>
          )}
        </section>
        <section className="card">
          <h2>Book Manually</h2>
          <form className="rag-form" onSubmit={create}>
            <input type="text" placeholder="Full name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required />
            <input type="text" placeholder="Phone (e.g. 555-0199)" value={form.phone_number} onChange={(e) => setForm({ ...form, phone_number: e.target.value })} required />
            <select value={form.slot_id} onChange={(e) => setForm({ ...form, slot_id: e.target.value })} required>
              <option value="">Select open slot…</option>
              {slots.map((s) => <option key={s.id} value={s.id}>{s.id} — {s.date_str} {s.time_str} ({s.service_type})</option>)}
            </select>
            <button className="btn btn-accent" type="submit">Create Booking</button>
          </form>
        </section>
        <section className="card">
          <h2>Open Slots ({slots.length})</h2>
          <ul className="log-list">{slots.map((s) => <li key={s.id}>{s.id} • {s.date_str} {s.time_str} • {s.provider_name}</li>)}</ul>
        </section>
      </aside>
    </div>
  );
}
