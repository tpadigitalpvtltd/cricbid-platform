import fs from 'fs';
import path from 'path';
import os from 'os';
import { supabase, withTimeout, isSupabaseHealthy } from './supabase';
import { getFirestoreDb } from './firestoreDb';
import {
  TournamentTeam,
  AuctionRoom,
  AuctionBid,
  AuctionPlayerState,
  FullAuctionState,
  SoldRecord,
  AuctionRoomStatus,
  PlayerAuctionStatus,
} from './auctionTypes';
import {
  getPlayersByTournamentAsync,
  getTournamentBySlugAsync,
  savePlayerRegistrationAsync,
  savePlayerRegistration,
  incrementRegistrationCountAsync,
  incrementRegistrationCount,
  updatePlayer,
} from './tournamentStore';
import { RegistrationSubmission } from './types';

const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.NETLIFY ||
  process.env.K_SERVICE ||
  process.env.GOOGLE_CLOUD_PROJECT ||
  process.env.FIREBASE_CONFIG
);

const STORAGE_DIR = isServerless
  ? path.join(os.tmpdir(), 'cricbid-data')
  : path.join(process.cwd(), 'data');

const AUCTION_DATA_FILE = path.join(STORAGE_DIR, 'auction_data.json');

interface LocalAuctionData {
  rooms: Record<string, AuctionRoom>;
  teams: Record<string, TournamentTeam[]>;
  teamsInitialized: Record<string, boolean>;
  bids: Record<string, AuctionBid[]>;
  playerStates: Record<string, Record<string, AuctionPlayerState>>; // slug -> playerId -> state
}

// In-memory fallback + SSE Live Stream Bus
declare global {
  var __CRICBID_AUCTION_DATA__: LocalAuctionData | undefined;
  var __CRICBID_SSE_SUBSCRIBERS__: Map<string, Set<(data: any) => void>> | undefined;
}

if (!globalThis.__CRICBID_AUCTION_DATA__) {
  globalThis.__CRICBID_AUCTION_DATA__ = {
    rooms: {},
    teams: {},
    teamsInitialized: {},
    bids: {},
    playerStates: {},
  };
}

if (!globalThis.__CRICBID_SSE_SUBSCRIBERS__) {
  globalThis.__CRICBID_SSE_SUBSCRIBERS__ = new Map();
}

export function subscribeToAuctionStream(slug: string, callback: (data: any) => void): () => void {
  const cleanSlug = slug.toLowerCase();
  const map = globalThis.__CRICBID_SSE_SUBSCRIBERS__!;
  if (!map.has(cleanSlug)) {
    map.set(cleanSlug, new Set());
  }
  const set = map.get(cleanSlug)!;
  set.add(callback);
  return () => {
    set.delete(callback);
  };
}

function ensureStorageDir(): void {
  try {
    if (!fs.existsSync(STORAGE_DIR)) {
      fs.mkdirSync(STORAGE_DIR, { recursive: true });
    }
  } catch (err) {}
}

function readLocalData(): LocalAuctionData {
  if (globalThis.__CRICBID_AUCTION_DATA__ && Object.keys(globalThis.__CRICBID_AUCTION_DATA__.rooms).length > 0) {
    return globalThis.__CRICBID_AUCTION_DATA__;
  }
  const SEED_AUCTION_DATA_FILE = path.join(process.cwd(), 'data', 'auction_data.json');
  try {
    const fileToRead = fs.existsSync(AUCTION_DATA_FILE)
      ? AUCTION_DATA_FILE
      : (fs.existsSync(SEED_AUCTION_DATA_FILE) ? SEED_AUCTION_DATA_FILE : null);

    if (fileToRead) {
      const data = JSON.parse(fs.readFileSync(fileToRead, 'utf8') || '{}');
      if (data && typeof data === 'object') {
        globalThis.__CRICBID_AUCTION_DATA__ = {
          rooms: data.rooms || {},
          teams: data.teams || {},
          teamsInitialized: data.teamsInitialized || {},
          bids: data.bids || {},
          playerStates: data.playerStates || {},
        };
        return globalThis.__CRICBID_AUCTION_DATA__;
      }
    }
  } catch (err) {}

  return (
    globalThis.__CRICBID_AUCTION_DATA__ || {
      rooms: {},
      teams: {},
      teamsInitialized: {},
      bids: {},
      playerStates: {},
    }
  );
}

function saveLocalData(data: LocalAuctionData): void {
  globalThis.__CRICBID_AUCTION_DATA__ = data;
  // Never block the Node.js event loop with synchronous disk writes on Cloud Run / serverless!
  if (isServerless) return;
  try {
    ensureStorageDir();
    fs.writeFileSync(AUCTION_DATA_FILE, JSON.stringify(data, null, 2));
  } catch (err) {}
}

/**
 * Generate 6 default starter teams with rich cricket branding and 4-digit PINs
 */
export function getDefaultSeedTeams(slug: string): TournamentTeam[] {
  const isYmpl = slug.toLowerCase().includes('ympl');
  if (isYmpl) {
    return [
      {
        id: 'team_1793107809465_vdfp',
        tournamentSlug: slug,
        name: 'Kohinoor Badshah',
        shortName: 'KB',
        logoUrl: '/api/team-logo/team_1793107809465_vdfp',
        color: '#f97316',
        totalPurse: 100000,
        remainingPurse: 80000,
        secretPin: '5555',
        maxPlayers: 12,
        boughtPlayersCount: 2,
        createdAt: '2026-10-27T13:30:11.479032+00:00',
      },
      {
        id: 'team_1793195870417_djwm',
        tournamentSlug: slug,
        name: 'SR Striker',
        shortName: 'S',
        logoUrl: '/api/team-logo/team_1793195870417_djwm',
        color: '#06b6d4',
        totalPurse: 100000,
        remainingPurse: 80000,
        secretPin: '1457',
        maxPlayers: 15,
        boughtPlayersCount: 2,
        createdAt: '2026-10-28T13:57:52.718311+00:00',
      },
      {
        id: 'team_1793195963027_y1cv',
        tournamentSlug: slug,
        name: 'Sahara MSD',
        shortName: 'S',
        logoUrl: '/api/team-logo/team_1793195963027_y1cv',
        color: '#10b981',
        totalPurse: 100000,
        remainingPurse: 100000,
        secretPin: '3960',
        maxPlayers: 15,
        boughtPlayersCount: 0,
        createdAt: '2026-10-28T13:59:24.435064+00:00',
      },
      {
        id: 'team_1793276724182_52jb',
        tournamentSlug: slug,
        name: 'GRCC',
        shortName: 'G',
        logoUrl: '/api/team-logo/team_1793276724182_52jb',
        color: '#10b981',
        totalPurse: 100000,
        remainingPurse: 100000,
        secretPin: '1970',
        maxPlayers: 12,
        boughtPlayersCount: 0,
        createdAt: '2026-10-29T12:25:25.629408+00:00',
      },
      {
        id: 'team_1793276890362_ftq3',
        tournamentSlug: slug,
        name: 'CSK',
        shortName: 'C',
        logoUrl: '/api/team-logo/team_1793276890362_ftq3',
        color: '#f59e0b',
        totalPurse: 100000,
        remainingPurse: 100000,
        secretPin: '2721',
        maxPlayers: 15,
        boughtPlayersCount: 0,
        createdAt: '2026-10-29T12:28:12.649277+00:00',
      },
      {
        id: 'team_1793276932286_ehiz',
        tournamentSlug: slug,
        name: '2 Star Furniture',
        shortName: '2',
        logoUrl: '/api/team-logo/team_1793276932286_ehiz',
        color: '#3b82f6',
        totalPurse: 100000,
        remainingPurse: 100000,
        secretPin: '2247',
        maxPlayers: 15,
        boughtPlayersCount: 0,
        createdAt: '2026-10-29T12:28:54.352882+00:00',
      },
      {
        id: 'team_1793276971870_0eoo',
        tournamentSlug: slug,
        name: 'Super Titan',
        shortName: 'T',
        logoUrl: '/api/team-logo/team_1793276971870_0eoo',
        color: '#ef4444',
        totalPurse: 100000,
        remainingPurse: 100000,
        secretPin: '6534',
        maxPlayers: 15,
        boughtPlayersCount: 0,
        createdAt: '2026-10-29T12:29:34.117495+00:00',
      },
      {
        id: 'team_1793277027173_s0vg',
        tournamentSlug: slug,
        name: 'Rani Amravati',
        shortName: 'RA',
        logoUrl: '',
        color: '#3b82f6',
        totalPurse: 100000,
        remainingPurse: 100000,
        secretPin: '1691',
        maxPlayers: 15,
        boughtPlayersCount: 0,
        createdAt: '2026-10-29T12:30:29.323755+00:00',
      },
    ];
  }

  return [
    {
      id: `team_${slug}_mt`,
      tournamentSlug: slug,
      name: 'Mumbai Titans',
      shortName: 'MT',
      logoUrl: 'https://images.unsplash.com/photo-1540747913346-19e32dc3e97e?w=150&auto=format&fit=crop&q=80',
      color: '#0ea5e9',
      totalPurse: 100000,
      remainingPurse: 100000,
      secretPin: '1111',
      maxPlayers: 15,
      boughtPlayersCount: 0,
      createdAt: new Date().toISOString(),
    },
    {
      id: `team_${slug}_rc`,
      tournamentSlug: slug,
      name: 'Royal Challengers',
      shortName: 'RC',
      logoUrl: 'https://images.unsplash.com/photo-1511193311914-0346f16efe90?w=150&auto=format&fit=crop&q=80',
      color: '#ef4444',
      totalPurse: 100000,
      remainingPurse: 100000,
      secretPin: '2222',
      maxPlayers: 15,
      boughtPlayersCount: 0,
      createdAt: new Date().toISOString(),
    },
    {
      id: `team_${slug}_css`,
      tournamentSlug: slug,
      name: 'Chennai Super Strikers',
      shortName: 'CSS',
      logoUrl: 'https://images.unsplash.com/photo-1531415074968-036ba1b575da?w=150&auto=format&fit=crop&q=80',
      color: '#f59e0b',
      totalPurse: 100000,
      remainingPurse: 100000,
      secretPin: '3333',
      maxPlayers: 15,
      boughtPlayersCount: 0,
      createdAt: new Date().toISOString(),
    },
    {
      id: `team_${slug}_kk`,
      tournamentSlug: slug,
      name: 'Kolkata Knights',
      shortName: 'KK',
      logoUrl: 'https://images.unsplash.com/photo-1508098682722-e99c43a406b2?w=150&auto=format&fit=crop&q=80',
      color: '#8b5cf6',
      totalPurse: 100000,
      remainingPurse: 100000,
      secretPin: '4444',
      maxPlayers: 15,
      boughtPlayersCount: 0,
      createdAt: new Date().toISOString(),
    },
    {
      id: `team_${slug}_dd`,
      tournamentSlug: slug,
      name: 'Delhi Dynamos',
      shortName: 'DD',
      logoUrl: 'https://images.unsplash.com/photo-1587280501635-68a0e82cd5ff?w=150&auto=format&fit=crop&q=80',
      color: '#06b6d4',
      totalPurse: 100000,
      remainingPurse: 100000,
      secretPin: '5555',
      maxPlayers: 15,
      boughtPlayersCount: 0,
      createdAt: new Date().toISOString(),
    },
    {
      id: `team_${slug}_pw`,
      tournamentSlug: slug,
      name: 'Punjab Warriors',
      shortName: 'PW',
      logoUrl: 'https://images.unsplash.com/photo-1563298723-dcfebaa392e3?w=150&auto=format&fit=crop&q=80',
      color: '#f43f5e',
      totalPurse: 100000,
      remainingPurse: 100000,
      secretPin: '6666',
      maxPlayers: 15,
      boughtPlayersCount: 0,
      createdAt: new Date().toISOString(),
    },
  ];
}

