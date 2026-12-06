'use client';

import React, { useState, useEffect } from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { CreditCard, Smartphone, ShieldCheck, Key, Save, RefreshCw, Lock, Copy, Check } from 'lucide-react';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../../lib/firebase';
import { useAuth } from '../../context/AuthContext';

const DEFAULTS = {
  paymob: {
    enabled: false,
    publicKey: '',
    cardIntegrationId: '6069337',
    walletIntegrationId: '6079046',
    cardEnabled: true,
    walletEnabled: true
  },
  instapay: { enabled: false, address: '' },
  vodafoneCash: { enabled: false, number: '' },
  stripe: { enabled: false, publishableKey: '', secretKey: '', paymentLink: '', paymentLinkAnnual: '' },
  paypal: { enabled: false, email: '' }
};

const PaymentSettingsPage = () => {
  const { t, i18n } = useTranslation();
  const { currentUser } = useAuth();
  const isRTL = i18n.language?.startsWith('ar');

  const [paymentMethods, setPaymentMethods] = useState(DEFAULTS);
  const [paymobSecretKey, setPaymobSecretKey] = useState('');
  const [paymobHmacSecret, setPaymobHmacSecret] = useState('');
  const [paymobSecretStatus, setPaymobSecretStatus] = useState({
    hasSecretKey: false,
    secretKeyPreview: '',
    hasHmacSecret: false,
    hmacSecretPreview: '',
    isTestMode: false
  });
  const [copiedUrl, setCopiedUrl] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const loadPaymobSecretStatus = async () => {
    if (!currentUser) return;
    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/admin/payment-secrets', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.paymob) setPaymobSecretStatus(data.paymob);
      }
    } catch (e) {
      console.warn('Could not load Paymob secret status:', e.message);
    }
  };

  // Load existing tenant configuration
  useEffect(() => {
    if (!currentUser?.uid) return;
    loadPaymobSecretStatus();
    getDoc(doc(db, 'tenants', 'global'))
      .then(snap => {
        if (snap.exists()) {
          const data = snap.data();
          const rawMethods = data.paymentMethods || {};

          setPaymentMethods({
            paymob: {
              enabled: false,
              publicKey: '',
              cardIntegrationId: '6069337',
              walletIntegrationId: '6079046',
              cardEnabled: true,
              walletEnabled: true,
              ...(typeof rawMethods.paymob === 'object' ? rawMethods.paymob : {})
            },
            instapay: {
              enabled: false,
              address: '',
              ...(typeof rawMethods.instapay === 'object' ? rawMethods.instapay : {})
            },
            vodafoneCash: {
              enabled: false,
              number: '',
              ...(typeof rawMethods.vodafoneCash === 'object' ? rawMethods.vodafoneCash : {})
            },
            stripe: {
              enabled: false,
              publishableKey: '',
              secretKey: '',
              paymentLink: '',
              paymentLinkAnnual: '',
              ...(typeof rawMethods.stripe === 'object' ? rawMethods.stripe : {})
            },
            paypal: {
              enabled: false,
              email: '',
              ...(typeof rawMethods.paypal === 'object' ? rawMethods.paypal : {})
            }
          });
        }
      })
      .catch(() => setLoadError(t('branding.loadError')));
  }, [currentUser?.uid]);

  const handleToggle = (method) => {
    setPaymentMethods(prev => ({
      ...prev,
      [method]: {
        ...prev[method],
        enabled: !prev[method].enabled
      }
    }));
  };

  const handleFieldChange = (method, field, value) => {
    setPaymentMethods(prev => ({
      ...prev,
      [method]: {
        ...prev[method],
        [field]: value
      }
    }));
  };

  const handleSave = async () => {
    setSaving(true);
    setLoadError(null);
    try {
      // Never write Paymob secretKey or hmacSecret into publicly readable tenants/global
      const safePaymob = {
        enabled: Boolean(paymentMethods.paymob?.enabled),
        publicKey: String(paymentMethods.paymob?.publicKey || '').trim(),
        cardIntegrationId: String(paymentMethods.paymob?.cardIntegrationId || '6069337').trim(),
        walletIntegrationId: String(paymentMethods.paymob?.walletIntegrationId || '6079046').trim(),
        cardEnabled: paymentMethods.paymob?.cardEnabled !== false,
        walletEnabled: paymentMethods.paymob?.walletEnabled !== false
      };

      await setDoc(doc(db, 'tenants', 'global'), {
        paymentMethods: {
          ...paymentMethods,
          paymob: safePaymob
        },
        updatedAt: serverTimestamp(),
      }, { merge: true });

      // Save sensitive Paymob secrets securely via Admin API to private_settings/payment_secrets
      if ((paymobSecretKey.trim() || paymobHmacSecret.trim()) && currentUser) {
        const token = await currentUser.getIdToken();
        const res = await fetch('/api/admin/payment-secrets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            paymob: {
              ...(paymobSecretKey.trim() ? { secretKey: paymobSecretKey.trim() } : {}),
              ...(paymobHmacSecret.trim() ? { hmacSecret: paymobHmacSecret.trim() } : {})
            }
          })
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Failed to save Paymob secret keys');
        }
        setPaymobSecretKey('');
        setPaymobHmacSecret('');
        await loadPaymobSecretStatus();
      }

      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      console.error(err);
      setLoadError(err.message || 'Error saving settings');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setPaymentMethods(DEFAULTS);
    setSaved(false);
  };

  return (
    <div style={{ animation: 'fadeSlide 0.4s ease', maxWidth: '600px', margin: '0 auto' }}>

      {loadError && (
        <div style={{ background: 'rgba(239,68,68,0.1)', color: 'var(--red)', padding: '10px 14px', borderRadius: '8px', fontSize: '13px', marginBottom: '12px', border: '1px solid rgba(239,68,68,0.2)' }}>
          ⚠️ {loadError}
        </div>
      )}

      <div className="card" style={{ marginBottom: '16px', position: 'relative', overflow: 'hidden' }}>
        <div style={{
          position: 'absolute',
          top: '-100px',
          right: '-100px',
          width: '240px',
          height: '240px',
          background: 'radial-gradient(circle, rgba(59, 130, 246, 0.08) 0%, transparent 70%)',
          pointerEvents: 'none',
          zIndex: 0
        }} />

        {/* Header */}
        <div style={sectionHeader}>
          <CreditCard size={16} style={{ color: 'var(--accent)' }} />
          <span>{t('branding.paymentMethods')}</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', position: 'relative', zIndex: 1 }}>

          {/* ── 0. PAYMOB (FLASH / UNIFIED CHECKOUT - EGYPT) ── */}
          <div style={{
            ...methodContainer,
            borderColor: paymentMethods.paymob?.enabled ? 'rgba(16, 185, 129, 0.45)' : 'var(--line2)',
            background: paymentMethods.paymob?.enabled ? 'linear-gradient(135deg, rgba(16, 185, 129, 0.08) 0%, rgba(8, 12, 20, 0.25) 100%)' : 'var(--bg3)'
          }}>
            <div style={methodHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  ...iconWrapper,
                  background: paymentMethods.paymob?.enabled ? 'rgba(16, 185, 129, 0.16)' : 'var(--bg4)',
                  color: paymentMethods.paymob?.enabled ? '#10b981' : 'var(--text2)'
                }}>
                  🇪🇬
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text)', textAlign: 'start' }}>
                    {isRTL ? 'Paymob مصر (بطاقات + محافظ إلكترونية — Flash API)' : 'Paymob Egypt (Cards & Wallets — Flash Intention API)'}
                  </div>
                  <span style={{ display: 'block', fontSize: '10px', color: 'var(--text3)', textAlign: 'start' }}>
                    {isRTL ? 'Visa / Mastercard / ميزة / فودافون كاش وأورانج واتصالات كاش' : 'Unified Checkout — Visa, Mastercard, Meeza & Mobile Wallets'}
                  </span>
                </div>
              </div>

              <label style={toggleSwitch}>
                <input
                  type="checkbox"
                  checked={paymentMethods.paymob?.enabled || false}
                  onChange={() => handleToggle('paymob')}
                  style={toggleInput}
                />
                <span style={{
                  ...toggleSlider,
                  background: paymentMethods.paymob?.enabled ? '#10b981' : 'var(--bg4)',
                }}>
                  <span style={{
                    ...toggleKnob,
                    transform: paymentMethods.paymob?.enabled ? (isRTL ? 'translateX(-16px)' : 'translateX(16px)') : 'translateX(0)',
                    background: paymentMethods.paymob?.enabled ? '#ffffff' : 'var(--text3)'
                  }} />
                </span>
              </label>
            </div>

            {paymentMethods.paymob?.enabled && (
              <div style={{ ...collapsibleContent, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* Connection status pill */}
                <div style={{
                  background: 'rgba(255,255,255,0.02)',
                  border: '1px solid var(--line2)',
                  borderRadius: '10px',
                  padding: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '10px'
                }}>
                  <div>
                    <div style={{ fontSize: '12.5px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{
                        width: '8px',
                        height: '8px',
                        borderRadius: '50%',
                        background: paymobSecretStatus.hasSecretKey && paymentMethods.paymob.publicKey
                          ? (paymobSecretStatus.isTestMode ? '#f59e0b' : '#10b981')
                          : 'var(--text3)'
                      }} />
                      <span style={{ color: paymobSecretStatus.hasSecretKey ? (paymobSecretStatus.isTestMode ? '#f59e0b' : '#10b981') : 'var(--text2)' }}>
                        {paymobSecretStatus.hasSecretKey && paymentMethods.paymob.publicKey
                          ? (paymobSecretStatus.isTestMode
                            ? (isRTL ? 'متصل بـ Paymob (وضع الاختبار Test Mode)' : 'Connected to Paymob (Test Mode)')
                            : (isRTL ? 'متصل بـ Paymob (الوضع الفعلي Live Mode)' : 'Connected to Paymob (Live Mode)'))
                          : (isRTL ? 'أدخل مفاتيح Paymob لإكمال الربط' : 'Enter Paymob keys to activate checkout')}
                      </span>
                    </div>
                    <div style={{ fontSize: '10.5px', color: 'var(--text3)', marginTop: '3px', textAlign: 'start' }}>
                      {isRTL
                        ? 'يتم حفظ Secret Key و HMAC Secret بشكل آمن على الخادم فقط ولا تظهر للزوار.'
                        : 'Secret Key & HMAC Secret are stored securely server-side only (never publicly readable).'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.open('https://accept.paymob.com/portal2/en/settings', '_blank')}
                    style={{
                      background: '#10b981',
                      color: '#fff',
                      border: 'none',
                      borderRadius: '8px',
                      padding: '7px 14px',
                      fontSize: '11.5px',
                      fontWeight: '700',
                      cursor: 'pointer'
                    }}
                  >
                    🔌 {isRTL ? 'لوحة Paymob' : 'Paymob Portal'}
                  </button>
                </div>

                {/* Public Key */}
                <div>
                  <label style={labelStyle}>{isRTL ? 'مفتاح النشر العام (Paymob Public Key)' : 'Paymob Public Key'}</label>
                  <div style={{ position: 'relative' }}>
                    <Key size={12} style={inputIcon} />
                    <input
                      type="text"
                      value={paymentMethods.paymob?.publicKey || ''}
                      onChange={e => handleFieldChange('paymob', 'publicKey', e.target.value)}
                      placeholder="egy_pk_test_... or egy_pk_live_..."
                      style={inputWithIconStyle}
                      dir="ltr"
                    />
                  </div>
                </div>

                {/* Secret Key (server-side) */}
                <div>
                  <label style={labelStyle}>
                    {isRTL ? 'المفتاح السري (Paymob Secret Key)' : 'Paymob Secret Key'}{' '}
                    {paymobSecretStatus.hasSecretKey && (
                      <span style={{ color: '#10b981', fontWeight: '600', textTransform: 'none' }}>
                        ({isRTL ? 'محفوظ:' : 'Saved:'} {paymobSecretStatus.secretKeyPreview})
                      </span>
                    )}
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Lock size={12} style={inputIcon} />
                    <input
                      type="password"
                      value={paymobSecretKey}
                      onChange={e => setPaymobSecretKey(e.target.value)}
                      placeholder={paymobSecretStatus.hasSecretKey ? (isRTL ? 'اتركه فارغاً للإبقاء على المفتاح المحفوظ' : 'Leave blank to keep saved Secret Key') : 'egy_sk_test_... or egy_sk_live_...'}
                      style={inputWithIconStyle}
                      dir="ltr"
                    />
                  </div>
                </div>

                {/* HMAC Secret (server-side) */}
                <div>
                  <label style={labelStyle}>
                    {isRTL ? 'مفتاح التحقق (Paymob HMAC Secret)' : 'Paymob HMAC Secret'}{' '}
                    {paymobSecretStatus.hasHmacSecret && (
                      <span style={{ color: '#10b981', fontWeight: '600', textTransform: 'none' }}>
                        ({isRTL ? 'محفوظ:' : 'Saved:'} {paymobSecretStatus.hmacSecretPreview})
                      </span>
                    )}
                  </label>
                  <div style={{ position: 'relative' }}>
                    <ShieldCheck size={12} style={inputIcon} />
                    <input
                      type="password"
                      value={paymobHmacSecret}
                      onChange={e => setPaymobHmacSecret(e.target.value)}
                      placeholder={paymobSecretStatus.hasHmacSecret ? (isRTL ? 'اتركه فارغاً للإبقاء على HMAC المحفوظ' : 'Leave blank to keep saved HMAC') : 'HMAC Secret from Paymob Settings'}
                      style={inputWithIconStyle}
                      dir="ltr"
                    />
                  </div>
                </div>

                {/* Integration IDs */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div>
                    <label style={labelStyle}>{isRTL ? 'Card Integration ID (بطاقات)' : 'Card Integration ID'}</label>
                    <input
                      type="text"
                      value={paymentMethods.paymob?.cardIntegrationId || ''}
                      onChange={e => handleFieldChange('paymob', 'cardIntegrationId', e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="6069337"
                      style={{ ...inputStyle, fontFamily: 'var(--mono)' }}
                      dir="ltr"
                    />
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', fontSize: '11px', color: 'var(--text2)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={paymentMethods.paymob?.cardEnabled !== false}
                        onChange={e => handleFieldChange('paymob', 'cardEnabled', e.target.checked)}
                      />
                      <span>{isRTL ? 'تفعيل الدفع بالبطاقة' : 'Enable Card Checkout'}</span>
                    </label>
                  </div>

                  <div>
                    <label style={labelStyle}>{isRTL ? 'Wallet Integration ID (محافظ)' : 'Wallet Integration ID'}</label>
                    <input
                      type="text"
                      value={paymentMethods.paymob?.walletIntegrationId || ''}
                      onChange={e => handleFieldChange('paymob', 'walletIntegrationId', e.target.value.replace(/[^0-9]/g, ''))}
                      placeholder="6079046"
                      style={{ ...inputStyle, fontFamily: 'var(--mono)' }}
                      dir="ltr"
                    />
                    <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', fontSize: '11px', color: 'var(--text2)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={paymentMethods.paymob?.walletEnabled !== false}
                        onChange={e => handleFieldChange('paymob', 'walletEnabled', e.target.checked)}
                      />
                      <span>{isRTL ? 'تفعيل المحافظ الإلكترونية' : 'Enable Mobile Wallet'}</span>
                    </label>
                  </div>
                </div>

                {/* Callback URLs Reference Box */}
                <div style={{ background: 'rgba(0,0,0,0.2)', border: '1px dashed var(--line2)', borderRadius: '8px', padding: '10px', fontSize: '11px', color: 'var(--text2)' }}>
                  <div style={{ fontWeight: '700', marginBottom: '6px', color: 'var(--text)' }}>
                    {isRTL ? 'روابط الرد التلقائي (Callback URLs للوحة Paymob):' : 'Callback URLs (for Paymob Integration Settings):'}
                  </div>
                  {[
                    { label: 'Processed (Webhook)', url: 'https://www.upklick.net/api/paymob/webhook' },
                    { label: 'Response (Redirect)', url: 'https://www.upklick.net/api/paymob/callback' }
                  ].map((item) => (
                    <div key={item.label} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginTop: '4px' }}>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} dir="ltr">
                        <strong>{item.label}:</strong> {item.url}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(item.url);
                          setCopiedUrl(item.label);
                          setTimeout(() => setCopiedUrl(''), 1800);
                        }}
                        style={{ background: 'var(--bg4)', border: 'none', color: 'var(--text)', borderRadius: '6px', padding: '3px 7px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '10px' }}
                      >
                        {copiedUrl === item.label ? <Check size={11} /> : <Copy size={11} />}
                        <span>{copiedUrl === item.label ? (isRTL ? 'نُسخ' : 'Copied') : (isRTL ? 'نسخ' : 'Copy')}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* ── 1. INSTAPAY SECTION ── */}
          <div style={{
            ...methodContainer,
            borderColor: paymentMethods.instapay.enabled ? 'rgba(139, 92, 246, 0.4)' : 'var(--line2)',
            background: paymentMethods.instapay.enabled ? 'linear-gradient(135deg, rgba(139, 92, 246, 0.06) 0%, rgba(8, 12, 20, 0.2) 100%)' : 'var(--bg3)'
          }}>
            <div style={methodHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  ...iconWrapper,
                  background: paymentMethods.instapay.enabled ? 'rgba(139, 92, 246, 0.15)' : 'var(--bg4)',
                  color: paymentMethods.instapay.enabled ? '#a78bfa' : 'var(--text2)'
                }}>
                  ⚡
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text)', textAlign: 'start' }}>
                    {t('branding.paymentInstapay')}
                  </div>
                  <span style={{ display: 'block', fontSize: '10px', color: 'var(--text3)', textAlign: 'start' }}>
                    {t('branding.paymentInstapayLabel')}
                  </span>
                </div>
              </div>

              {/* Toggle Switch */}
              <label style={toggleSwitch}>
                <input
                  type="checkbox"
                  checked={paymentMethods.instapay.enabled}
                  onChange={() => handleToggle('instapay')}
                  style={toggleInput}
                />
                <span style={{
                  ...toggleSlider,
                  background: paymentMethods.instapay.enabled ? 'var(--purple)' : 'var(--bg4)',
                }}>
                  <span style={{
                    ...toggleKnob,
                    transform: paymentMethods.instapay.enabled ? (isRTL ? 'translateX(-16px)' : 'translateX(16px)') : 'translateX(0)',
                    background: paymentMethods.instapay.enabled ? '#ffffff' : 'var(--text3)'
                  }} />
                </span>
              </label>
            </div>

            {paymentMethods.instapay.enabled && (
              <div style={collapsibleContent}>
                <label style={labelStyle}>{t('branding.paymentInstapayLabel')}</label>
                <input
                  type="text"
                  value={paymentMethods.instapay.address}
                  onChange={e => handleFieldChange('instapay', 'address', e.target.value)}
                  placeholder={t('branding.paymentInstapayPlaceholder')}
                  style={inputStyle}
                  dir="ltr"
                />
              </div>
            )}
          </div>

          {/* ── 2. VODAFONE CASH SECTION ── */}
          <div style={{
            ...methodContainer,
            borderColor: paymentMethods.vodafoneCash.enabled ? 'rgba(239, 68, 68, 0.4)' : 'var(--line2)',
            background: paymentMethods.vodafoneCash.enabled ? 'linear-gradient(135deg, rgba(239, 68, 68, 0.05) 0%, rgba(8, 12, 20, 0.2) 100%)' : 'var(--bg3)'
          }}>
            <div style={methodHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  ...iconWrapper,
                  background: paymentMethods.vodafoneCash.enabled ? 'rgba(239, 68, 68, 0.15)' : 'var(--bg4)',
                  color: paymentMethods.vodafoneCash.enabled ? '#EF4444' : 'var(--text2)'
                }}>
                  <Smartphone size={14} />
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text)', textAlign: 'start' }}>
                    {t('branding.paymentVodafoneCash')}
                  </div>
                  <span style={{ display: 'block', fontSize: '10px', color: 'var(--text3)', textAlign: 'start' }}>
                    {t('branding.paymentVodafoneCashLabel')}
                  </span>
                </div>
              </div>

              <label style={toggleSwitch}>
                <input
                  type="checkbox"
                  checked={paymentMethods.vodafoneCash.enabled}
                  onChange={() => handleToggle('vodafoneCash')}
                  style={toggleInput}
                />
                <span style={{
                  ...toggleSlider,
                  background: paymentMethods.vodafoneCash.enabled ? 'var(--red)' : 'var(--bg4)',
                }}>
                  <span style={{
                    ...toggleKnob,
                    transform: paymentMethods.vodafoneCash.enabled ? (isRTL ? 'translateX(-16px)' : 'translateX(16px)') : 'translateX(0)',
                    background: paymentMethods.vodafoneCash.enabled ? '#ffffff' : 'var(--text3)'
                  }} />
                </span>
              </label>
            </div>

            {paymentMethods.vodafoneCash.enabled && (
              <div style={collapsibleContent}>
                <label style={labelStyle}>{t('branding.paymentVodafoneCashLabel')}</label>
                <input
                  type="tel"
                  value={paymentMethods.vodafoneCash.number}
                  onChange={e => handleFieldChange('vodafoneCash', 'number', e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder={t('branding.paymentVodafoneCashPlaceholder')}
                  style={{ ...inputStyle, fontFamily: 'var(--mono)' }}
                  dir="ltr"
                />
              </div>
            )}
          </div>

          {/* ── 3. STRIPE SECTION ── */}
          <div style={{
            ...methodContainer,
            borderColor: paymentMethods.stripe.enabled ? 'rgba(59, 130, 246, 0.4)' : 'var(--line2)',
            background: paymentMethods.stripe.enabled ? 'linear-gradient(135deg, rgba(59, 130, 246, 0.05) 0%, rgba(8, 12, 20, 0.2) 100%)' : 'var(--bg3)'
          }}>
            <div style={methodHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  ...iconWrapper,
                  background: paymentMethods.stripe.enabled ? 'rgba(59, 130, 246, 0.15)' : 'var(--bg4)',
                  color: paymentMethods.stripe.enabled ? 'var(--accent)' : 'var(--text2)'
                }}>
                  <ShieldCheck size={14} />
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text)', textAlign: 'start' }}>
                    {t('branding.paymentStripe')}
                  </div>
                  <span style={{ display: 'block', fontSize: '10px', color: 'var(--text3)', textAlign: 'start' }}>
                    Credit Card & Global Payments
                  </span>
                </div>
              </div>

              <label style={toggleSwitch}>
                <input
                  type="checkbox"
                  checked={paymentMethods.stripe.enabled}
                  onChange={() => handleToggle('stripe')}
                  style={toggleInput}
                />
                <span style={{
                  ...toggleSlider,
                  background: paymentMethods.stripe.enabled ? 'var(--accent)' : 'var(--bg4)',
                }}>
                  <span style={{
                    ...toggleKnob,
                    transform: paymentMethods.stripe.enabled ? (isRTL ? 'translateX(-16px)' : 'translateX(16px)') : 'translateX(0)',
                    background: paymentMethods.stripe.enabled ? '#ffffff' : 'var(--text3)'
                  }} />
                </span>
              </label>
            </div>

            {paymentMethods.stripe.enabled && (
              <div style={{ ...collapsibleContent, display: 'flex', flexDirection: 'column', gap: '12px' }}>
                
                {/* 🔌 Stripe Connection Card */}
                <div style={{
                  background: 'rgba(255,255,255,0.02)',
                  border: '1px solid var(--line2)',
                  borderRadius: '10px',
                  padding: '14px',
                  marginBottom: '6px'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
                    <div style={{ flex: 1, minWidth: '200px' }}>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        {paymentMethods.stripe.secretKey ? (
                          <>
                            <span style={{
                              display: 'inline-block',
                              width: '8px',
                              height: '8px',
                              borderRadius: '50%',
                              background: paymentMethods.stripe.secretKey.startsWith('sk_live') ? '#00d98b' : '#f59e0b',
                              boxShadow: paymentMethods.stripe.secretKey.startsWith('sk_live') ? '0 0 8px #00d98b' : '0 0 8px #f59e0b'
                            }}></span>
                            <span style={{ color: paymentMethods.stripe.secretKey.startsWith('sk_live') ? '#00d98b' : '#f59e0b' }}>
                              {paymentMethods.stripe.secretKey.startsWith('sk_live')
                                ? (isRTL ? 'متصل بحساب Stripe الفعلي (الإنتاج)' : 'Connected to Live Stripe')
                                : (isRTL ? 'متصل بحساب Stripe التجريبي' : 'Connected to Stripe (Test Mode)')}
                            </span>
                          </>
                        ) : (
                          <>
                            <span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', background: 'var(--text3)' }}></span>
                            <span>{isRTL ? 'Stripe غير متصل' : 'Stripe Not Connected'}</span>
                          </>
                        )}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text3)', marginTop: '4px', lineHeight: '1.4', textAlign: 'start' }}>
                        {paymentMethods.stripe.secretKey
                          ? (paymentMethods.stripe.secretKey.startsWith('sk_live')
                              ? (isRTL ? 'مفاتيح Stripe الفعلية الخاصة بك نشطة ومحفوظة.' : 'Your live Stripe keys are active and saved.')
                              : (isRTL ? 'مفاتيح Stripe التجريبية نشطة ومحفوظة للتجربة.' : 'Your test Stripe keys are active for testing.'))
                          : (isRTL ? 'أدخل مفاتيحك الخاصة بـ Stripe لحسابك الفعلي.' : 'Enter your Stripe API keys to accept payments.')}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        window.open('https://dashboard.stripe.com/apikeys', '_blank');
                      }}
                      style={{
                        background: 'var(--accent)',
                        color: '#fff',
                        border: 'none',
                        borderRadius: '8px',
                        padding: '8px 16px',
                        fontSize: '12px',
                        fontWeight: '700',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        transition: 'opacity 0.2s'
                      }}
                    >
                      🔌 {isRTL ? 'اتصال بـ Stripe' : 'Connect to Stripe'}
                    </button>
                  </div>
                </div>

                <div>
                  <label style={labelStyle}>{isRTL ? 'مفتاح الربط السري (Stripe Secret Key)' : 'Stripe Secret Key'}</label>
                  <div style={{ position: 'relative' }}>
                    <Key size={12} style={inputIcon} />
                    <input
                      type="text"
                      value={paymentMethods.stripe.secretKey || ''}
                      onChange={e => handleFieldChange('stripe', 'secretKey', e.target.value)}
                      placeholder="sk_test_..."
                      style={inputWithIconStyle}
                      dir="ltr"
                    />
                  </div>
                </div>

                <div>
                  <label style={labelStyle}>{isRTL ? 'مفتاح النشر العام (Stripe Publishable Key)' : 'Stripe Publishable Key'}</label>
                  <div style={{ position: 'relative' }}>
                    <Key size={12} style={inputIcon} />
                    <input
                      type="text"
                      value={paymentMethods.stripe.publishableKey || ''}
                      onChange={e => handleFieldChange('stripe', 'publishableKey', e.target.value)}
                      placeholder="pk_test_..."
                      style={inputWithIconStyle}
                      dir="ltr"
                    />
                  </div>
                </div>

                <div>
                  <label style={labelStyle}>{isRTL ? 'رابط الدفع المباشر للباقة الشهرية' : 'Stripe Payment Link (Monthly)'}</label>
                  <div style={{ position: 'relative' }}>
                    <Key size={12} style={inputIcon} />
                    <input
                      type="text"
                      value={paymentMethods.stripe.paymentLink || ''}
                      onChange={e => handleFieldChange('stripe', 'paymentLink', e.target.value)}
                      placeholder={t('branding.paymentStripeLinkPlaceholder')}
                      style={inputWithIconStyle}
                      dir="ltr"
                    />
                  </div>
                </div>
                <div>
                  <label style={labelStyle}>{isRTL ? 'رابط الدفع المباشر للباقة السنوية' : 'Stripe Payment Link (Annual)'}</label>
                  <div style={{ position: 'relative' }}>
                    <Key size={12} style={inputIcon} />
                    <input
                      type="text"
                      value={paymentMethods.stripe.paymentLinkAnnual || ''}
                      onChange={e => handleFieldChange('stripe', 'paymentLinkAnnual', e.target.value)}
                      placeholder={t('branding.paymentStripeLinkAnnualPlaceholder')}
                      style={inputWithIconStyle}
                      dir="ltr"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* ── 4. PAYPAL SECTION ── */}
          <div style={{
            ...methodContainer,
            borderColor: paymentMethods.paypal?.enabled ? 'rgba(59, 130, 246, 0.4)' : 'var(--line2)',
            background: paymentMethods.paypal?.enabled ? 'linear-gradient(135deg, rgba(59, 130, 246, 0.05) 0%, rgba(8, 12, 20, 0.2) 100%)' : 'var(--bg3)'
          }}>
            <div style={methodHeader}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  ...iconWrapper,
                  background: paymentMethods.paypal?.enabled ? 'rgba(59, 130, 246, 0.15)' : 'var(--bg4)',
                  color: paymentMethods.paypal?.enabled ? '#3b82f6' : 'var(--text2)'
                }}>
                  🌐
                </div>
                <div>
                  <div style={{ fontSize: '13px', fontWeight: '700', color: 'var(--text)', textAlign: 'start' }}>
                    {t('branding.paymentPaypal')}
                  </div>
                  <span style={{ display: 'block', fontSize: '10px', color: 'var(--text3)', textAlign: 'start' }}>
                    {t('branding.paymentPaypalLabel')}
                  </span>
                </div>
              </div>

              <label style={toggleSwitch}>
                <input
                  type="checkbox"
                  checked={paymentMethods.paypal?.enabled || false}
                  onChange={() => handleToggle('paypal')}
                  style={toggleInput}
                />
                <span style={{
                  ...toggleSlider,
                  background: paymentMethods.paypal?.enabled ? 'var(--accent)' : 'var(--bg4)',
                }}>
                  <span style={{
                    ...toggleKnob,
                    transform: paymentMethods.paypal?.enabled ? (isRTL ? 'translateX(-16px)' : 'translateX(16px)') : 'translateX(0)',
                    background: paymentMethods.paypal?.enabled ? '#ffffff' : 'var(--text3)'
                  }} />
                </span>
              </label>
            </div>

            {paymentMethods.paypal?.enabled && (
              <div style={collapsibleContent}>
                <label style={labelStyle}>{t('branding.paymentPaypalLabel')}</label>
                <input
                  type="email"
                  value={paymentMethods.paypal?.email || ''}
                  onChange={e => handleFieldChange('paypal', 'email', e.target.value)}
                  placeholder={t('branding.paymentPaypalPlaceholder')}
                  style={inputStyle}
                  dir="ltr"
                />
              </div>
            )}
          </div>

        </div>
      </div>

      {/* Actions */}
      <div style={{ display: 'flex', gap: '10px', paddingBottom: '20px' }}>
        <button
          onClick={handleSave}
          disabled={saving}
          className="btn btn-primary"
          style={{ flex: 1 }}
        >
          <Save size={16} />
          <span>{saving ? t('branding.saving') : saved ? t('branding.saved') : t('branding.saveSettings')}</span>
        </button>
        <button onClick={handleReset} className="btn" style={{ background: 'var(--bg3)', border: '1px solid var(--line)', color: 'var(--text2)' }}>
          <RefreshCw size={16} />
        </button>
      </div>

    </div>
  );
};

