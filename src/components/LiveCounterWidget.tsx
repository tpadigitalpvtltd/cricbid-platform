'use client';

import React, { useEffect, useState } from 'react';
import { Flame, Radio, RefreshCw, ShieldCheck } from 'lucide-react';

interface LiveCounterWidgetProps {
  tournamentSlug: string;
  initialCount?: number;
  externalCount?: number;
  onCountUpdate?: (count: number) => void;
}

export const LiveCounterWidget: React.FC<LiveCounterWidgetProps> = ({
  tournamentSlug,
  initialCount = 0,
  externalCount,
  onCountUpdate,
}) => {
  const [count, setCount] = useState<number>(() => {
    if (typeof externalCount === 'number' && externalCount >= 0) return externalCount;
    return initialCount;
  });

  useEffect(() => {
    if (typeof externalCount === 'number' && externalCount >= 0) {
      setCount(externalCount);
    }
  }, [externalCount]);

  const [isRefreshing, setIsRefreshing] = useState(false);

  const fetchLiveCount = async () => {
    try {
      setIsRefreshing(true);
      const res = await fetch(`/api/tournaments/${tournamentSlug}/stats`);
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.registeredCount === 'number') {
          setCount(data.registeredCount);
          onCountUpdate?.(data.registeredCount);
        }
      }
    } catch (err) {
      console.error('Failed to fetch live counter:', err);
    } finally {
      setIsRefreshing(false);
    }
  };

  useEffect(() => {
    fetchLiveCount();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && !document.hidden) {
        fetchLiveCount();
      }
    }, 30000);
    return () => clearInterval(interval);
  }, [tournamentSlug]);

  return (
    <div className="w-full rounded-2xl glass-panel-gold px-3.5 py-3 sm:px-5 sm:py-3.5 flex flex-row items-center justify-between gap-3 animate-in fade-in">
      {/* Left: Compact Pro Live Counter */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="relative shrink-0">
          <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 flex items-center justify-center text-white shadow-[0_0_20px_rgba(245,158,11,0.35)]">
            <Flame className="w-5 h-5 fill-current text-yellow-100" />
          </div>
          <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-400 border border-slate-950"></span>
          </span>
        </div>

        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[9px] font-extrabold px-1.5 py-0.5 rounded-md bg-rose-500/20 text-rose-300 border border-rose-400/30 uppercase tracking-wider inline-flex items-center gap-1">
              <Radio className="w-2.5 h-2.5 animate-pulse" /> LIVE POOL
            </span>
            <span className="text-[10px] font-semibold text-emerald-300 inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> Verified
            </span>
          </div>

          <div className="flex items-baseline gap-1.5 mt-0.5 truncate">
            <span className="text-base sm:text-xl font-black text-white tracking-tight truncate">
              <span className="text-amber-300">{count}</span> Players Registered
            </span>
          </div>
        </div>
      </div>

      {/* Right: Sleek Refresh Pill */}
      <button
        type="button"
        onClick={fetchLiveCount}
        disabled={isRefreshing}
        className="shrink-0 p-2.5 sm:px-3 sm:py-2 rounded-xl glass-pill hover:bg-white/[0.14] text-slate-200 hover:text-white transition-all flex items-center gap-1.5 text-[11px] font-bold active:scale-95"
        title="Refresh Live Count"
        aria-label="Refresh Live Count"
      >
        <RefreshCw className={`w-3.5 h-3.5 text-amber-300 ${isRefreshing ? 'animate-spin' : ''}`} />
        <span className="hidden sm:inline">Refresh</span>
      </button>
    </div>
  );
};
