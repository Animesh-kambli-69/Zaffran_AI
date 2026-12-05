import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, Clock, Mic, Calendar, Utensils } from "lucide-react";

import GuestLayout from "../components/layout/GuestLayout";
import Skeleton from "../components/ui/Skeleton";
import { Badge } from "../components/ui/Badge";
import { apiRequest } from "../lib/api";
import { useAuth } from "../AuthContext";

export default function GuestRequests() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [bookings, setBookings] = useState([]);
  const [requests, setRequests] = useState([]);
  const [showModal, setShowModal] = useState(false);
  const [requestType, setRequestType] = useState("Dietary & Allergy Note");
  const [description, setDescription] = useState("");

  const fetchAll = async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [bookRes, reqRes] = await Promise.all([
        apiRequest("/guest/bookings"),
        apiRequest("/guest/service-requests"),
      ]);
      const rawBooks = bookRes.data;
      setBookings(Array.isArray(rawBooks) ? rawBooks : rawBooks?.bookings || []);

      const rawReqs = reqRes.data;
      const list = Array.isArray(rawReqs) ? rawReqs : rawReqs?.requests || [];
      setRequests(
        list.map((r) => ({
          id: r.id,
          type: r.type,
          status: r.status,
          time: r.requestedAt || "Recently",
          description: r.description || "Dining request",
        }))
      );
    } catch (err) {
      console.error("Failed to load guest reservations/requests:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  const handleCreateRequest = async (e) => {
    e.preventDefault();
    if (!description.trim()) return;
    try {
      const res = await apiRequest("/guest/service-requests", {
        method: "POST",
        body: JSON.stringify({
          type: requestType,
          description: description.trim(),
        }),
      });
      const r = res.data;
      setRequests((prev) => [
        {
          id: r.id,
          type: r.type,
          status: r.status,
          time: r.requestedAt,
          description: r.description,
        },
        ...prev,
      ]);
      setDescription("");
      setShowModal(false);
    } catch (err) {
      console.error("Failed to submit dining request:", err);
    }
  };

  if (!user) {
    return (
      <GuestLayout title="My Reservations & Requests">
        <div style={{ backgroundColor: "#FFFFFF", borderRadius: 16, border: "1px solid #E5EAE7", padding: 32, textAlign: "center" }}>
          <h3 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 18, fontWeight: 700, margin: "0 0 8px" }}>
            Sign in to view your table reservations
          </h3>
          <p style={{ fontSize: 13.5, color: "#66716C", margin: "0 0 18px" }}>
            Manage your upcoming tables, special celebration notes, and dietary requests.
          </p>
          <button
            onClick={() => navigate("/login")}
            style={{ padding: "10px 22px", borderRadius: 999, border: "none", backgroundColor: "#167A65", color: "#FFF", fontWeight: 700, cursor: "pointer" }}
          >
            Go to Guest Sign In
          </button>
        </div>
      </GuestLayout>
    );
  }

  return (
    <GuestLayout title="Reservations & Special Requests">
      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Skeleton height="160px" />
          <Skeleton height="180px" />
        </div>
      ) : (
        <>
          {/* Section 1: Confirmed Table Reservations */}
          <div style={{ marginBottom: 28 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, flexWrap: "wrap", gap: 8 }}>
              <h2 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 18, fontWeight: 700, color: "#17201C", margin: 0 }}>
                Table Reservations ({bookings.length})
              </h2>
              <button
                onClick={() => navigate("/guest/concierge?autostart=1")}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "8px 14px",
                  borderRadius: 20,
                  border: "none",
                  backgroundColor: "#5B63C7",
                  color: "#FFFFFF",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <Mic size={15} /> Book Table via AI Voice
              </button>
            </div>

            {bookings.length === 0 ? (
              <div style={{ backgroundColor: "#FFFFFF", borderRadius: 12, border: "1px solid #E5EAE7", padding: 28, textAlign: "center", color: "#66716C" }}>
                You have no table reservations yet. Tap <strong>Book Table via AI Voice</strong> to reserve an indoor or patio table!
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {bookings.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      backgroundColor: "#FFFFFF",
                      borderRadius: 12,
                      border: `1px solid ${b.status === "UPCOMING" ? "#BBF7D0" : "#E5EAE7"}`,
                      padding: 16,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6, flexWrap: "wrap", gap: 6 }}>
                      <span style={{ fontSize: 14.5, fontWeight: 700, color: "#17201C", display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <Utensils size={15} color="#167A65" />
                        {b.id} · {b.roomType}
                      </span>
                      <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                        {b.entryId && (
                          <span
                            style={{
                              fontSize: 12,
                              fontWeight: 700,
                              letterSpacing: "0.06em",
                              color: "#1B4D3E",
                              backgroundColor: "#E8F1ED",
                              border: "1px solid #C6DDD3",
                              padding: "3px 9px",
                              borderRadius: 999,
                            }}
                          >
                            Entry ID: {b.entryId}
                          </span>
                        )}
                        <Badge variant={b.status === "UPCOMING" ? "brand" : "neutral"}>{b.status}</Badge>
                      </div>
                    </div>
                    <div style={{ fontSize: 13, color: "#17201C", fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
                      <Calendar size={13} color="#66716C" /> {b.dates} · {b.guests}
                    </div>
                    {b.specialRequests && (
                      <p style={{ fontSize: 12.5, color: "#66716C", margin: "6px 0 0" }}>Note: {b.specialRequests}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section 2: Special Dining & Table Requests */}
          <div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
              <h2 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 18, fontWeight: 700, color: "#17201C", margin: 0 }}>
                Special Dining &amp; Table Requests
              </h2>
              <button
                onClick={() => setShowModal(true)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "8px 14px",
                  borderRadius: 20,
                  border: "none",
                  backgroundColor: "#167A65",
                  color: "#FFFFFF",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                <Plus size={16} /> New Request
              </button>
            </div>

            {requests.length === 0 ? (
              <div style={{ backgroundColor: "#FFFFFF", borderRadius: 12, border: "1px solid #E5EAE7", padding: 28, textAlign: "center", color: "#66716C" }}>
                You have no special dining requests on file.
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {requests.map((r) => (
                  <div key={r.id} style={{ backgroundColor: "#FFFFFF", borderRadius: 12, border: "1px solid #E5EAE7", padding: 16 }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                      <span style={{ fontSize: 14, fontWeight: 700, color: "#17201C" }}>{r.type}</span>
                      <Badge variant={r.status === "CONFIRMED" || r.status === "COMPLETED" ? "brand" : "risk-medium"}>
                        {r.status}
                      </Badge>
                    </div>
                    <p style={{ fontSize: 13, color: "#66716C", margin: "0 0 8px" }}>{r.description}</p>
                    <div style={{ fontSize: 11.5, color: "#66716C", display: "flex", alignItems: "center", gap: 4 }}>
                      <Clock size={12} /> {r.time}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* New Request Modal */}
      {showModal && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 100,
            backgroundColor: "rgba(23,32,28,0.5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            style={{
              width: "100%",
              maxWidth: 440,
              backgroundColor: "#FFFFFF",
              borderRadius: 16,
              padding: 24,
              boxShadow: "0 10px 30px rgba(0,0,0,0.15)",
            }}
          >
            <h3 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 18, fontWeight: 700, color: "#17201C", margin: "0 0 16px" }}>
              Submit Special Dining Request
            </h3>

            <form onSubmit={handleCreateRequest}>
              <div style={{ marginBottom: 14 }}>
                <label style={{ fontSize: 12.5, fontWeight: 600, color: "#66716C", display: "block", marginBottom: 6 }}>
                  Request Category
                </label>
                <select
                  value={requestType}
                  onChange={(e) => setRequestType(e.target.value)}
                  style={{ width: "100%", height: 40, padding: "0 12px", borderRadius: 8, border: "1px solid #E5EAE7", fontSize: 13.5, outline: "none" }}
                >
                  <option value="Dietary & Allergy Note">Dietary &amp; Allergy Note</option>
                  <option value="Anniversary / Birthday Celebration">Anniversary / Birthday Celebration</option>
                  <option value="Garden Patio Pet Water & Bowl">Garden Patio Pet Water &amp; Bowl</option>
                  <option value="Sommelier & Wine Pre-Order">Sommelier &amp; Wine Pre-Order</option>
                </select>
              </div>

              <div style={{ marginBottom: 20 }}>
                <label style={{ fontSize: 12.5, fontWeight: 600, color: "#66716C", display: "block", marginBottom: 6 }}>
                  Details / Special Instructions
                </label>
                <textarea
                  rows="3"
                  placeholder="e.g., Severe tree-nut allergy, or birthday candle on Olive Oil Cake..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  style={{ width: "100%", padding: 12, borderRadius: 8, border: "1px solid #E5EAE7", fontSize: 13.5, outline: "none", fontFamily: "'Inter', sans-serif" }}
                />
              </div>

              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  style={{ padding: "8px 16px", borderRadius: 8, border: "1px solid #E5EAE7", backgroundColor: "#FFFFFF", color: "#66716C", fontWeight: 600, cursor: "pointer" }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!description.trim()}
                  style={{
                    padding: "8px 18px",
                    borderRadius: 8,
                    border: "none",
                    backgroundColor: "#167A65",
                    color: "#FFFFFF",
                    fontWeight: 600,
                    cursor: description.trim() ? "pointer" : "not-allowed",
                  }}
                >
                  Submit Request
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </GuestLayout>
  );
}
