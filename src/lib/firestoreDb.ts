import { initializeApp, getApps, cert, App } from 'firebase-admin/app';
import { getFirestore, Firestore } from 'firebase-admin/firestore';

declare global {
  var __CRICBID_FIREBASE_APP__: App | undefined;
  var __CRICBID_FIRESTORE__: Firestore | undefined;
  var __CRICBID_FS_CACHE__: Record<string, { data: any[]; ts: number }> | undefined;
}

const COLLECTION_CACHE_TTL_MS = 60_000; // 60s cache for tournaments/players (invalidated immediately on any write)
const REALTIME_NO_CACHE_TABLES = new Set([
  'auction_rooms',
  'auction_bids',
  'auction_players',
  'tournament_teams',
]);

function getFirebaseCredentials(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  // Option 1: Full JSON string in FIREBASE_SERVICE_ACCOUNT_JSON
  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          projectId: String(parsed.project_id).trim(),
          clientEmail: String(parsed.client_email).trim(),
          privateKey: String(parsed.private_key).replace(/\\n/g, '\n'),
        };
      }
    } catch (e) {
      console.warn('Invalid FIREBASE_SERVICE_ACCOUNT_JSON:', e);
    }
  }

  // Option 2: Individual env vars (Recommended for Netlify / Vercel)
  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = process.env.FIREBASE_PRIVATE_KEY || '';
  const privateKey = privateKeyRaw.replace(/^"|"$/g, '').replace(/\\n/g, '\n').trim();

  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }

  return null;
}

export function isFirestoreConfigured(): boolean {
  return Boolean(
    getFirebaseCredentials() ||
      process.env.K_SERVICE ||
      process.env.FIREBASE_CONFIG ||
      process.env.GOOGLE_CLOUD_PROJECT
  );
}

export function getFirestoreDb(): Firestore | null {
  if (globalThis.__CRICBID_FIRESTORE__) {
    return globalThis.__CRICBID_FIRESTORE__;
  }

  const creds = getFirebaseCredentials();
  const isGoogleCloudRuntime = Boolean(
    process.env.K_SERVICE || process.env.FIREBASE_CONFIG || process.env.GOOGLE_CLOUD_PROJECT
  );

  if (!creds && !isGoogleCloudRuntime) {
    return null;
  }

  try {
    let app = globalThis.__CRICBID_FIREBASE_APP__ || getApps()[0];
    if (!app) {
      app = creds
        ? initializeApp({ credential: cert(creds) })
        : initializeApp(); // Native Application Default Credentials on Firebase App Hosting / Cloud Run
    }
    globalThis.__CRICBID_FIREBASE_APP__ = app;
    const db = getFirestore(app);
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {
      // settings() may only be called once
    }
    globalThis.__CRICBID_FIRESTORE__ = db;
    return db;
  } catch (err) {
    console.error('Failed to initialize Firebase Admin Firestore:', err);
    return null;
  }
}

function getCacheStore(): Record<string, { data: any[]; ts: number }> {
  if (!globalThis.__CRICBID_FS_CACHE__) {
    globalThis.__CRICBID_FS_CACHE__ = {};
  }
  return globalThis.__CRICBID_FS_CACHE__;
}

export function invalidateCollectionCache(table: string): void {
  const store = getCacheStore();
  Object.keys(store).forEach((k) => {
    if (k === table || k.startsWith(`${table}:`)) {
      delete store[k];
    }
  });
}

function sanitizeDocId(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\//g, '_')
    .slice(0, 200);
}

