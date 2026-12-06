import React, { useEffect, useState } from "react";

export default function QrPassCard({ qrPass, onScanned }) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [qrPass?.qr_url]);

  if (!qrPass || qrPass.verified) return null;

  return (
    <div
      style={{
        backgroundColor: "#FFFFFF",
        border: "1.5px solid #D96B27",
        borderRadius: 18,
        padding: 20,
        textAlign: "center",
        boxShadow: "0 10px 28px rgba(217, 107, 39, 0.14)",
      }}
    >
      <div style={{ fontSize: 11, letterSpacing: "0.1em", textTransform: "uppercase", color: "#D96B27", fontWeight: 700, marginBottom: 4 }}>
        Scan to Complete Booking
      </div>
      <p style={{ fontSize: 13, color: "#5A534B", margin: "0 0 12px" }}>{qrPass.summary}</p>
      {!imgFailed && qrPass.qr_url ? (
        <img
          src={qrPass.qr_url}
          alt="Scan to Complete Booking"
          onError={() => setImgFailed(true)}
          style={{ width: 170, height: 170, margin: "0 auto 14px", display: "block", borderRadius: 10, border: "1px solid #E5DCD0", backgroundColor: "#FFFFFF" }}
        />
      ) : (
        <svg
          viewBox="0 0 21 21"
          width="170"
          height="170"
          aria-label="Booking QR Code"
          style={{ margin: "0 auto 14px", display: "block", borderRadius: 10, border: "1px solid #E5DCD0", backgroundColor: "#FFFFFF", padding: 10 }}
        >
          <path
            fill="#12131A"
            d="M0 0h7v7H0V0zm1 1v5h5V1H1zm1 1h3v3H2V2zm12-2h7v7h-7V0zm1 1v5h5V1h-5zm1 1h3v3h-3V2zM0 14h7v7H0v-7zm1 1v5h5v-5H1zm1 1h3v3H2v-3zm7-14h2v2H9V2zm3 0h1v3h-1V2zM9 5h2v2H9V5zm3 2h2v2h-2V7zM8 9h3v2H8V9zm4 0h3v1h-3V9zm4 0h2v3h-2V9zm3 0h2v2h-2V9zM2 9h2v2H2V9zm3 1h2v2H5v-2zm4 2h2v3H9v-3zm3 0h2v2h-2v-2zm3 2h3v2h-3v-2zm-6 2h2v2H9v-2zm3 1h2v4h-2v-4zm3 2h2v2h-2v-2zm3-2h3v4h-3v-4z"
          />
        </svg>
      )}
      <button
        type="button"
        onClick={onScanned}
        style={{
          width: "100%",
          padding: "10px 14px",
          borderRadius: 10,
          border: "none",
          backgroundColor: "#12131A",
          color: "#FAF6F0",
          fontSize: 13,
          fontWeight: 700,
          cursor: "pointer",
        }}
      >
        I&apos;ve Scanned the QR Code
      </button>
    </div>
  );
}
