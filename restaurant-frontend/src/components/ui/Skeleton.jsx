import React from "react";

export default function Skeleton({ height = "100px", borderRadius = 14 }) {
  return (
    <div
      style={{
        height,
        borderRadius,
        background: "linear-gradient(90deg, #ECEFEC 25%, #F5F7F5 50%, #ECEFEC 75%)",
        backgroundSize: "200% 100%",
        animation: "shimmer 1.4s infinite",
      }}
    >
      <style>{`@keyframes shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }`}</style>
    </div>
  );
}
