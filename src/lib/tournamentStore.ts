import fs from 'fs';
import path from 'path';
import os from 'os';
import { Tournament, RegistrationSubmission } from './types';
import { supabase, withTimeout } from './supabase';
import { clean10DigitPhone } from './utils';

export const MASTER_GOOGLE_SHEET_URL =
  process.env.GOOGLE_SHEET_SCRIPT_URL ||
  'https://script.google.com/macros/s/AKfycbzLUMKCXZlwJH972TR45nfiXOYwEfIZoMsEHQWsSftcg0JSKHZRXegh_0iUgXMnpzDG7A/exec';

// Serverless environment detection (Vercel / AWS Lambda / Netlify / Google Cloud Run)
const isServerless = Boolean(
  process.env.VERCEL ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.NETLIFY ||
  process.env.K_SERVICE ||
  process.env.GOOGLE_CLOUD_PROJECT ||
  process.env.FIREBASE_CONFIG
);

// Use os.tmpdir() for writable storage in serverless environments to prevent EROFS errors
const STORAGE_DIR = isServerless
  ? path.join(os.tmpdir(), 'cricbid-data')
  : path.join(process.cwd(), 'data');

const TOURNAMENTS_FILE = path.join(STORAGE_DIR, 'tournaments.json');
const PLAYERS_FILE = path.join(STORAGE_DIR, 'players.json');
const PENDING_ORDERS_FILE = path.join(STORAGE_DIR, 'pending_orders.json');

const SEED_DIR = path.join(process.cwd(), 'data');
const SEED_TOURNAMENTS_FILE = path.join(SEED_DIR, 'tournaments.json');
const SEED_PLAYERS_FILE = path.join(SEED_DIR, 'players.json');

// In-memory global cache across lambda warm invocations
declare global {
  var __CRICBID_TOURNAMENTS__: Tournament[] | undefined;
  var __CRICBID_PLAYERS__: RegistrationSubmission[] | undefined;
  var __CRICBID_PLAYERS_MTIME__: number | undefined;
  var __CRICBID_LAST_SYNC__: number | undefined;
  var __CRICBID_PENDING_ORDERS__: Record<string, any> | undefined;
}

if (!globalThis.__CRICBID_TOURNAMENTS__) {
  globalThis.__CRICBID_TOURNAMENTS__ = [];
}
if (!globalThis.__CRICBID_PLAYERS__) {
  globalThis.__CRICBID_PLAYERS__ = [];
}
if (!globalThis.__CRICBID_PENDING_ORDERS__) {
  globalThis.__CRICBID_PENDING_ORDERS__ = {};
}

/**
 * Safely execute a PromiseLike in the background without unhandled rejections
 */
function fireAndForget(promiseLike: PromiseLike<any>): void {
  Promise.resolve(promiseLike).catch((err: any) => {
    console.warn('Background Supabase sync notice:', err?.message || err);
  });
}

/**
 * Ensure writable data directory exists without crashing
 */
function ensureStorageDir(): void {
  try {
    if (!fs.existsSync(STORAGE_DIR)) {
      fs.mkdirSync(STORAGE_DIR, { recursive: true });
    }
  } catch (err) {}
}

/**
 * Map database tournament record to TypeScript model
 */
function mapDbTournamentToModel(row: any): Tournament {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    tagline: row.tagline || undefined,
    city: row.city,
    venue: row.venue,
    bannerUrl: row.banner_url || '',
    bannerUpdatedAt: row.banner_updated_at ? String(row.banner_updated_at) : undefined,
    registrationDeadline: row.registration_deadline || '',
    auctionDate: row.auction_date || '',
    isPaid: Boolean(row.is_paid),
    entryFee: Number(row.entry_fee) || 0,
    googleSheetUrl: row.google_sheet_url || '',
    organizerName: row.organizer_name || 'Tournament Host',
    organizerContact: row.organizer_contact || '',
    razorpayKeyId: row.razorpay_key_id || undefined,
    razorpayKeySecret: row.razorpay_key_secret || undefined,
    registeredCount: Number(row.registered_count) || 0,
    createdAt: row.created_at || new Date().toISOString(),
  };
}

/**
 * Map database player record to TypeScript model
 */
function mapDbPlayerToModel(row: any): RegistrationSubmission {
  return {
    registrationId: row.registration_id,
    tournamentSlug: row.tournament_slug,
    tournamentTitle: row.tournament_title || '',
    fullName: row.full_name,
    phone: row.phone,
    age: String(row.age || '20'),
    role: row.role,
    battingStyle: row.batting_style,
    bowlingStyle: row.bowling_style,
    stats: row.stats || '',
    photoUrl: row.photo_url || '',
    paymentId: row.payment_id || '',
    orderId: row.order_id || '',
    paymentStatus: row.payment_status || 'FREE',
    amount: Number(row.amount) || 0,
    timestamp: row.timestamp || new Date().toISOString(),
  };
}

/**
 * Read tournaments with fallback order: Memory -> Writable Temp Disk -> Seed Disk
 */
