import React from "react";
import { CalendarPlus, Check, MapPin } from "lucide-react";

/**
 * Apple Wallet-style Digital Reservation Pass with one-click .ics calendar export.
 */
export default function ReservationPass({ booking, onCancelRequest }) {
  if (!booking) return null;

  const downloadIcs = () => {
    const start = booking.reservationTime ? new Date(booking.reservationTime) : new Date(Date.now() + 24 * 3600 * 1000);
    const end = new Date(start.getTime() + 90 * 60 * 1000);
    const fmt = (d) => d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Ember & Sage Bistro//Reservation//EN",
      "BEGIN:VEVENT",
      `UID:${booking.id}@emberandsage.com`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:Dinner at Zaffran & Clay (${booking.id})`,
      "LOCATION:14 Pali Hill Road, Bandra West, Mumbai 400050",
      `DESCRIPTION:Confirmed Table ${booking.tableNumber || ""} (${booking.zone || "Zaffran & Clay"}). Confirmation ${booking.id}.`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ember-sage-${booking.id}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      style={{
        background: "linear-gradient(155deg, #1E1A17 0%, #141210 100%)",
        color: "#FAF7F2",
        borderRadius: 18,
        padding: 20,
        border: "1px solid #352E28",
        boxShadow: "0 16px 36px rgba(20, 18, 16, 0.24)",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <div>
          <div style={{ fontSize: 10.5, letterSpacing: "0.12em", textTransform: "uppercase", color: "#D96B27", fontWeight: 700 }}>
            Confirmed Reservation Pass
          </div>
          <h3 style={{ fontFamily: "var(--serif)", fontSize: 24, fontWeight: 600, margin: "2px 0 0", color: "#FAF6F0" }}>
            Zaffran &amp; Clay
          </h3>
        </div>
        <span
          style={{
            width: 30,
            height: 30,
            borderRadius: "50%",
            backgroundColor: "rgba(200,109,81,0.2)",
            border: "1px solid #C86D51",
            color: "#E89A7F",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Check size={16} />
        </span>
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: booking.entryId ? "1fr 1fr 1fr" : "1fr 1fr",
          gap: 12,
          padding: "12px 0",
          borderTop: "1px solid rgba(250,247,242,0.12)",
          borderBottom: "1px solid rgba(250,247,242,0.12)",
          marginBottom: 14,
        }}
      >
        <div>
          <div style={{ fontSize: 10.5, color: "#A89F95", textTransform: "uppercase" }}>Confirmation</div>
          <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: "0.04em", color: "#E89A7F" }}>{booking.id}</div>
        </div>
        {booking.entryId && (
          <div>
            <div style={{ fontSize: 10.5, color: "#A89F95", textTransform: "uppercase" }}>Entry ID</div>
            <div style={{ fontSize: 16, fontWeight: 800, letterSpacing: "0.06em", color: "#FDE68A" }}>{booking.entryId}</div>
          </div>
        )}
        <div>
          <div style={{ fontSize: 10.5, color: "#A89F95", textTransform: "uppercase" }}>Table</div>
          <div style={{ fontSize: 15, fontWeight: 600 }}>{booking.tableNumber ? `Table ${booking.tableNumber}` : "Assigned at Desk"}</div>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "#C9C0B6", marginBottom: 16 }}>
        <MapPin size={13} color="#D96B27" />
        <span>14 Pali Hill Road, Bandra West, Mumbai</span>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          onClick={downloadIcs}
          style={{
            flex: 1,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            padding: "10px 12px",
            borderRadius: 10,
            border: "none",
            backgroundColor: "#C86D51",
            color: "#FAF7F2",
            fontSize: 12.5,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          <CalendarPlus size={15} /> Add to Calendar (.ics)
        </button>
        {onCancelRequest && (
          <button
            type="button"
            onClick={() => onCancelRequest(booking.id)}
            style={{
              padding: "10px 12px",
              borderRadius: 10,
              border: "1px solid rgba(250,247,242,0.2)",
              backgroundColor: "transparent",
              color: "#D8CFC5",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
