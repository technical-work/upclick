import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { getFirebaseAdmin } from '@/utils/firebaseAdmin';
import {
  PAYMOB_INTENTION_URL,
  PAYMOB_UNIFIED_CHECKOUT_BASE,
  resolvePaymobConfig
} from '@/lib/paymob/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function normalizeEgyptPhone(rawPhone) {
  const cleaned = String(rawPhone || '').replace(/[^\d+]/g, '');
  if (!cleaned) return '+201038979275';
  if (cleaned.startsWith('+')) return cleaned;
  if (cleaned.startsWith('00')) return `+${cleaned.slice(2)}`;
  if (cleaned.startsWith('20') && cleaned.length >= 12) return `+${cleaned}`;
  if (cleaned.startsWith('0') && cleaned.length === 11) return `+2${cleaned}`;
  if (cleaned.length === 10 && cleaned.startsWith('1')) return `+20${cleaned}`;
  return `+20${cleaned.replace(/^0+/, '')}`;
}

function splitName(fullName, emailFallback = '') {
  const cleaned = String(fullName || '').trim().replace(/\s+/g, ' ');
  if (cleaned) {
    const parts = cleaned.split(' ');
    const firstName = parts[0] || 'UpKlick';
    const lastName = parts.slice(1).join(' ') || 'Customer';
    return { firstName: firstName.slice(0, 50), lastName: lastName.slice(0, 50) };
  }
  const emailPrefix = String(emailFallback || '').split('@')[0] || 'UpKlick';
  return { firstName: emailPrefix.slice(0, 50), lastName: 'Customer' };
}