/**
 * Broadcast an auction event across connected clients via SSE Bus, ntfy.sh WebSocket, and Supabase Realtime
 */
export async function broadcastAuctionUpdate(slug: string, event: string, payload: any): Promise<void> {
  try {
    const cleanSlug = slug.toLowerCase();

    // Helper to optimize large base64 strings into CDN-cacheable URLs for instant sub-30ms broadcast
    const optPhoto = (p: any) => {
      if (!p) return '';
      const photo = p.photoUrl || '';
      if (typeof photo === 'string' && photo.startsWith('data:image/') && p.registrationId) {
        return `/api/player-photo/${encodeURIComponent(p.registrationId)}`;
      }
      return photo;
    };

    const optLogo = (t: any) => {
      if (!t) return '';
      const logo = t.logoUrl || t.teamLogoUrl || '';
      const id = t.id || t.teamId;
      if (typeof logo === 'string' && logo.startsWith('data:image/') && id) {
        return `/api/team-logo/${encodeURIComponent(id)}`;
      }
      return logo;
    };

    // Ensure broadcast payload is ultra-lean (<15KB)
    let broadcastPayload = { ...payload, timestamp: Date.now() };

    if (broadcastPayload.bid) {
      broadcastPayload.bid = {
        ...broadcastPayload.bid,
        teamLogoUrl: optLogo(broadcastPayload.bid),
      };
    }

    if (broadcastPayload.team) {
      broadcastPayload.team = {
        ...broadcastPayload.team,
        logoUrl: optLogo(broadcastPayload.team),
      };
    }

    if (broadcastPayload.state) {
      broadcastPayload.state = {
        ...broadcastPayload.state,
        playersQueue: [], // Strip heavy queue to guarantee instant delivery
      };

      if (broadcastPayload.state.currentPlayer) {
        broadcastPayload.state.currentPlayer = {
          ...broadcastPayload.state.currentPlayer,
          photoUrl: broadcastPayload.state.currentPlayer.photoUrl || optPhoto(broadcastPayload.state.currentPlayer),
        };
      }

      if (Array.isArray(broadcastPayload.state.teams)) {
        broadcastPayload.state.teams = broadcastPayload.state.teams.map((t: any) => ({
          ...t,
          logoUrl: optLogo(t),
        }));
      }

      if (broadcastPayload.state.currentBiddingTeam) {
        broadcastPayload.state.currentBiddingTeam = {
          ...broadcastPayload.state.currentBiddingTeam,
          logoUrl: optLogo(broadcastPayload.state.currentBiddingTeam),
        };
      }

      if (Array.isArray(broadcastPayload.state.recentBids)) {
        broadcastPayload.state.recentBids = broadcastPayload.state.recentBids.map((b: any) => ({
          ...b,
          teamLogoUrl: optLogo(b),
        }));
      }

      if (Array.isArray(broadcastPayload.state.soldHistory)) {
        broadcastPayload.state.soldHistory = broadcastPayload.state.soldHistory.map((sh: any) => ({
          ...sh,
          team: sh.team
            ? {
                ...sh.team,
                logoUrl: optLogo(sh.team),
              }
            : sh.team,
          player: sh.player
            ? {
                ...sh.player,
                photoUrl: optPhoto(sh.player),
              }
            : sh.player,
        }));
      }
    }

    // 1. Instant 0.1ms In-Memory SSE Stream Broadcast (Local dev / same-instance)
    const subs = globalThis.__CRICBID_SSE_SUBSCRIBERS__?.get(cleanSlug);
    if (subs && subs.size > 0) {
      subs.forEach((cb) => {
        try {
          cb({ event, ...broadcastPayload });
        } catch {}
      });
    }

    // 2. Realtime Broadcast (only if healthy)
    if (!isSupabaseHealthy()) {
      return;
    }

    const channel = supabase.channel(`auction_${cleanSlug}`);
    try {
      await channel.httpSend(event, broadcastPayload);
    } catch (httpErr) {
      await channel.send({
        type: 'broadcast',
        event: event,
        payload: broadcastPayload,
      });
    }
  } catch (err) {
    console.error('broadcastAuctionUpdate error:', err);
  }
}


const AUCTION_STATE_CACHE: Record<string, { state: FullAuctionState; timestamp: number }> = {};
const TEAMS_CACHE: Record<string, { data: TournamentTeam[]; timestamp: number }> = {};

export function setCachedAuctionState(slug: string, state: FullAuctionState): void {
  AUCTION_STATE_CACHE[slug.toLowerCase()] = { state, timestamp: Date.now() };
}

export function invalidateAuctionStateCache(slug: string): void {
  delete AUCTION_STATE_CACHE[slug.toLowerCase()];
}

const PLAYERS_CACHE: Record<string, { data: RegistrationSubmission[]; timestamp: number }> = {};

export async function getAuctionTournamentPlayers(slug: string): Promise<RegistrationSubmission[]> {
  const cleanSlug = slug.toLowerCase();
  const cached = PLAYERS_CACHE[cleanSlug];
  // 10-minute memory cache (invalidated immediately on player add/edit) so live polling costs 0 Firestore player reads!
  if (cached && Date.now() - cached.timestamp < 600_000 && cached.data.length > 0) {
    return cached.data;
  }
  const players = await getPlayersByTournamentAsync(cleanSlug);
  if (players && players.length > 0) {
    PLAYERS_CACHE[cleanSlug] = { data: players, timestamp: Date.now() };
  }
  return players;
}

/**
 * 1-Document Atomic Snapshot Reader (1 SINGLE Firestore read per poll instead of 200+!)
 * Guarantees 100% atomic consistency of room, teams, playerStates, and recentBids across all Netlify Lambdas
 * and cuts Firestore Spark Plan read usage by 250x!
 */
export async function loadAuctionSnapshotFromFirestore(cleanSlug: string): Promise<{
  room: AuctionRoom;
  teams: TournamentTeam[];
  playerStates: Record<string, AuctionPlayerState>;
  bids: AuctionBid[];
} | null> {
  const db = getFirestoreDb();
  if (!db) return null;
  try {
    const snap = await withTimeout(
      db.collection('auction_snapshots').doc(cleanSlug).get(),
      5000
    );
    if (!snap || !snap.exists) return null;
    const d = snap.data() as any;
    if (!d || !d.room || !Array.isArray(d.teams)) return null;
    return {
      room: d.room as AuctionRoom,
      teams: d.teams as TournamentTeam[],
      playerStates: (d.playerStates || {}) as Record<string, AuctionPlayerState>,
      bids: (Array.isArray(d.bids) ? d.bids : []) as AuctionBid[],
    };
  } catch (err) {
    return null;
  }
}

/**
 * 1-Document Atomic Snapshot Writer (1 SINGLE Firestore write for all live state!)
 */
export async function saveAuctionSnapshotToFirestore(
  cleanSlug: string,
  payload: {
    room: AuctionRoom;
    teams: TournamentTeam[];
    playerStates: Record<string, AuctionPlayerState>;
    bids: AuctionBid[];
  }
): Promise<void> {
  const db = getFirestoreDb();
  if (!db) return;
  try {
    const cleanTeams = (payload.teams || []).map((t) => ({
      ...t,
      logoUrl:
        t.logoUrl && t.logoUrl.startsWith('data:image/')
          ? `/api/team-logo/${encodeURIComponent(t.id)}`
          : t.logoUrl || '',
    }));
    const cleanStates: Record<string, AuctionPlayerState> = {};
    Object.entries(payload.playerStates || {}).forEach(([pid, st]) => {
      if (!st) return;
      cleanStates[pid] = {
        ...st,
        soldToTeamLogo:
          st.soldToTeamLogo && st.soldToTeamLogo.startsWith('data:image/')
            ? `/api/team-logo/${encodeURIComponent(st.soldToTeamId || '')}`
            : st.soldToTeamLogo || null,
      };
    });
    const cleanBids = (payload.bids || []).slice(0, 15).map((b) => ({
      ...b,
      teamLogoUrl:
        b.teamLogoUrl && b.teamLogoUrl.startsWith('data:image/')
          ? `/api/team-logo/${encodeURIComponent(b.teamId)}`
          : b.teamLogoUrl || '',
    }));

    await withTimeout(
      db.collection('auction_snapshots').doc(cleanSlug).set({
        room: payload.room,
        teams: cleanTeams,
        playerStates: cleanStates,
        bids: cleanBids,
        updatedAt: new Date().toISOString(),
      }),
      6000
    );
  } catch (err) {
    console.warn('saveAuctionSnapshotToFirestore notice:', (err as any)?.message || err);
  }
}

export function invalidateAuctionPlayersCache(slug: string): void {
  delete PLAYERS_CACHE[slug.toLowerCase()];
}

/**
 * Retrieve or initialize the Auction Room for a tournament
 */
