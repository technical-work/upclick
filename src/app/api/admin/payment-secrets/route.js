import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { verifyUserRequest } from '@/lib/auth/verifyUserRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function maskSecret(val) {
  const s = String(val || '').trim();
  if (!s) return '';
  if (s.length <= 12) return `${s.slice(0, 4)}...`;
  return `${s.slice(0, 12)}...${s.slice(-4)}`;
}

async function requireAdmin(req) {
  const auth = await verifyUserRequest(req);
  if (!auth.ok) return auth;
  const role = String(auth.userData?.role || '').toLowerCase();
  if (role !== 'admin' && role !== 'super_admin') {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Admin access required' }, { status: 403 })
    };
  }
  return auth;
}

export async function GET(req) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;

    if (!auth.adminDb) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 500 });
    }

    const snap = await auth.adminDb.collection('payment_secrets').doc('global').get();
    const data = snap.exists ? snap.data() : {};
    const paymob = data?.paymob || {};

    const effectiveSecretKey = paymob.secretKey || process.env.PAYMOB_SECRET_KEY || '';
    const effectiveHmac = paymob.hmacSecret || process.env.PAYMOB_HMAC_SECRET || '';

    const mode = effectiveSecretKey.includes('_live_')
      ? 'live'
      : effectiveSecretKey.includes('_test_')
        ? 'test'
        : effectiveSecretKey
          ? 'configured'
          : 'unconfigured';

    return NextResponse.json({
      paymob: {
        hasSecretKey: Boolean(effectiveSecretKey),
        secretKeyPreview: maskSecret(effectiveSecretKey),
        hasHmacSecret: Boolean(effectiveHmac),
        hmacSecretPreview: maskSecret(effectiveHmac),
        mode,
        isTestMode: mode === 'test',
        fromEnv: !paymob.secretKey && Boolean(process.env.PAYMOB_SECRET_KEY)
      }
    });
  } catch (err) {
    console.error('[admin/payment-secrets GET]', err);
    return NextResponse.json({ error: err.message || 'Server error' }, { status: 500 });
  }
}

export async function POST(req) {
  try {
    const auth = await requireAdmin(req);
    if (!auth.ok) return auth.response;

    if (!auth.adminDb) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 500 });
    }

    const body = await req.json().catch(() => ({}));
    const paymobInput = body?.paymob || {};

    const updates = {};
    if (typeof paymobInput.secretKey === 'string' && paymobInput.secretKey.trim()) {
      updates['paymob.secretKey'] = paymobInput.secretKey.trim();
    }
    if (typeof paymobInput.hmacSecret === 'string' && paymobInput.hmacSecret.trim()) {
      updates['paymob.hmacSecret'] = paymobInput.hmacSecret.trim();
    }
    if (typeof paymobInput.publicKey === 'string' && paymobInput.publicKey.trim()) {
      updates['paymob.publicKey'] = paymobInput.publicKey.trim();
    }

    if (Object.keys(updates).length > 0) {
      updates.updatedAt = FieldValue.serverTimestamp();
      updates.updatedBy = auth.uid;
      await auth.adminDb
        .collection('payment_secrets')
        .doc('global')
        .set(
          {
            paymob: {
              ...(typeof paymobInput.secretKey === 'string' && paymobInput.secretKey.trim()
                ? { secretKey: paymobInput.secretKey.trim() }
                : {}),
              ...(typeof paymobInput.hmacSecret === 'string' && paymobInput.hmacSecret.trim()
                ? { hmacSecret: paymobInput.hmacSecret.trim() }
                : {}),
              ...(typeof paymobInput.publicKey === 'string' && paymobInput.publicKey.trim()
                ? { publicKey: paymobInput.publicKey.trim() }
                : {})
            },
            updatedAt: FieldValue.serverTimestamp(),
            updatedBy: auth.uid
          },
          { merge: true }
        );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[admin/payment-secrets POST]', err);
    return NextResponse.json({ error: err.message || 'Failed to save payment secrets' }, { status: 500 });
  }
}