function readTournamentsFromFile(): Tournament[] {
  if (globalThis.__CRICBID_TOURNAMENTS__ && globalThis.__CRICBID_TOURNAMENTS__.length > 0) {
    return globalThis.__CRICBID_TOURNAMENTS__;
  }

  try {
    if (fs.existsSync(TOURNAMENTS_FILE)) {
      const raw = fs.readFileSync(TOURNAMENTS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        globalThis.__CRICBID_TOURNAMENTS__ = parsed;
        return parsed;
      }
    }
  } catch (err) {}

  try {
    if (fs.existsSync(SEED_TOURNAMENTS_FILE)) {
      const raw = fs.readFileSync(SEED_TOURNAMENTS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        globalThis.__CRICBID_TOURNAMENTS__ = parsed;
        saveTournamentsToFile(parsed);
        return parsed;
      }
    }
  } catch (err) {}

  return globalThis.__CRICBID_TOURNAMENTS__ || [];
}

/**
 * Save tournaments to memory cache and writable disk safely
 */
function saveTournamentsToFile(tournaments: Tournament[]): void {
  globalThis.__CRICBID_TOURNAMENTS__ = tournaments;
  if (isServerless) return;
  try {
    ensureStorageDir();
    fs.writeFileSync(TOURNAMENTS_FILE, JSON.stringify(tournaments, null, 2), 'utf-8');
  } catch (err) {}
}

/**
 * Read players with fallback order: Memory (with mtime check) -> Writable Temp Disk -> Seed Disk
 */
function readPlayersFromFile(): RegistrationSubmission[] {
  try {
    if (fs.existsSync(PLAYERS_FILE)) {
      const mtime = fs.statSync(PLAYERS_FILE).mtimeMs;
      if (
        globalThis.__CRICBID_PLAYERS__ &&
        globalThis.__CRICBID_PLAYERS__.length > 0 &&
        globalThis.__CRICBID_PLAYERS_MTIME__ === mtime
      ) {
        return globalThis.__CRICBID_PLAYERS__;
      }
      const raw = fs.readFileSync(PLAYERS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        globalThis.__CRICBID_PLAYERS__ = parsed;
        globalThis.__CRICBID_PLAYERS_MTIME__ = mtime;
        return parsed;
      }
    }
  } catch (err) {}

  if (globalThis.__CRICBID_PLAYERS__ && globalThis.__CRICBID_PLAYERS__.length > 0) {
    return globalThis.__CRICBID_PLAYERS__;
  }

  try {
    if (fs.existsSync(SEED_PLAYERS_FILE)) {
      const raw = fs.readFileSync(SEED_PLAYERS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        globalThis.__CRICBID_PLAYERS__ = parsed;
        return parsed;
      }
    }
  } catch (err) {}

  return globalThis.__CRICBID_PLAYERS__ || [];
}

/**
 * Save players to memory cache and writable disk safely
 */
function savePlayersToFile(players: RegistrationSubmission[]): void {
  globalThis.__CRICBID_PLAYERS__ = players;
  if (isServerless) return;
  try {
    ensureStorageDir();
    fs.writeFileSync(PLAYERS_FILE, JSON.stringify(players, null, 2), 'utf-8');
    if (fs.existsSync(PLAYERS_FILE)) {
      globalThis.__CRICBID_PLAYERS_MTIME__ = fs.statSync(PLAYERS_FILE).mtimeMs;
    }
  } catch (err) {}
}

// =============================================================================
// PUBLIC TOURNAMENT APIS (Supabase Cloud + Local Fallback)
// =============================================================================

export function getAllTournaments(): Tournament[] {
  return readTournamentsFromFile();
}

export function buildBannerProxyUrl(slug: string, bannerUpdatedAt?: string, rawBannerUrl?: string): string {
  const version =
    bannerUpdatedAt ||
    (rawBannerUrl && rawBannerUrl.startsWith('data:image/') ? String(rawBannerUrl.length) : 'v2');
  return `/api/tournament-banner/${encodeURIComponent(slug)}?v=${encodeURIComponent(version)}`;
}

export async function getAllTournamentsAsync(): Promise<Tournament[]> {
  try {
    const query = supabase
      .from('tournaments')
      .select('id, slug, title, tagline, city, venue, banner_updated_at, registration_deadline, auction_date, is_paid, entry_fee, organizer_name, organizer_contact, registered_count, created_at')
      .order('created_at', { ascending: false });

    const { data, error } = await withTimeout(query, 8000);

    if (!error && Array.isArray(data) && data.length > 0) {
      const mapped = data
        .filter((row) => !row.slug?.toLowerCase().startsWith('public-injected-paid-tournament'))
        .map((row) => {
          const m = mapDbTournamentToModel(row);
          m.bannerUrl = buildBannerProxyUrl(m.slug, m.bannerUpdatedAt);
          return m;
        });
      saveTournamentsToFile(mapped);
      return mapped;
    }
  } catch (err) {
    console.warn('Supabase tournaments fetch notice (using instant cache):', err);
  }

  const fileTournaments = readTournamentsFromFile();
  return fileTournaments
    .filter((t) => !t.slug?.toLowerCase().startsWith('public-injected-paid-tournament'))
    .map((t) => ({
      ...t,
      bannerUrl:
        t.bannerUrl && !t.bannerUrl.startsWith('data:image/') && !t.bannerUrl.startsWith('/api/tournament-banner/')
          ? t.bannerUrl
          : buildBannerProxyUrl(t.slug, t.bannerUpdatedAt, t.bannerUrl),
    }));
}

export function getTournamentBySlug(slug: string): Tournament | null {
  const tournaments = readTournamentsFromFile();
  return tournaments.find((t) => t.slug.toLowerCase() === slug.toLowerCase()) || null;
}

