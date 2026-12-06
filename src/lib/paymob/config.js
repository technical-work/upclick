import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';

export const PAYMOB_API_BASE = 'https://accept.paymob.com';
export const PAYMOB_INTENTION_URL = `${PAYMOB_API_BASE}/v1/intention/`;
export const PAYMOB_UNIFIED_CHECKOUT_BASE = `${PAYMOB_API_BASE}/unifiedcheckout/`;

export const DEFAULT_PAYMOB_CARD_INTEGRATION_ID = 6069337;
export const DEFAULT_PAYMOB_WALLET_INTEGRATION_ID = 6079046;

/**
 * Resolves Paymob configuration from secure server-side Firestore (`payment_secrets/global`),
 * public tenant settings (`tenants/global.paymentMethods.paymob`), and environment variables.
 */
export async function resolvePaymobConfig(adminDb) {
  let enabled = false;
  let publicKey = '';
  let secretKey = '';
  let hmacSecret = '';
  let cardIntegrationId = DEFAULT_PAYMOB_CARD_INTEGRATION_ID;
  let walletIntegrationId = DEFAULT_PAYMOB_WALLET_INTEGRATION_ID;

  if (adminDb) {
    try {
      const [globalSnap, secretsSnap] = await Promise.all([
        adminDb.collection('tenants').doc('global').get(),
        adminDb.collection('payment_secrets').doc('global').get()
      ]);

      if (globalSnap.exists) {
        const pm = globalSnap.data()?.paymentMethods?.paymob || {};
        if (typeof pm.enabled === 'boolean') enabled = pm.enabled;
        if (pm.publicKey) publicKey = String(pm.publicKey).trim();
        if (pm.secretKey) secretKey = String(pm.secretKey).trim();
        if (pm.hmacSecret) hmacSecret = String(pm.hmacSecret).trim();
        if (pm.cardIntegrationId) {
          const parsed = Number(pm.cardIntegrationId);
          if (Number.isFinite(parsed) && parsed > 0) cardIntegrationId = parsed;
        }
        if (pm.walletIntegrationId) {
          const parsed = Number(pm.walletIntegrationId);
          if (Number.isFinite(parsed) && parsed > 0) walletIntegrationId = parsed;
        }
      }

      if (secretsSnap.exists) {
        const paymobSecrets = secretsSnap.data()?.paymob || {};
        if (paymobSecrets.secretKey) secretKey = String(paymobSecrets.secretKey).trim();
        if (paymobSecrets.hmacSecret) hmacSecret = String(paymobSecrets.hmacSecret).trim();
        if (!publicKey && paymobSecrets.publicKey) publicKey = String(paymobSecrets.publicKey).trim();
      }
    } catch (err) {
      console.warn('[resolvePaymobConfig] Firestore lookup warning:', err.message);
    }
  }

  // Fallback to environment variables
  if (!secretKey && process.env.PAYMOB_SECRET_KEY) {
    secretKey = String(process.env.PAYMOB_SECRET_KEY).trim();
  }
  if (!publicKey && process.env.PAYMOB_PUBLIC_KEY) {
    publicKey = String(process.env.PAYMOB_PUBLIC_KEY).trim();
  }
  if (!hmacSecret && process.env.PAYMOB_HMAC_SECRET) {
    hmacSecret = String(process.env.PAYMOB_HMAC_SECRET).trim();
  }
  if (process.env.PAYMOB_CARD_INTEGRATION_ID) {
    const parsed = Number(process.env.PAYMOB_CARD_INTEGRATION_ID);
    if (Number.isFinite(parsed) && parsed > 0) cardIntegrationId = parsed;
  }
  if (process.env.PAYMOB_WALLET_INTEGRATION_ID) {
    const parsed = Number(process.env.PAYMOB_WALLET_INTEGRATION_ID);
    if (Number.isFinite(parsed) && parsed > 0) walletIntegrationId = parsed;
  }

  const isTestMode =
    secretKey.includes('_test_') ||
    publicKey.includes('_test_') ||
    (!secretKey.includes('_live_') && !publicKey.includes('_live_'));

  return {
    enabled: enabled || Boolean(secretKey && publicKey),
    publicKey,
    secretKey,
    hmacSecret,
    cardIntegrationId,
    walletIntegrationId,
    isTestMode
  };
}