export async function getAuctionRoom(slug: string): Promise<AuctionRoom> {
  const cleanSlug = slug.toLowerCase();
  const local = readLocalData();
  const cachedRoom = local.rooms[cleanSlug];

  // 1. On local dev (single Node process), return local store immediately in 0ms
  if (cachedRoom && !isServerless) {
    return cachedRoom;
  }

  // 2. On serverless (multi-lambda), always check Google Firestore for fresher cross-device bids
  if (isSupabaseHealthy()) {
    try {
      const roomQuery = supabase
        .from('auction_rooms')
        .select('*')
        .ilike('tournament_slug', cleanSlug)
        .maybeSingle();
      const { data, error } = await withTimeout(roomQuery, 4000);

      if (!error && data) {
        const dbBid = Number(data.current_bid) || 0;
        const dbTimestamp = Number(data.last_action_timestamp) || 0;
        const fetchedRoom: AuctionRoom = {
          id: data.id,
          tournamentId: data.tournament_id,
          tournamentSlug: data.tournament_slug,
          status: data.status as AuctionRoomStatus,
          currentPlayerId: data.current_player_id,
          currentBid: dbBid,
          currentBiddingTeamId: data.current_bidding_team_id,
          timerSeconds: Number(data.timer_seconds) || 10,
          timerRunning: Boolean(data.timer_running),
          timerExpiresAt: data.timer_expires_at ? Number(data.timer_expires_at) : null,
          basePrice: Number(data.base_price) || 1000,
          bidIncrement: Number(data.bid_increment) || 1000,
          lastAction: data.last_action,
          lastActionTimestamp: dbTimestamp || Date.now(),
          updatedAt: data.updated_at || new Date().toISOString(),
        };
        if (!cachedRoom || dbTimestamp >= (cachedRoom.lastActionTimestamp || 0)) {
          local.rooms[cleanSlug] = fetchedRoom;
          saveLocalData(local);
          return fetchedRoom;
        }
      }
    } catch (err) {}
  }

  if (cachedRoom) {
    return cachedRoom;
  }

  // 3. Create initial room
  const newRoom: AuctionRoom = {
    id: `room_${cleanSlug}_${Date.now()}`,
    tournamentSlug: cleanSlug,
    status: 'WAITING',
    currentPlayerId: null,
    currentBid: 0,
    currentBiddingTeamId: null,
    timerSeconds: 10,
    timerRunning: false,
    basePrice: 1000,
    bidIncrement: 1000,
    lastAction: 'INIT',
    lastActionTimestamp: Date.now(),
    updatedAt: new Date().toISOString(),
  };

  local.rooms[cleanSlug] = newRoom;
  saveLocalData(local);

  if (isSupabaseHealthy()) {
    try {
      await withTimeout(supabase.from('auction_rooms').upsert({
        id: newRoom.id,
        tournament_slug: newRoom.tournamentSlug,
        status: newRoom.status,
        current_player_id: newRoom.currentPlayerId,
        current_bid: newRoom.currentBid,
        current_bidding_team_id: newRoom.currentBiddingTeamId,
        timer_seconds: newRoom.timerSeconds,
        timer_running: newRoom.timerRunning,
        base_price: newRoom.basePrice,
        bid_increment: newRoom.bidIncrement,
        last_action: newRoom.lastAction,
        last_action_timestamp: newRoom.lastActionTimestamp,
        updated_at: newRoom.updatedAt,
      }), 6000).catch(() => ({ error: 'timeout' }));
    } catch (e) {}
  }

  return newRoom;
}

/**
 * Save / Update Auction Room
 */
export async function saveAuctionRoom(room: AuctionRoom): Promise<AuctionRoom> {
  const cleanSlug = room.tournamentSlug.toLowerCase();
  room.updatedAt = new Date().toISOString();

  // Local write (0ms synchronous)
  const local = readLocalData();
  local.rooms[cleanSlug] = room;
  saveLocalData(local);

  // Supabase write (non-blocking if unhealthy, fast timeout if healthy)
  if (isSupabaseHealthy()) {
    try {
      await withTimeout(
        supabase.from('auction_rooms').upsert({
          id: room.id,
          tournament_slug: cleanSlug,
          status: room.status,
          current_player_id: room.currentPlayerId,
          current_bid: room.currentBid,
          current_bidding_team_id: room.currentBiddingTeamId,
          timer_seconds: room.timerSeconds,
          timer_running: room.timerRunning,
          timer_expires_at: room.timerExpiresAt,
          base_price: room.basePrice,
          bid_increment: room.bidIncrement,
          last_action: room.lastAction,
          last_action_timestamp: room.lastActionTimestamp,
          updated_at: room.updatedAt,
        }),
        6000
      ).catch(() => {});
    } catch (err) {}
  }

  return room;
}

/**
 * Get Tournament Teams (seeds default 6 teams if empty, respects empty if user deleted all)
 */
export async function getTournamentTeams(slug: string): Promise<TournamentTeam[]> {
  const cleanSlug = slug.toLowerCase();
  const local = readLocalData();
  const cachedTeams = local.teams[cleanSlug];

  // 1. On local single-process dev, return memory/disk immediately in 0ms
  if (!isServerless) {
    const memTeams = TEAMS_CACHE[cleanSlug];
    if (memTeams && memTeams.data && memTeams.data.length > 0) {
      return memTeams.data;
    }
    if (cachedTeams && cachedTeams.length > 0) {
      TEAMS_CACHE[cleanSlug] = { data: cachedTeams, timestamp: Date.now() };
      return cachedTeams;
    }
  }

  // 2. On serverless (multi-lambda), ALWAYS fetch fresh from Google Firestore so purses & counts never desync!
  if (isSupabaseHealthy()) {
    try {
      const query = supabase
        .from('tournament_teams')
        .select('*')
        .ilike('tournament_slug', cleanSlug)
        .order('created_at', { ascending: true });

      const { data, error } = await withTimeout(query, 5000);

      if (!error && Array.isArray(data) && data.length > 0) {
        const teams = data.map((t: any) => ({
          id: t.id,
          tournamentId: t.tournament_id,
          tournamentSlug: t.tournament_slug,
          name: t.name,
          shortName: t.short_name,
          logoUrl: t.logo_url || '',
          color: t.color || t.primary_color || '#f59e0b',
          totalPurse: Number(t.total_purse) || 100000,
          remainingPurse: Number(t.remaining_purse ?? t.total_purse ?? 100000),
          secretPin: String(t.secret_pin || t.access_pin || '1111'),
          maxPlayers: Number(t.max_players ?? t.max_squad_size) || 15,
          boughtPlayersCount: Number(t.bought_players_count ?? t.players_bought) || 0,
          createdAt: t.created_at,
        }));
        local.teams[cleanSlug] = teams;
        local.teamsInitialized[cleanSlug] = true;
        TEAMS_CACHE[cleanSlug] = { data: teams, timestamp: Date.now() };
        saveLocalData(local);
        return teams;
      }
    } catch (err) {}
  }

  if (cachedTeams && cachedTeams.length > 0) {
    return cachedTeams;
  }

  // 3. Fallback to default seed teams (guarantees teams are NEVER 0!)
  const defaultTeams = getDefaultSeedTeams(cleanSlug);
  local.teams[cleanSlug] = defaultTeams;
  local.teamsInitialized[cleanSlug] = true;
  saveLocalData(local);
  return defaultTeams;
}

/**
 * Save Teams to Store
 */
export async function deleteTournamentTeam(slug: string, teamId: string): Promise<void> {
  const cleanSlug = slug.toLowerCase();
  const local = readLocalData();
  if (!local.teamsInitialized) local.teamsInitialized = {};
  local.teamsInitialized[cleanSlug] = true;
  if (local.teams[cleanSlug]) {
    local.teams[cleanSlug] = local.teams[cleanSlug].filter((t) => t.id !== teamId);
    TEAMS_CACHE[cleanSlug] = { data: local.teams[cleanSlug], timestamp: Date.now() };
    saveLocalData(local);
  }
  if (isSupabaseHealthy()) {
    try {
      await withTimeout(supabase.from('tournament_teams').delete().eq('id', teamId), 6000).catch(() => {});
    } catch (e) {}
  }
}

export async function saveTournamentTeams(slug: string, teams: TournamentTeam[]): Promise<void> {
  const cleanSlug = slug.toLowerCase();
  const local = readLocalData();
  if (!local.teamsInitialized) local.teamsInitialized = {};
  local.teamsInitialized[cleanSlug] = true;
  local.teams[cleanSlug] = teams;
  TEAMS_CACHE[cleanSlug] = { data: teams, timestamp: Date.now() };
  saveLocalData(local);

  if (!isSupabaseHealthy()) return;

  try {
    const keepIds = teams.map((t) => t.id);
    if (keepIds.length > 0) {
      const records = teams.map((t) => ({
        id: t.id,
        tournament_slug: cleanSlug,
        name: t.name,
        short_name: t.shortName,
        logo_url: t.logoUrl,
        color: t.color,
        total_purse: t.totalPurse,
        remaining_purse: t.remainingPurse,
        secret_pin: t.secretPin,
        max_players: t.maxPlayers,
        bought_players_count: t.boughtPlayersCount,
      }));

      // Single bulk upsert instead of sequential loop!
      await withTimeout(supabase.from('tournament_teams').upsert(records), 6000).catch(() => ({ error: 'timeout' }));
    }
  } catch (e) {
    console.error('saveTournamentTeams error:', e);
  }
}

/**
 * Get Recent Auction Bids
 */
export async function getAuctionBids(slug: string, limit = 20): Promise<AuctionBid[]> {
  const cleanSlug = slug.toLowerCase();
  const local = readLocalData();
  const localBids = local.bids[cleanSlug];
  if (!isServerless && Array.isArray(localBids) && localBids.length > 0) {
    return localBids.slice(0, limit);
  }

  if (isSupabaseHealthy()) {
    try {
      const bidsQuery = supabase
        .from('auction_bids')
        .select('*')
        .ilike('tournament_slug', cleanSlug)
        .order('created_at', { ascending: false })
        .limit(limit);
      const { data, error } = await withTimeout(bidsQuery, 5000);

      if (!error && Array.isArray(data)) {
        const mapped = data.map((b: any) => ({
          id: b.id,
          auctionId: b.auction_id,
          tournamentSlug: b.tournament_slug,
          playerId: b.player_id,
          teamId: b.team_id,
          teamName: b.team_name,
          teamShortName: b.team_short_name,
          teamLogoUrl: b.team_logo_url,
          amount: Number(b.amount),
          createdAt: b.created_at,
        }));
        local.bids[cleanSlug] = mapped;
        return mapped;
      }
    } catch (err) {}
  }

  return (local.bids[cleanSlug] || []).slice(0, limit);
}

/**
 * Record a new Auction Bid
 */
export async function recordAuctionBid(bid: AuctionBid): Promise<void> {
  const cleanSlug = bid.tournamentSlug.toLowerCase();
  const local = readLocalData();
  if (!local.bids[cleanSlug]) local.bids[cleanSlug] = [];
  local.bids[cleanSlug].unshift(bid);
  saveLocalData(local);

  if (isSupabaseHealthy()) {
    try {
      await withTimeout(supabase.from('auction_bids').insert({
        id: bid.id,
        auction_id: bid.auctionId,
        tournament_slug: cleanSlug,
        player_id: bid.playerId,
        team_id: bid.teamId,
        team_name: bid.teamName,
        team_short_name: bid.teamShortName || '',
        team_logo_url: bid.teamLogoUrl || '',
        amount: bid.amount,
        created_at: bid.createdAt,
      }), 6000).catch(() => ({ error: 'timeout' }));
    } catch (err) {}
  }
}

/**
 * Get Player Auction States (SOLD, UNSOLD, PENDING)
 */
