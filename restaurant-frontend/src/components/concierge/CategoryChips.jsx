import React from "react";

export default function CategoryChips({ categories = [], selectedCategory, onSelectCategory }) {
  const all = ["ALL", ...categories];
  return (
    <div
      style={{
        display: "flex",
        gap: 8,
        overflowX: "auto",
        paddingBottom: 10,
        marginBottom: 8,
      }}
    >
      {all.map((cat) => {
        const active = selectedCategory === cat;
        return (
          <button
            key={cat}
            onClick={() => onSelectCategory(cat)}
            style={{
              padding: "7px 14px",
              borderRadius: 999,
              border: `1px solid ${active ? "#167A65" : "#E5EAE7"}`,
              backgroundColor: active ? "#167A65" : "#FFFFFF",
              color: active ? "#FFFFFF" : "#66716C",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
              whiteSpace: "nowrap",
              transition: "all 0.15s",
            }}
          >
            {cat === "ALL" ? "All Menu & Guide" : cat}
          </button>
        );
      })}
    </div>
  );
}