function resolveAuthoritativePackage(globalData, { planId, planName, planDuration, amount, creditsToAdd }) {
  const gd = globalData || {};
  const idLower = String(planId || '').trim().toLowerCase();
  const nameLower = String(planName || '').trim().toLowerCase();
  const isRecharge = planDuration === 'recharge';

  const starterPrice = Number(gd?.planStarterConfig?.price ?? gd?.planStarterPrice ?? 299);
  const starterCredits = Number(gd?.planStarterConfig?.credits ?? gd?.planStarterCredits ?? 2000);
  const starterName = gd?.planStarterConfig?.nameEn || gd?.planStarterName || 'Starter Plan';

  const growthPrice = Number(gd?.planGrowthConfig?.price ?? gd?.planGrowthPrice ?? 499);
  const growthCredits = Number(gd?.planGrowthConfig?.credits ?? gd?.planGrowthCredits ?? 5000);
  const growthName = gd?.planGrowthConfig?.nameEn || gd?.planGrowthName || 'Growth Plan';

  const proPrice = Number(gd?.planProConfig?.price ?? gd?.planProPrice ?? 799);
  const proCredits = Number(gd?.planProConfig?.credits ?? gd?.planProCredits ?? 10000);
  const proName = gd?.planProConfig?.nameEn || gd?.planProName || 'Pro Plan';

  if (!isRecharge) {
    if (idLower === 'starter' || nameLower.includes('starter') || nameLower.includes('مبتدئ') || nameLower.includes('بداية')) {
      return { planName: planName || starterName, amount: starterPrice, creditsToAdd: starterCredits, planDuration: planDuration || 'monthly' };
    }
    if (idLower === 'growth' || nameLower.includes('growth') || nameLower.includes('نمو')) {
      return { planName: planName || growthName, amount: growthPrice, creditsToAdd: growthCredits, planDuration: planDuration || 'monthly' };
    }
    if (idLower === 'pro' || nameLower.includes('pro') || nameLower.includes('محترف') || nameLower.includes('احتراف')) {
      return { planName: planName || proName, amount: proPrice, creditsToAdd: proCredits, planDuration: planDuration || 'monthly' };
    }
    // Check custom plans configured by admin
    const customPlans = Array.isArray(gd?.customPlans) ? gd.customPlans : [];
    const customMatch = customPlans.find(
      (p) => (p.id && String(p.id).toLowerCase() === idLower) || (p.name && String(p.name).toLowerCase() === nameLower)
    );
    if (customMatch) {
      return {
        planName: customMatch.name || planName || 'Custom Plan',
        amount: Number(customMatch.price),
        creditsToAdd: Number(customMatch.credits || 0),
        planDuration: planDuration || 'monthly'
      };
    }
  } else {
    // Recharge packs configured by admin
    const packs = [
      { credits: Number(gd?.recharge1Credits ?? 1000), price: Number(gd?.recharge1Price ?? 26) },
      { credits: Number(gd?.recharge2Credits ?? 3500), price: Number(gd?.recharge2Price ?? 399) },
      { credits: Number(gd?.recharge3Credits ?? 6000), price: Number(gd?.recharge3Price ?? 699) },
      ...(Array.isArray(gd?.customRechargePacks)
        ? gd.customRechargePacks.map((p) => ({ credits: Number(p.credits), price: Number(p.price), name: p.name }))
        : [])
    ];
    const reqCredits = Number(creditsToAdd || 0);
    const packMatch = packs.find((pk) => pk.credits > 0 && pk.credits === reqCredits);
    if (packMatch && packMatch.price > 0) {
      return {
        planName: planName || packMatch.name || `${packMatch.credits} Credits Pack`,
        amount: packMatch.price,
        creditsToAdd: packMatch.credits,
        planDuration: 'recharge'
      };
    }
  }

  return {
    planName: planName || 'UpKlick Subscription',
    amount: Number(amount || 0),
    creditsToAdd: Number(creditsToAdd || 0),
    planDuration: planDuration || 'monthly'
  };
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const {
      planId = '',
      planName = '',
      planDuration = 'monthly',
      amount: rawAmount,
      creditsToAdd: rawCredits,
      paymentType: rawPaymentType,
      paymentMethodType,
      userId = '',
      source = 'billing', // 'billing' | 'checkout'
      customer: rawCustomer,
      billing
    } = body;
    const paymentType = rawPaymentType || paymentMethodType || 'card';
    const customer = rawCustomer || billing || {};

    const { adminDb } = await getFirebaseAdmin();
    const config = await resolvePaymobConfig(adminDb);

    if (!config.secretKey || !config.publicKey) {
      return NextResponse.json(
        {
          error:
            'بوابة الدفع Paymob غير مكتملة الإعداد بعد. يرجى إضافة Paymob Secret Key و Public Key في لوحة التحكم (إعدادات الدفع) أو متغيرات البيئة.'
        },
        { status: 400 }
      );
    }

    // Load global tenant config for authoritative plan pricing & user details
    let globalData = {};
    let userDocData = {};
    const cleanUserId = String(userId || '').trim();

    if (adminDb) {
      const [globalSnap, userSnap] = await Promise.all([
        adminDb.collection('tenants').doc('global').get(),
        cleanUserId ? adminDb.collection('users').doc(cleanUserId).get() : Promise.resolve(null)
      ]);
      if (globalSnap.exists) globalData = globalSnap.data() || {};
      if (userSnap && userSnap.exists) userDocData = userSnap.data() || {};
    }

    const pkg = resolveAuthoritativePackage(globalData, {
      planId,
      planName,
      planDuration,
      amount: rawAmount,
      creditsToAdd: rawCredits
    });

    const amountEgp = Number(pkg.amount || 0);
    if (!Number.isFinite(amountEgp) || amountEgp < 1) {
      return NextResponse.json({ error: 'Invalid payment amount' }, { status: 400 });
    }

    const amountCents = Math.round(amountEgp * 100);

    // Select Paymob Integration IDs based on paymentType
    let paymentMethods = [];
    if (paymentType === 'wallet' || paymentType === 'paymob_wallet') {
      paymentMethods = [config.walletIntegrationId];
    } else if (paymentType === 'unified' || paymentType === 'all') {
      paymentMethods = [config.cardIntegrationId, config.walletIntegrationId];
    } else {
      // 'card' or 'paymob_card'
      paymentMethods = [config.cardIntegrationId];
    }
    paymentMethods = paymentMethods.filter((id) => Number.isFinite(Number(id)) && Number(id) > 0).map(Number);

    if (!paymentMethods.length) {
      return NextResponse.json({ error: 'Paymob integration IDs are not configured.' }, { status: 400 });
    }

    const customerEmail = String(customer?.email || userDocData?.email || '').trim().toLowerCase() || 'customer@upklick.net';
    const customerFullName = String(customer?.fullName || userDocData?.name || '').trim();
    const { firstName, lastName } = splitName(customerFullName, customerEmail);
    const customerPhone = normalizeEgyptPhone(customer?.phone || userDocData?.phoneNumber || '');
    const customerCity = String(customer?.city || 'Cairo').trim() || 'Cairo';
    const customerStreet = String(customer?.address || 'Nasr City').trim() || 'Nasr City';

    const orderRef = `UPK_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const reqOrigin =
      req.headers.get('origin') ||
      (req.headers.get('host')
        ? `${req.headers.get('x-forwarded-proto') || 'https'}://${req.headers.get('host')}`
        : process.env.NEXT_PUBLIC_APP_URL || 'https://www.upklick.net');

    const cleanOrigin = reqOrigin.replace(/\/+$/, '');
    const isLocalOrigin = cleanOrigin.includes('localhost') || cleanOrigin.includes('127.0.0.1');
    const publicBaseUrl = (process.env.NEXT_PUBLIC_APP_URL || 'https://www.upklick.net').replace(/\/+$/, '');
    const notificationUrl = `${isLocalOrigin ? publicBaseUrl : cleanOrigin}/api/paymob/webhook`;
    const redirectionUrl =
      source === 'checkout'
        ? `${cleanOrigin}/checkout?paymob=return&order_ref=${encodeURIComponent(orderRef)}`
        : `${cleanOrigin}/dashboard?paymob=return&order_ref=${encodeURIComponent(orderRef)}`;

    const safeItemName = String(pkg.planName || 'UpKlick Subscription').slice(0, 50);
    const safeDesc = `UpKlick ${pkg.planDuration === 'recharge' ? 'Credits Recharge' : 'Subscription'} - ${safeItemName}`.slice(0, 120);

    const intentionPayload = {
      amount: amountCents,
      currency: 'EGP',
      payment_methods: paymentMethods,
      items: [
        {
          name: safeItemName,
          amount: amountCents,
          description: safeDesc,
          quantity: 1
        }
      ],
      billing_data: {
        apartment: 'NA',
        first_name: firstName,
        last_name: lastName,
        street: customerStreet,
        building: 'NA',
        phone_number: customerPhone,
        city: customerCity,
        country: 'EG',
        email: customerEmail,
        floor: 'NA',
        state: customerCity
      },
      customer: {
        first_name: firstName,
        last_name: lastName,
        email: customerEmail,
        extras: {
          orderRef,
          userId: cleanUserId,
          planName: pkg.planName
        }
      },
      extras: {
        orderRef,
        userId: cleanUserId,
        planName: pkg.planName,
        planDuration: pkg.planDuration,
        creditsToAdd: pkg.creditsToAdd,
        email: customerEmail,
        fullName: `${firstName} ${lastName}`.trim(),
        source
      },
      special_reference: orderRef,
      notification_url: notificationUrl,
      redirection_url: redirectionUrl
    };

    const paymobRes = await fetch(PAYMOB_INTENTION_URL, {
      method: 'POST',
      headers: {
        Authorization: `Token ${config.secretKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(intentionPayload)
    });

    const paymobData = await paymobRes.json().catch(() => ({}));

    if (!paymobRes.ok || !paymobData?.client_secret) {
      console.error('[Paymob Intention Error]', paymobRes.status, paymobData);
      const detail =
        paymobData?.detail ||
        paymobData?.message ||
        (typeof paymobData === 'object' ? JSON.stringify(paymobData).slice(0, 240) : '');
      return NextResponse.json(
        {
          error: `Paymob API Error (${paymobRes.status}): ${detail || 'Could not create payment intention'}`
        },
        { status: 502 }
      );
    }

    const clientSecret = paymobData.client_secret;
    const paymobOrderId = String(paymobData.intention_order_id || '');
    const checkoutUrl = `${PAYMOB_UNIFIED_CHECKOUT_BASE}?publicKey=${encodeURIComponent(
      config.publicKey
    )}&clientSecret=${encodeURIComponent(clientSecret)}`;

    // Persist pending order in Firestore for reliable webhook & redirect fulfillment
    if (adminDb) {
      await adminDb
        .collection('paymob_orders')
        .doc(orderRef)
        .set({
          orderRef,
          intentionId: String(paymobData.id || ''),
          paymobOrderId,
          userId: cleanUserId || null,
          email: customerEmail,
          fullName: `${firstName} ${lastName}`.trim(),
          phone: customerPhone,
          city: customerCity,
          address: customerStreet,
          planId: String(planId || ''),
          planName: pkg.planName,
          planDuration: pkg.planDuration,
          creditsToAdd: pkg.creditsToAdd,
          amount: amountEgp,
          amountCents,
          currency: 'EGP',
          paymentType,
          integrationIds: paymentMethods,
          mode: config.isTestMode ? 'test' : 'live',
          source,
          status: 'pending',
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
    }

    return NextResponse.json({
      ok: true,
      orderRef,
      intentionId: paymobData.id || '',
      paymobOrderId,
      clientSecret,
      checkoutUrl
    });
  } catch (err) {
    console.error('[Paymob Intention Exception]', err);
    return NextResponse.json(
      { error: err.message || 'Failed to initialize Paymob checkout' },
      { status: 500 }
    );
  }
}
