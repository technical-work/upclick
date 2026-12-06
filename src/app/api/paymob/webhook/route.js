import { NextResponse } from 'next/server';
import { FieldValue } from 'firebase-admin/firestore';
import { getFirebaseAdmin } from '@/utils/firebaseAdmin';
import {
  resolvePaymobConfig,
  verifyPaymobHmac,
  fulfillPaymobPayment
} from '@/lib/paymob/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req) {
  try {
    const { searchParams } = new URL(req.url);
    const hmacFromQuery = searchParams.get('hmac') || '';
    const payload = await req.json().catch(() => null);

    if (!payload || typeof payload !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
    }

    const { adminDb } = await getFirebaseAdmin();
    if (!adminDb) {
      return NextResponse.json({ error: 'Database not initialized' }, { status: 500 });
    }

    const config = await resolvePaymobConfig(adminDb);
    const txObj = payload.obj || payload;
    const receivedHmac = hmacFromQuery || payload.hmac || '';

    // Verify HMAC-SHA512 if configured
    if (config.hmacSecret) {
      const check = verifyPaymobHmac({
        obj: txObj,
        receivedHmac,
        hmacSecret: config.hmacSecret
      });
      if (!check.valid) {
        console.error('[Paymob Webhook] Invalid HMAC:', check.reason);
        return NextResponse.json({ error: 'Invalid HMAC signature' }, { status: 403 });
      }
    }

    const eventType = String(payload.type || 'TRANSACTION').toUpperCase();
    if (eventType !== 'TRANSACTION') {
      return NextResponse.json({ received: true, ignoredType: eventType });
    }

    const isSuccess = txObj.success === true || String(txObj.success) === 'true';
    const isPending = txObj.pending === true || String(txObj.pending) === 'true';
    const transactionId = String(txObj.id || '');
    const paymobOrderId = String(
      typeof txObj.order === 'object' && txObj.order !== null ? txObj.order.id : txObj.order || ''
    );
    const extras = txObj.payment_key_claims?.extra || payload.intention?.extras || {};
    const orderRef = String(
      txObj.order?.merchant_order_id ||
      extras?.orderRef ||
      payload.intention?.special_reference ||
      ''
    );

    if (isSuccess && !isPending) {
      const result = await fulfillPaymobPayment(adminDb, {
        orderRef,
        transactionId,
        paymobOrderId,
        amountCents: Number(txObj.amount_cents || 0),
        currency: txObj.currency || 'EGP',
        paymentSubType: txObj.source_data?.type || txObj.source_data?.sub_type || '',
        integrationId: txObj.integration_id || '',
        extras
      });

      console.log(`[Paymob Webhook] Transaction ${transactionId} fulfilled:`, result);
      return NextResponse.json({ received: true, ...result });
    }

    // Mark declined/failed order for audit visibility
    if (!isPending && orderRef) {
      try {
        await adminDb.collection('paymob_orders').doc(orderRef).set(
          {
            status: 'failed',
            paymobTransactionId: transactionId,
            paymobOrderId,
            errorOccured: Boolean(txObj.error_occured),
            failureMessage: txObj.data?.message || 'Transaction declined',
            updatedAt: FieldValue.serverTimestamp()
          },
          { merge: true }
        );
      } catch (e) {
        console.warn('[Paymob Webhook] Could not mark failed order:', e.message);
      }
    }

    return NextResponse.json({ received: true, success: false, pending: isPending });
  } catch (err) {
    console.error('[Paymob Webhook Error]', err);
    return NextResponse.json({ error: err.message || 'Webhook processing error' }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ status: 'ok', provider: 'paymob', endpoint: 'webhook' });
}
