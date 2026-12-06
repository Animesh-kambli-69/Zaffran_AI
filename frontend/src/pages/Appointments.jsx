import React, { useEffect, useState } from "react";
import { backend } from "../api.js";
import HostCheckInCard from "../components/appointments/HostCheckInCard.jsx";
import FloorTablesCard from "../components/appointments/FloorTablesCard.jsx";
import HolidaysCard from "../components/appointments/HolidaysCard.jsx";

export default function Appointments() {
  const [tableBookings, setTableBookings] = useState([]);
  const [tables, setTables] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [msg, setMsg] = useState("");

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
        <table className="table" style={{ tableLayout: "fixed", width: "100%" }}>
          <thead>
            <tr>
              <th style={{ width: "16%" }}>Booking</th>
              <th style={{ width: "24%" }}>Guest</th>
              <th style={{ width: "26%" }}>Table &amp; Time</th>
              <th style={{ width: "14%" }}>Status</th>
              <th style={{ width: "20%" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {tableBookings.length === 0 ? (
              <tr><td colSpan={5} className="muted">No table reservations yet.</td></tr>
            ) : (
              tableBookings.map((b) => (
                <tr key={b.id}>
                  <td>
                    <div><strong>{b.booking_id}</strong></div>
                    <div className="muted" style={{ fontSize: "0.78rem" }}>{b.entry_id || "—"}</div>
                  </td>
                  <td>
                    <div>{b.customer_name} ({b.party_size})</div>
                    <div className="muted" style={{ fontSize: "0.78rem" }}>{b.customer_phone}</div>
                  </td>
                  <td>
                    <div>{b.table_number} · {b.zone}</div>
                    <div className="muted" style={{ fontSize: "0.78rem" }}>{new Date(b.reservation_time).toLocaleString()}</div>
                  </td>
                  <td className={b.status === "cancelled" ? "err" : "ok"}>{b.status}</td>
                  <td>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {b.status !== "cancelled" && (
                        <button className="btn btn-small" onClick={() => cancelReservation(b)}>Cancel</button>
                      )}
                      <button className="btn btn-danger-small" onClick={() => deleteReservation(b)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      <aside className="side-stack">
        <HostCheckInCard />
        <FloorTablesCard tables={tables} onChanged={load} onMessage={setMsg} />
        <HolidaysCard holidays={holidays} onChanged={load} onMessage={setMsg} />
      </aside>
    </div>
  );
}
