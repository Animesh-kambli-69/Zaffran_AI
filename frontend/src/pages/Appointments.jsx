import React, { useEffect, useState } from "react";
import { backend } from "../api.js";

const ZONES = [
  { value: "main_hall", label: "Main Dining Hall" },
  { value: "courtyard", label: "Courtyard" },
  { value: "spice_counter", label: "Spice Counter" },
  { value: "maharaja_alcove", label: "Maharaja Alcove" },
];

export default function Appointments() {
  const [tableBookings, setTableBookings] = useState([]);
  const [tables, setTables] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [newTable, setNewTable] = useState({ table_number: "", zone: "main_hall", capacity: 4 });
  const [newHoliday, setNewHoliday] = useState({ holiday_date: "", reason: "" });
  const [msg, setMsg] = useState("");
  const [entryCode, setEntryCode] = useState("");
  const [checkInResult, setCheckInResult] = useState(null);
  const [checkInError, setCheckInError] = useState("");

  async function load() {
    try {
      const [b, t, h] = await Promise.all([
        backend("/api/admin/restaurant/bookings"),
        backend("/api/admin/restaurant/tables"),
        backend("/api/admin/restaurant/holidays"),
      ]);
      setTableBookings(b.bookings || []);
      setTables(t.tables || []);
      setHolidays(h.holidays || []);
    } catch (err) {
      setMsg(`Load failed: ${err.message}`);
    }
  }
  useEffect(() => { load(); }, []);

  async function cancelReservation(b) {
    setMsg("");
    try {
      await backend(`/api/admin/restaurant/bookings/${b.id}/cancel`, { method: "POST" });
      setMsg(`Cancelled ${b.booking_id} (next matching waitlisted guest notified).`);
      load();
    } catch (e) {
      setMsg(`Cancel failed: ${e.message}`);
    }
  }

  async function deleteReservation(b) {
    setMsg("");
    try {
      await backend(`/api/admin/restaurant/bookings/${b.id}`, { method: "DELETE" });
      setMsg(`Deleted reservation ${b.booking_id}.`);
      load();
    } catch (e) {
      setMsg(`Delete failed: ${e.message}`);
    }
  }

  async function addTable(e) {
    e.preventDefault();
    setMsg("");
    try {
      const res = await backend("/api/admin/restaurant/tables", {
        method: "POST",
        body: JSON.stringify({
          table_number: newTable.table_number,
          zone: newTable.zone,
          capacity: Number(newTable.capacity),
        }),
      });
      setMsg(`Added Table ${res.table.table_number} (${res.table.zone}, seats ${res.table.capacity}).`);
      setNewTable({ table_number: "", zone: "main_hall", capacity: 4 });
      load();
    } catch (err) {
      setMsg(`Add table failed: ${err.message}`);
    }
  }

  async function deleteTable(t) {
    setMsg("");
    try {
      await backend(`/api/admin/restaurant/tables/${t.id}`, { method: "DELETE" });
      setMsg(`Deleted Table ${t.table_number}.`);
      load();
    } catch (err) {
      setMsg(`Delete table failed: ${err.message}`);
    }
  }

  async function addHoliday(e) {
    e.preventDefault();
    setMsg("");
    try {
      const res = await backend("/api/admin/restaurant/holidays", {
        method: "POST",
        body: JSON.stringify(newHoliday),
      });
      setMsg(`Marked ${res.holiday.holiday_date} closed (${res.holiday.reason}).`);
      setNewHoliday({ holiday_date: "", reason: "" });
      load();
    } catch (err) {
      setMsg(`Add holiday failed: ${err.message}`);
    }
  }

  async function deleteHoliday(h) {
    setMsg("");
    try {
      await backend(`/api/admin/restaurant/holidays/${h.id}`, { method: "DELETE" });
      setMsg(`Removed holiday ${h.holiday_date}.`);
      load();
    } catch (err) {
      setMsg(`Remove holiday failed: ${err.message}`);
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
        <div className="card-header">
          <div>
            <h2>Table Reservations ({tableBookings.length})</h2>
            <p className="muted" style={{ fontSize: "0.82rem", margin: "2px 0 0" }}>
              90 min dining + 30 min cleaning turnover (2 hr slot per table)
            </p>
          </div>
          <button className="btn btn-small" onClick={load}>Refresh</button>
        </div>
        {msg && <p className="status-line">{msg}</p>}
        <table className="table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Entry ID</th>
              <th>Guest</th>
              <th>Phone</th>
              <th>Table</th>
              <th>When</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {tableBookings.length === 0 ? (
              <tr><td colSpan={8} className="muted">No table reservations yet.</td></tr>
            ) : (
              tableBookings.map((b) => (
                <tr key={b.id}>
                  <td>{b.booking_id}</td>
                  <td><strong>{b.entry_id || "—"}</strong></td>
                  <td>{b.customer_name} ({b.party_size})</td>
                  <td>{b.customer_phone}</td>
                  <td>{b.table_number} · {b.zone}</td>
                  <td>{new Date(b.reservation_time).toLocaleString()}</td>
                  <td className={b.status === "cancelled" ? "err" : "ok"}>{b.status}</td>
                  <td style={{ display: "flex", gap: 6 }}>
                    {b.status !== "cancelled" && (
                      <button className="btn btn-small" onClick={() => cancelReservation(b)}>Cancel</button>
                    )}
                    <button className="btn btn-danger-small" onClick={() => deleteReservation(b)}>Delete</button>
                  </td>
                </tr>
              ))
            )}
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
          <h2>Add Dining Table</h2>
          <p className="muted" style={{ fontSize: "0.8rem", margin: "0 0 10px" }}>
            Standard slots: 90 min dining + 30 min cleaning buffer before next seating.
          </p>
          <form className="rag-form" onSubmit={addTable}>
            <input
              type="text"
              placeholder="Table Number (e.g. M3, C3)"
              value={newTable.table_number}
              onChange={(e) => setNewTable({ ...newTable, table_number: e.target.value })}
              required
            />
            <select
              value={newTable.zone}
              onChange={(e) => setNewTable({ ...newTable, zone: e.target.value })}
            >
              {ZONES.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}
            </select>
            <input
              type="number"
              min={1}
              max={20}
              placeholder="Seats"
              value={newTable.capacity}
              onChange={(e) => setNewTable({ ...newTable, capacity: e.target.value })}
              required
            />
            <button className="btn btn-accent" type="submit">Add Table</button>
          </form>
        </section>

        <section className="card">
          <h2>Floor Plan Tables ({tables.length})</h2>
          <ul className="log-list">
            {tables.map((t) => (
              <li key={t.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <span><strong>{t.table_number}</strong> • {t.zone} • {t.capacity} seats</span>
                <button className="btn btn-danger-small" onClick={() => deleteTable(t)}>Delete</button>
              </li>
            ))}
          </ul>
        </section>

        <section className="card">
          <h2>Holidays &amp; Closed Dates ({holidays.length})</h2>
          <p className="muted" style={{ fontSize: "0.8rem", margin: "0 0 10px" }}>
            AI Voice Concierge automatically blocks bookings on closed dates.
          </p>
          <form className="rag-form" onSubmit={addHoliday}>
            <input
              type="date"
              value={newHoliday.holiday_date}
              onChange={(e) => setNewHoliday({ ...newHoliday, holiday_date: e.target.value })}
              required
            />
            <input
              type="text"
              placeholder="Reason (e.g. Diwali, Private Event)"
              value={newHoliday.reason}
              onChange={(e) => setNewHoliday({ ...newHoliday, reason: e.target.value })}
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
      </aside>
    </div>
  );
}
