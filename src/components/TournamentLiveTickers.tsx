'use client';

import React, { useEffect, useState } from 'react';
import { Shield, Users } from 'lucide-react';
import { RegistrationSubmission } from '@/lib/types';

interface PublicTeam {
  id: string;
  name: string;
  shortName?: string;
  logoUrl?: string;
  color?: string;
}

interface TournamentLiveTickersProps {
  slug: string;
  players: RegistrationSubmission[];
}

function getInitials(name: string): string {
  const clean = String(name || '').replace(/[()[\]{}]/g, ' ').trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'PL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function shortRoleLabel(role?: string): string {
  const r = String(role || '').toLowerCase();
  if (r.includes('wicket')) return 'WK-Bat';
  if (r.includes('batting all')) return 'Bat AR';
  if (r.includes('bowling all')) return 'Bowl AR';
  if (r.includes('fast')) return 'Fast';
  if (r.includes('spin')) return 'Spin';
  if (r.includes('batsman')) return 'Batsman';
  return role || 'Player';
}

/**
 * Repeat short arrays enough times so a seamless -50% infinite marquee never shows empty gaps,
 * while capping long arrays (e.g. 122+ players) to keep mobile scrolling silky-smooth at 60fps.
 */
function buildSeamlessLoop<T>(items: T[], minItems = 8, maxUnique = 40): T[] {
  if (!items || items.length === 0) return [];
  const capped = items.slice(0, maxUnique);
  const repeats = Math.max(1, Math.ceil(minItems / capped.length));
  const half: T[] = [];
  for (let i = 0; i < repeats; i++) {
    half.push(...capped);
  }
  return [...half, ...half];
}

export const TournamentLiveTickers: React.FC<TournamentLiveTickersProps> = ({
  slug,
  players,
}) => {
  const [teams, setTeams] = useState<PublicTeam[]>([]);
  const [brokenTeamLogos, setBrokenTeamLogos] = useState<Record<string, boolean>>({});
  const [brokenPlayerPhotos, setBrokenPlayerPhotos] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!slug) return;
    let active = true;
    const fetchTeams = async () => {
      try {
        const res = await fetch(`/api/auction/${encodeURIComponent(slug)}/teams?t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const json = await res.json();
        if (active && json.success && Array.isArray(json.teams)) {
          setTeams(json.teams);
        }
      } catch {
        // Non-blocking: ticker simply stays hidden if teams API is unavailable
      }
    };
    fetchTeams();
    return () => {
      active = false;
    };
  }, [slug]);

  const validPlayers = (players || []).filter((p) => p && p.fullName);
  const teamLoop = buildSeamlessLoop(teams, 8, 30);
  const playerLoop = buildSeamlessLoop(validPlayers, 8, 40);

  if (teamLoop.length === 0 && playerLoop.length === 0) {
    return null;
  }

  // Dynamic duration proportional to item count so speed feels consistent & relaxed regardless of count
  const teamDurationSec = Math.max(22, Math.round((teamLoop.length / 2) * 3.2));
  const playerDurationSec = Math.max(30, Math.round((playerLoop.length / 2) * 4.4));

  return (
    <div className="space-y-2.5 mb-5">
      {/* ROW 1: REGISTERED FRANCHISES / TEAMS CONTINUOUS NEWS TICKER */}
      {teamLoop.length > 0 && (
        <div className="glass-surface rounded-2xl p-2 flex items-center gap-2.5 overflow-hidden border border-amber-400/20 shadow-[0_8px_28px_-10px_rgba(245,158,11,0.25)]">
          {/* Fixed Broadcast Tag */}
          <div className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-300 text-slate-950 shadow-[0_0_14px_rgba(245,158,11,0.35)]">
            <Shield className="w-3.5 h-3.5 stroke-[2.5]" />
            <span className="text-[10px] font-black uppercase tracking-wider whitespace-nowrap">
              Teams ({teams.length})
            </span>
          </div>

          {/* Continuous Sliding Marquee */}
          <div className="flex-1 overflow-hidden cricbid-marquee-container cricbid-marquee-mask">
            <div
              className="cricbid-marquee-track items-center gap-2.5"
              style={{ animationDuration: `${teamDurationSec}s` }}
            >
              {teamLoop.map((team, idx) => {
                const showImg = Boolean(team.logoUrl && !brokenTeamLogos[team.id]);
                const accent = team.color || '#f59e0b';
                return (
                  <div
                    key={`${team.id}_${idx}`}
                    className="shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-950/75 border border-white/10 hover:border-amber-400/40 transition-colors"
                  >
                    <div
                      className="w-7 h-7 rounded-lg overflow-hidden shrink-0 flex items-center justify-center text-[10px] font-black text-slate-950 border border-white/15"
                      style={{ backgroundColor: showImg ? '#0f172a' : accent }}
                    >
                      {showImg ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={team.logoUrl}
                          alt={team.name}
                          className="w-full h-full object-cover"
                          loading="lazy"
                          onError={() =>
                            setBrokenTeamLogos((prev) => ({ ...prev, [team.id]: true }))
                          }
                        />
                      ) : (
                        <span>{team.shortName || getInitials(team.name)}</span>
                      )}
                    </div>
                    <span className="text-xs font-extrabold uppercase tracking-wide text-white whitespace-nowrap">
                      {team.name}
                    </span>
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: accent }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ROW 2: REGISTERED PLAYERS SLOW SMOOTH SLIDING TICKER */}
      {playerLoop.length > 0 && (
        <div className="glass-surface rounded-2xl p-2 flex items-center gap-2.5 overflow-hidden border border-emerald-400/20 shadow-[0_8px_28px_-10px_rgba(16,185,129,0.22)]">
          {/* Fixed Players Tag */}
          <div className="shrink-0 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300">
            <Users className="w-3.5 h-3.5" />
            <span className="text-[10px] font-black uppercase tracking-wider whitespace-nowrap">
              Players
            </span>
          </div>

          {/* Relaxed Slow Sliding Players Track */}
          <div className="flex-1 overflow-hidden cricbid-marquee-container cricbid-marquee-mask">
            <div
              className="cricbid-marquee-track items-center gap-2.5"
              style={{ animationDuration: `${playerDurationSec}s` }}
            >
              {playerLoop.map((player, idx) => {
                const pid = player.registrationId || `${player.fullName}_${idx}`;
                const photoSrc =
                  player.photoUrl ||
                  (player.registrationId
                    ? `/api/player-photo/${encodeURIComponent(player.registrationId)}`
                    : '');
                const showPhoto = Boolean(photoSrc && !brokenPlayerPhotos[pid]);
                return (
                  <div
                    key={`${pid}_${idx}`}
                    className="shrink-0 flex items-center gap-2 px-2.5 py-1 rounded-xl bg-slate-950/70 border border-white/10"
                  >
                    <div className="w-7 h-7 rounded-full overflow-hidden shrink-0 bg-slate-900 border border-emerald-400/40 flex items-center justify-center text-[10px] font-black text-amber-300">
                      {showPhoto ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={photoSrc}
                          alt={player.fullName}
                          className="w-full h-full object-cover"
                          loading="lazy"
                          onError={() =>
                            setBrokenPlayerPhotos((prev) => ({ ...prev, [pid]: true }))
                          }
                        />
                      ) : (
                        <span>{getInitials(player.fullName)}</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 whitespace-nowrap">
                      <span className="text-xs font-bold text-slate-100">
                        {player.fullName}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/25 text-amber-300 text-[9px] font-black uppercase">
                        {shortRoleLabel(player.role)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
