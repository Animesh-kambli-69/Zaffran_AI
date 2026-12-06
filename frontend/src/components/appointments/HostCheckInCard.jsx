import React, { useState } from "react";
import { backend } from "../../api.js";

export default function HostCheckInCard() {
  const [entryCode, setEntryCode] = useState("");
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");

  async function handleVerify(e) {
    e.preventDefault();
    setError("");
    setResult(null);
    try {
      const res = await backend("/api/admin/restaurant/check-in", {
        method: "POST",
        body: JSON.stringify({ entry_code: entryCode }),
      });
      setResult(res);
      setEntryCode("");
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="card">
      <h2>Host Desk: Verify 6-Digit Entry ID</h2>
      <form className="text-input-row" onSubmit={handleVerify} style={{ marginTop: 0 }}>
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
      {error && <p className="err" style={{ marginTop: 8, fontSize: "0.85rem" }}>{error}</p>}
      {result && (
        <div className="rag-result rag-hit" style={{ marginTop: 10 }}>
          <strong className="ok">
            {result.already_checked_in ? "ALREADY CHECKED IN" : "VERIFIED & CHECKED IN"} — {result.entry_id}
          </strong>
          <div style={{ marginTop: 4 }}>
            {result.customer_name} • Table {result.table_number} ({result.zone}) • {result.party_size} guests
          </div>
        </div>
      )}
    </section>
  );
}
