import React, { useState } from "react";
import { backend } from "../../api.js";

const ZONES = [
  { value: "main_hall", label: "Main Dining Hall" },
  { value: "courtyard", label: "Courtyard" },
  { value: "spice_counter", label: "Spice Counter" },
  { value: "maharaja_alcove", label: "Maharaja Alcove" },
];

export default function FloorTablesCard({ tables, onChanged, onMessage }) {
  const [form, setForm] = useState({ table_number: "", zone: "main_hall", capacity: 4 });

  async function addTable(e) {
    e.preventDefault();
    onMessage("");
    try {
      const res = await backend("/api/admin/restaurant/tables", {
        method: "POST",
        body: JSON.stringify({ ...form, capacity: Number(form.capacity) }),
      });
      onMessage(`Added Table ${res.table.table_number} (${res.table.zone}, seats ${res.table.capacity}).`);
      setForm({ table_number: "", zone: "main_hall", capacity: 4 });
      onChanged();
    } catch (err) {
      onMessage(`Add table failed: ${err.message}`);
    }
  }

  async function deleteTable(t) {
    onMessage("");
    try {
      await backend(`/api/admin/restaurant/tables/${t.id}`, { method: "DELETE" });
      onMessage(`Deleted Table ${t.table_number}.`);
      onChanged();
    } catch (err) {
      onMessage(`Delete table failed: ${err.message}`);
    }
  }

  return (
    <>
      <section className="card">
        <h2>Add Dining Table</h2>
        <p className="muted" style={{ fontSize: "0.8rem", margin: "0 0 10px" }}>
          Standard slots: 90 min dining + 30 min cleaning buffer before next seating.
        </p>
        <form className="rag-form" onSubmit={addTable}>
          <input
            type="text"
            placeholder="Table Number (e.g. M3, C3)"
            value={form.table_number}
            onChange={(e) => setForm({ ...form, table_number: e.target.value })}
            required
          />
          <select value={form.zone} onChange={(e) => setForm({ ...form, zone: e.target.value })}>
            {ZONES.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}
          </select>
          <input
            type="number"
            min={1}
            max={20}
            placeholder="Seats"
            value={form.capacity}
            onChange={(e) => setForm({ ...form, capacity: e.target.value })}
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
    </>
  );
}