// Styling Constants
const sectionHeader = {
  display: 'flex',
  alignItems: 'center',
  gap: '8px',
  fontSize: '13px',
  fontWeight: '800',
  color: 'var(--text)',
  marginBottom: '16px',
  paddingBottom: '10px',
  borderBottom: '1px solid var(--line)',
};

const methodContainer = {
  border: '1px solid var(--line2)',
  borderRadius: '12px',
  padding: '14px',
  transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
};

const methodHeader = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
};

const iconWrapper = {
  width: '28px',
  height: '28px',
  borderRadius: '8px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  fontSize: '13px',
  transition: 'all 0.2s',
  flexShrink: 0,
};

const inputStyle = {
  width: '100%',
  background: 'var(--bg3)',
  border: '1px solid var(--line2)',
  borderRadius: '10px',
  padding: '10px 14px',
  fontSize: '13px',
  color: 'var(--text)',
  outline: 'none',
  fontFamily: 'var(--font)',
  transition: 'border-color 0.2s',
};

const inputWithIconStyle = {
  ...inputStyle,
  paddingLeft: '32px',
};

const inputIcon = {
  position: 'absolute',
  left: '10px',
  top: '50%',
  transform: 'translateY(-50%)',
  color: 'var(--text3)',
  pointerEvents: 'none',
};

const labelStyle = {
  display: 'block',
  fontSize: '11px',
  fontWeight: '700',
  color: 'var(--text2)',
  marginBottom: '5px',
  textTransform: 'uppercase',
  textAlign: 'start'
};

const collapsibleContent = {
  marginTop: '12px',
  paddingTop: '12px',
  borderTop: '1px dashed var(--line)',
  animation: 'fadeSlide 0.2s ease forwards',
};

const toggleSwitch = {
  position: 'relative',
  display: 'inline-block',
  width: '36px',
  height: '20px',
  cursor: 'pointer',
};

const toggleInput = {
  opacity: 0,
  width: 0,
  height: 0,
};

const toggleSlider = {
  position: 'absolute',
  cursor: 'pointer',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  borderRadius: '34px',
  transition: '.3s',
  display: 'flex',
  alignItems: 'center',
  padding: '0 2px',
};

const toggleKnob = {
  height: '16px',
  width: '16px',
  borderRadius: '50%',
  transition: '.3s cubic-bezier(0.4, 0, 0.2, 1)',
  display: 'block',
};

export default PaymentSettingsPage;
