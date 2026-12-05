import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Sparkles, ArrowRight } from "lucide-react";
import { useAuth } from "../AuthContext";
import Navbar from "../components/layout/Navbar";

export default function LoginPage() {
  const { login, register } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState("login"); // "login" | "register"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("aarav@zaffranandclay.in");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("password123");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (mode === "login") {
        await login(email, password);
      } else {
        await register({ name, email, phone, password });
      }
      navigate("/dashboard/guest");
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async () => {
    setError("");
    setSubmitting(true);
    try {
      await login("aarav@zaffranandclay.in", "password123");
      navigate("/dashboard/guest");
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-gray-950 flex flex-col relative overflow-hidden">
      <div
        className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[720px] h-[420px] opacity-35 blur-[110px] pointer-events-none rounded-full"
        style={{ background: "linear-gradient(135deg, #167A65, #5B63C7, #d97706)" }}
      />

      <Navbar />

      <div className="relative z-10 flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-white rounded-2xl p-7 shadow-2xl border border-gray-200">
          <div className="flex gap-2 p-1 bg-gray-100 rounded-xl mb-6">
            <button
              type="button"
              onClick={() => { setMode("login"); setError(""); }}
              className={`flex-1 py-2 rounded-lg text-sm font-semibold cursor-pointer border-0 transition ${
                mode === "login" ? "bg-white text-gray-900 shadow-sm" : "bg-transparent text-gray-500"
              }`}
            >
              Guest Sign In
            </button>
            <button
              type="button"
              onClick={() => { setMode("register"); setEmail(""); setPassword(""); setError(""); }}
              className={`flex-1 py-2 rounded-lg text-sm font-semibold cursor-pointer border-0 transition ${
                mode === "register" ? "bg-white text-gray-900 shadow-sm" : "bg-transparent text-gray-500"
              }`}
            >
              Create Account
            </button>
          </div>

          <h2 style={{ fontFamily: "'Plus Jakarta Sans', sans-serif", fontSize: 22, fontWeight: 800, color: "#17201C", margin: "0 0 6px" }}>
            {mode === "login" ? "Welcome Back to Ember & Sage" : "Join Ember & Sage Bistro"}
          </h2>
          <p style={{ fontSize: 13.5, color: "#66716C", margin: "0 0 20px" }}>
            {mode === "login"
              ? "Sign in to manage reservations, dining preferences, and voice bookings."
              : "Create your guest profile for personalized AI table reservations."}
          </p>

          <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
            {mode === "register" && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    placeholder="Elena Vance"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full h-10 px-3.5 rounded-lg border border-gray-200 text-sm text-gray-900 outline-none focus:border-emerald-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">Phone Number</label>
                  <input
                    type="tel"
                    required
                    placeholder="512-555-0199"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="w-full h-10 px-3.5 rounded-lg border border-gray-200 text-sm text-gray-900 outline-none focus:border-emerald-600"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Email Address</label>
              <input
                type="email"
                required
                placeholder="guest@emberandsage.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full h-10 px-3.5 rounded-lg border border-gray-200 text-sm text-gray-900 outline-none focus:border-emerald-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full h-10 px-3.5 rounded-lg border border-gray-200 text-sm text-gray-900 outline-none focus:border-emerald-600"
              />
            </div>

            {error && (
              <div className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              style={{ backgroundColor: "#167A65" }}
              className="w-full h-11 rounded-xl text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer border-0 mt-1 hover:opacity-95 transition"
            >
              <span>{submitting ? "Please wait..." : mode === "login" ? "Sign In" : "Create Guest Account"}</span>
              <ArrowRight size={16} />
            </button>
          </form>

          {mode === "login" && (
            <div className="mt-5 pt-4 border-t border-gray-100">
              <button
                type="button"
                onClick={handleDemoLogin}
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer border border-indigo-200 transition"
              >
                <Sparkles size={14} />
                1-Click Demo Login (Aarav Sharma — Royal Table)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
