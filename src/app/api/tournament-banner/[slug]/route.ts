import { NextResponse } from 'next/server';
import { supabase, withTimeout } from '@/lib/supabase';
import { getTournamentBySlug } from '@/lib/tournamentStore';

// Short 5-second cache so newly updated banners appear immediately across all devices!
declare global {
  var __CRICBID_BANNER_CACHE__: Map<string, { buffer: Buffer; contentType: string; timestamp: number }> | undefined;
}

function getBannerCache() {
  if (!globalThis.__CRICBID_BANNER_CACHE__) {
    globalThis.__CRICBID_BANNER_CACHE__ = new Map();
  }
  return globalThis.__CRICBID_BANNER_CACHE__;
}

function invalidateBannerCache(slug: string): void {
  const clean = String(slug || '').trim().toLowerCase();
  getBannerCache().delete(clean);
}

const CACHE_TTL_MS = 5_000; // 5 seconds max memory cache

const DEFAULT_BANNER =
  'https://images.unsplash.com/photo-1540747913346-19e32dc3e97e?q=80&w=1200&auto=format&fit=crop';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(
  request: Request,
  { params }: { params: { slug: string } }
) {
  try {
    const rawSlug = params.slug;
    if (!rawSlug) {
      return NextResponse.redirect(DEFAULT_BANNER, 302);
    }

    const cleanSlug = decodeURIComponent(rawSlug)
      .replace(/[\u2010-\u2015\u2212]/g, '-')
      .trim()
      .toLowerCase();

    const bannerCache = getBannerCache();
    const { searchParams } = new URL(request.url);
    const forceFresh = Boolean(searchParams.get('v') || searchParams.get('t'));

    // 1. Check short 5s in-memory cache (skipped if cache-busted)
    if (!forceFresh) {
      const cached = bannerCache.get(cleanSlug);
      if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
        return new Response(new Uint8Array(cached.buffer), {
          status: 200,
          headers: {
            'Content-Type': cached.contentType,
            'Cache-Control': 'no-cache, must-revalidate',
          },
        });
      }
    }

    // 2. Query Firestore for latest banner_url
    let bannerUrl = '';
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('tournaments')
          .select('banner_url')
          .ilike('slug', cleanSlug)
          .maybeSingle(),
        5000
      );
      if (!error && data?.banner_url && !String(data.banner_url).startsWith('/api/tournament-banner/')) {
        bannerUrl = data.banner_url;
      }
    } catch (e) {}

    // 3. Fallback to local store
    if (!bannerUrl) {
      const local = getTournamentBySlug(cleanSlug);
      if (local?.bannerUrl && !local.bannerUrl.startsWith('/api/tournament-banner/')) {
        bannerUrl = local.bannerUrl;
      }
    }

    if (!bannerUrl) {
      return NextResponse.redirect(DEFAULT_BANNER, {
        status: 302,
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' },
      });
    }

    // 4. If HTTP URL, redirect (never cache redirect so future custom uploads appear instantly)
    if (bannerUrl.startsWith('http://') || bannerUrl.startsWith('https://')) {
      return NextResponse.redirect(bannerUrl, {
        status: 302,
        headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' },
      });
    }

    // 5. If base64 data URI, decode and serve as raw binary image
    if (bannerUrl.startsWith('data:image/')) {
      const match = bannerUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        const contentType = match[1] || 'image/jpeg';
        const base64Data = match[2];
        const buffer = Buffer.from(base64Data, 'base64');

        if (bannerCache.size > 20) {
          const oldestKey = bannerCache.keys().next().value;
          if (oldestKey) bannerCache.delete(oldestKey);
        }

        bannerCache.set(cleanSlug, { buffer, contentType, timestamp: Date.now() });

        return new Response(new Uint8Array(buffer), {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': 'no-cache, must-revalidate',
          },
        });
      }
    }

    return NextResponse.redirect(DEFAULT_BANNER, {
      status: 302,
      headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' },
    });
  } catch (err) {
    console.error('Error in GET /api/tournament-banner/[slug]:', err);
    return NextResponse.redirect(DEFAULT_BANNER, {
      status: 302,
      headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' },
    });
  }
}