export async function getTournamentBySlugAsync(slug: string): Promise<Tournament | null> {
  const cleanSlug = slug.toLowerCase();

  // 1. Always query Firestore FIRST (1 single doc read, cached 60s) so cold containers
  // ALWAYS receive live banners, entry fees, and server-side Razorpay credentials!
  try {
    const tQuery = supabase
      .from('tournaments')
      .select('id, slug, title, tagline, city, venue, banner_url, banner_updated_at, registration_deadline, auction_date, is_paid, entry_fee, organizer_name, organizer_contact, razorpay_key_id, razorpay_key_secret, registered_count, created_at')
      .ilike('slug', cleanSlug)
      .maybeSingle();

    const tRes = await withTimeout(tQuery, 8000);

    if (tRes && !tRes.error && tRes.data) {
      const model = mapDbTournamentToModel(tRes.data);
      model.registeredCount = Number(tRes.data.registered_count) || 0;
      if (!model.bannerUrl || model.bannerUrl.startsWith('data:image/')) {
        model.bannerUrl = buildBannerProxyUrl(model.slug, model.bannerUpdatedAt, tRes.data.banner_url);
      }
      // Update warm memory cache
      const existingList = readTournamentsFromFile();
      const filtered = existingList.filter((t) => t.slug.toLowerCase() !== model.slug.toLowerCase());
      saveTournamentsToFile([model, ...filtered]);
      return model;
    }
  } catch (err) {}

  // 2. Fallback to local bundled JSON only if Firestore is unavailable
  const all = readTournamentsFromFile();
  const found = all.find((t) => t.slug.toLowerCase() === cleanSlug);
  if (found) {
    const localPlayers = readPlayersFromFile();
    const count = localPlayers.filter(
      (p) => p.tournamentSlug?.toLowerCase() === cleanSlug && p.paymentStatus !== 'PENDING_PAYMENT' && p.paymentStatus !== 'PENDING'
    ).length;
    return {
      ...found,
      registeredCount: Math.max(found.registeredCount || 0, count),
      bannerUrl: found.bannerUrl || `/api/tournament-banner/${encodeURIComponent(found.slug)}`,
    };
  }

  return null;
}

export function getTournamentById(id: string): Tournament | null {
  const tournaments = readTournamentsFromFile();
  return tournaments.find((t) => t.id === id) || null;
}