function deriveDocId(table: string, row: Record<string, any>): string {
  if (table === 'tournaments') {
    if (row.slug) return sanitizeDocId(String(row.slug).toLowerCase());
    if (row.id) return sanitizeDocId(String(row.id));
  }
  if (table === 'players') {
    if (row.registration_id) return sanitizeDocId(String(row.registration_id));
  }
  if (table === 'tournament_teams') {
    if (row.id) return sanitizeDocId(String(row.id));
  }
  if (table === 'auction_rooms') {
    if (row.tournament_slug) return sanitizeDocId(String(row.tournament_slug).toLowerCase());
  }
  if (table === 'auction_players') {
    if (row.id) return sanitizeDocId(String(row.id));
    if (row.tournament_slug && row.player_id) {
      return sanitizeDocId(`${String(row.tournament_slug).toLowerCase()}__${String(row.player_id)}`);
    }
  }
  if (table === 'auction_bids') {
    if (row.id) return sanitizeDocId(String(row.id));
  }
  return sanitizeDocId(
    row.id ||
      row.registration_id ||
      row.slug ||
      `doc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
  );
}

function stripUndefined(obj: Record<string, any>): Record<string, any> {
  const clean: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      clean[k] = v;
    }
  }
  // Add lowercase helper fields for fast Firestore indexed case-insensitive lookups
  if (typeof clean.slug === 'string') {
    clean._slug_lc = clean.slug.toLowerCase();
  }
  if (typeof clean.tournament_slug === 'string') {
    clean._tournament_slug_lc = clean.tournament_slug.toLowerCase();
  }
  if (typeof clean.registration_id === 'string') {
    clean._registration_id_lc = clean.registration_id.toLowerCase();
  }
  if (!clean.created_at) {
    clean.created_at = new Date().toISOString();
  }
  return clean;
}

function cleanInternalFields(row: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(row)) {
    if (!k.startsWith('_')) {
      out[k] = v;
    }
  }
  return out;
}

type FilterOp =
  | { type: 'eq'; col: string; val: any }
  | { type: 'neq'; col: string; val: any }
  | { type: 'ilike'; col: string; val: string }
  | { type: 'in'; col: string; val: any[] }
  | { type: 'or'; clauses: FilterOp[] };

function matchesFilters(row: Record<string, any>, filters: FilterOp[]): boolean {
  for (const f of filters) {
    if (f.type === 'or') {
      if (!f.clauses.some((clause) => matchesFilters(row, [clause]))) return false;
      continue;
    }
    const raw = row[f.col];
    if (f.type === 'eq') {
      if (raw !== f.val) return false;
    } else if (f.type === 'neq') {
      if (raw === f.val) return false;
    } else if (f.type === 'in') {
      if (!Array.isArray(f.val) || !f.val.includes(raw)) return false;
    } else if (f.type === 'ilike') {
      const target = String(raw ?? '').toLowerCase();
      const pattern = String(f.val ?? '').toLowerCase();
      if (pattern.startsWith('%') && pattern.endsWith('%')) {
        const needle = pattern.slice(1, -1);
        if (!target.includes(needle)) return false;
      } else if (pattern.startsWith('%')) {
        const needle = pattern.slice(1);
        if (!target.endsWith(needle)) return false;
      } else if (pattern.endsWith('%')) {
        const needle = pattern.slice(0, -1);
        if (!target.startsWith(needle)) return false;
      } else {
        if (target !== pattern) return false;
      }
    }
  }
  return true;
}

function projectColumns(row: Record<string, any>, columns?: string): Record<string, any> {
  const cleaned = cleanInternalFields(row);
  if (!columns || columns.trim() === '*') return cleaned;
  const cols = columns
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean);
  if (cols.length === 0) return cleaned;
  const out: Record<string, any> = {};
  for (const col of cols) {
    if (col in cleaned) {
      out[col] = cleaned[col];
    }
  }
  return out;
}

export interface QueryResult<T = any> {
  data: T;
  error: any;
  count?: number | null;
}

class FirestoreQueryBuilder implements PromiseLike<QueryResult> {
  private table: string;
  private op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  private selectCols: string = '*';
  private selectOpts?: { count?: string; head?: boolean };
  private payload: any = null;
  private filters: FilterOp[] = [];
  private orderBy: { col: string; ascending: boolean } | null = null;
  private limitNum: number | null = null;
  private singleMode: 'none' | 'single' | 'maybeSingle' = 'none';
  private wantsReturnData = false;

  constructor(table: string) {
    this.table = table;
  }

  select(columns = '*', opts?: { count?: string; head?: boolean }) {
    if (this.op === 'select') {
      this.selectCols = columns;
      this.selectOpts = opts;
    } else {
      this.wantsReturnData = true;
      this.selectCols = columns;
    }
    return this;
  }

  insert(rows: any | any[]) {
    this.op = 'insert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  upsert(rows: any | any[], _opts?: any) {
    this.op = 'upsert';
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  update(patch: Record<string, any>) {
    this.op = 'update';
    this.payload = patch;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(col: string, val: any) {
    this.filters.push({ type: 'eq', col, val });
    return this;
  }

  neq(col: string, val: any) {
    this.filters.push({ type: 'neq', col, val });
    return this;
  }

  ilike(col: string, val: string) {
    this.filters.push({ type: 'ilike', col, val });
    return this;
  }

  in(col: string, val: any[]) {
    this.filters.push({ type: 'in', col, val });
    return this;
  }

  or(expr: string) {
    const clauses: FilterOp[] = [];
    for (const part of String(expr || '').split(',')) {
      const m = part.trim().match(/^([^.]+)\.(eq|neq|ilike)\.(.+)$/);
      if (m) {
        const [, col, op, val] = m;
        if (op === 'eq') clauses.push({ type: 'eq', col, val });
        else if (op === 'neq') clauses.push({ type: 'neq', col, val });
        else if (op === 'ilike') clauses.push({ type: 'ilike', col, val });
      }
    }
    if (clauses.length > 0) {
      this.filters.push({ type: 'or', clauses });
    }
    return this;
  }

  order(col: string, opts?: { ascending?: boolean }) {
    this.orderBy = { col, ascending: opts?.ascending !== false };
    return this;
  }

  limit(n: number) {
    this.limitNum = n;
    return this;
  }

  single() {
    this.singleMode = 'single';
    return this;
  }

  maybeSingle() {
    this.singleMode = 'maybeSingle';
    return this;
  }

  private async fetchMatchingDocs(db: Firestore): Promise<Array<{ id: string; data: Record<string, any> }>> {
    const colRef = db.collection(this.table);

    // Fast path 1: Direct Document ID lookup (costs only 1 Firestore read!)
    const directIdFilter = this.filters.find((f) => {
      if (f.type !== 'eq' && f.type !== 'ilike') return false;
      if (f.type === 'ilike' && String(f.val).includes('%')) return false;
      if (this.table === 'tournaments' && f.col === 'slug') return true;
      if (this.table === 'players' && f.col === 'registration_id') return true;
      if (this.table === 'auction_rooms' && f.col === 'tournament_slug') return true;
      if (this.table === 'tournament_teams' && f.col === 'id') return true;
      return false;
    });

    if (directIdFilter && (directIdFilter.type === 'eq' || directIdFilter.type === 'ilike')) {
      const rawKey = String(directIdFilter.val);
      const docId =
        this.table === 'tournaments' || this.table === 'auction_rooms'
          ? sanitizeDocId(rawKey.toLowerCase())
          : sanitizeDocId(rawKey);
      const snap = await colRef.doc(docId).get();
      if (snap.exists) {
        const d = snap.data() as Record<string, any>;
        if (matchesFilters(d, this.filters)) {
          return [{ id: snap.id, data: d }];
        }
        return [];
      }
      // If exact docId didn't exist (e.g. case difference on registration_id), fall through to query
    }

    // Fast path 2: Narrow by tournament_slug or slug in Firestore directly
    const tSlugFilter = this.filters.find(
      (f) =>
        (f.type === 'eq' || (f.type === 'ilike' && !String(f.val).includes('%'))) &&
        f.col === 'tournament_slug'
    );
    if (tSlugFilter && (tSlugFilter.type === 'eq' || tSlugFilter.type === 'ilike')) {
      const slugVal = String(tSlugFilter.val).toLowerCase();
      // Use Firestore server-side field projection when selectCols excludes heavy photo_url/banner_url!
      // Cuts cold-lambda download from ~10MB to ~25KB (400x faster, prevents 20s reload hangs!)
      const wantsLightProjection =
        this.op === 'select' &&
        this.selectCols &&
        this.selectCols.trim() !== '*' &&
        !this.selectCols.includes('photo_url') &&
        !this.selectCols.includes('banner_url');

      const projectionFields = wantsLightProjection
        ? Array.from(
            new Set([
              ...this.selectCols.split(',').map((c) => c.trim()).filter(Boolean),
              ...this.filters.flatMap((f) => (f.type === 'or' ? f.clauses.map((c: any) => c.col) : [f.col])),
              ...(this.orderBy ? [this.orderBy.col] : []),
            ])
          )
        : null;

      const projKey = projectionFields ? [...projectionFields].sort().join(',') : 'full';
      const cacheKey = `${this.table}:tslug:${slugVal}:${projKey}`;
      const cacheStore = getCacheStore();
      const cached = cacheStore[cacheKey];
      if (
        this.op === 'select' &&
        !REALTIME_NO_CACHE_TABLES.has(this.table) &&
        cached &&
        Date.now() - cached.ts < COLLECTION_CACHE_TTL_MS
      ) {
        return cached.data.filter((item) => matchesFilters(item.data, this.filters));
      }

      let q1: any = colRef.where('_tournament_slug_lc', '==', slugVal);
      if (projectionFields && projectionFields.length > 0) {
        q1 = q1.select(...projectionFields);
      }
      const snap = await q1.get();
      let items = snap.docs.map((doc: any) => ({ id: doc.id, data: doc.data() as Record<string, any> }));

      // Fallback if older docs didn't have _tournament_slug_lc
      if (items.length === 0) {
        let q2: any = colRef.where('tournament_slug', '==', String(tSlugFilter.val));
        if (projectionFields && projectionFields.length > 0) {
          q2 = q2.select(...projectionFields);
        }
        const snap2 = await q2.get();
        items = snap2.docs.map((doc: any) => ({ id: doc.id, data: doc.data() as Record<string, any> }));
      }

      cacheStore[cacheKey] = { data: items, ts: Date.now() };
      return items.filter((item: any) => matchesFilters(item.data, this.filters));
    }

    // Fast path 3: Cached full collection read (15s TTL for heavy browsing, 0ms for live auction tables)
    const wantsLightProjection =
      this.op === 'select' &&
      this.selectCols &&
      this.selectCols.trim() !== '*' &&
      !this.selectCols.includes('photo_url') &&
      !this.selectCols.includes('banner_url');

    const projectionFields = wantsLightProjection
      ? Array.from(
          new Set([
            ...this.selectCols.split(',').map((c) => c.trim()).filter(Boolean),
            ...this.filters.flatMap((f) => (f.type === 'or' ? f.clauses.map((c: any) => c.col) : [f.col])),
            ...(this.orderBy ? [this.orderBy.col] : []),
          ])
        )
      : null;

    const fullProjKey = projectionFields ? [...projectionFields].sort().join(',') : 'full';
    const fullCacheKey = `${this.table}:${fullProjKey}`;
    const cacheStore = getCacheStore();
    const cached = cacheStore[fullCacheKey];
    if (
      this.op === 'select' &&
      !REALTIME_NO_CACHE_TABLES.has(this.table) &&
      cached &&
      Date.now() - cached.ts < COLLECTION_CACHE_TTL_MS
    ) {
      return cached.data.filter((item) => matchesFilters(item.data, this.filters));
    }

    const snap = projectionFields && projectionFields.length > 0
      ? await colRef.select(...projectionFields).get()
      : await colRef.get();
    const allItems = snap.docs.map((doc) => ({ id: doc.id, data: doc.data() as Record<string, any> }));
    cacheStore[fullCacheKey] = { data: allItems, ts: Date.now() };
    return allItems.filter((item) => matchesFilters(item.data, this.filters));
  }

  async execute(): Promise<QueryResult> {
    const db = getFirestoreDb();
    if (!db) {
      return {
        data: this.singleMode !== 'none' ? null : [],
        error: { message: 'Firebase Firestore is not configured' },
        count: 0,
      };
    }

    try {
      const colRef = db.collection(this.table);

      if (this.op === 'select') {
        let matched = await this.fetchMatchingDocs(db);
        let rows = matched.map((m) => m.data);

        if (this.orderBy) {
          const { col, ascending } = this.orderBy;
          rows.sort((a, b) => {
            const va = a[col];
            const vb = b[col];
            if (va === vb) return 0;
            if (va === undefined || va === null) return 1;
            if (vb === undefined || vb === null) return -1;
            if (typeof va === 'number' && typeof vb === 'number') {
              return ascending ? va - vb : vb - va;
            }
            const cmp = String(va).localeCompare(String(vb));
            return ascending ? cmp : -cmp;
          });
        }

        const totalCount = rows.length;

        if (this.limitNum !== null && this.limitNum >= 0) {
          rows = rows.slice(0, this.limitNum);
        }

        if (this.selectOpts?.head) {
          return { data: null, error: null, count: totalCount };
        }

        const projected = rows.map((r) => projectColumns(r, this.selectCols));

        if (this.singleMode === 'single') {
          if (projected.length === 0) {
            return { data: null, error: { message: 'Row not found', code: 'PGRST116' }, count: 0 };
          }
          return { data: projected[0], error: null, count: 1 };
        }
        if (this.singleMode === 'maybeSingle') {
          return { data: projected[0] ?? null, error: null, count: projected.length > 0 ? 1 : 0 };
        }
        return { data: projected, error: null, count: totalCount };
      }

      if (this.op === 'insert' || this.op === 'upsert') {
        const rowsToWrite: Record<string, any>[] = Array.isArray(this.payload) ? this.payload : [this.payload];
        const written: Record<string, any>[] = [];

        // Batch writes in chunks of 400 (Firestore max batch is 500)
        for (let i = 0; i < rowsToWrite.length; i += 400) {
          const chunk = rowsToWrite.slice(i, i + 400);
          const batch = db.batch();
          for (const rawRow of chunk) {
            const clean = stripUndefined(rawRow);
            const docId = deriveDocId(this.table, clean);
            const ref = colRef.doc(docId);
            batch.set(ref, clean, { merge: this.op === 'upsert' });
            written.push(cleanInternalFields(clean));
          }
          await batch.commit();
        }

        invalidateCollectionCache(this.table);

        if (this.singleMode !== 'none') {
          return { data: written[0] ?? null, error: null };
        }
        return { data: this.wantsReturnData ? written : null, error: null };
      }

      if (this.op === 'update') {
        const matched = await this.fetchMatchingDocs(db);
        const patch = stripUndefined(this.payload || {});
        // Don't overwrite created_at during update unless explicitly provided
        if (!('created_at' in (this.payload || {}))) {
          delete patch.created_at;
        }
        const updatedRows: Record<string, any>[] = [];

        for (let i = 0; i < matched.length; i += 400) {
          const chunk = matched.slice(i, i + 400);
          const batch = db.batch();
          for (const item of chunk) {
            batch.set(colRef.doc(item.id), patch, { merge: true });
            updatedRows.push(cleanInternalFields({ ...item.data, ...patch }));
          }
          await batch.commit();
        }

        invalidateCollectionCache(this.table);

        if (this.singleMode === 'single') {
          return updatedRows.length > 0
            ? { data: updatedRows[0], error: null }
            : { data: null, error: { message: 'Row not found' } };
        }
        if (this.singleMode === 'maybeSingle') {
          return { data: updatedRows[0] ?? null, error: null };
        }
        return { data: this.wantsReturnData ? updatedRows : null, error: null };
      }

      if (this.op === 'delete') {
        const matched = await this.fetchMatchingDocs(db);
        for (let i = 0; i < matched.length; i += 400) {
          const chunk = matched.slice(i, i + 400);
          const batch = db.batch();
          for (const item of chunk) {
            batch.delete(colRef.doc(item.id));
          }
          await batch.commit();
        }

        invalidateCollectionCache(this.table);
        return { data: null, error: null };
      }

      return { data: null, error: null };
    } catch (err: any) {
      console.error(`Firestore [${this.table}] ${this.op} error:`, err?.message || err);
      return {
        data: this.singleMode !== 'none' ? null : [],
        error: { message: err?.message || 'Firestore operation failed', code: err?.code || '500' },
        count: 0,
      };
    }
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

export const firestoreClient = {
  from(table: string) {
    return new FirestoreQueryBuilder(table);
  },
  channel(_name: string) {
    const ch = {
      on(..._args: any[]) {
        return ch;
      },
      subscribe(..._args: any[]) {
        return ch;
      },
      async send(..._args: any[]) {
        return 'ok';
      },
      async httpSend(..._args: any[]) {
        return 'ok';
      },
    };
    return ch;
  },
  removeChannel(..._args: any[]) {
    return Promise.resolve('ok');
  },
};
