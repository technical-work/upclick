import { NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/utils/firebaseAdmin';
import {
  resolvePaymobConfig,
  verifyPaymobHmac,
  fulfillPaymobPayment
} from '@/lib/paymob/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Paymob Transaction Response Callback (Browser GET Redirect)
 * Handles Paymob redirects when configured as the Integration's Response Callback URL,
 * verifies HMAC-SHA512, fulfills payment idempotently, and redirects to /dashboard or /checkout.
 */
export async function GET(req) {
  const url = new URL(req.url);
  const { searchParams } = url;
  const origin = `${url.protocol}//${url.host}`;

  const success = searchParams.get('success');
  const pending = searchParams.get('pending');
  const transactionId = searchParams.get('id') || '';
  const paymobOrderId = searchParams.get('order') || '';
  const orderRef = searchParams.get('merchant_order_id') || searchParams.get('order_ref') || '';
  const amountCents = Number(searchParams.get('amount_cents') || 0);
  const currency = searchParams.get('currency') || 'EGP';
  const integrationId = searchParams.get('integration_id') || '';
  const paymentSubType =
    searchParams.get('source_data.type') || searchParams.get('source_data.sub_type') || '';
  const receivedHmac = searchParams.get('hmac') || '';
  const dataMessage = searchParams.get('data.message') || '';

  let targetPage = '/dashboard';

  try {
    const { adminDb } = await getFirebaseAdmin();
    let storedSource = '';
    if (adminDb && orderRef) {
      const orderSnap = await adminDb.collection('paymob_orders').doc(orderRef).get();
      if (orderSnap.exists) {
        storedSource = orderSnap.data()?.source || '';
      }
    }
    if (storedSource === 'checkout') {
      targetPage = '/checkout';
    }

    const isSuccess = String(success).toLowerCase() === 'true';
    const isPending = String(pending).toLowerCase() === 'true';

    if (adminDb && isSuccess && !isPending) {
      const config = await resolvePaymobConfig(adminDb);
      const hmacCheck = config.hmacSecret
        ? verifyPaymobHmac({
            query: searchParams,
            receivedHmac,
            hmacSecret: config.hmacSecret
          })
        : { valid: true };

      if (!hmacCheck.valid) {
        return NextResponse.redirect(
          `${origin}${targetPage}?paymob=failed&order_ref=${encodeURIComponent(orderRef)}&reason=${encodeURIComponent('Invalid signature')}`
        );
      }

      await fulfillPaymobPayment(adminDb, {
        orderRef,
        transactionId,
        paymobOrderId,
        amountCents,
        currency,
        paymentSubType,
        integrationId
      });

      return NextResponse.redirect(
        `${origin}${targetPage}?paymob=success&order_ref=${encodeURIComponent(orderRef)}&tx_id=${encodeURIComponent(transactionId)}`
      );
    }

    if (isPending) {
      return NextResponse.redirect(
        `${origin}${targetPage}?paymob=pending&order_ref=${encodeURIComponent(orderRef)}&tx_id=${encodeURIComponent(transactionId)}`
      );
    }

    return NextResponse.redirect(
      `${origin}${targetPage}?paymob=failed&order_ref=${encodeURIComponent(orderRef)}&reason=${encodeURIComponent(dataMessage || 'Payment declined or cancelled')}`
    );
  } catch (err) {
    console.error('[Paymob Callback Redirect Error]', err);
    return NextResponse.redirect(
      `${origin}${targetPage}?paymob=failed&order_ref=${encodeURIComponent(orderRef)}&reason=${encodeURIComponent(err.message || 'Verification error')}`
    );
  }
}
