import React from "react";

const DIET_OPTIONS = [null, "Jain", "Pure Veg", "Halal", "Gluten-Free", "Spicy"];

export default function DietaryMenuPanel({ menuItems, dietFilter, onSelectDiet }) {
  const filtered = !dietFilter
    ? menuItems
    : menuItems.filter((item) => {
        const hay = `${item.badge || ""} ${item.description || ""}`.toLowerCase();
        if (dietFilter === "Allergy-Safe") return !hay.includes("pine nut") && !hay.includes("nut");
        return hay.includes(dietFilter.toLowerCase().replace("-free", ""));
      });

  return (
    <div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {DIET_OPTIONS.map((diet) => (
          <button
            key={diet || "all"}
            type="button"
            onClick={() => onSelectDiet(diet)}
            style={{
              padding: "4px 10px",
              borderRadius: 999,
              border: `1px solid ${dietFilter === diet ? "#D96B27" : "#E5DCD0"}`,
              backgroundColor: dietFilter === diet ? "#D96B27" : "#FFFFFF",
              color: dietFilter === diet ? "#FAF6F0" : "#5A534B",
              fontSize: 11.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {diet || "All Dishes"}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {filtered.map((item) => (
          <div
            key={item.id}
            style={{
              padding: "10px 12px",
              borderRadius: 10,
              backgroundColor: "#FFFFFF",
              border: `1px solid ${dietFilter ? "#D96B27" : "#E5DCD0"}`,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
              <strong style={{ fontFamily: "var(--serif)", fontSize: 17, color: "#12131A", display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span
                  title={item.vegType === "non-veg" ? "Non-Veg" : "Pure Veg"}
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 2,
                    border: `1.5px solid ${item.vegType === "non-veg" ? "#B91C1C" : "#15803D"}`,
                    backgroundColor: item.vegType === "non-veg" ? "#B91C1C" : "#15803D",
                    display: "inline-block",
                    flexShrink: 0,
                  }}
                />
                {item.title}
              </strong>
              <span style={{ fontSize: 13, fontWeight: 700, color: "#D96B27" }}>{item.price}</span>
            </div>
            <div style={{ fontSize: 11.5, color: "#787067", marginTop: 2 }}>{item.badge}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
