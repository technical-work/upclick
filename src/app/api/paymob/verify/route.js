import { NextResponse } from 'next/server';
import { getFirebaseAdmin } from '@/utils/firebaseAdmin';
import {
  resolvePaymobConfig,
  verifyPaymobHmac,
  fulfillPaymobPayment
} from '@/lib/paymob/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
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

    const { adminDb } = await getFirebaseAdmin();
    if (!adminDb) {
      return NextResponse.json({ error: 'Database not initialized' }, { status: 500 });
    }

    const config = await resolvePaymobConfig(adminDb);

    // Verify Paymob GET callback HMAC if hmacSecret is configured AND Paymob returned hmac params
    if (config.hmacSecret && receivedHmac) {
      const check = verifyPaymobHmac({
        query: searchParams,
        receivedHmac,
        hmacSecret: config.hmacSecret
      });
      if (!check.valid) {
        return NextResponse.json(
          { success: false, error: 'Invalid Paymob HMAC signature' },
          { status: 403 }
        );
      }
    }

    const isSuccess = String(success).toLowerCase() === 'true';
    const isPending = String(pending).toLowerCase() === 'true';

    if (isPending) {
      return NextResponse.json({
        success: false,
        pending: true,
        orderRef,
        transactionId,
        message: 'Payment is still pending confirmation.'
      });
    }

    if (!isSuccess) {
      return NextResponse.json(
        {
          success: false,
          orderRef,
          transactionId,
          error: dataMessage || 'Payment was declined or cancelled.'
        },
        { status: 400 }
      );
    }

    // If HMAC secret is configured, require a valid HMAC OR an already-paid webhook order
    if (config.hmacSecret && !receivedHmac) {
      if (orderRef) {
        const orderSnap = await adminDb.collection('paymob_orders').doc(orderRef).get();
        if (orderSnap.exists && orderSnap.data()?.status === 'paid') {
          return NextResponse.json({
            success: true,
            alreadyProcessed: true,
            orderRef,
            transactionId: orderSnap.data()?.paymobTransactionId || transactionId,
            planName: orderSnap.data()?.planName || '',
            amount: orderSnap.data()?.amount || amountCents / 100,
            currency: orderSnap.data()?.currency || currency
          });
        }
      }
      return NextResponse.json(
        { success: false, error: 'Missing Paymob HMAC signature for verification.' },
        { status: 403 }
      );
    }

    const result = await fulfillPaymobPayment(adminDb, {
      orderRef,
      transactionId,
      paymobOrderId,
      amountCents,
      currency,
      paymentSubType,
      integrationId
    });

    return NextResponse.json(result);
  } catch (err) {
    console.error('[Paymob Verify Error]', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Verification failed' },
      { status: 500 }
    );
  }
}