function toHmacString(val) {
  if (val === undefined || val === null) return '';
  if (typeof val === 'boolean') return val ? 'true' : 'false';
  return String(val);
}

/**
 * Verifies Paymob HMAC-SHA512 signature for both POST webhook payloads (`obj`)
 * and GET redirection query parameters.
 */
export function verifyPaymobHmac({ obj = null, query = null, receivedHmac = '', hmacSecret = '' }) {
  if (!hmacSecret) {
    return { valid: true, skipped: true };
  }
  if (!receivedHmac) {
    return { valid: false, skipped: false, reason: 'Missing hmac parameter' };
  }

  let values = [];
  if (obj) {
    values = [
      obj.amount_cents,
      obj.created_at,
      obj.currency,
      obj.error_occured,
      obj.has_parent_transaction,
      obj.id,
      obj.integration_id,
      obj.is_3d_secure,
      obj.is_auth,
      obj.is_capture,
      obj.is_refunded,
      obj.is_standalone_payment,
      obj.is_voided,
      typeof obj.order === 'object' && obj.order !== null ? obj.order.id : obj.order,
      obj.owner,
      obj.pending,
      obj.source_data?.pan,
      obj.source_data?.sub_type,
      obj.source_data?.type,
      obj.success
    ];
  } else if (query) {
    const get = (k) => (typeof query.get === 'function' ? query.get(k) : query[k]);
    values = [
      get('amount_cents'),
      get('created_at'),
      get('currency'),
      get('error_occured'),
      get('has_parent_transaction'),
      get('id'),
      get('integration_id'),
      get('is_3d_secure'),
      get('is_auth'),
      get('is_capture'),
      get('is_refunded'),
      get('is_standalone_payment'),
      get('is_voided'),
      get('order'),
      get('owner'),
      get('pending'),
      get('source_data.pan'),
      get('source_data.sub_type'),
      get('source_data.type'),
      get('success')
    ];
  } else {
    return { valid: false, skipped: false, reason: 'No payload provided' };
  }

  const concatenated = values.map(toHmacString).join('');
  const expected = crypto
    .createHmac('sha512', hmacSecret)
    .update(concatenated)
    .digest('hex');

  const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf8');
  const receivedBuf = Buffer.from(String(receivedHmac).trim().toLowerCase(), 'utf8');

  if (expectedBuf.length !== receivedBuf.length) {
    return { valid: false, skipped: false, reason: 'HMAC length mismatch' };
  }

  const valid = crypto.timingSafeEqual(expectedBuf, receivedBuf);
  return { valid, skipped: false, reason: valid ? undefined : 'HMAC signature mismatch' };
}

/**
 * Idempotently fulfills a confirmed Paymob payment inside a Firestore transaction.
 * Activates user subscription / adds AI credits (or saves pending_subscriptions for guest checkout)
 * and logs into `payments` and `sales`.
 */
