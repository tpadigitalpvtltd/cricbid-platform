import type { Metadata } from 'next';
import { redirect, notFound } from 'next/navigation';
import { getAllTournamentsAsync } from '@/lib/tournamentStore';
import { Tournament } from '@/lib/types';

export const dynamic = 'force-dynamic';

function toCleanNameSlug(title: string): string {
  return String(title || '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

async function resolveTournamentByShortName(rawParam: string): Promise<Tournament | null> {
  let clean = '';
  try {
    clean = toCleanNameSlug(decodeURIComponent(rawParam || ''));
  } catch {
    clean = toCleanNameSlug(rawParam || '');
  }
  if (!clean) return null;

  const tournaments = await getAllTournamentsAsync();

  // 1. Exact slug match
  const exactSlug = tournaments.find((t) => toCleanNameSlug(t.slug) === clean);
  if (exactSlug) return exactSlug;

  // 2. Exact clean title match (e.g. /29-legends-unity-cup-2026)
  const exactTitle = tournaments.find((t) => toCleanNameSlug(t.title) === clean);
  if (exactTitle) return exactTitle;

  // 3. Prefix match on slug (e.g. slug is 29-legends-unity-cup-2026-7ax1 and link is /29-legends-unity-cup-2026)
  const prefixMatch = tournaments.find((t) => toCleanNameSlug(t.slug).startsWith(`${clean}-`));
  if (prefixMatch) return prefixMatch;

  return null;
}

export async function generateMetadata({
  params,
}: {
  params: { shortName: string };
}): Promise<Metadata> {
  const tournament = await resolveTournamentByShortName(params.shortName);
  if (!tournament) {
    return {
      title: 'CricBid - Cricket Tournament & Auction Platform',
    };
  }

  const feeText = tournament.isPaid ? `Entry ₹${tournament.entryFee}` : 'FREE Entry';
  const title = `🏏 ${tournament.title} — Player Registration`;
  const description = `📍 ${tournament.city} • ${tournament.venue} | 📅 Auction: ${tournament.auctionDate} | 🎟️ ${feeText} — Register now for Official Digital Player Pass!`;
  const bannerImage =
    tournament.bannerUrl && tournament.bannerUrl.startsWith('http')
      ? tournament.bannerUrl
      : `/api/tournament-banner/${encodeURIComponent(tournament.slug)}`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'website',
      images: [{ url: bannerImage, width: 1200, height: 630, alt: tournament.title }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [bannerImage],
    },
  };
}

export default async function ShortTournamentRedirectPage({
  params,
}: {
  params: { shortName: string };
}) {
  const tournament = await resolveTournamentByShortName(params.shortName);
  if (!tournament) {
    notFound();
  }
  redirect(`/tournament/${tournament.slug}/register`);
}
