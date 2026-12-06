import React, { useState } from "react";
import { backend } from "../../api.js";

export default function HolidaysCard({ holidays, onChanged, onMessage }) {
  const [form, setForm] = useState({ holiday_date: "", reason: "" });

  async function addHoliday(e) {
    e.preventDefault();
    onMessage("");
    try {
      const res = await backend("/api/admin/restaurant/holidays", {
        method: "POST",
        body: JSON.stringify(form),
      });
      onMessage(`Marked ${res.holiday.holiday_date} closed (${res.holiday.reason}).`);
      setForm({ holiday_date: "", reason: "" });
      onChanged();
    } catch (err) {
      onMessage(`Add holiday failed: ${err.message}`);
    }
  }

  async function deleteHoliday(h) {
    onMessage("");
    try {
      await backend(`/api/admin/restaurant/holidays/${h.id}`, { method: "DELETE" });
      onMessage(`Removed holiday ${h.holiday_date}.`);
      onChanged();
    } catch (err) {
      onMessage(`Remove holiday failed: ${err.message}`);
    }
  }

  return (
    <section className="card">
      <h2>Holidays &amp; Closed Dates ({holidays.length})</h2>
      <p className="muted" style={{ fontSize: "0.8rem", margin: "0 0 10px" }}>
        AI Voice Concierge automatically blocks bookings on closed dates.
      </p>
      <form className="rag-form" onSubmit={addHoliday}>
        <input
          type="date"
          value={form.holiday_date}
          onChange={(e) => setForm({ ...form, holiday_date: e.target.value })}
          required
        />
        <input
          type="text"
          placeholder="Reason (e.g. Diwali, Private Event)"
          value={form.reason}
          onChange={(e) => setForm({ ...form, reason: e.target.value })}
          required
        />
        <button className="btn btn-primary" type="submit">Mark Closed</button>
      </form>
      {holidays.length > 0 && (
        <ul className="log-list" style={{ marginTop: 10 }}>
          {holidays.map((h) => (
            <li key={h.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span><strong>{h.holiday_date}</strong> • {h.reason}</span>
              <button className="btn btn-danger-small" onClick={() => deleteHoliday(h)}>Remove</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