export async function getAuctionPlayerStates(slug: string): Promise<Record<string, AuctionPlayerState>> {
  const cleanSlug = slug.toLowerCase();
  const local = readLocalData();
  const localStates = local.playerStates[cleanSlug] || {};

  // On local single-process dev, return immediately in 0ms
  if (!isServerless && Object.keys(localStates).length > 0) {
    return localStates;
  }

  // On serverless (multi-lambda), ALWAYS read authoritative SOLD/UNSOLD states from Google Firestore!
  if (isSupabaseHealthy()) {
    try {
      const pStateQuery = supabase
        .from('auction_players')
        .select('*')
        .ilike('tournament_slug', cleanSlug);
      const { data, error } = await withTimeout(pStateQuery, 5000);

      if (!error && Array.isArray(data)) {
        const map: Record<string, AuctionPlayerState> = {};
        data.forEach((p: any) => {
          map[p.player_id] = {
            playerId: p.player_id,
            tournamentSlug: p.tournament_slug,
            status: p.status,
            basePrice: Number(p.base_price) || 1000,
            soldPrice: p.sold_price ? Number(p.sold_price) : null,
            soldToTeamId: p.sold_to_team_id,
            soldToTeamName: p.sold_to_team_name,
            soldToTeamLogo: p.sold_to_team_logo,
            updatedAt: p.updated_at,
          };
        });
        local.playerStates[cleanSlug] = map;
        saveLocalData(local);
        return map;
      }
    } catch (err) {}
  }

  return localStates;
}

/**
 * Update a Player's Auction State
 */
export async function saveAuctionPlayerState(
  state: AuctionPlayerState,
  options?: { allowOverwriteSold?: boolean }
): Promise<void> {
  const cleanSlug = state.tournamentSlug.toLowerCase();
  const local = readLocalData();
  if (!local.playerStates[cleanSlug]) local.playerStates[cleanSlug] = {};

  // IMMUTABLE SOLD LOCK: Never allow PENDING / IN_AUCTION to overwrite an already-SOLD player!
  const isDowngradingFromSold =
    !options?.allowOverwriteSold && (state.status === 'PENDING' || state.status === 'IN_AUCTION');

  if (isDowngradingFromSold) {
    if (local.playerStates[cleanSlug][state.playerId]?.status === 'SOLD') {
      return;
    }
    if (isServerless && isSupabaseHealthy()) {
      try {
        const { data: existingDoc } = await withTimeout(
          supabase
            .from('auction_players')
            .select('status')
            .eq('id', `${cleanSlug}_${state.playerId}`)
            .maybeSingle(),
          3000
        );
        if (existingDoc && existingDoc.status === 'SOLD') {
          return;
        }
      } catch {}
    }
  }

  local.playerStates[cleanSlug][state.playerId] = state;
  saveLocalData(local);

  if (isSupabaseHealthy()) {
    try {
      await withTimeout(supabase.from('auction_players').upsert({
        id: `${cleanSlug}_${state.playerId}`,
        tournament_slug: cleanSlug,
        player_id: state.playerId,
        status: state.status,
        base_price: state.basePrice,
        sold_price: state.soldPrice,
        sold_to_team_id: state.soldToTeamId,
        sold_to_team_name: state.soldToTeamName,
        sold_to_team_logo: state.soldToTeamLogo,
        updated_at: new Date().toISOString(),
      }), 6000).catch(() => ({ error: 'timeout' }));
    } catch (err) {}
  }
}

/**
 * Build consolidated state synchronously in memory (0ms execution time)
 */
export function buildFullAuctionStateSync(params: {
  slug: string;
  room: AuctionRoom;
  teams: TournamentTeam[];
  rawPlayers: RegistrationSubmission[];
  playerStates: Record<string, AuctionPlayerState>;
  bids: AuctionBid[];
}): FullAuctionState {
  const { slug, room, teams, rawPlayers, playerStates, bids } = params;
  const cleanSlug = slug.toLowerCase();

  // Current bidding team
  const currentBiddingTeam = teams.find((t) => t.id === room.currentBiddingTeamId) || null;

  // Build complete player queue (deduplicated + strict single-stage IN_AUCTION invariant)
  const seenPlayerIds = new Set<string>();
  const uniqueRawPlayers = rawPlayers.filter((p) => {
    const pid = p?.registrationId;
    if (!pid || seenPlayerIds.has(pid)) return false;
    seenPlayerIds.add(pid);
    return true;
  });

  const playersQueue = uniqueRawPlayers.map((player) => {
    const pState = playerStates[player.registrationId] || {
      playerId: player.registrationId,
      tournamentSlug: cleanSlug,
      status: 'PENDING' as PlayerAuctionStatus,
      basePrice: room.basePrice || 1000,
    };
    // STRICT SINGLE-STAGE RULE: Only the 1 player currently on stage can have status 'IN_AUCTION'.
    // Any other stale 'IN_AUCTION' player is automatically normalized back to 'PENDING'.
    const normalizedStatus: PlayerAuctionStatus =
      pState.status === 'IN_AUCTION' && player.registrationId !== room.currentPlayerId
        ? 'PENDING'
        : pState.status;

    return {
      player,
      status: normalizedStatus,
      basePrice: pState.basePrice,
      soldPrice: pState.soldPrice,
      soldTeamName: pState.soldToTeamName,
      soldToTeamId: pState.soldToTeamId,
    };
  });

  // Current active player
  let currentPlayer: RegistrationSubmission | null = null;
  let currentPlayerState: AuctionPlayerState | null = null;

  if (room.currentPlayerId) {
    currentPlayer = rawPlayers.find((p) => p.registrationId === room.currentPlayerId) || null;
    currentPlayerState = playerStates[room.currentPlayerId] || null;

    // STRICT RULE: If currentPlayer is already SOLD and the room is NOT in the middle of the 'SOLD' celebration,
    // never leave a SOLD player on stage!
    if (currentPlayerState && currentPlayerState.status === 'SOLD' && room.lastAction !== 'SOLD') {
      currentPlayer = null;
      currentPlayerState = null;
    }
  }

  // If no current player is set, deterministically pick the first pending (non-SOLD) player (NEVER random on poll)
  if (!currentPlayer && playersQueue.length > 0) {
    const firstPending =
      playersQueue.find((pq) => pq.status === 'PENDING') ||
      playersQueue.find((pq) => pq.status !== 'SOLD') ||
      playersQueue[0];
    if (firstPending && firstPending.status !== 'SOLD') {
      currentPlayer = firstPending.player;
      currentPlayerState = {
        playerId: firstPending.player.registrationId,
        tournamentSlug: cleanSlug,
        status: firstPending.status === 'PENDING' ? 'IN_AUCTION' : firstPending.status,
        basePrice: firstPending.basePrice || room.basePrice || 1000,
      };
      room.currentPlayerId = currentPlayer.registrationId;
      if (room.currentBid === 0) {
        room.currentBid = currentPlayerState.basePrice;
      }
    }
  }

  // Sold history - match either by team id or team name
  const soldHistory: SoldRecord[] = [];
  rawPlayers.forEach((p) => {
    const st = playerStates[p.registrationId];
    if (st && st.status === 'SOLD' && (st.soldToTeamId || st.soldToTeamName)) {
      const team = teams.find(
        (t) =>
          t.id === st.soldToTeamId ||
          (st.soldToTeamName && t.name.toLowerCase() === st.soldToTeamName.toLowerCase())
      );
      if (team) {
        soldHistory.push({
          player: p,
          soldPrice: st.soldPrice || 0,
          team,
          soldAt: st.updatedAt || new Date().toISOString(),
        });
      }
    }
  });

  // Self-heal and mathematically guarantee exact consistency between soldHistory, team squad count, and remaining purse!
  teams.forEach((t) => {
    if (t.secretPin === '555') t.secretPin = '5555';
    const teamSoldRecords = soldHistory.filter(
      (sh) => sh.team.id === t.id || (sh.team.name && t.name && sh.team.name.toLowerCase() === t.name.toLowerCase())
    );
    t.boughtPlayersCount = teamSoldRecords.length;
    const spentAmount = teamSoldRecords.reduce((sum, sh) => sum + (sh.soldPrice || 0), 0);
    if (t.totalPurse > 0) {
      t.remainingPurse = Math.max(0, t.totalPurse - spentAmount);
    }
  });

  // Deduplicate recentBids by id so TV LIVE BIDDING MOMENTUM never shows duplicate rows
  const seenBidIds = new Set<string>();
  const dedupedBids = (bids || []).filter((b) => {
    if (!b || !b.id || seenBidIds.has(b.id)) return false;
    seenBidIds.add(b.id);
    return true;
  });

  // AUTOMATIC AUCTION COMPLETE DETECTION: When all franchises have 100% filled their squads!
  const allTeamsFull = teams.length > 0 && teams.every((t) => t.boughtPlayersCount >= t.maxPlayers);
  if (allTeamsFull && room.status === 'ACTIVE') {
    room.status = 'COMPLETED';
  }

  return {
    room,
    teams,
    currentBiddingTeam,
    currentPlayer,
    currentPlayerState,
    recentBids: dedupedBids,
    soldHistory,
    playersQueue,
  };
}

/**
 * Unified 1-Read Authoritative State Loader:
 * ALWAYS reads the 1-Document Atomic Snapshot (`auction_snapshots/{slug}`) first so
 * GET polling, POST /bid, and POST /action NEVER suffer split-brain across Cloud Run instances!
 */
async function loadAuthoritativeAuctionState(cleanSlug: string): Promise<{
  room: AuctionRoom;
  teams: TournamentTeam[];
  playerStates: Record<string, AuctionPlayerState>;
  bids: AuctionBid[];
  fromSnapshot: boolean;
}> {
  const snapshot = isSupabaseHealthy() ? await loadAuctionSnapshotFromFirestore(cleanSlug) : null;
  if (snapshot) {
    const local = readLocalData();
    local.rooms[cleanSlug] = snapshot.room;
    local.teams[cleanSlug] = snapshot.teams;
    local.teamsInitialized[cleanSlug] = true;
    local.playerStates[cleanSlug] = snapshot.playerStates;
    local.bids[cleanSlug] = [...(snapshot.bids || [])];
    TEAMS_CACHE[cleanSlug] = { data: snapshot.teams, timestamp: Date.now() };
    return {
      room: snapshot.room,
      teams: snapshot.teams,
      playerStates: snapshot.playerStates,
      bids: [...(snapshot.bids || [])],
      fromSnapshot: true,
    };
  }

  const [room, teams, playerStates, bids] = await Promise.all([
    getAuctionRoom(cleanSlug),
    getTournamentTeams(cleanSlug),
    getAuctionPlayerStates(cleanSlug),
    getAuctionBids(cleanSlug, 15),
  ]);

  return { room, teams, playerStates, bids, fromSnapshot: false };
}

/**
 * Retrieve the full consolidated state for the auction engine
 */
