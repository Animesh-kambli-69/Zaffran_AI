import React from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./AuthContext";
import LandingPage from "./pages/LandingPage";
import LoginPage from "./pages/LoginPage";
import GuestHome from "./pages/GuestHome";
import VoiceConciergePage from "./pages/VoiceConciergePage";
import GuestRequests from "./pages/GuestRequests";
import GuestProfilePage from "./pages/GuestProfilePage";

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/dashboard/guest" element={<GuestHome />} />
          <Route path="/guest" element={<Navigate to="/dashboard/guest" replace />} />
          <Route path="/guest/concierge" element={<VoiceConciergePage />} />
          <Route path="/guest/requests" element={<GuestRequests />} />
          <Route path="/guest/profile" element={<GuestProfilePage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
