import { NextResponse } from 'next/server';
import { placeAuctionBid } from '@/lib/auctionStore';
import { verifyAdminSession, verifyAdminPassword, checkRateLimit, recordFailedAttempt } from '@/lib/auth';

export async function POST(
  request: Request,
  { params }: { params: { slug: string } }
) {
  try {
    const slug = params.slug;
    const body = await request.json().catch(() => ({}));
    const { teamId, amount, playerId, secretPin, adminPin, clientSync } = body;

    if (!slug) {
      return NextResponse.json({ success: false, error: 'Tournament slug is required' }, { status: 400 });
    }

    if (!teamId || !amount || typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ success: false, error: 'Valid teamId and numeric amount are required' }, { status: 400 });
    }

    // ZERO-TRUST BID AUTHORIZATION:
    // Every bid MUST be authorized by EITHER:
    // (1) Authenticated Admin Session / Admin Master PIN (Auctioneer Desk), OR
    // (2) Valid 4-digit Team Secret PIN (Team Owner Portal)
    const isAuthedAdmin =
      verifyAdminSession(request) ||
      Boolean(adminPin && verifyAdminPassword(String(adminPin)));

    const forwarded = request.headers.get('x-forwarded-for');
    const clientIp = forwarded ? forwarded.split(',')[0].trim() : '127.0.0.1';

    if (!isAuthedAdmin) {
      const rateCheck = checkRateLimit(`bid_${clientIp}`);
      if (!rateCheck.allowed) {
        return NextResponse.json(
          { success: false, error: 'Too many invalid bid attempts. Please try again later.' },
          { status: 429 }
        );
      }
      if (!secretPin || typeof secretPin !== 'string' || !secretPin.trim()) {
        recordFailedAttempt(`bid_${clientIp}`);
        return NextResponse.json(
          { success: false, error: 'Unauthorized: Team PIN or Admin authorization required to place bids.' },
          { status: 401 }
        );
      }
    }

    const result = await placeAuctionBid({
      slug,
      teamId,
      amount,
      playerId,
      secretPin: isAuthedAdmin ? undefined : String(secretPin).trim(),
      clientSync,
    });

    if (!result.success) {
      const isPinErr = result.error?.toLowerCase().includes('pin');
      if (isPinErr) recordFailedAttempt(`bid_${clientIp}`);
      return NextResponse.json(
        { success: false, error: result.error },
        { status: isPinErr ? 401 : 400 }
      );
    }

    // Strip team secretPins from non-admin bid responses
    const safeState = result.state ? { ...result.state } : undefined;
    if (safeState && !isAuthedAdmin && Array.isArray(safeState.teams)) {
      safeState.teams = safeState.teams.map((t) => {
        const copy: any = { ...t };
        delete copy.secretPin;
        return copy;
      });
    }

    return NextResponse.json({ success: true, state: safeState });
  } catch (err: any) {
    console.error('Error in POST /api/auction/[slug]/bid:', err);
    return NextResponse.json({ success: false, error: err?.message || 'Failed to place bid' }, { status: 500 });
  }
}