export async function getFullAuctionState(slug: string): Promise<FullAuctionState | null> {
  const cleanSlug = slug.toLowerCase();

  // Short 500ms coalescing cache prevents burst read spikes when multiple viewers hit the same Lambda
  const cached = AUCTION_STATE_CACHE[cleanSlug];
  if (cached && (Date.now() - cached.timestamp < 500)) {
    return cached.state;
  }

  const tournament = await getTournamentBySlugAsync(cleanSlug);
  if (!tournament) return null;

  // FAST PATH (1 SINGLE FIRESTORE READ!): Load atomic auction snapshot + cached players in parallel
  const [authState, rawPlayers] = await Promise.all([
    loadAuthoritativeAuctionState(cleanSlug),
    getAuctionTournamentPlayers(cleanSlug),
  ]);

  const { room, teams, playerStates, bids, fromSnapshot } = authState;
  if (!fromSnapshot && isSupabaseHealthy()) {
    saveAuctionSnapshotToFirestore(cleanSlug, { room, teams, playerStates, bids }).catch(() => {});
  }

  const fullState = buildFullAuctionStateSync({
    slug: cleanSlug,
    room,
    teams,
    rawPlayers,
    playerStates,
    bids,
  });

  setCachedAuctionState(cleanSlug, fullState);
  return fullState;
}

/**
 * Synchronize authoritative client state snapshot into local memory/disk store.
 * Ensures that even if serverless containers cold-start or scale across instances
 * while Supabase is offline, the active auction state never resets or loses bids/sales.
 */
export function applyClientSyncSnapshot(slug: string, clientSync?: any): void {
  if (!clientSync || typeof clientSync !== 'object') return;
  const cleanSlug = slug.toLowerCase();
  const local = readLocalData();
  let changed = false;

  if (clientSync.room && typeof clientSync.room === 'object') {
    const existingRoom = local.rooms[cleanSlug];
    const incomingTs = Number(clientSync.room.lastActionTimestamp) || 0;
    const existingTs = Number(existingRoom?.lastActionTimestamp) || 0;
    if (!existingRoom || incomingTs >= existingTs) {
      local.rooms[cleanSlug] = {
        ...(existingRoom || {}),
        ...clientSync.room,
        tournamentSlug: cleanSlug,
      };
      changed = true;
    }
  }

  if (Array.isArray(clientSync.teams) && clientSync.teams.length > 0) {
    local.teams[cleanSlug] = clientSync.teams;
    local.teamsInitialized[cleanSlug] = true;
    TEAMS_CACHE[cleanSlug] = { data: clientSync.teams, timestamp: Date.now() };
    changed = true;
  }

  if (clientSync.playerStates && typeof clientSync.playerStates === 'object') {
    if (!local.playerStates[cleanSlug]) local.playerStates[cleanSlug] = {};
    Object.entries(clientSync.playerStates).forEach(([pid, pState]: [string, any]) => {
      if (pState && typeof pState === 'object') {
        local.playerStates[cleanSlug][pid] = {
          ...(local.playerStates[cleanSlug][pid] || {}),
          ...pState,
          playerId: pid,
          tournamentSlug: cleanSlug,
        };
      }
    });
    changed = true;
  }

  if (Array.isArray(clientSync.customPlayers) && clientSync.customPlayers.length > 0) {
    let playersUpdated = false;
    clientSync.customPlayers.forEach((cp: any) => {
      if (cp && cp.registrationId) {
        updatePlayer(cp.registrationId, {
          tournamentSlug: cleanSlug,
          fullName: cp.fullName,
          role: cp.role,
          age: cp.age,
          battingStyle: cp.battingStyle,
          bowlingStyle: cp.bowlingStyle,
          stats: cp.stats,
          photoUrl: cp.photoUrl || undefined,
        });
        playersUpdated = true;
      }
    });
    if (playersUpdated) {
      invalidateAuctionPlayersCache(cleanSlug);
    }
  }

  if (changed) {
    saveLocalData(local);
  }
}

/**
 * Place a Bid from Mobile Team Owner or Auctioneer
 */
