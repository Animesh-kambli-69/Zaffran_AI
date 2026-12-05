import React, { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Mic } from "lucide-react";
import { useAuth } from "../AuthContext";
import Navbar from "../components/layout/Navbar";

export default function LandingPage() {
  const videoRef = useRef(null);
  const { user } = useAuth();
  const navigate = useNavigate();
  const logos = ["Michelin", "Eater", "Resy", "JamesBeard", "BonAppétit", "Zagat"];

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let animationFrame;
    const fadeDuration = 0.5;

    const updateOpacity = () => {
      if (!video.duration) {
        animationFrame = requestAnimationFrame(updateOpacity);
        return;
      }
      const currentTime = video.currentTime;
      const duration = video.duration;

      let opacity = 1;
      if (currentTime < fadeDuration) {
        opacity = currentTime / fadeDuration;
      } else if (duration - currentTime < fadeDuration) {
        opacity = Math.max(0, (duration - currentTime) / fadeDuration);
      }

      video.style.opacity = opacity.toString();
      animationFrame = requestAnimationFrame(updateOpacity);
    };

    const handlePlay = () => {
      cancelAnimationFrame(animationFrame);
      animationFrame = requestAnimationFrame(updateOpacity);
    };

    const handleEnded = () => {
      cancelAnimationFrame(animationFrame);
      video.style.opacity = "0";
      setTimeout(() => {
        video.currentTime = 0;
        video.play().catch(console.error);
      }, 100);
    };

    video.addEventListener("play", handlePlay);
    video.addEventListener("ended", handleEnded);

    video.play().catch(console.error);

    return () => {
      cancelAnimationFrame(animationFrame);
      video.removeEventListener("play", handlePlay);
      video.removeEventListener("ended", handleEnded);
    };
  }, []);

  const handleConsultClick = () => {
    if (!user) {
      navigate("/login");
      return;
    }
    navigate("/dashboard/guest");
  };

  return (
    <div className="relative min-h-screen w-full flex flex-col overflow-hidden bg-gray-950">
      <div className="absolute inset-0 w-full h-full overflow-hidden z-0 pointer-events-none">
        <video
          ref={videoRef}
          src="https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/hf_20260328_065045_c44942da-53c6-4804-b734-f9e07fc22e08.mp4"
          className="absolute inset-0 w-full h-full object-cover"
          style={{ opacity: 0 }}
          muted
          playsInline
        />
      </div>

      <Navbar />

      <div className="relative z-10 flex flex-col flex-1 overflow-visible">
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[984px] h-[527px] opacity-90 bg-gray-950 blur-[82px] pointer-events-none -z-10 rounded-full" />

        <div className="flex-1 flex flex-col items-center justify-center text-center px-4 relative mt-12">
          <div className="liquid-glass rounded-full px-4 py-1.5 text-xs uppercase tracking-widest text-amber-200/90 mb-4">
            14 Pali Hill Road • Bandra West, Mumbai • Contemporary Indian Fine Dining
          </div>

          <h1 className="text-[84px] md:text-[175px] font-normal leading-[1.02] tracking-[-0.024em] font-[family-name:var(--font-headline)] m-0">
            <span className="text-white">Zaffran </span>
            <span
              className="bg-clip-text text-transparent"
              style={{ backgroundImage: "linear-gradient(to left, #D96B27, #B8860B, #FDE68A)" }}
            >
              AI
            </span>
          </h1>

          <p className="text-[var(--hero-sub)] text-lg leading-8 max-w-lg mt-[12px] opacity-85">
            Namaste. Welcome to Zaffran &amp; Clay, Mumbai. Speak naturally in English, Hindi, or Marathi with our AI Host to reserve your table.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-4 mt-[28px]">
            <button
              className="btn-heroSecondary rounded-full px-[28px] py-[18px] text-base md:text-lg font-medium cursor-pointer flex items-center gap-2.5"
              onClick={() => navigate("/guest/concierge")}
            >
              <Mic size={20} className="text-amber-300" />
              Book Table via AI Voice
            </button>

            <button
              className="rounded-full px-[28px] py-[18px] text-base md:text-lg font-semibold cursor-pointer bg-emerald-600 hover:bg-emerald-500 text-white border-0 transition shadow-lg"
              onClick={handleConsultClick}
            >
              {user ? "Go to Guest Portal" : "Login to Guest Portal"}
            </button>
          </div>
        </div>

        {/* Logo Marquee */}
        <div className="w-full pb-10 mt-auto pt-20">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-12 overflow-hidden px-8">
            <div className="shrink-0 text-white/50 text-sm leading-snug text-left">
              Featured across<br />culinary guides
            </div>

            <div
              className="flex-1 overflow-hidden relative"
              style={{
                maskImage: "linear-gradient(to right, transparent, black 10%, black 90%, transparent)",
                WebkitMaskImage: "linear-gradient(to right, transparent, black 10%, black 90%, transparent)",
              }}
            >
              <div className="flex w-max animate-marquee">
                <div className="flex gap-16 pr-16 shrink-0">
                  {logos.map((logo, i) => (
                    <div key={`a-${i}`} className="flex items-center gap-3">
                      <div className="liquid-glass w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold text-white">
                        {logo.charAt(0)}
                      </div>
                      <span className="text-base font-semibold text-white">{logo}</span>
                    </div>
                  ))}
                </div>
                <div className="flex gap-16 pr-16 shrink-0" aria-hidden="true">
                  {logos.map((logo, i) => (
                    <div key={`b-${i}`} className="flex items-center gap-3">
                      <div className="liquid-glass w-6 h-6 rounded-lg flex items-center justify-center text-xs font-bold text-white">
                        {logo.charAt(0)}
                      </div>
                      <span className="text-base font-semibold text-white">{logo}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <style>{`
        @keyframes marquee {
          0% { transform: translateX(0%); }
          100% { transform: translateX(-50%); }
        }
        .animate-marquee {
          animation: marquee 20s linear infinite;
        }
      `}</style>
    </div>
  );
}