export async function fulfillPaymobPayment(
  adminDb,
  {
    orderRef = '',
    transactionId = '',
    paymobOrderId = '',
    amountCents = 0,
    currency = 'EGP',
    paymentSubType = '',
    integrationId = '',
    extras = {}
  }
) {
  if (!adminDb) {
    throw new Error('Firebase Admin DB not initialized');
  }

  const txIdStr = String(transactionId || '').trim();
  const orderRefStr = String(orderRef || '').trim();

  // Locate stored paymob order if available
  let storedOrder = null;
  let storedOrderDocRef = null;

  if (orderRefStr) {
    const candidateRef = adminDb.collection('paymob_orders').doc(orderRefStr);
    const snap = await candidateRef.get();
    if (snap.exists) {
      storedOrder = snap.data();
      storedOrderDocRef = candidateRef;
    }
  }

  if (!storedOrder && paymobOrderId) {
    const byPaymobId = await adminDb
      .collection('paymob_orders')
      .where('paymobOrderId', '==', String(paymobOrderId))
      .limit(1)
      .get();
    if (!byPaymobId.empty) {
      storedOrder = byPaymobId.docs[0].data();
      storedOrderDocRef = byPaymobId.docs[0].ref;
    }
  }

  const resolvedOrderRef = storedOrder?.orderRef || orderRefStr || `PM_${paymobOrderId || txIdStr}`;
  const lockId = txIdStr ? `paymob_tx_${txIdStr}` : `paymob_order_${resolvedOrderRef}`;
  const lockRef = adminDb.collection('processed_webhooks').doc(lockId);
  const orderLockRef = adminDb.collection('processed_webhooks').doc(`paymob_order_${resolvedOrderRef}`);

  let userId = String(storedOrder?.userId || extras?.userId || '').trim();
  const customerEmail = String(storedOrder?.email || extras?.email || '').trim().toLowerCase();
  const customerName = String(storedOrder?.fullName || extras?.fullName || '').trim();

  // Attempt to match an existing user by email if userId wasn't attached (e.g. public /checkout)
  if (!userId && customerEmail) {
    try {
      const userByEmailSnap = await adminDb
        .collection('users')
        .where('email', '==', customerEmail)
        .limit(1)
        .get();
      if (!userByEmailSnap.empty) {
        userId = userByEmailSnap.docs[0].id;
      }
    } catch (e) {
      console.warn('[fulfillPaymobPayment] User email lookup warning:', e.message);
    }
  }

  const planDuration = String(storedOrder?.planDuration || extras?.planDuration || 'monthly');
  const planName = String(storedOrder?.planName || extras?.planName || 'Pro Plan');
  const amount = storedOrder?.amount
    ? Number(storedOrder.amount)
    : Number(amountCents || 0) / 100;
  const resolvedCurrency = String(storedOrder?.currency || currency || 'EGP').toUpperCase();
  const creditsFromOrder = Number(storedOrder?.creditsToAdd || extras?.creditsToAdd || 0);

  let alreadyProcessed = false;

  await adminDb.runTransaction(async (transaction) => {
    const [lockSnap, orderLockSnap] = await Promise.all([
      transaction.get(lockRef),
      transaction.get(orderLockRef)
    ]);

    if (lockSnap.exists || orderLockSnap.exists) {
      alreadyProcessed = true;
      return;
    }

    const isRecharge = planDuration === 'recharge';
    let daysToAdd = 30;
    if (planDuration === 'annual') daysToAdd = 365;
    else if (planDuration === 'one-time') daysToAdd = 9999;

    let creditToAdd = creditsFromOrder;
    if (!creditToAdd || creditToAdd <= 0) {
      const globalSnap = await transaction.get(adminDb.collection('tenants').doc('global'));
      const gd = globalSnap.exists ? globalSnap.data() : {};
      const lowerPlan = planName.toLowerCase();
      if (lowerPlan.includes('pro') || lowerPlan.includes('محترف')) {
        creditToAdd = Number(gd?.planProConfig?.credits || 10000);
      } else if (lowerPlan.includes('growth') || lowerPlan.includes('نمو')) {
        creditToAdd = Number(gd?.planGrowthConfig?.credits || 5000);
      } else if (lowerPlan.includes('starter') || lowerPlan.includes('مبتدئ')) {
        creditToAdd = Number(gd?.planStarterConfig?.credits || 2000);
      } else {
        creditToAdd = Number(gd?.creditMonthlyPlan || 2000);
      }
    }

    let userData = {};
    if (userId) {
      const userRef = adminDb.collection('users').doc(userId);
      const userSnap = await transaction.get(userRef);
      if (userSnap.exists) {
        userData = userSnap.data() || {};
        let baseDate = Date.now();
        const currentExpires = userData.expiresAt;
        if (currentExpires) {
          const currentMs = currentExpires.toDate
            ? currentExpires.toDate().getTime()
            : currentExpires.seconds
              ? currentExpires.seconds * 1000
              : new Date(currentExpires).getTime();
          if (currentMs > Date.now()) {
            baseDate = currentMs;
          }
        }
        const newExpiresDate = new Date(baseDate);
        if (!isRecharge) {
          newExpiresDate.setDate(newExpiresDate.getDate() + daysToAdd);
        }

        const currentUserCredits =
          userData.aiCredits !== undefined ? Number(userData.aiCredits) : 0;
        const userUpdates = {
          aiCredits: currentUserCredits + creditToAdd
        };
        if (!isRecharge) {
          userUpdates.expiresAt = newExpiresDate;
          userUpdates.isTrial = false;
          userUpdates.plan = planName;
          userUpdates.subscriptionStatus = 'active';
        }
        transaction.set(userRef, userUpdates, { merge: true });
      }
    }

    // If guest paid on public /checkout before registering, hold subscription in pending_subscriptions
    if ((!userId || !userData.email) && customerEmail) {
      const newExpiresDate = new Date();
      newExpiresDate.setDate(newExpiresDate.getDate() + daysToAdd);
      const pendingRef = adminDb.collection('pending_subscriptions').doc(customerEmail);
      transaction.set(
        pendingRef,
        {
          email: customerEmail,
          name: customerName || customerEmail.split('@')[0] || 'Customer',
          paymobTransactionId: txIdStr,
          paymobOrderId: String(paymobOrderId || ''),
          orderRef: resolvedOrderRef,
          plan: planName,
          planDuration,
          amount,
          currency: resolvedCurrency,
          creditsToAdd: creditToAdd,
          expiresAt: newExpiresDate,
          paymentMethod: 'paymob',
          status: 'pending_registration',
          createdAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    }

    // Log payment in `payments` collection
    const paymentRef = adminDb.collection('payments').doc();
    transaction.set(paymentRef, {
      userId: userId || null,
      userName: userData.name || customerName || (customerEmail ? customerEmail.split('@')[0] : 'Customer'),
      userEmail: userData.email || customerEmail || '',
      adminId: userData.adminId || 'global',
      amount,
      currency: resolvedCurrency,
      paymentMethod: 'paymob',
      paymentSubType: paymentSubType || storedOrder?.paymentType || 'card',
      paymobIntegrationId: String(integrationId || ''),
      paymobTransactionId: txIdStr,
      paymobOrderId: String(paymobOrderId || ''),
      orderRef: resolvedOrderRef,
      planDuration,
      plan: planName,
      planName,
      creditsToAdd: creditToAdd,
      receiptUrl: '',
      status: 'approved',
      approvedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp()
    });

    // Log sale in `sales` collection
    const saleRef = adminDb.collection('sales').doc();
    transaction.set(saleRef, {
      userId: userId || null,
      customerName: userData.name || customerName || (customerEmail ? customerEmail.split('@')[0] : 'Customer'),
      customerEmail: userData.email || customerEmail || '',
      amount,
      currency: resolvedCurrency,
      paymentMethod: 'paymob',
      adminId: userData.adminId || 'global',
      createdAt: FieldValue.serverTimestamp()
    });

    // Mark paymob_orders record as paid
    if (storedOrderDocRef) {
      transaction.set(
        storedOrderDocRef,
        {
          status: 'paid',
          paymobTransactionId: txIdStr,
          paymobOrderId: String(paymobOrderId || storedOrder?.paymobOrderId || ''),
          paymentSubType: paymentSubType || storedOrder?.paymentType || '',
          paidAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    }

    // Write idempotency locks
    const lockPayload = {
      provider: 'paymob',
      transactionId: txIdStr,
      orderRef: resolvedOrderRef,
      paymobOrderId: String(paymobOrderId || ''),
      userId: userId || null,
      userEmail: userData.email || customerEmail || '',
      amount,
      currency: resolvedCurrency,
      status: 'success',
      processedAt: FieldValue.serverTimestamp()
    };
    transaction.set(lockRef, lockPayload);
    transaction.set(orderLockRef, lockPayload);
  });

  return {
    success: true,
    alreadyProcessed,
    orderRef: resolvedOrderRef,
    transactionId: txIdStr,
    planName,
    amount,
    currency: resolvedCurrency
  };
}