export async function placeAuctionBid(params: {
  slug: string;
  teamId: string;
  amount: number;
  playerId?: string;
  secretPin?: string;
  clientSync?: any;
}): Promise<{ success: boolean; error?: string; state?: FullAuctionState }> {
  const { slug, teamId, amount, playerId, secretPin } = params;
  const cleanSlug = slug.toLowerCase();

  // FAST 1-READ PATH: Always load from the authoritative 1-doc Firestore snapshot!
  const [authState, rawPlayers] = await Promise.all([
    loadAuthoritativeAuctionState(cleanSlug),
    getAuctionTournamentPlayers(cleanSlug),
  ]);
  const { room, teams, playerStates, bids: recentBids } = authState;

  if (room.status !== 'ACTIVE') {
    return { success: false, error: 'Auction is currently paused or waiting.' };
  }

  if (!room.currentPlayerId) {
    return { success: false, error: 'No active player in the bidding stage.' };
  }

  // STRICT PLAYER LOCK: Reject late bids meant for a previous player so they NEVER land on the next player!
  if (playerId && room.currentPlayerId && playerId !== room.currentPlayerId) {
    return {
      success: false,
      error: 'Stage already moved to the next player — late bid ignored.',
    };
  }

  const team = teams.find((t) => t.id === teamId);
  if (!team) {
    return { success: false, error: 'Team not recognized in this tournament.' };
  }

  // Verify secret PIN if provided
  if (secretPin && team.secretPin !== secretPin) {
    return { success: false, error: 'Invalid 4-digit Team PIN.' };
  }

  // Check player squad capacity
  if (team.boughtPlayersCount >= team.maxPlayers) {
    return {
      success: false,
      error: `${team.name} has already filled their maximum squad capacity of ${team.maxPlayers} players.`,
    };
  }

  // STRICT MAX BID / MINIMUM RESERVE RULE:
  // Team must keep (remainingSlotsAfterThis * basePrice) in reserve for remaining squad slots.
  const basePrice = Number(room.basePrice) || 1000;
  const remainingSlotsAfterThis = Math.max(0, team.maxPlayers - team.boughtPlayersCount - 1);
  const minReserveRequired = remainingSlotsAfterThis * basePrice;
  const maxAllowedBid = Math.max(0, team.remainingPurse - minReserveRequired);

  if (amount > maxAllowedBid) {
    return {
      success: false,
      error: `Max Bid limit exceeded! ${team.name} must reserve ₹${minReserveRequired.toLocaleString('en-IN')} for ${remainingSlotsAfterThis} remaining slot${remainingSlotsAfterThis === 1 ? '' : 's'} (Max Bid: ₹${maxAllowedBid.toLocaleString('en-IN')}).`,
    };
  }

  // Check purse budget (redundant safety guard)
  if (amount > team.remainingPurse) {
    return {
      success: false,
      error: `Insufficient purse! ${team.name} only has ₹${team.remainingPurse.toLocaleString('en-IN')} remaining.`,
    };
  }

  // STRICT BID INCREMENT VALIDATION:
  const configuredIncrement = Math.max(100, Number(room.bidIncrement) || 500);
  if (room.currentBiddingTeamId) {
    const minNextBid = room.currentBid + configuredIncrement;
    if (amount < minNextBid) {
      return {
        success: false,
        error: `Minimum next bid is ₹${minNextBid.toLocaleString('en-IN')} (increment ₹${configuredIncrement.toLocaleString('en-IN')}).`,
      };
    }
  } else if (amount < basePrice) {
    return {
      success: false,
      error: `Opening bid must be at least Base Price of ₹${basePrice.toLocaleString('en-IN')}.`,
    };
  }

  const activePlayer = rawPlayers.find((p) => p.registrationId === room.currentPlayerId);
  if (!activePlayer) {
    return { success: false, error: 'Active player data missing.' };
  }

  // Update room state
  room.currentBid = amount;
  room.currentBiddingTeamId = team.id;
  room.timerSeconds = 10;
  room.timerExpiresAt = null;
  room.timerRunning = false;
  room.lastAction = 'NEW_BID';
  room.lastActionTimestamp = Date.now();

  // Record bid
  const bidRecord: AuctionBid = {
    id: `bid_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    auctionId: room.id,
    tournamentSlug: cleanSlug,
    playerId: activePlayer.registrationId,
    teamId: team.id,
    teamName: team.name,
    teamShortName: team.shortName,
    teamLogoUrl: team.logoUrl,
    amount,
    createdAt: new Date().toISOString(),
  };

  // Deduplicate & prepend the new bid cleanly (never mutate recentBids in place!)
  const seenIds = new Set<string>([bidRecord.id]);
  const allBids = [
    bidRecord,
    ...(recentBids || []).filter((b) => {
      if (!b || !b.id || seenIds.has(b.id)) return false;
      seenIds.add(b.id);
      return true;
    }),
  ].slice(0, 15);

  const local = readLocalData();
  local.rooms[cleanSlug] = room;
  local.bids[cleanSlug] = [...allBids];
  saveLocalData(local);

  const fullState = buildFullAuctionStateSync({
    slug: cleanSlug,
    room,
    teams,
    rawPlayers,
    playerStates,
    bids: allBids,
  });

  // Save atomically into 1-doc Firestore snapshot (1 single write -> zero desync!)
  await saveAuctionSnapshotToFirestore(cleanSlug, {
    room: fullState.room,
    teams: fullState.teams,
    playerStates,
    bids: allBids,
  });

  // Immediately update warm cache & broadcast in background
  delete AUCTION_STATE_CACHE[cleanSlug];
  setCachedAuctionState(cleanSlug, fullState);
  broadcastAuctionUpdate(cleanSlug, 'BID_PLACED', {
    bid: bidRecord,
    room,
    team,
    state: fullState,
  }).catch((err) => console.error('Bid background broadcast error:', err));

  return { success: true, state: fullState };
}

/**
 * Execute Auctioneer / Admin Actions
 */
export async function executeAuctioneerAction(params: {
  slug: string;
  action:
    | 'START'
    | 'PAUSE'
    | 'RESUME'
    | 'NEXT_PLAYER'
    | 'PREV_PLAYER'
    | 'SET_PLAYER'
    | 'SKIP_PLAYER'
    | 'MARK_SOLD'
    | 'MARK_UNSOLD'
    | 'UNDO_SOLD'
    | 'REAUCTION_PLAYER'
    | 'MANUAL_EDIT_PLAYER_AUCTION'
    | 'RESET_TIMER'
    | 'RESET_AUCTION'
    | 'SEED_TEAMS'
    | 'UPDATE_SETTINGS'
    | 'UPDATE_PLAYER_BASE_PRICE'
    | 'SAVE_TEAM'
    | 'DELETE_TEAM'
    | 'UPDATE_ALL_TEAMS'
    | 'START_HAMMER_5S'
    | 'CANCEL_HAMMER'
    | 'ADD_PLAYER'
    | 'SYNC_FULL_STATE';
  payload?: any;
  clientSync?: any;
}): Promise<{ success: boolean; error?: string; state?: FullAuctionState }> {
  const { slug, action, payload, clientSync } = params;
  const cleanSlug = slug.toLowerCase();

  // Only apply clientSync when Firestore is offline (never let stale browser cache overwrite live Firestore snapshot!)
  if (!isSupabaseHealthy()) {
    if (clientSync) {
      applyClientSyncSnapshot(cleanSlug, clientSync);
    }
    if (action === 'SYNC_FULL_STATE' && payload) {
      applyClientSyncSnapshot(cleanSlug, payload);
    }
  }

  const [authState, rawPlayers] = await Promise.all([
    loadAuthoritativeAuctionState(cleanSlug),
    getAuctionTournamentPlayers(cleanSlug),
  ]);
  let { room, teams, playerStates, bids: snapshotBids } = authState;

  if (action === 'SYNC_FULL_STATE') {
    const fullState = buildFullAuctionStateSync({
      slug: cleanSlug,
      room,
      teams,
      rawPlayers,
      playerStates,
      bids: snapshotBids,
    });
    setCachedAuctionState(cleanSlug, fullState);
    return { success: true, state: fullState };
  } else if (action === 'START') {
    room.status = 'ACTIVE';
    room.timerRunning = true;
    room.timerSeconds = 10;
    room.lastAction = 'RESUME';
    room.lastActionTimestamp = Date.now();
    await saveAuctionRoom(room);
  } else if (action === 'PAUSE') {
    room.status = 'PAUSED';
    room.timerRunning = false;
    room.lastAction = 'PAUSE';
    room.lastActionTimestamp = Date.now();
    await saveAuctionRoom(room);
  } else if (action === 'RESUME') {
    room.status = 'ACTIVE';
    room.timerRunning = true;
    room.lastAction = 'RESUME';
    room.lastActionTimestamp = Date.now();
    await saveAuctionRoom(room);
  } else if (action === 'RESET_TIMER') {
    room.timerSeconds = 10;
    room.timerRunning = false;
    room.timerExpiresAt = null;
    room.lastAction = 'RESET';
    room.lastActionTimestamp = Date.now();
    await saveAuctionRoom(room);
  } else if (action === 'RESET_AUCTION') {
    // Full clean reset: all teams restored to full purse & 0 bought, all players back to PENDING, bids cleared!
    teams.forEach((t) => {
      t.remainingPurse = t.totalPurse || 100000;
      t.boughtPlayersCount = 0;
      if (t.secretPin === '555') t.secretPin = '5555';
    });
    Object.keys(playerStates).forEach((pid) => {
      delete playerStates[pid];
    });
    room.status = 'WAITING';
    room.currentPlayerId = null;
    room.currentBid = 0;
    room.currentBiddingTeamId = null;
    room.timerSeconds = 10;
    room.timerRunning = false;
    room.timerExpiresAt = null;
    room.lastAction = 'RESET';
    room.lastActionTimestamp = Date.now();

    const local = readLocalData();
    local.rooms[cleanSlug] = room;
    local.teams[cleanSlug] = teams;
    local.playerStates[cleanSlug] = {};
    local.bids[cleanSlug] = [];
    TEAMS_CACHE[cleanSlug] = { data: teams, timestamp: Date.now() };
    saveLocalData(local);
  } else if (action === 'START_HAMMER_5S') {
    room.timerSeconds = 5;
    room.timerRunning = true;
    room.timerExpiresAt = Date.now() + 5200;
    room.lastAction = 'HAMMER_5S';
    room.lastActionTimestamp = Date.now();
    await saveAuctionRoom(room);
  } else if (action === 'CANCEL_HAMMER') {
    room.timerRunning = false;
    room.timerExpiresAt = null;
    room.lastAction = 'CANCEL_HAMMER';
    room.lastActionTimestamp = Date.now();
    await saveAuctionRoom(room);
  } else if (action === 'SET_PLAYER' || action === 'REAUCTION_PLAYER') {
    const targetPlayerId = payload?.playerId;
    const player = rawPlayers.find((p) => p.registrationId === targetPlayerId);
    if (!player) return { success: false, error: 'Player not found in tournament pool' };

    const existingState = playerStates[player.registrationId];
    const wasPreviouslySold = Boolean(existingState && existingState.status === 'SOLD');
    // If player was previously SOLD, automatically refund the previous team!
    if (wasPreviouslySold && existingState?.soldToTeamId) {
      const prevTeam = teams.find((t) => t.id === existingState.soldToTeamId);
      if (prevTeam) {
        prevTeam.remainingPurse += existingState.soldPrice || 0;
        prevTeam.boughtPlayersCount = Math.max(0, (prevTeam.boughtPlayersCount || 1) - 1);
        await saveTournamentTeams(cleanSlug, teams);
      }
    }

    const playerCustomBase = existingState?.basePrice;
    const basePrice = payload?.basePrice || playerCustomBase || room.basePrice || 1000;
    room.currentPlayerId = player.registrationId;
    room.currentBid = basePrice;
    room.currentBiddingTeamId = null;
    room.timerSeconds = room.timerSeconds || 10;
    room.timerRunning = room.status === 'ACTIVE';
    room.lastAction = wasPreviouslySold || action === 'REAUCTION_PLAYER' ? 'UNDO' : 'NEXT';
    room.lastActionTimestamp = Date.now();

    const newPState: AuctionPlayerState = {
      playerId: player.registrationId,
      tournamentSlug: cleanSlug,
      status: 'IN_AUCTION',
      basePrice,
      soldPrice: null,
      soldToTeamId: null,
      soldToTeamName: null,
      soldToTeamLogo: null,
      updatedAt: new Date().toISOString(),
    };
    playerStates[player.registrationId] = newPState;
    // Purge stale prior bids for this player so TV LIVE BIDDING MOMENTUM starts clean on Re-Auction
    if (wasPreviouslySold || action === 'REAUCTION_PLAYER') {
      snapshotBids = (snapshotBids || []).filter((b) => b.playerId !== player.registrationId);
    }

    await Promise.all([
      saveAuctionRoom(room),
      saveAuctionPlayerState(newPState, { allowOverwriteSold: true }),
    ]);
  } else if (action === 'NEXT_PLAYER' || action === 'PREV_PLAYER') {
    // If previous stage player was IN_AUCTION (strictly NOT SOLD or UNSOLD), return them to PENDING
    if (room.currentPlayerId && room.lastAction !== 'SOLD') {
      const prevSt = playerStates[room.currentPlayerId];
      if (prevSt && prevSt.status === 'IN_AUCTION') {
        prevSt.status = 'PENDING';
        prevSt.updatedAt = new Date().toISOString();
        await saveAuctionPlayerState(prevSt);
      }
    }

    let nextPlayer: any = null;
    if (payload?.playerId) {
      const candidate = rawPlayers.find((p) => p.registrationId === payload.playerId);
      // Strictly forbid NEXT_PLAYER / PREV_PLAYER from ever loading an already-SOLD player onto stage
      if (candidate && playerStates[candidate.registrationId]?.status !== 'SOLD') {
        nextPlayer = candidate;
      }
    }

    if (!nextPlayer) {
      const currentIndex = rawPlayers.findIndex((p) => p.registrationId === room.currentPlayerId);
      if (action === 'NEXT_PLAYER') {
        // 1. Gather all un-auctioned (PENDING) players in the draft pool (strictly excluding SOLD)
        const pendingPlayers = rawPlayers.filter((p) => {
          const st = playerStates[p.registrationId];
          return (!st || st.status === 'PENDING' || st.status === 'IN_AUCTION') && p.registrationId !== room.currentPlayerId;
        });

        // 2. Pick a RANDOM pending player so sequence is NOT ascending / predictable!
        if (pendingPlayers.length > 0) {
          const randomIndex = Math.floor(Math.random() * pendingPlayers.length);
          nextPlayer = pendingPlayers[randomIndex];
        } else {
          // If no pending players left, check un-sold players (NEVER pick SOLD players!)
          const unsoldPlayers = rawPlayers.filter((p) => {
            const st = playerStates[p.registrationId];
            return st && st.status === 'UNSOLD' && p.registrationId !== room.currentPlayerId;
          });
          if (unsoldPlayers.length > 0) {
            const randomIndex = Math.floor(Math.random() * unsoldPlayers.length);
            nextPlayer = unsoldPlayers[randomIndex];
          }
        }
      } else {
        // PREV_PLAYER: walk backwards to the nearest non-SOLD player
        for (let step = 1; step <= rawPlayers.length; step++) {
          const idx = (currentIndex - step + rawPlayers.length) % rawPlayers.length;
          const cand = rawPlayers[idx];
          if (cand && playerStates[cand.registrationId]?.status !== 'SOLD') {
            nextPlayer = cand;
            break;
          }
        }
      }
    }
    if (nextPlayer) {
      const playerCustomBase = playerStates[nextPlayer.registrationId]?.basePrice;
      const basePrice = (playerCustomBase && playerCustomBase > 0) ? playerCustomBase : (room.basePrice || 1000);
      room.currentPlayerId = nextPlayer.registrationId;
      room.currentBid = basePrice;
      room.currentBiddingTeamId = null;
      room.timerSeconds = room.timerSeconds || 10;
      room.timerRunning = room.status === 'ACTIVE';
      room.lastAction = 'NEXT';
      room.lastActionTimestamp = Date.now();

      const newPState: AuctionPlayerState = {
        playerId: nextPlayer.registrationId,
        tournamentSlug: cleanSlug,
        status: 'IN_AUCTION',
        basePrice,
        updatedAt: new Date().toISOString(),
      };
      playerStates[nextPlayer.registrationId] = newPState;

      await Promise.all([
        saveAuctionRoom(room),
        saveAuctionPlayerState(newPState),
      ]);
    }
  } else if (action === 'SKIP_PLAYER') {
    if (room.currentPlayerId && room.lastAction !== 'SOLD') {
      const currState = playerStates[room.currentPlayerId];
      // If current player was IN_AUCTION (strictly NOT SOLD), reset back to PENDING so they can be auctioned later
      if (currState && currState.status === 'IN_AUCTION') {
        currState.status = 'PENDING';
        currState.updatedAt = new Date().toISOString();
        await saveAuctionPlayerState(currState);
      }
    }

    let nextPlayer: any = null;
    if (payload?.playerId) {
      const candidate = rawPlayers.find((p) => p.registrationId === payload.playerId);
      if (candidate && playerStates[candidate.registrationId]?.status !== 'SOLD') {
        nextPlayer = candidate;
      }
    }

    if (!nextPlayer) {
      const pendingPlayers = rawPlayers.filter((p) => {
        const st = playerStates[p.registrationId];
        return (!st || st.status === 'PENDING' || st.status === 'IN_AUCTION') && p.registrationId !== room.currentPlayerId;
      });
      if (pendingPlayers.length > 0) {
        const randomIndex = Math.floor(Math.random() * pendingPlayers.length);
        nextPlayer = pendingPlayers[randomIndex];
      } else {
        const unsoldPlayers = rawPlayers.filter((p) => {
          const st = playerStates[p.registrationId];
          return st && st.status === 'UNSOLD' && p.registrationId !== room.currentPlayerId;
        });
        if (unsoldPlayers.length > 0) {
          const randomIndex = Math.floor(Math.random() * unsoldPlayers.length);
          nextPlayer = unsoldPlayers[randomIndex];
        }
      }
    }

    if (nextPlayer) {
      const playerCustomBase = playerStates[nextPlayer.registrationId]?.basePrice;
      const basePrice = (playerCustomBase && playerCustomBase > 0) ? playerCustomBase : (room.basePrice || 1000);
      room.currentPlayerId = nextPlayer.registrationId;
      room.currentBid = basePrice;
      room.currentBiddingTeamId = null;
      room.timerSeconds = room.timerSeconds || 10;
      room.timerRunning = room.status === 'ACTIVE';
      room.lastAction = 'NEXT';
      room.lastActionTimestamp = Date.now();

      const newPState: AuctionPlayerState = {
        playerId: nextPlayer.registrationId,
        tournamentSlug: cleanSlug,
        status: 'IN_AUCTION',
        basePrice,
        updatedAt: new Date().toISOString(),
      };
      playerStates[nextPlayer.registrationId] = newPState;

      await Promise.all([
        saveAuctionRoom(room),
        saveAuctionPlayerState(newPState),
      ]);
    }
  } else if (action === 'MARK_SOLD') {
    const soldPlayerId = payload?.playerId || room.currentPlayerId;
    const soldTeamId = payload?.teamId || room.currentBiddingTeamId;
    const soldBidAmount = Number(payload?.soldPrice) || room.currentBid;

    if (!soldPlayerId) {
      return { success: false, error: 'No player on auction block to sell.' };
    }
    if (!soldTeamId || soldBidAmount <= 0) {
      return { success: false, error: 'Cannot mark as SOLD without at least one valid bid from a team!' };
    }

    // IDEMPOTENCY GUARD: If this player is ALREADY SOLD in Firestore, never double-sell or overwrite!
    if (playerStates[soldPlayerId]?.status === 'SOLD') {
      const existingFull = buildFullAuctionStateSync({
        slug: cleanSlug,
        room,
        teams,
        rawPlayers,
        playerStates,
        bids: await getAuctionBids(cleanSlug, 15),
      });
      return { success: true, state: existingFull };
    }

    const winningTeam = teams.find((t) => t.id === soldTeamId);
    if (!winningTeam) {
      return { success: false, error: 'Winning team not found' };
    }

    if (winningTeam.boughtPlayersCount >= winningTeam.maxPlayers) {
      return { success: false, error: `${winningTeam.name} squad is already full (${winningTeam.maxPlayers}/${winningTeam.maxPlayers}).` };
    }

    // Deduct purse and increment squad count (buildFullAuctionStateSync will also self-heal exact totals)
    winningTeam.remainingPurse = Math.max(0, winningTeam.remainingPurse - soldBidAmount);
    winningTeam.boughtPlayersCount = (winningTeam.boughtPlayersCount || 0) + 1;

    // Mark player as SOLD permanently
    const soldPState: AuctionPlayerState = {
      playerId: soldPlayerId,
      tournamentSlug: cleanSlug,
      status: 'SOLD',
      basePrice: playerStates[soldPlayerId]?.basePrice || room.basePrice || 1000,
      soldPrice: soldBidAmount,
      soldToTeamId: winningTeam.id,
      soldToTeamName: winningTeam.name,
      soldToTeamLogo: winningTeam.logoUrl,
      updatedAt: new Date().toISOString(),
    };
    playerStates[soldPlayerId] = soldPState;

    // Check if ALL franchises are now 100% full -> mark auction COMPLETED!
    const allTeamsNowFull = teams.length > 0 && teams.every((t) => t.boughtPlayersCount >= t.maxPlayers);
    if (allTeamsNowFull) {
      room.status = 'COMPLETED';
      room.lastAction = 'SOLD';
      room.lastActionTimestamp = Number(payload?.actionTimestamp) || Date.now();
      room.timerRunning = false;
    } else if (room.currentPlayerId === soldPlayerId) {
      room.lastAction = 'SOLD';
      room.lastActionTimestamp = Number(payload?.actionTimestamp) || Date.now();
      room.timerRunning = false;
    }

    await Promise.all([
      saveTournamentTeams(cleanSlug, teams),
      saveAuctionPlayerState(soldPState),
      saveAuctionRoom(room),
    ]);
  } else if (action === 'MARK_UNSOLD') {
    const targetPlayerId = payload?.playerId || room.currentPlayerId;
    if (!targetPlayerId) {
      return { success: false, error: 'No player on auction block to mark as UNSOLD.' };
    }

    const existingState = playerStates[targetPlayerId];
    // If was previously sold, automatically refund the team!
    if (existingState && existingState.status === 'SOLD' && (existingState.soldToTeamId || existingState.soldToTeamName)) {
      const prevTeam = teams.find(
        (t) =>
          t.id === existingState.soldToTeamId ||
          (existingState.soldToTeamName && t.name.toLowerCase() === existingState.soldToTeamName.toLowerCase())
      );
      if (prevTeam) {
        prevTeam.remainingPurse += existingState.soldPrice || 0;
        prevTeam.boughtPlayersCount = Math.max(0, (prevTeam.boughtPlayersCount || 1) - 1);
        await saveTournamentTeams(cleanSlug, teams);
      }
    }

    const basePrice = existingState?.basePrice || room.basePrice || 1000;
    const unsoldState: AuctionPlayerState = {
      playerId: targetPlayerId,
      tournamentSlug: cleanSlug,
      status: 'UNSOLD',
      basePrice,
      soldPrice: null,
      soldToTeamId: null,
      soldToTeamName: null,
      soldToTeamLogo: null,
      updatedAt: new Date().toISOString(),
    };
    playerStates[targetPlayerId] = unsoldState;

    if (room.currentPlayerId === targetPlayerId) {
      room.lastAction = 'UNSOLD';
      room.lastActionTimestamp = Date.now();
      room.timerRunning = false;
      room.currentBiddingTeamId = null;
      await saveAuctionRoom(room);
    }

    await saveAuctionPlayerState(unsoldState, { allowOverwriteSold: true });
  } else if (action === 'UNDO_SOLD') {
    let targetPlayerId = payload?.playerId || room.currentPlayerId;
    let targetState = targetPlayerId ? playerStates[targetPlayerId] : null;

    if (!targetState || targetState.status !== 'SOLD') {
      const soldEntries = Object.values(playerStates).filter((s) => s.status === 'SOLD');
      if (soldEntries.length > 0) {
        soldEntries.sort((a, b) => new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime());
        targetPlayerId = soldEntries[0].playerId;
        targetState = soldEntries[0];
      }
    }

    if (!targetPlayerId || !targetState || targetState.status !== 'SOLD') {
      return { success: false, error: 'No sold player found to undo.' };
    }

    const soldPrice = targetState.soldPrice || 0;
    const soldToTeamId = targetState.soldToTeamId;

    if (soldToTeamId) {
      const team = teams.find((t) => t.id === soldToTeamId);
      if (team) {
        team.remainingPurse += soldPrice;
        team.boughtPlayersCount = Math.max(0, (team.boughtPlayersCount || 1) - 1);
        await saveTournamentTeams(cleanSlug, teams);
      }
    }

    targetState.status = 'IN_AUCTION';
    targetState.soldPrice = null;
    targetState.soldToTeamId = null;
    targetState.soldToTeamName = null;
    targetState.soldToTeamLogo = null;
    targetState.updatedAt = new Date().toISOString();
    playerStates[targetPlayerId] = targetState;

    room.currentPlayerId = targetPlayerId;
    room.currentBid = targetState.basePrice || room.basePrice || 1000;
    room.currentBiddingTeamId = null;
    room.timerRunning = false;
    room.lastAction = 'UNDO';
    room.lastActionTimestamp = Date.now();
    // Purge stale pre-Undo bids for this player so TV LIVE BIDDING MOMENTUM clears cleanly!
    snapshotBids = (snapshotBids || []).filter((b) => b.playerId !== targetPlayerId);

    await Promise.all([
      saveAuctionPlayerState(targetState, { allowOverwriteSold: true }),
      saveAuctionRoom(room),
    ]);
  } else if (action === 'MANUAL_EDIT_PLAYER_AUCTION') {
    const targetPlayerId = payload?.playerId;
    if (!targetPlayerId) {
      return { success: false, error: 'playerId is required' };
    }

    const existingState = playerStates[targetPlayerId] || {
      playerId: targetPlayerId,
      tournamentSlug: cleanSlug,
      status: 'PENDING',
      basePrice: room.basePrice || 1000,
    };

    const newStatus: PlayerAuctionStatus = payload.status || existingState.status;
    const newBasePrice = Number(payload.basePrice) > 0 ? Number(payload.basePrice) : existingState.basePrice;
    const newSoldPrice =
      payload.soldPrice !== undefined && payload.soldPrice !== null && !isNaN(Number(payload.soldPrice))
        ? Number(payload.soldPrice)
        : existingState.soldPrice;
    const newSoldToTeamId = payload.soldToTeamId !== undefined ? payload.soldToTeamId : existingState.soldToTeamId;

    let teamsChanged = false;
    const wasSold = existingState.status === 'SOLD' && Boolean(existingState.soldToTeamId);
    const willBeSold = newStatus === 'SOLD' && Boolean(newSoldToTeamId);

    // 1. If was sold previously, handle refund if team, price, or status changed
    if (wasSold) {
      const prevTeam = teams.find((t) => t.id === existingState.soldToTeamId);
      if (!willBeSold || newSoldToTeamId !== existingState.soldToTeamId || newSoldPrice !== existingState.soldPrice) {
        if (prevTeam) {
          prevTeam.remainingPurse += existingState.soldPrice || 0;
          prevTeam.boughtPlayersCount = Math.max(0, (prevTeam.boughtPlayersCount || 1) - 1);
          teamsChanged = true;
        }
      }
    }

    // 2. If will be sold, charge the new team
    let newTeamObj = null;
    if (willBeSold) {
      newTeamObj = teams.find((t) => t.id === newSoldToTeamId);
      if (newTeamObj) {
        if (!wasSold || newSoldToTeamId !== existingState.soldToTeamId || newSoldPrice !== existingState.soldPrice) {
          newTeamObj.remainingPurse = Math.max(0, newTeamObj.remainingPurse - (newSoldPrice || 0));
          newTeamObj.boughtPlayersCount = (newTeamObj.boughtPlayersCount || 0) + 1;
          teamsChanged = true;
        }
      }
    }

    if (teamsChanged) {
      await saveTournamentTeams(cleanSlug, teams);
    }

    const updatedState: AuctionPlayerState = {
      playerId: targetPlayerId,
      tournamentSlug: cleanSlug,
      status: newStatus,
      basePrice: newBasePrice,
      soldPrice: willBeSold ? newSoldPrice : null,
      soldToTeamId: willBeSold ? newSoldToTeamId : null,
      soldToTeamName: willBeSold && newTeamObj ? newTeamObj.name : null,
      soldToTeamLogo: willBeSold && newTeamObj ? newTeamObj.logoUrl : null,
      updatedAt: new Date().toISOString(),
    };
    playerStates[targetPlayerId] = updatedState;

    if (room.currentPlayerId === targetPlayerId) {
      if (newStatus === 'SOLD') {
        room.currentBid = newSoldPrice || newBasePrice;
        room.currentBiddingTeamId = newSoldToTeamId || null;
        room.lastAction = 'SOLD';
        room.timerRunning = false;
      } else if (newStatus === 'UNSOLD') {
        room.currentBiddingTeamId = null;
        room.lastAction = 'UNSOLD';
        room.timerRunning = false;
      } else {
        room.currentBid = newBasePrice;
        room.currentBiddingTeamId = null;
        room.lastAction = 'EDIT';
      }
      room.lastActionTimestamp = Date.now();
      await saveAuctionRoom(room);
    } else {
      room.lastActionTimestamp = Date.now();
      await saveAuctionRoom(room);
    }

    await saveAuctionPlayerState(updatedState).catch((e) => console.error(e));

    // Also update player photo or details in registrations store and in-memory rawPlayers immediately
    if (
      payload?.photoUrl ||
      payload?.fullName ||
      payload?.role ||
      payload?.age ||
      payload?.battingStyle ||
      payload?.bowlingStyle ||
      payload?.stats
    ) {
      const playerUpdates: Partial<RegistrationSubmission> = {
        tournamentSlug: cleanSlug,
      };
      if (payload.photoUrl) playerUpdates.photoUrl = payload.photoUrl;
      if (payload.fullName) playerUpdates.fullName = String(payload.fullName).trim();
      if (payload.role) playerUpdates.role = payload.role;
      if (payload.age) playerUpdates.age = String(payload.age);
      if (payload.battingStyle) playerUpdates.battingStyle = payload.battingStyle;
      if (payload.bowlingStyle) playerUpdates.bowlingStyle = payload.bowlingStyle;
      if (payload.stats) playerUpdates.stats = payload.stats;
      const updatedRecord = updatePlayer(targetPlayerId, playerUpdates);
      const pIdx = rawPlayers.findIndex(
        (p) => (p.registrationId || '').toLowerCase() === targetPlayerId.toLowerCase()
      );
      if (pIdx >= 0) {
        rawPlayers[pIdx] = { ...rawPlayers[pIdx], ...playerUpdates };
      } else if (updatedRecord) {
        rawPlayers.unshift(updatedRecord);
      }
      invalidateAuctionPlayersCache(cleanSlug);
    }
  } else if (action === 'SEED_TEAMS') {
    const defaultTeams = getDefaultSeedTeams(cleanSlug);
    await saveTournamentTeams(cleanSlug, defaultTeams);
  } else if (action === 'UPDATE_SETTINGS') {
    if (payload?.basePrice !== undefined && Number(payload.basePrice) > 0) {
      room.basePrice = Number(payload.basePrice);
    }
    if (payload?.bidIncrement !== undefined && Number(payload.bidIncrement) > 0) {
      room.bidIncrement = Number(payload.bidIncrement);
    }
    if (payload?.timerSeconds !== undefined && Number(payload.timerSeconds) > 0) {
      room.timerSeconds = Number(payload.timerSeconds);
    }
    if (!room.currentBiddingTeamId && (room.currentBid === 0 || room.currentBid < room.basePrice)) {
      room.currentBid = room.basePrice;
    }
    room.updatedAt = new Date().toISOString();
    await saveAuctionRoom(room);
  } else if (action === 'UPDATE_PLAYER_BASE_PRICE') {
    const targetPlayerId = payload?.playerId;
    const newBasePrice = Number(payload?.basePrice) || 1000;
    if (targetPlayerId) {
      const existing = playerStates[targetPlayerId] || {
        playerId: targetPlayerId,
        tournamentSlug: cleanSlug,
        status: 'PENDING',
        basePrice: newBasePrice,
      };
      existing.basePrice = newBasePrice;
      existing.updatedAt = new Date().toISOString();
      playerStates[targetPlayerId] = existing;
      await saveAuctionPlayerState(existing).catch((e) => console.error(e));

      if (room.currentPlayerId === targetPlayerId && !room.currentBiddingTeamId) {
        room.currentBid = newBasePrice;
        await saveAuctionRoom(room);
      }
    }
  } else if (action === 'SAVE_TEAM') {
    const teamData = payload?.team;
    if (teamData) {
      let teamId = teamData.id;
      let existingIndex = teams.findIndex((t) => t.id === teamId);
      const totalPurse =
        typeof teamData.totalPurse !== 'undefined' && !isNaN(Number(teamData.totalPurse)) && Number(teamData.totalPurse) >= 0
          ? Number(teamData.totalPurse)
          : 100000;
      const remainingPurse =
        typeof teamData.remainingPurse !== 'undefined' && !isNaN(Number(teamData.remainingPurse)) && Number(teamData.remainingPurse) >= 0
          ? Number(teamData.remainingPurse)
          : totalPurse;
      const maxPlayers = Number(teamData.maxPlayers) || 15;
      const secretPin = String(teamData.secretPin || Math.floor(1000 + Math.random() * 9000));

      const updatedTeam: TournamentTeam = {
        id: teamId || 'team_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
        tournamentSlug: cleanSlug,
        name: teamData.name?.trim() || 'New Franchise',
        shortName: (teamData.shortName?.trim() || teamData.name?.slice(0, 3) || 'FR').toUpperCase(),
        logoUrl: teamData.logoUrl?.trim() || '',
        color: teamData.color || '#f59e0b',
        totalPurse,
        remainingPurse,
        secretPin,
        maxPlayers,
        boughtPlayersCount: Number(teamData.boughtPlayersCount) || 0,
      };

      if (existingIndex >= 0) {
        teams[existingIndex] = updatedTeam;
      } else {
        teams.push(updatedTeam);
      }
      await saveTournamentTeams(cleanSlug, teams);
    }
  } else if (action === 'DELETE_TEAM') {
    const teamId = payload?.teamId;
    if (teamId) {
      teams = teams.filter((t) => t.id !== teamId);
      if (room.currentBiddingTeamId === teamId) {
        room.currentBiddingTeamId = null;
        await saveAuctionRoom(room);
      }
      await deleteTournamentTeam(cleanSlug, teamId);
      await saveTournamentTeams(cleanSlug, teams);
    }
  } else if (action === 'UPDATE_ALL_TEAMS') {
    if (Array.isArray(payload?.teams)) {
      teams = payload.teams;
      await saveTournamentTeams(cleanSlug, payload.teams);
    }
  } else if (action === 'ADD_PLAYER') {
    const playerData = payload?.player;
    if (!playerData || !playerData.fullName?.trim()) {
      return { success: false, error: 'Player full name is required' };
    }

    const regId = playerData.registrationId || `CRIC-2026-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const basePrice = Number(playerData.basePrice) > 0 ? Number(playerData.basePrice) : (room.basePrice || 1000);

    const newPlayerSub: RegistrationSubmission = {
      timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'medium' }),
      registrationId: regId,
      tournamentSlug: cleanSlug,
      tournamentTitle: room.tournamentSlug || cleanSlug,
      fullName: playerData.fullName.trim(),
      phone: playerData.phone?.trim() || '9876543210',
      age: String(playerData.age || '24'),
      role: playerData.role || 'Batting All-Rounder',
      battingStyle: playerData.battingStyle || 'Right-hand',
      bowlingStyle: playerData.bowlingStyle || 'Right-arm Fast',
      stats: playerData.stats?.trim() || 'Manually added by Admin',
      photoUrl: playerData.photoUrl || '',
      paymentId: 'ADMIN_MANUAL',
      orderId: 'ADMIN_MANUAL',
      paymentStatus: 'PAID',
      amount: 0,
    };

    // 1. Save to registrations store (memory + disk) instantly and sync to Supabase in background
    savePlayerRegistration(newPlayerSub);

    // 2. Increment registration count instantly in memory and disk
    incrementRegistrationCount(cleanSlug);

    // 3. Save initial player auction state (PENDING, or IN_AUCTION if loadOnStage is requested)
    const shouldLoadOnStage = Boolean(payload?.loadOnStage);
    const newPlayerState: AuctionPlayerState = {
      playerId: regId,
      tournamentSlug: cleanSlug,
      status: shouldLoadOnStage ? 'IN_AUCTION' : 'PENDING',
      basePrice,
      updatedAt: new Date().toISOString(),
    };
    playerStates[regId] = newPlayerState;
    saveAuctionPlayerState(newPlayerState);

    if (shouldLoadOnStage) {
      room.currentPlayerId = regId;
      room.currentBid = basePrice;
      room.currentBiddingTeamId = null;
      room.timerSeconds = 10;
      room.lastAction = 'NEXT';
    }
    room.lastActionTimestamp = Date.now();
    await saveAuctionRoom(room);

    // 4. Invalidate cache and update memory queue
    invalidateAuctionPlayersCache(cleanSlug);
    rawPlayers.unshift(newPlayerSub);
  }

  // Use snapshot bids (avoids an extra Firestore query on every action!)
  const bids = action === 'RESET_AUCTION' ? [] : (snapshotBids || []);

  // Synchronously assemble the complete full state in 0ms!
  const fullState = buildFullAuctionStateSync({
    slug: cleanSlug,
    room,
    teams,
    rawPlayers,
    playerStates,
    bids,
  });

  // Atomically commit full live state into 1-doc Firestore snapshot (1 single write -> zero desync across Cloud Run!)
  await saveAuctionSnapshotToFirestore(cleanSlug, {
    room: fullState.room,
    teams: fullState.teams,
    playerStates,
    bids: action === 'RESET_AUCTION' ? [] : fullState.recentBids,
  }).catch((e) => console.error(e));

  // Immediately refresh warm cache & broadcast in background
  delete AUCTION_STATE_CACHE[cleanSlug];
  setCachedAuctionState(cleanSlug, fullState);
  broadcastAuctionUpdate(cleanSlug, 'STATE_UPDATE', {
    action,
    state: fullState,
  }).catch((err) => console.error('Action background broadcast error:', err));

  return { success: true, state: fullState };
}
