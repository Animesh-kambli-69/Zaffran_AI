import React, { useState, useEffect } from "react";
import { Mail, Phone, Award, Calendar, Heart, LogOut, Lock, ShieldCheck, Plus, Trash2 } from "lucide-react";
import { useNavigate } from "react-router-dom";

import GuestLayout from "../components/layout/GuestLayout";
import Skeleton from "../components/ui/Skeleton";
import ChangePasswordModal from "../components/ChangePasswordModal";
import { useAuth } from "../AuthContext";
import { apiRequest } from "../lib/api";

export default function GuestProfilePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [preferences, setPreferences] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [prefType, setPrefType] = useState("Dietary");
  const [prefValue, setPrefValue] = useState("");

  const handleSignOut = async () => {
    await logout();
    navigate("/login");
  };

  useEffect(() => {
    if (!user) {
      setLoading(false);
      return;
    }
    const fetchData = async () => {
      setLoading(true);
      try {
        const [profRes, prefRes, bookRes] = await Promise.all([
          apiRequest("/guest/profile"),
          apiRequest("/guest/preferences"),
          apiRequest("/guest/bookings"),
        ]);
        setProfile(profRes.data);
        const rawPrefs = prefRes.data;
        setPreferences(Array.isArray(rawPrefs) ? rawPrefs : rawPrefs?.preferences || []);

        const rawBooks = bookRes.data;
        setBookings(Array.isArray(rawBooks) ? rawBooks : rawBooks?.items || rawBooks?.bookings || []);
      } catch (err) {
        console.error("Failed to load guest profile data:", err);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, [user]);

  const handleAddPref = async (e) => {
    e.preventDefault();
    if (!prefValue.trim()) return;
    try {
      const res = await apiRequest("/guest/preferences", {
        method: "POST",
        body: JSON.stringify({ type: prefType, value: prefValue.trim() }),
      });
      setPreferences((prev) => [res.data, ...prev]);
      setPrefValue("");
    } catch (err) {
      console.error("Failed to add preference:", err);
    }
  };

  const handleDeletePref = async (id) => {
    try {
      await apiRequest(`/guest/preferences/${id}`, { method: "DELETE" });
      setPreferences((prev) => prev.filter((p) => p.id !== id));
    } catch (err) {
      console.error("Failed to remove preference:", err);
    }
  };

  if (!user) {
    return (
      <GuestLayout title="My Guest Profile">
        <div style={{ backgroundColor: "#FFFFFF", borderRadius: 16, border: "1px solid #E5EAE7", padding: 32, textAlign: "center" }}>
          <h3 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 18, fontWeight: 700, margin: "0 0 8px" }}>
            Please sign in to view your Guest Profile
          </h3>
          <button
            onClick={() => navigate("/login")}
            style={{ marginTop: 10, padding: "10px 22px", borderRadius: 999, border: "none", backgroundColor: "#167A65", color: "#FFF", fontWeight: 700, cursor: "pointer" }}
          >
            Sign In
          </button>
        </div>
      </GuestLayout>
    );
  }

  return (
    <GuestLayout title="My Guest Profile">
      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Skeleton height="140px" />
          <Skeleton height="180px" />
          <Skeleton height="200px" />
        </div>
      ) : (
        <div>
          {/* Guest Identity Card */}
          <div
            style={{
              backgroundColor: "#FFFFFF",
              borderRadius: 16,
              border: "1px solid #E5EAE7",
              padding: 24,
              marginBottom: 20,
              textAlign: "center",
              boxShadow: "0 2px 8px rgba(23,32,28,0.03)",
            }}
          >
            <div
              style={{
                width: 64,
                height: 64,
                borderRadius: 32,
                backgroundColor: "#167A65",
                color: "#FFFFFF",
                fontWeight: 800,
                fontSize: 26,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                margin: "0 auto 12px",
                fontFamily: "'Plus Jakarta Sans', sans-serif",
              }}
            >
              {profile?.name ? profile.name.charAt(0) : user?.name ? user.name.charAt(0) : "G"}
            </div>

            <h2 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 20, fontWeight: 700, color: "#17201C", margin: "0 0 4px" }}>
              {profile?.name || user?.name || "Valued Guest"}
            </h2>

            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "3px 10px",
                borderRadius: 12,
                backgroundColor: "#FFFBEB",
                border: "1px solid #FDE68A",
                color: "#D89A32",
                fontSize: 12,
                fontWeight: 700,
                marginBottom: 16,
              }}
            >
              <Award size={14} />
              {profile?.loyaltyTier || "Chef's Table Member"}
            </div>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 20, fontSize: 13, color: "#66716C", flexWrap: "wrap" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <Mail size={14} /> {profile?.email || user?.email}
              </span>
              {(profile?.phone || user?.phone) && (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <Phone size={14} /> {profile?.phone || user?.phone}
                </span>
              )}
            </div>
          </div>

          {/* Personalized Dining Preferences */}
          <div
            style={{
              backgroundColor: "#FFFFFF",
              borderRadius: 16,
              border: "1px solid #E5EAE7",
              padding: 20,
              marginBottom: 20,
              boxShadow: "0 2px 8px rgba(23,32,28,0.03)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#167A65", fontWeight: 700, fontSize: 15, marginBottom: 14 }}>
              <Heart size={18} />
              <span>My Dining Preferences</span>
            </div>

            <form onSubmit={handleAddPref} style={{ display: "flex", gap: 8, marginBottom: 14, flexWrap: "wrap" }}>
              <select
                value={prefType}
                onChange={(e) => setPrefType(e.target.value)}
                style={{ height: 38, padding: "0 10px", borderRadius: 8, border: "1px solid #E5EAE7", fontSize: 13 }}
              >
                <option value="Dietary">Dietary</option>
                <option value="Seating">Seating</option>
                <option value="Beverage">Beverage</option>
              </select>
              <input
                type="text"
                placeholder="e.g., Vegetarian, Gluten-Free, Garden Patio..."
                value={prefValue}
                onChange={(e) => setPrefValue(e.target.value)}
                style={{ flex: 1, minWidth: 180, height: 38, padding: "0 12px", borderRadius: 8, border: "1px solid #E5EAE7", fontSize: 13 }}
              />
              <button
                type="submit"
                style={{
                  height: 38,
                  padding: "0 14px",
                  borderRadius: 8,
                  border: "none",
                  backgroundColor: "#167A65",
                  color: "#FFFFFF",
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Plus size={14} /> Add
              </button>
            </form>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {preferences.length > 0 ? (
                preferences.map((p, idx) => (
                  <div
                    key={p.id || idx}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "10px 14px",
                      borderRadius: 10,
                      backgroundColor: "#F7F8F6",
                      border: "1px solid #E5EAE7",
                    }}
                  >
                    <div>
                      <span style={{ fontSize: 11, fontWeight: 700, color: "#66716C", textTransform: "uppercase" }}>
                        {p.type}:{" "}
                      </span>
                      <span style={{ fontSize: 14, fontWeight: 600, color: "#17201C" }}>{p.value}</span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          padding: "3px 8px",
                          borderRadius: 6,
                          backgroundColor: "#DDEBE5",
                          color: "#167A65",
                        }}
                      >
                        {p.sourceLabel || "Saved Preference"}
                      </span>
                      {p.id && (
                        <button
                          onClick={() => handleDeletePref(p.id)}
                          style={{ border: "none", background: "transparent", color: "#9CA3AF", cursor: "pointer", padding: 2 }}
                          title="Remove preference"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 13, color: "#66716C", padding: "12px", textAlign: "center" }}>
                  No preferences recorded yet.
                </div>
              )}
            </div>
          </div>

          {/* Reservation History */}
          <div
            style={{
              backgroundColor: "#FFFFFF",
              borderRadius: 16,
              border: "1px solid #E5EAE7",
              padding: 20,
              marginBottom: 20,
              boxShadow: "0 2px 8px rgba(23,32,28,0.03)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#17201C", fontWeight: 700, fontSize: 15, marginBottom: 14 }}>
              <Calendar size={18} color="#5B63C7" />
              <span>My Table Reservations</span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {bookings.length > 0 ? (
                bookings.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      padding: 14,
                      borderRadius: 12,
                      backgroundColor: b.status === "UPCOMING" ? "#F0F7F4" : "#F7F8F6",
                      border: `1px solid ${b.status === "UPCOMING" ? "#DDEBE5" : "#E5EAE7"}`,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                      <span style={{ fontSize: 14, fontWeight: 700, color: "#17201C" }}>
                        {b.id} · {b.roomType}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: "2px 8px",
                          borderRadius: 4,
                          backgroundColor: b.status === "UPCOMING" ? "#DDEBE5" : "#E5EAE7",
                          color: b.status === "UPCOMING" ? "#167A65" : "#66716C",
                        }}
                      >
                        {b.status}
                      </span>
                    </div>
                    <div style={{ fontSize: 13, color: "#66716C" }}>{b.resortName}</div>
                    <div style={{ fontSize: 12.5, fontWeight: 600, color: "#17201C", marginTop: 6 }}>
                      {b.dates} · {b.guests}
                    </div>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 13, color: "#66716C", padding: "12px", textAlign: "center" }}>
                  No table reservations found yet.
                </div>
              )}
            </div>
          </div>

          {/* Account Security & Sign Out */}
          <div
            style={{
              backgroundColor: "#FFFFFF",
              borderRadius: 16,
              border: "1px solid #E5EAE7",
              padding: 20,
              marginBottom: 20,
              boxShadow: "0 2px 8px rgba(23,32,28,0.03)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#17201C", fontWeight: 700, fontSize: 15, marginBottom: 16 }}>
              <ShieldCheck size={18} color="#167A65" />
              <span>Account &amp; Security</span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <button
                onClick={() => setIsPasswordModalOpen(true)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "12px 16px",
                  borderRadius: 10,
                  backgroundColor: "#F7F8F6",
                  border: "1px solid #E5EAE7",
                  cursor: "pointer",
                  color: "#17201C",
                  fontSize: 13.5,
                  fontWeight: 600,
                  textAlign: "left",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <Lock size={16} color="#167A65" />
                  Change Account Password
                </span>
                <span style={{ fontSize: 12, color: "#66716C" }}>Edit ›</span>
              </button>

              <button
                onClick={handleSignOut}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  padding: "12px 16px",
                  borderRadius: 10,
                  backgroundColor: "#FEF2F2",
                  border: "1px solid #FEE2E2",
                  cursor: "pointer",
                  color: "#DC2626",
                  fontSize: 14,
                  fontWeight: 700,
                  marginTop: 6,
                }}
              >
                <LogOut size={16} />
                Sign Out of Guest Account
              </button>
            </div>
          </div>
        </div>
      )}

      <ChangePasswordModal isOpen={isPasswordModalOpen} onClose={() => setIsPasswordModalOpen(false)} />
    </GuestLayout>
  );
}