export function createTournament(
  input: Omit<Tournament, 'id' | 'slug' | 'registeredCount' | 'createdAt'> & { slug?: string }
): Tournament {
  const tournaments = readTournamentsFromFile();

  const generatedSlug =
    input.slug ||
    input.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '') + `-${Date.now().toString(36).substring(2, 6)}`;

  const newTournament: Tournament = {
    ...input,
    id: `tourn_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
    slug: generatedSlug,
    registeredCount: 0,
    createdAt: new Date().toISOString(),
  };

  const updated = [newTournament, ...tournaments.filter((t) => t.slug !== newTournament.slug)];
  saveTournamentsToFile(updated);

  // Async insert into Supabase
  fireAndForget(
    supabase
      .from('tournaments')
      .insert({
        id: newTournament.id,
        slug: newTournament.slug,
        title: newTournament.title,
        tagline: newTournament.tagline || '',
        city: newTournament.city,
        venue: newTournament.venue,
        banner_url: newTournament.bannerUrl,
        registration_deadline: newTournament.registrationDeadline,
        auction_date: newTournament.auctionDate,
        is_paid: newTournament.isPaid,
        entry_fee: newTournament.entryFee,
        google_sheet_url: newTournament.googleSheetUrl || '',
        organizer_name: newTournament.organizerName,
        organizer_contact: newTournament.organizerContact,
        registered_count: 0,
      })
  );

  return newTournament;
}

export async function createTournamentAsync(
  input: Omit<Tournament, 'id' | 'slug' | 'registeredCount' | 'createdAt'> & { slug?: string }
): Promise<Tournament> {
  const tournaments = readTournamentsFromFile();

  const generatedSlug =
    input.slug ||
    input.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '') + `-${Date.now().toString(36).substring(2, 6)}`;

  const tournament: Tournament = {
    ...input,
    id: `tourn_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 6)}`,
    slug: generatedSlug,
    registeredCount: 0,
    createdAt: new Date().toISOString(),
  };

  const { error } = await supabase.from('tournaments').upsert({
    id: tournament.id,
    slug: tournament.slug,
    title: tournament.title,
    tagline: tournament.tagline || '',
    city: tournament.city,
    venue: tournament.venue,
    banner_url: tournament.bannerUrl,
    banner_updated_at: String(Date.now()),
    registration_deadline: tournament.registrationDeadline,
    auction_date: tournament.auctionDate,
    is_paid: tournament.isPaid,
    entry_fee: tournament.entryFee,
    google_sheet_url: tournament.googleSheetUrl || '',
    organizer_name: tournament.organizerName,
    organizer_contact: tournament.organizerContact,
    registered_count: 0,
    created_at: tournament.createdAt,
  });

  if (error) {
    console.error('Firestore createTournamentAsync error:', error);
  }

  const updated = [tournament, ...tournaments.filter((t) => t.slug !== tournament.slug)];
  saveTournamentsToFile(updated);
  return tournament;
}

export async function updateTournamentAsync(
  idOrSlug: string,
  updates: Partial<Tournament>
): Promise<Tournament | null> {
  const dbUpdates: any = {};
  if (updates.title !== undefined) dbUpdates.title = updates.title.trim();
  if (updates.tagline !== undefined) dbUpdates.tagline = updates.tagline;
  if (updates.city !== undefined) dbUpdates.city = updates.city.trim();
  if (updates.venue !== undefined) dbUpdates.venue = updates.venue.trim();
  // NEVER overwrite a real uploaded banner in Firestore with the proxy URL "/api/tournament-banner/..."!
  if (
    updates.bannerUrl !== undefined &&
    typeof updates.bannerUrl === 'string' &&
    updates.bannerUrl.trim() &&
    !updates.bannerUrl.trim().startsWith('/api/tournament-banner/')
  ) {
    // Guard Firestore 1MB doc limit: only save if < 900KB
    if (updates.bannerUrl.length < 900000) {
      dbUpdates.banner_url = updates.bannerUrl;
      dbUpdates.banner_updated_at = String(Date.now());
    }
  }
  if (updates.registrationDeadline !== undefined) dbUpdates.registration_deadline = updates.registrationDeadline;
  if (updates.auctionDate !== undefined) dbUpdates.auction_date = updates.auctionDate;
  if (updates.isPaid !== undefined) dbUpdates.is_paid = Boolean(updates.isPaid);
  if (updates.entryFee !== undefined) dbUpdates.entry_fee = Number(updates.entryFee) || 0;
  if (updates.googleSheetUrl !== undefined) dbUpdates.google_sheet_url = updates.googleSheetUrl;
  if (updates.organizerName !== undefined) dbUpdates.organizer_name = updates.organizerName;
  if (updates.organizerContact !== undefined) dbUpdates.organizer_contact = updates.organizerContact;
  if (updates.razorpayKeyId !== undefined) dbUpdates.razorpay_key_id = updates.razorpayKeyId;
  if (updates.razorpayKeySecret !== undefined) dbUpdates.razorpay_key_secret = updates.razorpayKeySecret;
  if (updates.registeredCount !== undefined) dbUpdates.registered_count = Number(updates.registeredCount) || 0;

  let updatedRecord: Tournament | null = null;

  if (Object.keys(dbUpdates).length > 0) {
    try {
      // 1. Try updating by slug first
      let { data, error } = await supabase
        .from('tournaments')
        .update(dbUpdates)
        .ilike('slug', idOrSlug)
        .select()
        .maybeSingle();

      // 2. If not matched by slug, try by ID
      if (!data && !error) {
        const byId = await supabase
          .from('tournaments')
          .update(dbUpdates)
          .eq('id', idOrSlug)
          .select()
          .maybeSingle();
        data = byId.data;
        error = byId.error;
      }

      // 3. If tournament existed only in seed/local JSON and not yet in Firestore, upsert it now!
      if (!data && !error) {
        const localExisting = readTournamentsFromFile().find(
          (t) => t.id === idOrSlug || t.slug.toLowerCase() === idOrSlug.toLowerCase()
        );
        if (localExisting) {
          const merged = { ...localExisting, ...updates };
          await supabase.from('tournaments').upsert({
            id: merged.id,
            slug: merged.slug,
            title: merged.title,
            tagline: merged.tagline || '',
            city: merged.city,
            venue: merged.venue,
            banner_url:
              merged.bannerUrl && !merged.bannerUrl.startsWith('/api/tournament-banner/')
                ? merged.bannerUrl
                : '',
            registration_deadline: merged.registrationDeadline || '',
            auction_date: merged.auctionDate || '',
            is_paid: Boolean(merged.isPaid),
            entry_fee: Number(merged.entryFee) || 0,
            google_sheet_url: merged.googleSheetUrl || '',
            organizer_name: merged.organizerName || 'Tournament Host',
            organizer_contact: merged.organizerContact || '',
            registered_count: Number(merged.registeredCount) || 0,
            created_at: merged.createdAt || new Date().toISOString(),
          });
          updatedRecord = merged;
        }
      }

      if (!error && data) {
        updatedRecord = mapDbTournamentToModel(data);
        if (!updatedRecord.bannerUrl || updatedRecord.bannerUrl.startsWith('data:image/')) {
          updatedRecord.bannerUrl = buildBannerProxyUrl(
            updatedRecord.slug,
            updatedRecord.bannerUpdatedAt,
            data.banner_url
          );
        }
      } else if (error) {
        console.error('Supabase updateTournamentAsync error:', error);
      }

      // Immediately purge server-side binary banner cache so new image renders instantaneously
      if (dbUpdates.banner_url && (globalThis as any).__CRICBID_BANNER_CACHE__) {
        const cacheMap = (globalThis as any).__CRICBID_BANNER_CACHE__ as Map<string, any>;
        cacheMap.delete(idOrSlug.trim().toLowerCase());
        if (updatedRecord?.slug) {
          cacheMap.delete(updatedRecord.slug.trim().toLowerCase());
        }
      }
    } catch (err) {
      console.error('Supabase updateTournamentAsync exception:', err);
    }
  }

  // Also update memory & local file cache
  const tournaments = readTournamentsFromFile();
  const index = tournaments.findIndex(
    (t) => t.id === idOrSlug || t.slug.toLowerCase() === idOrSlug.toLowerCase()
  );

  if (index !== -1) {
    tournaments[index] = {
      ...tournaments[index],
      ...updates,
      ...(updatedRecord || {}),
    };
    saveTournamentsToFile([...tournaments]);
    if (!updatedRecord) {
      updatedRecord = tournaments[index];
    }
  } else if (updatedRecord) {
    tournaments.unshift(updatedRecord);
    saveTournamentsToFile([...tournaments]);
  }

  return updatedRecord;
}

export function updateTournament(idOrSlug: string, updates: Partial<Tournament>): Tournament | null {
  fireAndForget(updateTournamentAsync(idOrSlug, updates));

  const tournaments = readTournamentsFromFile();
  const index = tournaments.findIndex(
    (t) => t.id === idOrSlug || t.slug.toLowerCase() === idOrSlug.toLowerCase()
  );

  if (index !== -1) {
    tournaments[index] = {
      ...tournaments[index],
      ...updates,
    };
    saveTournamentsToFile([...tournaments]);
    return tournaments[index];
  }

  return null;
}

export async function deleteTournamentAsync(idOrSlug: string): Promise<boolean> {
  const tournaments = readTournamentsFromFile();
  const filtered = tournaments.filter(
    (t) => t.id !== idOrSlug && t.slug.toLowerCase() !== idOrSlug.toLowerCase()
  );
  saveTournamentsToFile(filtered);

  try {
    await supabase.from('tournaments').delete().ilike('slug', idOrSlug);
    await supabase.from('tournaments').delete().eq('id', idOrSlug);
  } catch (err) {
    console.error('Supabase delete tournament error:', err);
  }

  return true;
}

export function deleteTournament(idOrSlug: string): boolean {
  const tournaments = readTournamentsFromFile();
  const filtered = tournaments.filter(
    (t) => t.id !== idOrSlug && t.slug.toLowerCase() !== idOrSlug.toLowerCase()
  );
  saveTournamentsToFile(filtered);

  fireAndForget(
    supabase
      .from('tournaments')
      .delete()
      .or(`id.eq.${idOrSlug},slug.ilike.${idOrSlug}`)
  );

  return true;
}

export async function incrementRegistrationCountAsync(slug: string): Promise<number> {
  const cleanSlug = slug.toLowerCase();
  let updatedCount = 1;

  try {
    const { count: realCount, error: countErr } = await supabase
      .from('players')
      .select('*', { count: 'exact', head: true })
      .ilike('tournament_slug', cleanSlug)
      .neq('payment_status', 'PENDING_PAYMENT');

    if (!countErr && typeof realCount === 'number') {
      updatedCount = realCount;
    } else {
      const { data: tourney } = await supabase
        .from('tournaments')
        .select('registered_count')
        .ilike('slug', cleanSlug)
        .maybeSingle();

      const currentCount = Number(tourney?.registered_count) || 0;
      updatedCount = currentCount + 1;
    }

    await supabase
      .from('tournaments')
      .update({ registered_count: updatedCount })
      .ilike('slug', cleanSlug);
  } catch (err) {
    console.error('Supabase increment count error:', err);
  }

  const tournaments = readTournamentsFromFile();
  const tournament = tournaments.find((t) => t.slug.toLowerCase() === cleanSlug);
  if (tournament) {
    tournament.registeredCount = updatedCount;
    saveTournamentsToFile([...tournaments]);
  }

  return updatedCount;
}

export function incrementRegistrationCount(slug: string): number {
  fireAndForget(incrementRegistrationCountAsync(slug));
  const tournaments = readTournamentsFromFile();
  const tournament = tournaments.find((t) => t.slug.toLowerCase() === slug.toLowerCase());
  if (tournament) {
    tournament.registeredCount = (tournament.registeredCount || 0) + 1;
    saveTournamentsToFile([...tournaments]);
    return tournament.registeredCount;
  }
  return 0;
}

// =============================================================================
// PLAYER REGISTRATIONS APIS (Supabase Cloud + Local Fallback)
// =============================================================================

export async function savePlayerRegistrationAsync(player: RegistrationSubmission): Promise<void> {
  const players = readPlayersFromFile();
  const existingIdx = players.findIndex((p) => p.registrationId === player.registrationId);
  if (existingIdx >= 0) {
    players[existingIdx] = player;
  } else {
    players.unshift(player);
  }
  savePlayersToFile(players);

  try {
    const upsertPromise = supabase.from('players').upsert({
        registration_id: player.registrationId,
        tournament_slug: player.tournamentSlug,
        tournament_title: player.tournamentTitle || '',
        full_name: player.fullName,
        phone: player.phone,
        age: String(player.age),
        role: player.role,
        batting_style: player.battingStyle,
        bowling_style: player.bowlingStyle,
        stats: player.stats || '',
        photo_url: player.photoUrl || '',
        payment_id: player.paymentId || '',
        order_id: player.orderId || '',
        payment_status: player.paymentStatus || 'FREE',
        amount: Number(player.amount) || 0,
        timestamp: player.timestamp || new Date().toISOString(),
      });
    const { error } = await withTimeout(upsertPromise, 2500).catch(() => ({ error: 'Supabase timeout' }));
    if (error) {
      console.error('Supabase player save error:', error);
    }
  } catch (err) {
    console.error('Supabase player save exception:', err);
  }
}

export function savePlayerRegistration(player: RegistrationSubmission): void {
  fireAndForget(savePlayerRegistrationAsync(player));
}

export function getPlayersByTournament(slug: string): RegistrationSubmission[] {
  const players = readPlayersFromFile();
  return players.filter(
    (p) => p.tournamentSlug && p.tournamentSlug.toLowerCase() === slug.toLowerCase()
  );
}

function deduplicatePlayers(players: RegistrationSubmission[]): RegistrationSubmission[] {
  const seenPayments = new Map<string, RegistrationSubmission>();
  const seenOrders = new Map<string, RegistrationSubmission>();
  const seenPhones = new Map<string, RegistrationSubmission>();
  const seenIds = new Set<string>();
  const result: RegistrationSubmission[] = [];

  for (const player of players) {
    if (!player.registrationId || seenIds.has(player.registrationId)) continue;

    const payId = player.paymentId && player.paymentId !== 'FREE_ENTRY' && player.paymentId !== 'ADMIN_MANUAL' && player.paymentId !== 'PENDING'
      ? player.paymentId
      : null;
    const orderId = player.orderId && player.orderId !== 'AUTO_RECONCILED' && player.orderId !== 'ADMIN_MANUAL' && player.orderId !== 'N/A'
      ? player.orderId
      : null;
    const phone = player.phone ? clean10DigitPhone(player.phone) : null;

    if (payId && seenPayments.has(payId)) {
      const existing = seenPayments.get(payId)!;
      if (!existing.photoUrl && player.photoUrl) existing.photoUrl = player.photoUrl;
      continue;
    }

    if (orderId && seenOrders.has(orderId)) {
      const existing = seenOrders.get(orderId)!;
      if (!existing.photoUrl && player.photoUrl) existing.photoUrl = player.photoUrl;
      continue;
    }

    if (phone && seenPhones.has(phone)) {
      const existing = seenPhones.get(phone)!;
      const cleanName1 = (existing.fullName || '').trim().toLowerCase();
      const cleanName2 = (player.fullName || '').trim().toLowerCase();
      if (cleanName1 === cleanName2 || cleanName1.includes(cleanName2) || cleanName2.includes(cleanName1)) {
        if (!existing.photoUrl && player.photoUrl) existing.photoUrl = player.photoUrl;
        continue;
      }
    }

    seenIds.add(player.registrationId);
    if (payId) seenPayments.set(payId, player);
    if (orderId) seenOrders.set(orderId, player);
    if (phone) seenPhones.set(phone, player);
    result.push(player);
  }

  return result;
}

export async function getPlayersByTournamentAsync(slug: string): Promise<RegistrationSubmission[]> {
  const localTourneyPlayers = deduplicatePlayers(getPlayersByTournament(slug));
  if (localTourneyPlayers.length > 0) {
    return localTourneyPlayers;
  }

  try {
    const query = supabase
      .from('players')
      .select('registration_id, tournament_slug, tournament_title, full_name, phone, age, role, batting_style, bowling_style, stats, payment_id, order_id, payment_status, amount, timestamp, created_at')
      .ilike('tournament_slug', slug)
      .neq('payment_status', 'PENDING_PAYMENT')
      .order('created_at', { ascending: false });

    const { data, error } = await withTimeout(query, 650);

    if (!error && Array.isArray(data) && data.length > 0) {
      const existingLocal = readPlayersFromFile();
      const localMap = new Map<string, RegistrationSubmission>();
      existingLocal.forEach((lp) => {
        if (lp.registrationId) {
          localMap.set(lp.registrationId, lp);
        }
      });
      const dbIds = new Set<string>();
      const mapped = data.map((row) => {
        dbIds.add(row.registration_id);
        const localPlayer = localMap.get(row.registration_id);
        const dbModel = mapDbPlayerToModel(row);
        return {
          ...dbModel,
          fullName: localPlayer?.fullName || dbModel.fullName,
          role: localPlayer?.role || dbModel.role,
          age: localPlayer?.age || dbModel.age,
          battingStyle: localPlayer?.battingStyle || dbModel.battingStyle,
          bowlingStyle: localPlayer?.bowlingStyle || dbModel.bowlingStyle,
          stats: localPlayer?.stats || dbModel.stats,
          photoUrl:
            (localPlayer?.photoUrl && localPlayer.photoUrl.startsWith('data:image/')
              ? localPlayer.photoUrl
              : '') || `/api/player-photo/${encodeURIComponent(row.registration_id)}`,
        };
      });
      const cleanSlug = slug.toLowerCase();
      const localAdded = existingLocal.filter(
        (lp) =>
          lp.registrationId &&
          !dbIds.has(lp.registrationId) &&
          (lp.tournamentSlug || '').toLowerCase() === cleanSlug
      );
      const otherTourneys = existingLocal.filter(
        (lp) => (lp.tournamentSlug || '').toLowerCase() !== cleanSlug
      );
      const combinedForTourney = [...localAdded, ...mapped];
      savePlayersToFile([...combinedForTourney, ...otherTourneys]);
      return deduplicatePlayers(combinedForTourney);
    }
  } catch (err) {}

  return deduplicatePlayers(getPlayersByTournament(slug));
}

export function getAllPlayers(): RegistrationSubmission[] {
  return deduplicatePlayers(readPlayersFromFile());
}

export async function getAllPlayersAsync(): Promise<RegistrationSubmission[]> {
  try {
    const query = supabase
      .from('players')
      .select('registration_id, tournament_slug, tournament_title, full_name, phone, age, role, batting_style, bowling_style, stats, payment_id, order_id, payment_status, amount, timestamp, created_at')
      .neq('payment_status', 'PENDING_PAYMENT')
      .order('created_at', { ascending: false });

    const { data, error } = await withTimeout(query, 8000);

    if (!error && Array.isArray(data) && data.length > 0) {
      const existingLocal = readPlayersFromFile();
      const localMap = new Map<string, RegistrationSubmission>();
      existingLocal.forEach((lp) => {
        if (lp.registrationId) {
          localMap.set(lp.registrationId, lp);
        }
      });
      const dbIds = new Set<string>();
      const mapped = data.map((row) => {
        dbIds.add(row.registration_id);
        const localPlayer = localMap.get(row.registration_id);
        const dbModel = mapDbPlayerToModel(row);
        return {
          ...dbModel,
          fullName: localPlayer?.fullName || dbModel.fullName,
          role: localPlayer?.role || dbModel.role,
          age: localPlayer?.age || dbModel.age,
          battingStyle: localPlayer?.battingStyle || dbModel.battingStyle,
          bowlingStyle: localPlayer?.bowlingStyle || dbModel.bowlingStyle,
          stats: localPlayer?.stats || dbModel.stats,
          photoUrl:
            (localPlayer?.photoUrl && localPlayer.photoUrl.startsWith('data:image/')
              ? localPlayer.photoUrl
              : '') || `/api/player-photo/${encodeURIComponent(row.registration_id)}`,
        };
      });
      const localAdded = existingLocal.filter(
        (lp) => lp.registrationId && !dbIds.has(lp.registrationId)
      );
      const mergedAll = [...localAdded, ...mapped];
      savePlayersToFile(mergedAll);
      return deduplicatePlayers(mergedAll);
    }
  } catch (err) {}

  return deduplicatePlayers(readPlayersFromFile());
}

export async function updatePlayerAsync(
  registrationId: string,
  updates: Partial<RegistrationSubmission>
): Promise<RegistrationSubmission | null> {
  const players = readPlayersFromFile();
  const cleanId = registrationId.trim().toLowerCase();
  let index = players.findIndex((p) => (p.registrationId || '').toLowerCase() === cleanId);

  if (index === -1) {
    if (!updates.fullName && !updates.photoUrl) return null;
    const newRecord: RegistrationSubmission = {
      timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      registrationId,
      tournamentSlug: updates.tournamentSlug || 'ympl-season-2-organised-by-sr11-kqel',
      tournamentTitle: updates.tournamentTitle || updates.tournamentSlug || 'YMPL Season 2',
      fullName: updates.fullName || 'Cricket Player',
      phone: updates.phone || '9876543210',
      age: String(updates.age || '24'),
      role: updates.role || 'Batting All-Rounder',
      battingStyle: updates.battingStyle || 'Right-hand',
      bowlingStyle: updates.bowlingStyle || 'Right-arm Fast',
      stats: updates.stats || 'Updated by Admin',
      photoUrl: updates.photoUrl || '',
      paymentId: updates.paymentId || 'ADMIN_MANUAL',
      orderId: updates.orderId || 'ADMIN_MANUAL',
      paymentStatus: updates.paymentStatus || 'PAID',
      amount: updates.amount || 0,
    };
    players.unshift(newRecord);
    index = 0;
  } else {
    players[index] = {
      ...players[index],
      ...updates,
    };
  }

  savePlayersToFile([...players]);

  const dbUpdates: any = {};
  if (updates.fullName !== undefined) dbUpdates.full_name = updates.fullName;
  if (updates.phone !== undefined) dbUpdates.phone = updates.phone;
  if (updates.age !== undefined) dbUpdates.age = String(updates.age);
  if (updates.role !== undefined) dbUpdates.role = updates.role;
  if (updates.battingStyle !== undefined) dbUpdates.batting_style = updates.battingStyle;
  if (updates.bowlingStyle !== undefined) dbUpdates.bowling_style = updates.bowlingStyle;
  if (updates.stats !== undefined) dbUpdates.stats = updates.stats;
  if (updates.paymentStatus !== undefined) dbUpdates.payment_status = updates.paymentStatus;
  if (updates.amount !== undefined) dbUpdates.amount = Number(updates.amount);
  if (updates.photoUrl !== undefined) dbUpdates.photo_url = updates.photoUrl;

  if (Object.keys(dbUpdates).length > 0) {
    try {
      await withTimeout(
        supabase
          .from('players')
          .update(dbUpdates)
          .eq('registration_id', registrationId),
        2000
      );
    } catch (err) {}
  }

  return players[index];
}

export function updatePlayer(
  registrationId: string,
  updates: Partial<RegistrationSubmission>
): RegistrationSubmission | null {
  const players = readPlayersFromFile();
  const cleanId = registrationId.trim().toLowerCase();
  let index = players.findIndex((p) => (p.registrationId || '').toLowerCase() === cleanId);
  if (index === -1) {
    if (!updates.fullName && !updates.photoUrl) return null;
    const newRecord: RegistrationSubmission = {
      timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
      registrationId,
      tournamentSlug: updates.tournamentSlug || 'ympl-season-2-organised-by-sr11-kqel',
      tournamentTitle: updates.tournamentTitle || updates.tournamentSlug || 'YMPL Season 2',
      fullName: updates.fullName || 'Cricket Player',
      phone: updates.phone || '9876543210',
      age: String(updates.age || '24'),
      role: updates.role || 'Batting All-Rounder',
      battingStyle: updates.battingStyle || 'Right-hand',
      bowlingStyle: updates.bowlingStyle || 'Right-arm Fast',
      stats: updates.stats || 'Updated by Admin',
      photoUrl: updates.photoUrl || '',
      paymentId: updates.paymentId || 'ADMIN_MANUAL',
      orderId: updates.orderId || 'ADMIN_MANUAL',
      paymentStatus: updates.paymentStatus || 'PAID',
      amount: updates.amount || 0,
    };
    players.unshift(newRecord);
    index = 0;
  } else {
    players[index] = { ...players[index], ...updates };
  }
  savePlayersToFile([...players]);
  fireAndForget(updatePlayerAsync(registrationId, updates));
  return players[index];
}

export async function deletePlayerAsync(registrationId: string): Promise<boolean> {
  const players = readPlayersFromFile();
  const target = players.find((p) => p.registrationId === registrationId);
  if (!target) return false;

  const filtered = players.filter((p) => p.registrationId !== registrationId);
  savePlayersToFile(filtered);

  try {
    await supabase
      .from('players')
      .delete()
      .eq('registration_id', registrationId);
  } catch (err) {
    console.error('Supabase player delete error:', err);
  }

  // Decrement tournament registration count if applicable
  if (target.tournamentSlug) {
    const tournaments = readTournamentsFromFile();
    const tourney = tournaments.find(
      (t) => t.slug.toLowerCase() === target.tournamentSlug.toLowerCase()
    );
    if (tourney && tourney.registeredCount && tourney.registeredCount > 0) {
      tourney.registeredCount = tourney.registeredCount - 1;
      saveTournamentsToFile([...tournaments]);

      try {
        await supabase
          .from('tournaments')
          .update({ registered_count: tourney.registeredCount })
          .ilike('slug', target.tournamentSlug);
      } catch (err) {}
    }
  }

  return true;
}

export function deletePlayer(registrationId: string): boolean {
  const players = readPlayersFromFile();
  const target = players.find((p) => p.registrationId === registrationId);
  if (!target) return false;

  const filtered = players.filter((p) => p.registrationId !== registrationId);
  savePlayersToFile(filtered);

  fireAndForget(
    supabase
      .from('players')
      .delete()
      .eq('registration_id', registrationId)
  );

  if (target.tournamentSlug) {
    const tournaments = readTournamentsFromFile();
    const tourney = tournaments.find(
      (t) => t.slug.toLowerCase() === target.tournamentSlug.toLowerCase()
    );
    if (tourney && tourney.registeredCount && tourney.registeredCount > 0) {
      tourney.registeredCount = tourney.registeredCount - 1;
      saveTournamentsToFile([...tournaments]);

      fireAndForget(
        supabase
          .from('tournaments')
          .update({ registered_count: tourney.registeredCount })
          .ilike('slug', target.tournamentSlug)
      );
    }
  }

  return true;
}

// =============================================================================
// PENDING PAYMENT ORDERS CACHE (Auto-Recovery Image & Metadata Protection)
// =============================================================================

export function savePendingOrder(key: string, data: any): void {
  if (!key) return;
  const cleanKey = String(key).toLowerCase().trim();
  if (!globalThis.__CRICBID_PENDING_ORDERS__) {
    globalThis.__CRICBID_PENDING_ORDERS__ = {};
  }
  const payload = {
    ...data,
    _savedAt: Date.now(),
  };
  globalThis.__CRICBID_PENDING_ORDERS__[cleanKey] = payload;

  try {
    ensureStorageDir();
    let fileData: Record<string, any> = {};
    if (fs.existsSync(PENDING_ORDERS_FILE)) {
      try {
        fileData = JSON.parse(fs.readFileSync(PENDING_ORDERS_FILE, 'utf8') || '{}');
      } catch (e) {
        fileData = {};
      }
    }
    fileData[cleanKey] = payload;
    fs.writeFileSync(PENDING_ORDERS_FILE, JSON.stringify(fileData));
  } catch (err) {}
}

export function getPendingOrder(key: string): any | null {
  if (!key) return null;
  const cleanKey = String(key).toLowerCase().trim();

  if (globalThis.__CRICBID_PENDING_ORDERS__ && globalThis.__CRICBID_PENDING_ORDERS__[cleanKey]) {
    return globalThis.__CRICBID_PENDING_ORDERS__[cleanKey];
  }

  try {
    if (fs.existsSync(PENDING_ORDERS_FILE)) {
      const fileData = JSON.parse(fs.readFileSync(PENDING_ORDERS_FILE, 'utf8') || '{}');
      if (fileData[cleanKey]) {
        if (!globalThis.__CRICBID_PENDING_ORDERS__) {
          globalThis.__CRICBID_PENDING_ORDERS__ = {};
        }
        globalThis.__CRICBID_PENDING_ORDERS__[cleanKey] = fileData[cleanKey];
        return fileData[cleanKey];
      }
    }
  } catch (err) {}

  return null;
}
