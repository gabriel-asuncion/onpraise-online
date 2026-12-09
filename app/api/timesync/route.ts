import { NextResponse } from 'next/server';

// ✅ SURGICAL FIX: Strictly disable Next.js caching
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  return NextResponse.json(
    { serverTime: Date.now() },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}