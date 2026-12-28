export const dynamic = 'force-dynamic';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import {
  getAllPlayersAsync,
  updatePlayerAsync,
  deletePlayerAsync,
} from '@/lib/tournamentStore';
import { verifyAdminSession } from '@/lib/auth';

export async function GET(request: Request) {
  try {
    if (!verifyAdminSession(request)) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Admin authentication required' },
        { status: 401 }
      );
    }

    const rawPlayers = await getAllPlayersAsync();
    // Convert heavy inline base64 photos to lightweight CDN-cached URLs so response stays <50KB (under Netlify 6MB limit)
    const players = rawPlayers.map((p) => ({
      ...p,
      photoUrl:
        p.photoUrl && p.photoUrl.startsWith('data:image/')
          ? `/api/player-photo/${encodeURIComponent(p.registrationId)}`
          : p.photoUrl || `/api/player-photo/${encodeURIComponent(p.registrationId)}`,
    }));
    return NextResponse.json({ success: true, count: players.length, players });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to fetch player registrations' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    if (!verifyAdminSession(request)) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Admin authentication required' },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const { registrationId, updates } = body;

    if (!registrationId || !updates) {
      return NextResponse.json(
        { success: false, error: 'registrationId and updates are required' },
        { status: 400 }
      );
    }

    // Only allow updating allowed player fields
    const allowedUpdates = {
      ...(updates.fullName && { fullName: updates.fullName.trim() }),
      ...(updates.phone && { phone: updates.phone.trim() }),
      ...(updates.age && { age: String(updates.age) }),
      ...(updates.role && { role: updates.role }),
      ...(updates.battingStyle && { battingStyle: updates.battingStyle }),
      ...(updates.bowlingStyle && { bowlingStyle: updates.bowlingStyle }),
      ...(updates.stats !== undefined && { stats: updates.stats }),
      ...(updates.paymentStatus && { paymentStatus: updates.paymentStatus }),
      ...(updates.amount !== undefined && { amount: Number(updates.amount) }),
      ...(updates.photoUrl !== undefined && { photoUrl: updates.photoUrl }),
    };

    const updated = await updatePlayerAsync(registrationId, allowedUpdates);
    if (!updated) {
      return NextResponse.json(
        { success: false, error: 'Player entry not found' },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      message: 'Player entry updated successfully',
      player: updated,
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to update player entry' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    if (!verifyAdminSession(request)) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized: Admin authentication required' },
        { status: 401 }
      );
    }

    const { searchParams } = new URL(request.url);
    let registrationId = searchParams.get('registrationId');

    if (!registrationId) {
      const body = await request.json().catch(() => ({}));
      registrationId = body.registrationId;
    }

    if (!registrationId) {
      return NextResponse.json(
        { success: false, error: 'registrationId is required to delete' },
        { status: 400 }
      );
    }

    const deleted = await deletePlayerAsync(registrationId);

    return NextResponse.json({
      success: deleted,
      message: deleted ? 'Player registration deleted successfully' : 'Player not found',
    });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error?.message || 'Failed to delete player entry' },
      { status: 500 }
    );
  }
}
