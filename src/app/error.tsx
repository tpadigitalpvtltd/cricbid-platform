'use client';

import React, { useEffect } from 'react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('CricBid client error caught:', error);
    // Auto-recover ONCE from stale JS chunk errors after a fresh Netlify deployment
    try {
      const msg = String(error?.message || '');
      const isChunkError =
        msg.includes('Loading chunk') ||
        msg.includes('ChunkLoadError') ||
        msg.includes('Failed to fetch dynamically imported module');
      const alreadyReloaded = sessionStorage.getItem('cricbid_err_reloaded');
      if (isChunkError && !alreadyReloaded) {
        sessionStorage.setItem('cricbid_err_reloaded', '1');
        window.location.reload();
        return;
      }
    } catch {}
  }, [error]);

  return (
    <div className="min-h-screen stadium-bg flex items-center justify-center p-5 text-white">
      <div className="max-w-md w-full glass-card rounded-3xl p-6 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-amber-400/15 border border-amber-400/40 text-amber-300 flex items-center justify-center mx-auto text-2xl">
          ⚡
        </div>
        <h2 className="text-lg font-black uppercase tracking-tight">
          Quick Refresh Needed
        </h2>
        <p className="text-xs text-slate-300 leading-relaxed">
          A fresh update was just deployed to CricBid. Tap below to reload the latest version cleanly.
        </p>
        <div className="flex flex-col gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => {
              try {
                sessionStorage.removeItem('cricbid_err_reloaded');
              } catch {}
              window.location.reload();
            }}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 font-black text-xs uppercase tracking-wider shadow-lg"
          >
            Reload Latest Version
          </button>
          <button
            type="button"
            onClick={() => reset()}
            className="w-full py-2.5 rounded-xl glass-pill text-slate-200 font-bold text-xs uppercase tracking-wider"
          >
            Try Again
          </button>
        </div>
      </div>
    </div>
  );
}
