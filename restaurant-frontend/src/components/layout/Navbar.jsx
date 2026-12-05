import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { Mic, UtensilsCrossed } from "lucide-react";
import { useAuth } from "../../AuthContext";

export default function Navbar() {
  const { user } = useAuth();
  const navigate = useNavigate();

  return (
    <header className="relative z-20 w-full px-6 md:px-12 py-5 flex items-center justify-between">
      <Link to="/" className="flex items-center gap-2.5 no-underline">
        <div className="liquid-glass w-9 h-9 rounded-xl flex items-center justify-center text-amber-300">
          <UtensilsCrossed size={18} />
        </div>
        <span className="text-white font-semibold tracking-tight text-lg">
          Zaffran &amp; Clay
        </span>
      </Link>

      <div className="flex items-center gap-3">
        <button
          onClick={() => navigate("/guest/concierge")}
          className="liquid-glass rounded-full px-4 py-2 text-sm font-medium text-white flex items-center gap-2 cursor-pointer hover:bg-white/15 transition"
        >
          <Mic size={15} className="text-amber-300" />
          <span>AI Voice Receptionist</span>
        </button>

        {user ? (
          <button
            onClick={() => navigate("/dashboard/guest")}
            className="rounded-full px-5 py-2 text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-500 transition cursor-pointer border-0"
          >
            Guest Portal
          </button>
        ) : (
          <button
            onClick={() => navigate("/login")}
            className="rounded-full px-5 py-2 text-sm font-semibold bg-white text-gray-950 hover:bg-gray-100 transition cursor-pointer border-0"
          >
            Login
          </button>
        )}
      </div>
    </header>
  );
}
