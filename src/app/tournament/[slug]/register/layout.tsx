import type { Metadata } from 'next';
import { getTournamentBySlugAsync } from '@/lib/tournamentStore';

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  try {
    const tournament = await getTournamentBySlugAsync(params.slug);
    if (tournament) {
      const feeText = tournament.isPaid ? `Entry ₹${tournament.entryFee}` : 'FREE Entry';
      const title = `🏏 ${tournament.title} — Player Registration`;
      const description = `📍 ${tournament.city} • ${tournament.venue} | 📅 Auction: ${tournament.auctionDate} | 🎟️ ${feeText} — Register now to get your Official Digital Player Pass!`;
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
  } catch {}

  return {
    title: 'CricBid - Player Registration',
    description: 'Official cricket tournament player registration and live auction platform.',
  };
}

export default function TournamentRegisterLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
