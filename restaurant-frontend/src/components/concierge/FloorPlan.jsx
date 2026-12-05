import React from "react";
import { Users } from "lucide-react";

const ZONES = [
  { key: "main_hall", title: "Main Dining Hall", sub: "Warm Jaali Chandeliers · Indoor" },
  { key: "courtyard", title: "Courtyard Verandah", sub: "Open-Air Garden · Lantern Lit" },
  { key: "spice_counter", title: "Spice Kitchen Counter", sub: "Live Clay Tandoor View" },
  { key: "maharaja_alcove", title: "Private Maharaja Alcove", sub: "Family & Celebrations" },
];

export default function FloorPlan({ tables = [], highlightedTable = null, onSelectTable }) {
  return (
    <div>
      {tables.length === 0 ? (
        <p style={{ fontSize: 13, color: "#787067" }}>Loading live floor plan from PostgreSQL...</p>
      ) : (
        ZONES.map((z) => {
          const list = tables.filter((t) => t.zone === z.key);
          if (list.length === 0) return null;
          return (
            <div key={z.key} style={{ marginBottom: 16 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 7 }}>
                <h4 style={{ fontFamily: "var(--serif)", fontSize: 19, fontWeight: 600, color: "#12131A", margin: 0 }}>
                  {z.title}
                </h4>
                <span style={{ fontSize: 11, color: "#787067" }}>{z.sub}</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 9 }}>
                {list.map((t) => {
                  const isHeld = highlightedTable && t.table_number.toUpperCase() === highlightedTable.toUpperCase();
                  const isBooked = !isHeld && Boolean(t.has_upcoming_booking);
                  const status = isHeld ? "Held by AI" : isBooked ? "Booked" : "Available";

                  const bg = isHeld ? "#FFF3EC" : isBooked ? "#F1ECE4" : "#FFFFFF";
                  const border = isHeld ? "#D96B27" : isBooked ? "#E5DCD0" : "#DDD2C3";
                  const pillBg = isHeld ? "#D96B27" : isBooked ? "#DED6CA" : "#E6F0EA";
                  const pillColor = isHeld ? "#FAF6F0" : isBooked ? "#6E655D" : "#1D5E46";

                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => onSelectTable && onSelectTable(t)}
                      style={{
                        textAlign: "left",
                        padding: "11px 13px",
                        borderRadius: 12,
                        backgroundColor: bg,
                        border: `1px solid ${border}`,
                        cursor: "pointer",
                        boxShadow: isHeld ? "0 0 0 2px rgba(217,107,39,0.22)" : "none",
                      }}
                    >
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
                        <span style={{ fontFamily: "var(--serif)", fontSize: 18, fontWeight: 700, color: "#12131A" }}>
                          Table {t.table_number}
                        </span>
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: 999,
                            backgroundColor: pillBg,
                            color: pillColor,
                          }}
                        >
                          {status}
                        </span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, color: "#6E655D" }}>
                        <Users size={13} />
                        <span>Seats up to {t.capacity}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
