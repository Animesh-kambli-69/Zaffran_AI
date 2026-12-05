import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { MessageSquareText, Mic, Calendar, Utensils, ArrowRight } from "lucide-react";

import GuestLayout from "../components/layout/GuestLayout";
import ResortInfoCard from "../components/concierge/ResortInfoCard";
import CategoryChips from "../components/concierge/CategoryChips";
import Skeleton from "../components/ui/Skeleton";
import { apiRequest } from "../lib/api";
import { formatDate } from "../lib/utils";
import { useAuth } from "../AuthContext";

export default function GuestHome() {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState(null);
  const [catalog, setCatalog] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("ALL");
  const [queryInput, setQueryInput] = useState("");

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 12) return "Good morning";
    if (hour >= 12 && hour < 17) return "Good afternoon";
    if (hour >= 17 && hour < 21) return "Good evening";
    return "Good night";
  };

  useEffect(() => {
    const loadData = async () => {
      setLoading(true);
      try {
        const catalogRes = await apiRequest("/guest/resort-info");
        const rawCatalog = catalogRes.data;
        setCatalog(Array.isArray(rawCatalog) ? rawCatalog : rawCatalog?.items || []);

        if (user) {
          const profRes = await apiRequest("/guest/profile");
          setProfile(profRes.data);
        }
      } catch (err) {
        console.error("Failed to load bistro home data:", err);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, [user]);

  const safeCatalog = Array.isArray(catalog) ? catalog : [];
  const categories = Array.from(new Set(safeCatalog.map((i) => i.category || "General")));

  const filteredCatalog =
    selectedCategory === "ALL"
      ? safeCatalog
      : safeCatalog.filter((i) => i.category === selectedCategory);

  const handleConciergeSubmit = (e) => {
    e.preventDefault();
    if (!queryInput.trim()) return;
    navigate(`/guest/concierge?q=${encodeURIComponent(queryInput.trim())}`);
  };

  const upcoming = profile?.upcomingReservation;
  const preferences = profile?.preferences || [];
  const hasVegPref = preferences.some(
    (p) =>
      (p.preferenceValue || p.value || "").toLowerCase().includes("vegetarian") ||
      (p.preferenceValue || p.value || "").toLowerCase().includes("vegan")
  );
  const hasPatioPref = preferences.some((p) =>
    (p.preferenceValue || p.value || "").toLowerCase().includes("patio")
  );

  let personalizedOffer = null;
  if (hasVegPref) {
    personalizedOffer = {
      title: "Complimentary Olive Oil & Rosemary Cake",
      description: "Since you love our plant-forward Mediterranean menu, dessert is on the Chef with any main course tonight.",
      icon: "🍰",
      color: "#F0FDF4",
      textColor: "#166534",
      borderColor: "#DCFCE7",
    };
  } else if (hasPatioPref) {
    personalizedOffer = {
      title: "Garden Patio Aperitivo Flight",
      description: "Enjoy a complimentary sparkling citrus aperitivo when reserving an outdoor Garden Patio table.",
      icon: "🌿",
      color: "#FDF2F8",
      textColor: "#9D174D",
      borderColor: "#FCE7F3",
    };
  } else {
    personalizedOffer = {
      title: "Golden Hour at Zaffran Lounge",
      description: "Join us Tue–Fri from 5 PM – 6:30 PM for half-price wood-fired bruschetta and signature spritzes.",
      icon: "🍸",
      color: "#FFFBEB",
      textColor: "#B45309",
      borderColor: "#FEF3C7",
    };
  }

  return (
    <GuestLayout title="Guest Dining Portal">
      {loading ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <Skeleton height="130px" />
          <Skeleton height="100px" />
          <Skeleton height="220px" />
        </div>
      ) : (
        <div style={{ width: "100%", maxWidth: "100%", overflowX: "clip" }}>
          {/* Welcome & Upcoming Reservation Banner */}
          <div
            style={{
              backgroundColor: "#167A65",
              borderRadius: 16,
              padding: 24,
              color: "#FFFFFF",
              marginBottom: 20,
              boxShadow: "0 4px 14px rgba(22,122,101,0.2)",
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 600, opacity: 0.9, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              {getGreeting()}, {(profile?.name || user?.name || "Guest").split(" ")[0]} 👋
            </div>
            <h2
              style={{
                fontFamily: "'Plus Jakarta Sans', sans-serif",
                fontSize: 22,
                fontWeight: 800,
                margin: "4px 0 12px",
              }}
            >
              Welcome to Zaffran &amp; Clay
            </h2>

            {upcoming ? (
              <div
                style={{
                  backgroundColor: "rgba(255,255,255,0.14)",
                  backdropFilter: "blur(4px)",
                  borderRadius: 10,
                  padding: "10px 14px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 13,
                  flexWrap: "wrap",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Utensils size={16} />
                  <span>
                    <strong>{upcoming.id}</strong> · {upcoming.roomType} ({upcoming.guests})
                  </span>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  <Calendar size={15} />
                  <span>{formatDate(upcoming.reservationTime)}</span>
                </div>
              </div>
            ) : (
              <div style={{ fontSize: 13.5, opacity: 0.92 }}>
                Bandra West, Mumbai · Main Dining Hall, Courtyard &amp; Spice Counter
              </div>
            )}
          </div>

          {/* Personalized Dynamic Offer */}
          {personalizedOffer && (
            <div
              style={{
                backgroundColor: personalizedOffer.color,
                border: `1px solid ${personalizedOffer.borderColor}`,
                borderRadius: 14,
                padding: "16px 20px",
                marginBottom: 20,
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 16,
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
                <div style={{ fontSize: 28 }}>{personalizedOffer.icon}</div>
                <div style={{ width: "100%", maxWidth: "100%", overflowX: "clip" }}>
                  <h4 style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 700, color: personalizedOffer.textColor }}>
                    {personalizedOffer.title}
                  </h4>
                  <p style={{ margin: 0, fontSize: 13, color: personalizedOffer.textColor, opacity: 0.9 }}>
                    {personalizedOffer.description}
                  </p>
                </div>
              </div>
              <button
                onClick={() => navigate(`/guest/concierge?q=${encodeURIComponent("I'd like to reserve a table and use my guest offer")}`)}
                style={{
                  padding: "8px 16px",
                  backgroundColor: personalizedOffer.textColor,
                  color: "#FFFFFF",
                  border: "none",
                  borderRadius: 20,
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                Reserve with Offer
              </button>
            </div>
          )}

          {/* Ask AI Voice Receptionist Box */}
          <div
            style={{
              backgroundColor: "#FFFFFF",
              borderRadius: 14,
              border: "1px solid #E5EAE7",
              padding: 18,
              marginBottom: 22,
              boxShadow: "0 2px 8px rgba(23,32,28,0.04)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, color: "#5B63C7", fontWeight: 700, fontSize: 14 }}>
                <MessageSquareText size={18} />
                <span>Ask AI Voice Receptionist (Menu, Patio &amp; Live Table Booking)</span>
              </div>
              <button
                type="button"
                onClick={() => navigate("/guest/concierge?autostart=1")}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "6px 12px",
                  borderRadius: 999,
                  border: "1px solid #DDD6FE",
                  backgroundColor: "#F5F3FF",
                  color: "#5B63C7",
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                <Mic size={13} /> Start Voice Call
              </button>
            </div>

            <form onSubmit={handleConciergeSubmit} style={{ display: "flex", gap: 8, width: "100%", maxWidth: "100%" }}>
              <input
                type="text"
                placeholder="Book a table or ask about Jain/Veg dishes..."
                value={queryInput}
                onChange={(e) => setQueryInput(e.target.value)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  width: "100%",
                  height: 42,
                  padding: "0 12px",
                  borderRadius: 8,
                  border: "1px solid #E5EAE7",
                  backgroundColor: "#F7F8F6",
                  fontSize: 14,
                  outline: "none",
                  color: "#17201C",
                }}
              />
              <button
                type="submit"
                style={{
                  flexShrink: 0,
                  height: 42,
                  padding: "0 14px",
                  borderRadius: 8,
                  border: "none",
                  backgroundColor: "#5B63C7",
                  color: "#FFFFFF",
                  fontWeight: 600,
                  fontSize: 13.5,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                Ask <ArrowRight size={15} />
              </button>
            </form>
          </div>

          {/* Explore Seasonal Menu & Bistro Guide */}
          <div style={{ marginBottom: 12 }}>
            <h3
              style={{
                fontFamily: "'Plus Jakarta Sans', sans-serif",
                fontSize: 16,
                fontWeight: 700,
                color: "#17201C",
                margin: "0 0 10px",
              }}
            >
              Explore Seasonal Menu &amp; Dining Guide
            </h3>

            <CategoryChips
              categories={categories}
              selectedCategory={selectedCategory}
              onSelectCategory={setSelectedCategory}
            />

            <div style={{ width: "100%", maxWidth: "100%", overflowX: "clip" }}>
              {filteredCatalog.map((info) => (
                <ResortInfoCard
                  key={info.id}
                  info={info}
                  onClick={() => navigate(`/guest/concierge?q=${encodeURIComponent(`Tell me about ${info.title}`)}`)}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </GuestLayout>
  );
}
