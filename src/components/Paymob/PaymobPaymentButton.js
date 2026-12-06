'use client';

import React, { useState } from 'react';

/**
 * Paymob Flash (Intention API + Unified Checkout) Payment Button
 * Supports Card (6069337), Mobile Wallet (6079046), or Unified (both).
 */
export default function PaymobPaymentButton({
  planId = '',
  planName,
  planDuration = 'monthly',
  amount,
  currency = 'EGP',
  creditsToAdd = 0,
  paymentType = 'card', // 'card' | 'wallet' | 'unified'
  userId = '',
  customer = {},
  source = 'billing',
  buttonText = '',
  className = 'btn btn-prime',
  style = {},
  disabled = false
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handlePaymobCheckout = async () => {
    setLoading(true);
    setError('');

    try {
      const response = await fetch('/api/paymob/intention', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          planId,
          planName,
          planDuration,
          amount,
          currency,
          creditsToAdd,
          paymentType,
          userId,
          source,
          customer
        })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data?.checkoutUrl) {
        throw new Error(data?.error || 'Failed to initialize Paymob checkout');
      }

      window.location.href = data.checkoutUrl;
    } catch (err) {
      console.error('[PaymobPaymentButton] Error:', err);
      setError(err.message || 'Payment request failed. Please try again.');
      setLoading(false);
    }
  };

  const icon = paymentType === 'wallet' ? '📱' : '💳';

  return (
    <div style={{ display: 'inline-block', width: '100%' }}>
      <button
        type="button"
        onClick={handlePaymobCheckout}
        disabled={loading || disabled}
        className={className}
        style={{
          width: '100%',
          minHeight: '46px',
          height: 'auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '8px',
          whiteSpace: 'normal',
          textAlign: 'center',
          lineHeight: 1.4,
          cursor: loading || disabled ? 'not-allowed' : 'pointer',
          opacity: loading || disabled ? 0.7 : 1,
          ...style
        }}
      >
        <span>{icon}</span>
        <span>
          {loading
            ? buttonText
              ? `${buttonText}...`
              : 'Redirecting to Paymob...'
            : buttonText || `Pay ${amount} ${currency} via Paymob`}
        </span>
      </button>
      {error && (
        <div
          style={{
            color: 'var(--red, #ef4444)',
            fontSize: '12px',
            marginTop: '8px',
            textAlign: 'center',
            background: 'rgba(239, 68, 68, 0.1)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            padding: '8px 10px',
            borderRadius: '8px'
          }}
        >
          ⚠️ {error}
        </div>
      )}
    </div>
  );
}
