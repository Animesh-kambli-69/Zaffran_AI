import React from "react";

export function Badge({ variant = "brand", children }) {
  const palettes = {
    brand: { bg: "#DDEBE5", color: "#167A65" },
    "risk-medium": { bg: "#FEF3C7", color: "#B45309" },
    purple: { bg: "#EEF0FF", color: "#5B63C7" },
    neutral: { bg: "#E5EAE7", color: "#66716C" },
  };
  const p = palettes[variant] || palettes.brand;
  return (
    <span
      style={{
        fontSize: 11,
        fontWeight: 700,
        padding: "3px 9px",
        borderRadius: 999,
        backgroundColor: p.bg,
        color: p.color,
        letterSpacing: "0.02em",
      }}
    >
      {children}
    </span>
  );
}
