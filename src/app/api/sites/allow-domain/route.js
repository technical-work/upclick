import { NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/utils/firebaseAdmin';
import { isPlatformHostname, normalizeHost } from '@/lib/sites/publicSite';

export const dynamic = 'force-dynamic';

export async function GET(request) {
  try {
    const rawDomain = request.nextUrl?.searchParams?.get('domain') || '';
    const host = normalizeHost(rawDomain);

    if (!host) {
      return new NextResponse('missing domain', { status: 400 });
    }

    if (isPlatformHostname(host)) {
      return new NextResponse('ok', { status: 200 });
    }

    const { adminDb } = await getFirebaseAdmin();
    if (!adminDb) {
      return new NextResponse('admin db unavailable', { status: 500 });
    }

    const docSnap = await adminDb.collection('site_domains').doc(host).get();
    if (docSnap.exists) {
      return new NextResponse('ok', { status: 200 });
    }

    return new NextResponse('forbidden', { status: 403 });
  } catch (error) {
    console.error('[allow-domain] Error checking domain:', error?.message || error);
    return new NextResponse('error', { status: 500 });
  }
}
