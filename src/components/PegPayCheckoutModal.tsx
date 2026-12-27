import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import {
  CHECKOUT_UNAVAILABLE_MESSAGE,
  getCheckoutMode,
  runCheckoutAttempt,
} from '../lib/checkoutPolicy';
import { formatPiAmount, isQuoteExpired, PEGPAY_ITEMS } from '../lib/pegpay';
import type { LiveQuote, PegPaySku } from '../lib/types';

declare global {
  interface Window {
    Pi?: {
      init?: (opts: { version: string; sandbox?: boolean }) => void;
      authenticate?: (
        scopes: string[],
        onIncompletePaymentFound?: (payment: unknown) => void,
      ) => Promise<{ user: { uid: string; username: string } }>;
      createPayment?: (
        paymentData: { amount: number; memo: string; metadata: Record<string, unknown> },
        callbacks: {
          onReadyForServerApproval: (paymentId: string) => void;
          onReadyForServerCompletion: (paymentId: string, txid: string) => void;
          onCancel: (paymentId: string) => void;
          onError: (error: Error, payment?: unknown) => void;
        },
      ) => void;
    };
  }
}

interface PegPayCheckoutModalProps {
  sku: PegPaySku;
  quote: LiveQuote;
  contextLabel?: string;
  onRefreshQuote: () => Promise<void>;
  onComplete: (result: { sku: PegPaySku; piTotal: string; piTxRef: string }) => void;
  onClose: () => void;
}

export function PegPayCheckoutModal({
  sku,
  quote,
  contextLabel,
  onRefreshQuote,
  onComplete,
  onClose,
}: PegPayCheckoutModalProps) {
  const item = PEGPAY_ITEMS[sku];
  const checkoutDisabled = import.meta.env.PROD || getCheckoutMode() === 'disabled';

  const [now, setNow] = useState(() => Date.now());
  const [status, setStatus] = useState<'idle' | 'submitting' | 'refreshing' | 'error' | 'success'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [txRef, setTxRef] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const expired = isQuoteExpired(quote, now);
  const secsLeft = Math.max(0, Math.ceil((quote.expiresAt - now) / 1000));
  const minsPart = Math.floor(secsLeft / 60);
  const secsPart = String(secsLeft % 60).padStart(2, '0');

  const handleRefresh = async () => {
    setStatus('refreshing');
    setErrorMsg(null);
    try {
      await onRefreshQuote();
      setStatus('idle');
    } catch {
      setStatus('error');
      setErrorMsg('Could not refresh live Pi quote. Please try again.');
    }
  };

  const handleConfirm = () => {
    if (import.meta.env.PROD || status === 'submitting') return;
    setErrorMsg(null);

    const outcome = runCheckoutAttempt({
      sku,
      piTotal: quote.piTotal,
      expired,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
      piSdk: typeof window !== 'undefined' ? window.Pi : null,
      onComplete,
    });

    if (outcome.status === 'blocked') {
      setStatus('error');
      setErrorMsg(outcome.message);
      return;
    }

    if (outcome.status === 'expired') {
      setStatus('idle');
      setErrorMsg(outcome.message);
      return;
    }

    setTxRef(outcome.piTxRef);
    setStatus('success');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/55 p-3 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pegpay-modal-title"
    >
      <div className="w-full max-w-[406px] rounded-3xl bg-white p-5 shadow-2xl border border-slate-200">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700">
              <ShieldCheck className="w-3.5 h-3.5" />
              Non-Custodial Pi Checkout
            </span>
            <h2 id="pegpay-modal-title" className="mt-2 text-lg font-bold text-slate-900">
              {item.title}
            </h2>
            {contextLabel && (
              <p className="text-xs font-medium text-indigo-700 mt-0.5">{contextLabel}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close checkout"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="mt-2 text-sm text-slate-600">{item.tagline}</p>

        {/* Pi-only quote breakdown */}
        <div className="mt-4 rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-sm">
          <div className="flex justify-between text-slate-600">
            <span>Item subtotal</span>
            <span className="font-semibold tabular-nums text-slate-900">{formatPiAmount(quote.piSubtotal)}</span>
          </div>
          <div className="flex justify-between text-slate-600">
            <span>Pi network fee</span>
            <span className="font-medium tabular-nums text-slate-700">{formatPiAmount(quote.piNetworkFee)}</span>
          </div>
          <div className="border-t border-slate-200 pt-2 flex justify-between text-base font-bold text-slate-900">
            <span>Total due in Pi</span>
            <span className="tabular-nums text-indigo-700">{formatPiAmount(quote.piTotal)}</span>
          </div>
          <div className="flex items-center justify-between pt-1 text-xs">
            <span className="inline-flex items-center gap-1 text-slate-500">
              <Clock className="w-3.5 h-3.5" />
              {expired ? 'Quote expired' : `Quote locked for ${minsPart}:${secsPart}`}
            </span>
            <span className="text-slate-500 capitalize">
              {quote.rateSource === 'pegpay' ? 'Live PegPay rate' : 'PegPay quote'}
            </span>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {import.meta.env.PROD || checkoutDisabled ? (
          <div
            role="status"
            data-testid="checkout-unavailable-notice"
            className="mt-4 space-y-3"
          >
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <div className="space-y-1">
                <p className="font-bold text-amber-950">Purchases are currently unavailable</p>
                <p className="text-amber-900">{CHECKOUT_UNAVAILABLE_MESSAGE}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[48px] rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-800"
            >
              Close
            </button>
            <p className="text-center text-xs text-slate-500">
              Powered by PegPay · Non-custodial · One-time pass, never auto-renews
            </p>
          </div>
        ) : status === 'success' ? (
          <div className="mt-4 rounded-2xl bg-amber-50 border border-amber-200 p-4 text-center">
            <CheckCircle2 className="w-8 h-8 text-amber-600 mx-auto" />
            <p className="mt-2 font-bold text-amber-950">Local Dev Simulated Unlock</p>
            <p className="mt-0.5 text-xs text-amber-900">
              No real Pi payment was sent. Dev Sim Ref:{' '}
              <span className="font-mono font-semibold">{txRef}</span>
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 w-full min-h-[44px] rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
            >
              Done
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-2.5">
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
              <span className="font-bold">Local Dev Simulation Only:</span> No real Pi payment is processed. Disabled in production builds.
            </div>
            {expired ? (
              <button
                type="button"
                onClick={handleRefresh}
                disabled={status === 'refreshing'}
                className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-3 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${status === 'refreshing' ? 'animate-spin' : ''}`} />
                {status === 'refreshing' ? 'Refreshing Pi quote…' : 'Refresh expired Pi quote'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConfirm}
                disabled={status === 'submitting'}
                className="w-full min-h-[48px] rounded-xl bg-amber-600 px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-amber-700 active:scale-[0.99] transition disabled:opacity-60"
              >
                {`Simulate Local Dev Unlock (${formatPiAmount(quote.piTotal)})`}
              </button>
            )}
            <p className="text-center text-xs text-slate-500">
              Powered by PegPay · Non-custodial · One-time pass, never auto-renews
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
