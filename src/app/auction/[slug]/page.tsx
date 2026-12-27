'use client';

import React, { useEffect, useState, useRef } from 'react';
import { useParams } from 'next/navigation';
import confetti from 'canvas-confetti';
import {
  Volume2,
  ZoomIn,
  RotateCcw,
  ZoomOut,
  ChevronUp,
  ChevronDown,
  MoveVertical,
  VolumeX,
  Maximize2,
  Minimize2,
  Radio,
  Trophy,
  Swords,
  Flame,
  Coins,
  CheckCircle2,
  Gavel,
  ShieldAlert,
  Zap,
  Users,
} from 'lucide-react';
import { FullAuctionState, TournamentTeam } from '@/lib/auctionTypes';
import { auctionAudio } from '@/lib/audioSynthesizer';
import { realtimeClient as supabase } from '@/lib/realtimeClient';

function getInitials(name: string): string {
  if (!name) return 'PL';
  const clean = name.replace(/[()[\]{}]/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}


function isStateUnchanged(prev: FullAuctionState | null, incoming: FullAuctionState | null): boolean {
  if (prev === incoming) return true;
  if (!prev || !incoming) return false;

  const pr = prev.room;
  const ir = incoming.room;
  if (!pr || !ir) return false;

  if (
    pr.status !== ir.status ||
    pr.currentPlayerId !== ir.currentPlayerId ||
    pr.currentBid !== ir.currentBid ||
    pr.currentBiddingTeamId !== ir.currentBiddingTeamId ||
    pr.lastAction !== ir.lastAction ||
    pr.lastActionTimestamp !== ir.lastActionTimestamp ||
    pr.timerSeconds !== ir.timerSeconds ||
    pr.timerRunning !== ir.timerRunning
  ) {
    return false;
  }

  if (
    prev.currentPlayer?.registrationId !== incoming.currentPlayer?.registrationId ||
    prev.currentPlayer?.photoUrl !== incoming.currentPlayer?.photoUrl ||
    prev.currentPlayer?.fullName !== incoming.currentPlayer?.fullName ||
    prev.room?.basePrice !== incoming.room?.basePrice
  ) {
    return false;
  }

  if (
    (prev.teams?.length || 0) !== (incoming.teams?.length || 0) ||
    (prev.soldHistory?.length || 0) !== (incoming.soldHistory?.length || 0) ||
    (prev.recentBids?.length || 0) !== (incoming.recentBids?.length || 0)
  ) {
    return false;
  }

  if (prev.recentBids?.[0]?.id !== incoming.recentBids?.[0]?.id) {
    return false;
  }

  return true;
}

export default function ProjectorAuctionPage() {
  const params = useParams();
  const slug = params?.slug as string;

  const [state, setState] = useState<FullAuctionState | null>(null);
  const [loading, setLoading] = useState(true);
  const isFetchingProjectorRef = useRef(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // 5-Second Final Call Hammer Timer State (NO automatic counting timer)
  const [hammerCountdown, setHammerCountdown] = useState<number | null>(null);
  const hammerTimerRef = useRef<NodeJS.Timeout | null>(null);


  // Photo Zoom, Pan & Framing Controls
  const [photoFit, setPhotoFit] = useState<'contain' | 'cover'>('contain');
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [panY, setPanY] = useState<number>(0);
  const [photoLoadError, setPhotoLoadError] = useState<boolean>(false);

  // Sold / Unsold Celebration Modals
  const [showSoldModal, setShowSoldModal] = useState(false);
  const [showUnsoldModal, setShowUnsoldModal] = useState(false);
  const [lastSoldData, setLastSoldData] = useState<{
    playerName: string;
    teamName: string;
    teamLogo?: string;
    teamColor?: string;
    amount: number;
  } | null>(null);

  const prevBidAmountRef = useRef<number>(0);
  const prevActionRef = useRef<string>('');
  const serverOfflineUntilRef = useRef<number>(0);

  // Initialize sound mute state
  useEffect(() => {
    setIsMuted(auctionAudio.getIsMuted());
  }, []);

  // Fetch auction state (lightweight ?view=live payload for sub-15ms transfer)
  const fetchState = async () => {
    if (!slug || isFetchingProjectorRef.current) return;
    if (Date.now() < serverOfflineUntilRef.current) {
      setLoading(false);
      return;
    }
    isFetchingProjectorRef.current = true;
    try {
      const res = await fetch(`/api/auction/${slug}?view=live&t=${Date.now()}`, { cache: 'no-store' });
      if (res.status === 503 || res.status === 504) {
        serverOfflineUntilRef.current = Date.now() + 45000;
        setState((curr) => {
          if (!curr) {
            fetch('/seed/ympl-state.json')
              .then((r) => r.json())
              .then((j) => {
                if (j?.state) handleIncomingState(j.state);
              })
              .catch(() => {});
          }
          return curr;
        });
        return;
      }
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.state) {
          handleIncomingState(json.state);
        }
      }
    } catch (e) {
      setState((curr) => {
        if (!curr) {
          fetch('/seed/ympl-state.json')
            .then((r) => r.json())
            .then((j) => {
              if (j?.state) handleIncomingState(j.state);
            })
            .catch(() => {});
        }
        return curr;
      });
    } finally {
      isFetchingProjectorRef.current = false;
      setLoading(false);
    }
  };

  const clearLocalHammerTimer = () => {
    if (hammerTimerRef.current) {
      clearInterval(hammerTimerRef.current);
      hammerTimerRef.current = null;
    }
    setHammerCountdown(null);
  };

  const startLocalHammerCountdown = () => {
    clearLocalHammerTimer();
    setHammerCountdown(5);
    auctionAudio.playCountdownTick(5);

    let count = 5;
    hammerTimerRef.current = setInterval(() => {
      count -= 1;
      if (count <= 0) {
        clearLocalHammerTimer();
      } else {
        setHammerCountdown(count);
        auctionAudio.playCountdownTick(count);
      }
    }, 1000);
  };

  const handleIncomingState = (newState: FullAuctionState) => {
    setState((prevState) => {
      if (!newState || !newState.room) return prevState;
      if (prevState && isStateUnchanged(prevState, newState)) return prevState;

      // Strict Stale Packet Protection: never let an older poll revert the Projector screen!
      const prevTs = Number(prevState?.room?.lastActionTimestamp) || 0;
      const incomingTs = Number(newState?.room?.lastActionTimestamp) || 0;
      if (
        prevState &&
        prevTs > 0 &&
        incomingTs > 0 &&
        incomingTs < prevTs &&
        Date.now() - prevTs < 15000 &&
        prevState.room?.lastAction !== 'INIT'
      ) {
        return prevState;
      }

      // Bid Protection: Never downgrade the bid for the same player unless explicit RESET/UNDO/NEXT
      const isSamePlayer =
        prevState?.room?.currentPlayerId &&
        newState.room?.currentPlayerId &&
        prevState.room.currentPlayerId === newState.room.currentPlayerId;

      let effectiveState = newState;
      const isRealRasterDataUri = (url?: string) =>
        Boolean(url && url.startsWith('data:image/') && !url.startsWith('data:image/svg+xml'));

      // Apply any custom/edited player name, role, or photo saved on the same browser
      if (effectiveState.currentPlayer && slug && typeof window !== 'undefined' && window.localStorage) {
        try {
          const cleanSlug = slug.toLowerCase();
          const savedCustomRaw = window.localStorage.getItem(`cricbid_custom_players_${cleanSlug}`);
          if (savedCustomRaw) {
            const customMap = JSON.parse(savedCustomRaw);
            const customEntry = customMap?.[effectiveState.currentPlayer.registrationId];
            if (customEntry) {
              effectiveState = {
                ...effectiveState,
                currentPlayer: {
                  ...effectiveState.currentPlayer,
                  fullName: customEntry.fullName || effectiveState.currentPlayer.fullName,
                  role: customEntry.role || effectiveState.currentPlayer.role,
                  age: customEntry.age || effectiveState.currentPlayer.age,
                  battingStyle: customEntry.battingStyle || effectiveState.currentPlayer.battingStyle,
                  bowlingStyle: customEntry.bowlingStyle || effectiveState.currentPlayer.bowlingStyle,
                  photoUrl: isRealRasterDataUri(customEntry.photoUrl)
                    ? customEntry.photoUrl
                    : effectiveState.currentPlayer.photoUrl,
                },
              };
            }
          }
        } catch {}
      }

      // Preserve rich raster base64 photoUrl if incoming compact packet only carries /api/player-photo/... or SVG placeholder for the same player
      if (
        isSamePlayer &&
        isRealRasterDataUri(prevState?.currentPlayer?.photoUrl) &&
        effectiveState.currentPlayer &&
        !isRealRasterDataUri(effectiveState.currentPlayer.photoUrl)
      ) {
        effectiveState = {
          ...effectiveState,
          currentPlayer: {
            ...effectiveState.currentPlayer,
            photoUrl: prevState!.currentPlayer!.photoUrl,
          },
        };
      }

      if (
        isSamePlayer &&
        prevState &&
        newState.room.currentBid < prevState.room.currentBid &&
        newState.room.lastAction !== 'UNDO' &&
        newState.room.lastAction !== 'RESET' &&
        newState.room.lastAction !== 'NEXT'
      ) {
        effectiveState = {
          ...effectiveState,
          room: {
            ...effectiveState.room,
            currentBid: prevState.room.currentBid,
            currentBiddingTeamId: prevState.room.currentBiddingTeamId,
          },
          currentBiddingTeam: prevState.currentBiddingTeam,
        };
      }

      // 1. Check for new higher bid -> Cancel hammer countdown and play chime
      if (
        prevState &&
        effectiveState.room.currentBid > prevBidAmountRef.current &&
        effectiveState.room.currentBiddingTeamId
      ) {
        clearLocalHammerTimer();
        auctionAudio.playBidChime();
      }
      prevBidAmountRef.current = effectiveState.room.currentBid;

      // 2. Check for action changes
      const currentActionKey = `${effectiveState.room.lastAction}_${effectiveState.room.lastActionTimestamp}`;
      if (prevActionRef.current !== currentActionKey) {
        prevActionRef.current = currentActionKey;

        // 5-Second Hammer Final Call triggered by Auctioneer
        if (effectiveState.room.lastAction === 'HAMMER_5S') {
          startLocalHammerCountdown();
        } else if (effectiveState.room.lastAction === 'CANCEL_HAMMER' || effectiveState.room.lastAction === 'NEW_BID') {
          clearLocalHammerTimer();
        } else if (effectiveState.room.lastAction === 'SOLD' && effectiveState.currentBiddingTeam) {
          clearLocalHammerTimer();
          const winningTeam = effectiveState.currentBiddingTeam;
          const soldAmount = effectiveState.room.currentBid;
          const pName = effectiveState.currentPlayer?.fullName || 'Player';

          setLastSoldData({
            playerName: pName,
            teamName: winningTeam.name,
            teamLogo: winningTeam.logoUrl,
            teamColor: winningTeam.color || '#f59e0b',
            amount: soldAmount,
          });

          setShowSoldModal(true);
          setShowUnsoldModal(false);
          auctionAudio.playSoldHammer();

          // Confetti celebration
          try {
            confetti({
              particleCount: 160,
              spread: 110,
              origin: { y: 0.6 },
              colors: [winningTeam.color || '#f59e0b', '#10e87b', '#38bdf8', '#ffffff'],
            });
          } catch (err) {}

          setTimeout(() => setShowSoldModal(false), 5000);
        } else if (effectiveState.room.lastAction === 'UNSOLD') {
          clearLocalHammerTimer();
          setShowUnsoldModal(true);
          setShowSoldModal(false);
          auctionAudio.playUnsoldBuzzer();
          setTimeout(() => setShowUnsoldModal(false), 3500);
        } else if (effectiveState.room.lastAction === 'NEXT' || effectiveState.room.lastAction === 'RESET') {
          clearLocalHammerTimer();
          setShowSoldModal(false);
          setShowUnsoldModal(false);
        }
      }

      return effectiveState;
    });
  };

  // 1. Native Browser BroadcastChannel + localStorage + SSE event stream for 0ms instantaneous sync
  useEffect(() => {
    setPhotoLoadError(false);
  }, [state?.currentPlayer?.registrationId, state?.currentPlayer?.photoUrl]);

  useEffect(() => {
    if (!slug || typeof window === 'undefined') return;
    const cleanSlug = slug.toLowerCase();
    const storageKey = `cricbid_live_state_${cleanSlug}`;
    const photoTransformKey = `cricbid_photo_transform_${cleanSlug}`;
    const playerPhotoKey = `cricbid_player_photo_${cleanSlug}`;

    const applyPhotoPacket = (pkt: any) => {
      if (typeof pkt?.zoomScale === 'number') setZoomScale(pkt.zoomScale);
      if (typeof pkt?.panY === 'number') setPanY(pkt.panY);
      if (pkt?.photoFit === 'contain' || pkt?.photoFit === 'cover') setPhotoFit(pkt.photoFit);
    };

    const applyPlayerPhotoUpdate = (pkt: any) => {
      if (!pkt?.playerId || !pkt?.photoUrl) return;
      setPhotoLoadError(false);
      setState((prev) => {
        if (!prev || !prev.currentPlayer || prev.currentPlayer.registrationId !== pkt.playerId) return prev;
        return {
          ...prev,
          currentPlayer: {
            ...prev.currentPlayer,
            photoUrl: String(pkt.photoUrl),
          },
        };
      });
    };

    // Hydrate immediately from localStorage if controller has active state on this machine
    try {
      const cachedRaw = window.localStorage.getItem(storageKey);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (parsed?.state?.room) {
          handleIncomingState(parsed.state);
          setLoading(false);
        }
      }
    } catch {}

    // Listen to storage events across windows/tabs (0ms latency)
    const onStorage = (e: StorageEvent) => {
      if (e.key === storageKey && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed?.state?.room) {
            handleIncomingState(parsed.state);
          }
        } catch {}
      } else if (e.key === photoTransformKey && e.newValue) {
        try {
          applyPhotoPacket(JSON.parse(e.newValue));
        } catch {}
      } else if (e.key === playerPhotoKey && e.newValue) {
        try {
          applyPlayerPhotoUpdate(JSON.parse(e.newValue));
        } catch {}
      }
    };
    window.addEventListener('storage', onStorage);

    // Listen to BroadcastChannel (0ms latency)
    let bc: BroadcastChannel | null = null;
    if ('BroadcastChannel' in window) {
      bc = new BroadcastChannel(`cricbid_auction_${cleanSlug}`);
      bc.onmessage = (event) => {
        if (event.data?.type === 'PHOTO_TRANSFORM') {
          applyPhotoPacket(event.data);
        } else if (event.data?.type === 'PLAYER_PHOTO') {
          applyPlayerPhotoUpdate(event.data);
        } else if (event.data?.state) {
          handleIncomingState(event.data.state);
        }
      };
    }

    // Listen to Server-Sent Events (/api/auction/[slug]/stream) for <1ms live push
    let es: EventSource | null = null;
    if ('EventSource' in window) {
      try {
        es = new EventSource(`/api/auction/${slug}/stream`);
        es.onmessage = (evt) => {
          try {
            const data = JSON.parse(evt.data);
            if (data?.state?.room) {
              handleIncomingState(data.state);
            }
          } catch {}
        };
      } catch {}
    }

    return () => {
      window.removeEventListener('storage', onStorage);
      if (bc) bc.close();
      if (es) es.close();
    };
  }, [slug]);

  // 2. Cross-Device Public WebSocket Relay (ntfy.sh) for <50ms Mobile-to-Projector TV sync
  useEffect(() => {
    if (!slug || typeof window === 'undefined' || !('WebSocket' in window)) return;
    const cleanSlug = slug.toLowerCase().replace(/[^a-z0-9]/g, '_').slice(0, 48);
    const ntfyTopic = `cricbid_live_${cleanSlug}`;
    let ws: WebSocket | null = null;
    let reconnectTimer: NodeJS.Timeout | null = null;
    let isUnmounted = false;

    const handleInnerPayload = (inner: any) => {
      if (inner?.type === 'PHOTO_TRANSFORM') {
        if (typeof inner.zoomScale === 'number') setZoomScale(inner.zoomScale);
        if (typeof inner.panY === 'number') setPanY(inner.panY);
        if (inner.photoFit === 'contain' || inner.photoFit === 'cover') setPhotoFit(inner.photoFit);
      } else if (inner?.type === 'PLAYER_PHOTO' && inner?.playerId && inner?.photoUrl) {
        setPhotoLoadError(false);
        setState((prev) => {
          if (!prev || !prev.currentPlayer || prev.currentPlayer.registrationId !== inner.playerId) return prev;
          return {
            ...prev,
            currentPlayer: {
              ...prev.currentPlayer,
              photoUrl: String(inner.photoUrl),
            },
          };
        });
      } else if (inner?.state?.room) {
        handleIncomingState(inner.state);
      }
    };

    const connectWs = () => {
      if (isUnmounted) return;
      try {
        ws = new WebSocket(`wss://ntfy.sh/${ntfyTopic}/ws`);
        ws.onmessage = (evt) => {
          try {
            const outer = JSON.parse(evt.data);
            if (outer?.event === 'message') {
              if (outer?.attachment?.url) {
                fetch(outer.attachment.url)
                  .then((r) => r.json())
                  .then(handleInnerPayload)
                  .catch(() => {});
              } else if (outer?.message) {
                handleInnerPayload(JSON.parse(outer.message));
              }
            }
          } catch {}
        };
        ws.onclose = () => {
          if (!isUnmounted) {
            reconnectTimer = setTimeout(connectWs, 3000);
          }
        };
      } catch {}
    };

    connectWs();

    return () => {
      isUnmounted = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) {
        try {
          ws.close();
        } catch {}
      }
    };
  }, [slug]);

  // 3. Supabase Realtime broadcast listener
  useEffect(() => {
    if (!slug) return;
    const channelName = `auction_${slug.toLowerCase()}`;
    const channel = supabase.channel(channelName);

    const onIncoming = (msg: any) => {
      if (msg?.payload?.state) {
        handleIncomingState(msg.payload.state);
      } else {
        fetchState();
      }
    };

    channel
      .on('broadcast', { event: 'BID_PLACED' }, onIncoming)
      .on('broadcast', { event: 'STATE_UPDATE' }, onIncoming)
      .on('broadcast', { event: '*' }, onIncoming)
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
      clearLocalHammerTimer();
    };
  }, [slug]);

  // 4. Lightweight polling fallback
  useEffect(() => {
    fetchState();
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && !document.hidden) {
        fetchState();
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [slug]);

  const toggleSound = () => {
    const muted = auctionAudio.toggleMute();
    setIsMuted(muted);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  if (loading && !state) {
    return (
      <div className="min-h-screen bg-[#040714] text-white flex flex-col items-center justify-center p-6 font-sans">
        <div className="w-16 h-16 border-4 border-amber-400 border-t-transparent rounded-full animate-spin mb-4 shadow-[0_0_30px_rgba(245,158,11,0.5)]"></div>
        <h2 className="text-xl font-black uppercase tracking-widest text-amber-400">
          Connecting to CricBid Live 4K Projector Arena...
        </h2>
        <p className="text-xs text-slate-400 mt-2 font-mono">Initializing Broadcast VFX Engine</p>
      </div>
    );
  }

  const { room, currentPlayer, currentBiddingTeam, teams, recentBids } = state || {
    room: { status: 'WAITING', currentBid: 0, basePrice: 1000 },
    currentPlayer: null,
    currentBiddingTeam: null,
    teams: [],
    recentBids: [],
  };

  const isPureBatsman = currentPlayer?.role === 'Pure Batsman';
  const playerBids = (recentBids || []).filter(
    (b: any) => b.playerId === currentPlayer?.registrationId
  );

  return (
    <div className="min-h-screen bg-[#040714] text-white flex flex-col justify-between overflow-x-hidden selection:bg-amber-400 selection:text-slate-950 font-sans relative">
      
      {/* Stadium Ambient Floodlights */}
      <div className="absolute -top-32 -left-32 w-[550px] h-[550px] bg-amber-500/10 rounded-full blur-[150px] pointer-events-none" />
      <div className="absolute top-1/3 -right-32 w-[600px] h-[600px] bg-cyan-500/10 rounded-full blur-[180px] pointer-events-none" />
      <div className="absolute bottom-0 left-1/4 w-[700px] h-[350px] bg-emerald-500/10 rounded-full blur-[180px] pointer-events-none" />

      {/* TOP BROADCAST BAR */}
      <header className="relative z-30 flex items-center justify-between px-6 sm:px-10 py-3.5 border-b border-amber-500/20 bg-slate-950/80 backdrop-blur-xl shadow-lg">
        <div className="flex items-center gap-3 sm:gap-4 min-w-0">
          <div className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded-full bg-rose-500 animate-ping"></span>
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-500/20 border border-rose-500/40 text-rose-400 text-xs font-black tracking-widest uppercase">
              <Radio className="w-3.5 h-3.5" /> LIVE AUCTION
            </div>
          </div>
          <h1 className="text-base sm:text-2xl font-black uppercase tracking-tight text-white truncate drop-shadow">
            {currentPlayer?.tournamentTitle || 'CricBid Mega Player Auction 2026'}
          </h1>
        </div>

        {/* Status & Controls */}
        <div className="flex items-center gap-3 shrink-0">
          <span
            className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider border shadow-md ${
              room.status === 'ACTIVE'
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-400'
                : room.status === 'PAUSED'
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-400'
                : 'bg-slate-800 border-slate-700 text-slate-300'
            }`}
          >
            {room.status}
          </span>

          <button
            onClick={toggleSound}
            className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-amber-400 text-slate-300 hover:text-white transition-all shadow-md"
            title={isMuted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {isMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
          </button>

          <button
            onClick={toggleFullscreen}
            className="p-2.5 rounded-xl bg-slate-900 border border-slate-700 hover:border-amber-400 text-slate-300 hover:text-white transition-all shadow-md"
            title="Toggle Fullscreen 4K View"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* 5-SECOND FINAL CALL (HAMMER) VFX OVERLAY BANNER */}
      {hammerCountdown !== null && (
        <div className="relative z-40 w-full bg-gradient-to-r from-red-950 via-rose-900 to-red-950 border-y-4 border-amber-400 py-3.5 px-6 shadow-[0_0_50px_rgba(244,63,94,0.7)] animate-pulse">
          <div className="max-w-[1920px] mx-auto flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 sm:gap-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-black shadow-lg shrink-0">
                <Gavel className="w-7 h-7 animate-bounce stroke-[2.5]" />
              </div>
              <div>
                <h3 className="text-lg sm:text-2xl font-black uppercase tracking-widest text-amber-300">
                  ⚡ FINAL CALL! GOING ONCE... GOING TWICE...
                </h3>
                <p className="text-xs sm:text-sm text-slate-200 font-semibold">
                  {currentBiddingTeam ? `Holding: ${currentBiddingTeam.name} (₹${room.currentBid.toLocaleString('en-IN')})` : 'No bids placed yet'} • Raise now or gavel falls!
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs sm:text-sm font-black uppercase text-amber-300 hidden sm:inline">HAMMER IN:</span>
              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-black border-2 border-amber-400 text-amber-400 flex items-center justify-center font-mono font-black text-3xl sm:text-4xl shadow-[0_0_25px_rgba(245,158,11,0.6)]">
                {hammerCountdown}s
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MAIN BROADCAST ARENA */}
      <main className="relative z-10 flex-1 px-4 sm:px-8 py-5 sm:py-7 max-w-[1920px] mx-auto w-full flex flex-col justify-center">
        {currentPlayer ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8 items-center">
            
            {/* LEFT / CENTER: HUGE HERO PLAYER STAGE CARD (7 Cols on desktop) */}
            <div className="lg:col-span-7 flex flex-col items-center">
              <div className="w-full max-w-xl lg:max-w-none h-[420px] sm:h-[500px] lg:h-[560px] rounded-3xl border-2 border-amber-400/80 shadow-[0_0_50px_rgba(245,158,11,0.35)] relative overflow-hidden bg-slate-950 flex flex-col justify-end">
                
                {/* Stadium Spotlight Behind Player */}
                <div className="absolute inset-0 bg-radial from-amber-500/20 via-transparent to-transparent opacity-80 pointer-events-none" />

                {/* Massive Hero Photo with Ambient Glow & Smart Framing */}
                {currentPlayer.photoUrl && !photoLoadError ? (
                  <>
                    {/* Ambient Blurred Backdrop so there are never empty black bars */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={currentPlayer.photoUrl}
                      alt=""
                      onError={() => setPhotoLoadError(true)}
                      className="absolute inset-0 w-full h-full object-cover blur-2xl opacity-40 scale-125 pointer-events-none"
                    />
                    {/* Foreground Sharp Player Photo with Zoom & Pan */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      key={`${currentPlayer.registrationId}_${(currentPlayer.photoUrl || '').slice(-24)}`}
                      src={currentPlayer.photoUrl}
                      alt={currentPlayer.fullName}
                      onError={() => setPhotoLoadError(true)}
                      style={{
                        transform: `scale(${zoomScale}) translateY(${panY}%)`,
                        transformOrigin: 'center center',
                      }}
                      className={`absolute inset-0 w-full h-full ${
                        photoFit === 'contain' ? 'object-contain' : 'object-cover object-center'
                      } transition-all duration-200 z-10`}
                    />
                  </>
                ) : (
                  <div className="absolute inset-0 bg-gradient-to-br from-slate-900 via-slate-950 to-amber-950/80 flex flex-col items-center justify-center pb-24 z-10">
                    <div className="w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-slate-900/90 border-4 border-amber-400/80 shadow-[0_0_40px_rgba(245,158,11,0.45)] flex items-center justify-center font-black text-amber-400 text-5xl sm:text-7xl tracking-widest mb-3">
                      {getInitials(currentPlayer.fullName)}
                    </div>
                    <p className="text-lg sm:text-2xl font-black text-white uppercase tracking-wider px-4 text-center">
                      {currentPlayer.fullName}
                    </p>
                    <p className="text-xs sm:text-sm font-bold text-amber-400/90 uppercase tracking-widest mt-1">
                      {currentPlayer.role || 'Official Draft Player'}
                    </p>
                  </div>
                )}

                {/* Interactive Photo Zoom & Pan Floating Controls */}
                {currentPlayer.photoUrl && (
                  <div className="absolute top-14 right-4 z-30 flex items-center gap-1 bg-slate-950/85 backdrop-blur-md p-1 rounded-xl border border-amber-400/40 shadow-[0_4px_20px_rgba(0,0,0,0.6)] text-slate-300">
                    <button
                      type="button"
                      onClick={() => setZoomScale((z) => Math.max(0.6, +(z - 0.1).toFixed(2)))}
                      className="p-1.5 rounded-lg hover:bg-slate-800 hover:text-amber-400 text-xs font-bold transition-colors"
                      title="Zoom Out Photo"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhotoFit((f) => (f === 'contain' ? 'cover' : 'contain'))}
                      className="px-2 py-1 rounded-lg hover:bg-slate-800 hover:text-amber-400 text-[10px] font-black uppercase tracking-wider transition-colors border border-slate-700/60"
                      title="Toggle Fit Full Photo / Fill Box"
                    >
                      {photoFit === 'contain' ? 'Fit' : 'Fill'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomScale((z) => Math.min(2.5, +(z + 0.1).toFixed(2)))}
                      className="p-1.5 rounded-lg hover:bg-slate-800 hover:text-amber-400 text-xs font-bold transition-colors"
                      title="Zoom In Photo"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <div className="w-[1px] h-4 bg-slate-700 mx-0.5" />
                    <button
                      type="button"
                      onClick={() => setPanY((y) => y - 5)}
                      className="p-1.5 rounded-lg hover:bg-slate-800 hover:text-amber-400 text-xs font-bold transition-colors"
                      title="Move Photo Up"
                    >
                      <ChevronUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPanY((y) => y + 5)}
                      className="p-1.5 rounded-lg hover:bg-slate-800 hover:text-amber-400 text-xs font-bold transition-colors"
                      title="Move Photo Down"
                    >
                      <ChevronDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => { setZoomScale(1); setPanY(0); setPhotoFit('contain'); }}
                      className="p-1.5 rounded-lg hover:bg-slate-800 hover:text-amber-400 text-xs font-bold transition-colors"
                      title="Reset Zoom & Position"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                )}

                {/* Subtle vignette gradient over photo */}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/20 to-transparent opacity-90 pointer-events-none" />

                {/* Top Badges Floating Over Photo */}
                <div className="absolute top-4 left-4 right-4 flex items-center justify-between z-20 pointer-events-none">
                  <span className="px-3.5 py-1.5 rounded-xl bg-amber-400 text-slate-950 font-black text-xs uppercase tracking-wider shadow-[0_0_20px_rgba(245,158,11,0.5)]">
                    👑 {currentPlayer.role}
                  </span>
                  <span className="px-3.5 py-1.5 rounded-xl bg-slate-950/90 border border-amber-400/60 text-amber-300 font-mono text-xs font-black shadow-lg">
                    💰 BASE: ₹{room.basePrice.toLocaleString('en-IN')}
                  </span>
                </div>

                {/* BROADCAST CAUTION-TAPE / LOWER-THIRD BIDDING STRIP */}
                <div className="relative z-20 w-full border-t-2 border-amber-400 bg-gradient-to-r from-black/95 via-[#161005]/95 to-black/95 backdrop-blur-xl p-4 sm:p-5 shadow-[0_-10px_35px_rgba(0,0,0,0.8)]">
                  
                  {/* Caution Tape Hazard Strip Accent Top Border */}
                  <div className="absolute -top-1.5 left-0 right-0 h-1.5 bg-[repeating-linear-gradient(45deg,#f59e0b_0,#f59e0b_10px,#000_10px,#000_20px)] shadow-md" />

                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-4">
                    
                    {/* Current Bid Counter */}
                    <div className="text-center sm:text-left min-w-0">
                      <span className="text-[11px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5 justify-center sm:justify-start">
                        <Coins className="w-3.5 h-3.5 text-amber-400" /> CURRENT HIGHEST BID
                      </span>
                      <div className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-amber-300 via-yellow-200 to-amber-400 drop-shadow-[0_0_25px_rgba(245,158,11,0.6)] font-mono leading-tight">
                        ₹ {room.currentBid.toLocaleString('en-IN')}
                      </div>
                    </div>

                    {/* Holding Team Banner */}
                    <div className="flex flex-col items-center sm:items-end justify-center shrink-0">
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 block mb-1">
                        HOLDING TEAM BID
                      </span>

                      {currentBiddingTeam ? (
                        <div className="flex items-center gap-3 bg-slate-900/90 p-2.5 px-4 rounded-2xl border-2 border-emerald-400 shadow-[0_0_25px_rgba(16,185,129,0.35)] animate-pulse">
                          {currentBiddingTeam.logoUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={currentBiddingTeam.logoUrl}
                              alt={currentBiddingTeam.name}
                              className="w-10 h-10 rounded-xl object-cover bg-slate-800 p-0.5 border border-slate-700"
                            />
                          ) : (
                            <div
                              className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-sm text-slate-950 shadow"
                              style={{ backgroundColor: currentBiddingTeam.color || '#f59e0b' }}
                            >
                              {currentBiddingTeam.shortName || 'TM'}
                            </div>
                          )}
                          <div className="text-left">
                            <h4 className="text-base font-black uppercase text-white tracking-wide">
                              {currentBiddingTeam.name}
                            </h4>
                            <span className="text-[10px] text-emerald-400 font-bold uppercase tracking-wider block">
                              👑 HIGHEST BIDDER
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div className="text-xs font-bold text-amber-300 bg-amber-500/10 border border-amber-500/30 px-4 py-2 rounded-xl animate-pulse">
                          ⚠️ Awaiting Opening Bid ({room.status === 'ACTIVE' ? 'Ready' : 'Paused'})
                        </div>
                      )}
                    </div>

                  </div>
                </div>

              </div>
            </div>

            {/* RIGHT: PLAYER IDENTITY & STATS (5 Cols on desktop) */}
            <div className="lg:col-span-5 flex flex-col justify-between space-y-5">
              
              {/* Header Box */}
              <div className="bg-[#080d1a]/85 backdrop-blur-xl rounded-3xl border border-amber-500/30 p-6 sm:p-7 shadow-2xl relative overflow-hidden">
                <div className="absolute top-0 right-0 w-60 h-60 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

                <div className="flex items-center gap-2 mb-2">
                  <span className="px-3 py-1 rounded-xl bg-slate-900 border border-slate-700 text-amber-400 font-mono text-xs font-black">
                    {currentPlayer.registrationId}
                  </span>
                  <span className="text-xs text-slate-400 font-bold">
                    Age: <strong className="text-white font-mono text-sm">{currentPlayer.age} YRS</strong>
                  </span>
                </div>

                <h2 className="text-3xl sm:text-5xl lg:text-6xl font-black uppercase tracking-tight text-white drop-shadow-[0_4px_25px_rgba(0,0,0,0.9)] leading-none mb-4">
                  {currentPlayer.fullName}
                </h2>

                {/* Attributes Row */}
                <div className="flex flex-wrap items-center gap-2.5 mb-4">
                  <span className="px-3.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-amber-300 flex items-center gap-1.5 shadow">
                    <Swords className="w-4 h-4 text-amber-400" /> {currentPlayer.battingStyle}
                  </span>

                  {!isPureBatsman && currentPlayer.bowlingStyle && currentPlayer.bowlingStyle !== 'None' && (
                    <span className="px-3.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-bold text-emerald-300 flex items-center gap-1.5 shadow">
                      <Flame className="w-4 h-4 text-emerald-400" /> {currentPlayer.bowlingStyle}
                    </span>
                  )}
                </div>

                {/* Achievement Quote */}
                {currentPlayer.stats && currentPlayer.stats !== 'No previous achievements provided' && (
                  <div className="bg-slate-950/80 rounded-2xl p-4 border border-slate-800 text-xs sm:text-sm text-slate-300 italic">
                    &ldquo;{currentPlayer.stats}&rdquo;
                  </div>
                )}
              </div>

              {/* Bidding Battle Feed / Log */}
              <div className="bg-[#080d1a]/85 backdrop-blur-xl rounded-3xl border border-slate-800 p-5 shadow-2xl">
                <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-800">
                  <span className="text-xs font-black uppercase tracking-wider text-amber-400 flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-400" /> Live Bidding Momentum
                  </span>
                  <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" /> FLOOR ACTIVE
                  </span>
                </div>

                {playerBids.length === 0 ? (
                  <div className="text-center py-5 text-xs text-slate-500 font-mono">
                    Awaiting bids from franchises...
                  </div>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1 scrollbar-thin">
                    {playerBids.slice(0, 4).map((b: any, idx: number) => (
                      <div
                        key={b.id || idx}
                        className={`p-2.5 rounded-xl border flex items-center justify-between text-xs ${
                          idx === 0
                            ? 'bg-amber-400/10 border-amber-400/50 font-black text-amber-300 shadow'
                            : 'bg-slate-950/60 border-slate-800 text-slate-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-slate-500 text-[10px]">#{idx + 1}</span>
                          <span className="truncate font-bold uppercase">{b.teamName}</span>
                        </div>
                        <span className="font-mono font-black text-amber-400 shrink-0">
                          ₹ {b.amount.toLocaleString('en-IN')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

            </div>

          </div>
        ) : (
          <div className="text-center py-24 bg-[#080d1a]/80 rounded-3xl border border-slate-800 max-w-xl mx-auto p-8 shadow-2xl">
            <Trophy className="w-20 h-20 text-amber-400 mx-auto mb-4 animate-pulse" />
            <h3 className="text-3xl font-black uppercase text-white tracking-wide">
              Auction Stage Waiting
            </h3>
            <p className="text-sm text-slate-400 mt-2">
              The auctioneer will load the next player from the draft pool shortly.
            </p>
          </div>
        )}
      </main>

      {/* BOTTOM FRANCHISES PURSE & SQUAD BAR (Full Width) */}
      <footer className="relative z-20 w-full bg-slate-950/90 border-t border-amber-500/20 px-6 sm:px-10 py-3 backdrop-blur-xl">
        <div className="max-w-[1920px] mx-auto flex items-center justify-between gap-4">
          <div className="text-[11px] font-black uppercase tracking-widest text-slate-400 shrink-0 hidden md:flex items-center gap-1.5">
            <Users className="w-4 h-4 text-amber-400" /> FRANCHISES ({teams.length}):
          </div>

          <div className="flex-1 flex items-center gap-3 overflow-x-auto scrollbar-none py-1">
            {teams.map((t) => {
              const isLeading = currentBiddingTeam?.id === t.id;
              return (
                <div
                  key={t.id}
                  className={`p-2 px-3.5 rounded-2xl border transition-all shrink-0 flex items-center gap-2.5 ${
                    isLeading
                      ? 'border-emerald-400 bg-emerald-500/20 ring-2 ring-emerald-400/50 shadow-[0_0_20px_rgba(16,185,129,0.3)] scale-105'
                      : 'border-slate-800 bg-slate-900/80 hover:border-slate-700'
                  }`}
                >
                  <div
                    className="w-6 h-6 rounded-md overflow-hidden flex items-center justify-center font-black text-[9px] text-slate-950 shrink-0 shadow"
                    style={{ backgroundColor: t.color || '#f59e0b' }}
                  >
                    {t.logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={t.logoUrl} alt={t.name} className="w-full h-full object-cover" />
                    ) : (
                      t.shortName || 'TM'
                    )}
                  </div>
                  <div>
                    <h5 className="text-xs font-black text-white uppercase truncate max-w-[110px]">
                      {t.name}
                    </h5>
                    <div className="flex items-center gap-2 text-[10px] font-mono">
                      <span className="text-amber-400 font-bold">₹{t.remainingPurse.toLocaleString('en-IN')}</span>
                      <span className="text-slate-500">• {t.boughtPlayersCount}/{t.maxPlayers}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </footer>

      {/* SOLD CELEBRATION MODAL */}
      {showSoldModal && lastSoldData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-2xl animate-in zoom-in-95 duration-200">
          <div className="max-w-xl w-full bg-[#080d1a] border-4 border-emerald-400 rounded-3xl p-8 sm:p-10 text-center shadow-[0_0_100px_rgba(16,185,129,0.6)] relative overflow-hidden">
            <div className="absolute -top-24 -right-24 w-60 h-60 bg-emerald-500/20 rounded-full blur-3xl pointer-events-none" />

            <div className="w-20 h-20 rounded-3xl bg-emerald-500/20 border-2 border-emerald-400 text-emerald-400 flex items-center justify-center mx-auto mb-4 shadow-xl">
              <CheckCircle2 className="w-12 h-12 stroke-[2.5]" />
            </div>

            <div className="inline-block px-6 py-1.5 rounded-full bg-emerald-500 text-slate-950 font-black text-sm uppercase tracking-widest shadow-lg mb-3">
              HAMMER FALLS • OFFICIALLY SOLD!
            </div>

            <h2 className="text-3xl sm:text-5xl font-black uppercase text-white tracking-tight mb-2">
              {lastSoldData.playerName}
            </h2>

            <div className="text-xs text-slate-400 uppercase tracking-widest mb-6">
              SOLD TO
            </div>

            <div className="p-4 rounded-2xl bg-slate-900 border border-slate-700 inline-flex items-center gap-3 mb-6">
              {lastSoldData.teamLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={lastSoldData.teamLogo} alt={lastSoldData.teamName} className="w-10 h-10 rounded-xl object-cover" />
              ) : (
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center font-black text-sm text-slate-950"
                  style={{ backgroundColor: lastSoldData.teamColor }}
                >
                  TM
                </div>
              )}
              <span className="text-xl sm:text-2xl font-black uppercase text-white">
                {lastSoldData.teamName}
              </span>
            </div>

            <div className="text-4xl sm:text-6xl font-black font-mono text-transparent bg-clip-text bg-gradient-to-r from-amber-300 to-yellow-400 drop-shadow-[0_0_30px_rgba(245,158,11,0.6)]">
              ₹ {lastSoldData.amount.toLocaleString('en-IN')}
            </div>
          </div>
        </div>
      )}

      {/* UNSOLD CELEBRATION MODAL */}
      {showUnsoldModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90 backdrop-blur-2xl animate-in zoom-in-95 duration-200">
          <div className="max-w-md w-full bg-[#080d1a] border-4 border-rose-500 rounded-3xl p-8 text-center shadow-[0_0_100px_rgba(244,63,94,0.6)]">
            <div className="w-20 h-20 rounded-3xl bg-rose-500/20 border-2 border-rose-500 text-rose-500 flex items-center justify-center mx-auto mb-4 shadow-xl">
              <ShieldAlert className="w-12 h-12 stroke-[2.5]" />
            </div>

            <div className="inline-block px-5 py-1.5 rounded-full bg-rose-500 text-white font-black text-xs uppercase tracking-widest shadow-lg mb-3">
              AUCTION RESULT
            </div>

            <h2 className="text-3xl sm:text-4xl font-black uppercase text-white tracking-tight mb-2">
              PLAYER UNSOLD
            </h2>
            <p className="text-xs text-slate-400">
              Returning to draft pool for accelerated round.
            </p>
          </div>
        </div>
      )}

    </div>
  );
}
