import React from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Home, Mic, ClipboardList, User, UtensilsCrossed } from "lucide-react";
import { useAuth } from "../../AuthContext";

const TABS = [
  { path: "/dashboard/guest", label: "Home & Menu", icon: Home },
  { path: "/guest/concierge", label: "AI Voice", icon: Mic },
  { path: "/guest/requests", label: "Reservations", icon: ClipboardList },
  { path: "/guest/profile", label: "Profile", icon: User },
];

export default function GuestLayout({ title, children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  return (
    <div
      style={{
        minHeight: "100vh",
        width: "100%",
        maxWidth: "100vw",
        overflowX: "clip",
        backgroundColor: "#F7F8F6",
        color: "#17201C",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Top Portal Bar */}
      <header
        style={{
          backgroundColor: "#FFFFFF",
          borderBottom: "1px solid #E5EAE7",
          position: "sticky",
          top: 0,
          zIndex: 50,
        }}
      >
        <div
          style={{
            maxWidth: 880,
            margin: "0 auto",
            padding: "12px 14px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Link
              to="/"
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                backgroundColor: "#167A65",
                color: "#FFFFFF",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                textDecoration: "none",
              }}
              title="Back to Landing Page"
            >
              <UtensilsCrossed size={18} />
            </Link>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: "#D96B27", textTransform: "uppercase", letterSpacing: "0.05em" }}>
                Zaffran &amp; Clay · Bandra West, Mumbai
              </div>
              <h1 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 16.5, fontWeight: 800, color: "#17201C", margin: 0 }}>
                {title || "Guest Dining Portal"}
              </h1>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button
              onClick={() => navigate("/guest/concierge")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 14px",
                borderRadius: 999,
                border: "none",
                backgroundColor: "#5B63C7",
                color: "#FFFFFF",
                fontSize: 12.5,
                fontWeight: 700,
                cursor: "pointer",
                boxShadow: "0 3px 10px rgba(91,99,199,0.28)",
              }}
            >
              <Mic size={14} /> Speak to AI
            </button>
            {!user && (
              <button
                onClick={() => navigate("/login")}
                style={{
                  padding: "8px 14px",
                  borderRadius: 999,
                  border: "1px solid #E5EAE7",
                  backgroundColor: "#FFFFFF",
                  color: "#17201C",
                  fontSize: 12.5,
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Navigation Strip */}
        <nav
          style={{
            maxWidth: 880,
            margin: "0 auto",
            padding: "0 20px",
            display: "flex",
            gap: 6,
            overflowX: "auto",
          }}
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = location.pathname === t.path;
            return (
              <Link
                key={t.path}
                to={t.path}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "10px 14px",
                  fontSize: 13,
                  fontWeight: active ? 700 : 600,
                  color: active ? "#167A65" : "#66716C",
                  borderBottom: active ? "2.5px solid #167A65" : "2.5px solid transparent",
                  textDecoration: "none",
                  whiteSpace: "nowrap",
                }}
              >
                <Icon size={15} />
                <span>{t.label}</span>
              </Link>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main style={{ flex: 1, width: "100%", maxWidth: 880, margin: "0 auto", padding: "24px 20px 48px" }}>
        {children}
      </main>
    </div>
  );
}
