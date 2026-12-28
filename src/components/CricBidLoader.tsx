'use client';

import React from 'react';

interface CricBidLoaderProps {
  message?: string;
  subtext?: string;
}

export const CricBidLoader: React.FC<CricBidLoaderProps> = ({
  message = 'Loading CricBid...',
  subtext = 'Syncing live tournament & auction data',
}) => {
  return (
    <div className="min-h-screen w-full stadium-bg flex flex-col items-center justify-center p-6 text-white select-none">
      <div className="relative flex flex-col items-center">
        {/* Outer Ambient Glow */}
        <div className="absolute -inset-8 rounded-full bg-gradient-to-tr from-amber-400/25 via-emerald-400/20 to-cyan-400/20 blur-2xl animate-pulse pointer-events-none" />

        {/* Spinning Luminous Ring + Official CricBid Logo */}
        <div className="relative w-24 h-24 sm:w-28 sm:h-28 flex items-center justify-center">
          <div className="absolute inset-0 rounded-3xl border-2 border-amber-400/30 animate-ping [animation-duration:2.2s]" />
          <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl p-[2.5px] bg-gradient-to-tr from-amber-400 via-yellow-300 to-emerald-400 shadow-[0_0_40px_rgba(245,158,11,0.35)]">
            <div className="w-full h-full rounded-[21px] bg-[#060a16] flex items-center justify-center p-3 overflow-hidden">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="CricBid"
                className="w-full h-full object-contain animate-pulse"
              />
            </div>
          </div>
        </div>

        {/* Brand Wordmark */}
        <div className="mt-5 flex items-center gap-2">
          <span className="text-2xl sm:text-3xl font-black tracking-tight text-white uppercase">
            Cric
            <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-400 to-yellow-300">
              Bid
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-md text-[10px] font-black tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 uppercase">
            PRO
          </span>
        </div>

        {/* Loading Bar */}
        <div className="w-44 h-1 rounded-full bg-white/10 overflow-hidden mt-4">
          <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-emerald-400 animate-[pulse_1.2s_ease-in-out_infinite]" />
        </div>

        <p className="text-xs font-bold uppercase tracking-widest text-amber-300/90 mt-3 text-center">
          {message}
        </p>
        <p className="text-[11px] text-slate-400 mt-1 text-center">
          {subtext}
        </p>
      </div>
    </div>
  );
};
