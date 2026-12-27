/// <reference types="vite/client" />
import type { PegPaySku, PendingPaymentUnlock } from './types';

export const CHECKOUT_UNAVAILABLE_MESSAGE =
  'Pi purchases are currently unavailable while server-side payment verification is being finalized. Existing unlocks remain active.';

export type CheckoutMode = 'disabled' | 'dev_simulated';

export interface CheckoutEnv {
  isProd?: boolean;
  isDev?: boolean;
  mode?: string;
  hostname?: string | null;
}

const LOCAL_DEV_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Determine whether RecallDeck checkout is enabled.
 * Production builds ALWAYS fail closed ('disabled') until the Worker implements
 * server-side Pi payment approval, completion, and verification (payer, amount,
 * and transaction_verified).
 *
 * Simulated checkout is permitted ONLY in local development on a loopback host
 * (or unit tests running without a browser window in non-production mode).
 */
export function getCheckoutMode(env?: CheckoutEnv): CheckoutMode {
  if (import.meta.env.PROD) return 'disabled';
  const isProd = env?.isProd ?? Boolean(import.meta.env.PROD);
  const isDev = env?.isDev ?? Boolean(import.meta.env.DEV);
  const viteMode = env?.mode ?? import.meta.env.MODE ?? 'production';

  if (isProd || !isDev || viteMode === 'production') {
    return 'disabled';
  }

  const host =
    env?.hostname !== undefined
      ? (env.hostname ?? '')
      : typeof window !== 'undefined'
        ? (window.location?.hostname ?? '')
        : '';

  if (LOCAL_DEV_HOSTS.has(host.toLowerCase())) {
    return 'dev_simulated';
  }

  // Allow Vitest node environment (no window, non-production test mode) when hostname isn't explicitly set.
  if (viteMode === 'test' && env?.hostname === undefined && typeof window === 'undefined') {
    return 'dev_simulated';
  }

  return 'disabled';
}

export function isSimulatedCheckoutAllowed(env?: CheckoutEnv): boolean {
  return getCheckoutMode(env) === 'dev_simulated';
}

/**
 * Guard for committing any payment unlock (including pending-unlock recovery).
 * In production, all unverified client-side unlock commits fail closed until
 * server-side Pi verification is implemented.
 */
export function canCommitPaymentUnlock(
  _record: Pick<PendingPaymentUnlock, 'sku' | 'piTxRef'>,
  env?: CheckoutEnv,
): { allowed: true } | { allowed: false; reason: string } {
  if (getCheckoutMode(env) === 'disabled') {
    return { allowed: false, reason: CHECKOUT_UNAVAILABLE_MESSAGE };
  }
  return { allowed: true };
}

export interface CheckoutAttemptInput {
  sku: PegPaySku;
  piTotal: string;
  expired: boolean;
  env?: CheckoutEnv;
  userAgent?: string;
  piSdk?: {
    createPayment?: (...args: never[]) => unknown;
  } | null;
  onComplete: (result: { sku: PegPaySku; piTotal: string; piTxRef: string }) => void;
}

export type CheckoutAttemptOutcome =
  | { status: 'blocked'; message: string }
  | { status: 'expired'; message: string }
  | { status: 'simulated_dev'; piTxRef: string };

/**
 * Single checkout execution gate used by PegPayCheckoutModal.
 * - Production: unconditionally fails closed regardless of Pi Browser UA or window.Pi.createPayment.
 * - Local dev only: performs a clearly labeled local-dev simulation without touching Pi SDK.
 */
export function runCheckoutAttempt(input: CheckoutAttemptInput): CheckoutAttemptOutcome {
  if (import.meta.env.PROD) {
    return {
      status: 'blocked',
      message: CHECKOUT_UNAVAILABLE_MESSAGE,
    };
  }
  if (getCheckoutMode(input.env) !== 'dev_simulated') {
    return {
      status: 'blocked',
      message: CHECKOUT_UNAVAILABLE_MESSAGE,
    };
  }

  if (input.expired) {
    return {
      status: 'expired',
      message: 'Pi quote expired. Refresh the quote before continuing.',
    };
  }

  const ref = `DEV-SIM-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  input.onComplete({
    sku: input.sku,
    piTotal: input.piTotal,
    piTxRef: ref,
  });

  return {
    status: 'simulated_dev',
    piTxRef: ref,
  };
}
