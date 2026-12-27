import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECKOUT_UNAVAILABLE_MESSAGE,
  getCheckoutMode,
  isSimulatedCheckoutAllowed,
  runCheckoutAttempt,
  type CheckoutEnv,
} from '../lib/checkoutPolicy';
import { commitPaymentUnlock, isDeckSquadUnlocked } from '../lib/entitlements';
import { createNewCardSchedule } from '../lib/fsrs';
import { getDeckSquadButtonLabel, canStartCheckoutForDeck } from '../lib/entitlements';
import { squadDeckToLocalDeck } from '../lib/squadShare';
import {
  createStarterDecks,
  loadEntitlements,
  loadPendingPaymentUnlocks,
  saveEntitlements,
  upsertPendingPaymentUnlock,
} from '../lib/storage';
import type { PendingPaymentUnlock, UserEntitlements } from '../lib/types';

class MemoryStorage {
  data = new Map<string, string>();
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, String(v));
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
}

const g = globalThis as unknown as { localStorage?: unknown; sessionStorage?: unknown };

const PROD_ENV: CheckoutEnv = {
  isProd: true,
  isDev: false,
  mode: 'production',
  hostname: 'recalldeck-app.pages.dev',
};

const PROD_LOCALHOST_ENV: CheckoutEnv = {
  isProd: true,
  isDev: false,
  mode: 'production',
  hostname: 'localhost',
};

const LOCAL_DEV_ENV: CheckoutEnv = {
  isProd: false,
  isDev: true,
  mode: 'development',
  hostname: 'localhost',
};

beforeEach(() => {
  g.localStorage = new MemoryStorage();
  g.sessionStorage = new MemoryStorage();
});

afterEach(() => {
  delete g.localStorage;
  delete g.sessionStorage;
});

describe('Production checkout fail-closed policy', () => {
  it('always disables checkout in production builds, even on localhost', () => {
    expect(getCheckoutMode(PROD_ENV)).toBe('disabled');
    expect(getCheckoutMode(PROD_LOCALHOST_ENV)).toBe('disabled');
    expect(isSimulatedCheckoutAllowed(PROD_ENV)).toBe(false);
    expect(isSimulatedCheckoutAllowed(PROD_LOCALHOST_ENV)).toBe(false);
    expect(
      getCheckoutMode({
        isProd: false,
        isDev: true,
        mode: 'development',
        hostname: 'recalldeck-app.pages.dev',
      }),
    ).toBe('disabled');
  });

  it('allows clearly labeled simulated checkout only in local development on loopback hosts', () => {
    expect(getCheckoutMode(LOCAL_DEV_ENV)).toBe('dev_simulated');
    expect(
      getCheckoutMode({ isProd: false, isDev: true, mode: 'development', hostname: '127.0.0.1' }),
    ).toBe('dev_simulated');
    expect(
      getCheckoutMode({ isProd: false, isDev: true, mode: 'development', hostname: '[::1]' }),
    ).toBe('dev_simulated');
  });

  it('outside Pi Browser in production: never grants an unlock or invents a reference', () => {
    const onComplete = vi.fn();
    const outcome = runCheckoutAttempt({
      sku: 'squad_pass',
      piTotal: '17.23',
      expired: false,
      env: PROD_ENV,
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      piSdk: null,
      onComplete,
    });

    expect(outcome.status).toBe('blocked');
    if (outcome.status === 'blocked') {
      expect(outcome.message).toBe(CHECKOUT_UNAVAILABLE_MESSAGE);
    }
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('inside Pi Browser in production when createPayment throws: never falls through or grants an unlock', () => {
    const onComplete = vi.fn();
    const throwingCreatePayment = vi.fn(() => {
      throw new Error('Pi SDK not initialized');
    });

    const outcome = runCheckoutAttempt({
      sku: 'exam_pack',
      piTotal: '35.40',
      expired: false,
      env: PROD_ENV,
      userAgent: 'Mozilla/5.0 PiBrowser/1.0',
      piSdk: { createPayment: throwingCreatePayment },
      onComplete,
    });

    expect(outcome.status).toBe('blocked');
    expect(throwingCreatePayment).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('inside Pi Browser in production with a working createPayment: never calls unverified createPayment or grants an unlock', () => {
    const onComplete = vi.fn();
    const completingCreatePayment = vi.fn(
      (
        _paymentData: unknown,
        callbacks: {
          onReadyForServerApproval?: (id: string) => void;
          onReadyForServerCompletion?: (id: string, txid: string) => void;
        },
      ) => {
        callbacks.onReadyForServerApproval?.('pay-123');
        callbacks.onReadyForServerCompletion?.('pay-123', 'tx-fake-123');
      },
    );

    const outcome = runCheckoutAttempt({
      sku: 'term_pass',
      piTotal: '88.50',
      expired: false,
      env: PROD_ENV,
      userAgent: 'Mozilla/5.0 PiBrowser/1.0',
      piSdk: { createPayment: completingCreatePayment },
      onComplete,
    });

    expect(outcome.status).toBe('blocked');
    expect(completingCreatePayment).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('blocks pending-unlock recovery and direct commitPaymentUnlock in production while preserving existing unlocks', () => {
    const decks = createStarterDecks();
    const existingUnlockedDeck = decks[0];
    const targetDeck = decks[1] ?? decks[0];

    const existingEnt: UserEntitlements = {
      tier: 'exam_pack',
      expiresAt: 1_900_000_000_000,
      unlockedSquadCodes: [existingUnlockedDeck.shareCode],
      certificates: [],
      tips: [],
    };
    saveEntitlements(existingEnt);

    const pendingRec: PendingPaymentUnlock = {
      id: 'unlock-unverified',
      sku: 'squad_pass',
      piTotal: '17.23',
      piTxRef: 'RD-PI-FAKE99',
      recordedAt: 1_700_000_000_000,
      deckId: targetDeck.id,
      deckTitle: targetDeck.title,
      shareCode: 'NEW-SQUAD-CODE',
    };
    upsertPendingPaymentUnlock(pendingRec, []);

    const res = commitPaymentUnlock(existingEnt, pendingRec, loadPendingPaymentUnlocks(), {
      checkoutEnv: PROD_ENV,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error).toBe(CHECKOUT_UNAVAILABLE_MESSAGE);
    }
    expect(res.entitlements.unlockedSquadCodes).not.toContain('NEW-SQUAD-CODE');
    expect(loadEntitlements().unlockedSquadCodes).not.toContain('NEW-SQUAD-CODE');
    expect(loadEntitlements().tier).toBe('exam_pack');
    expect(isDeckSquadUnlocked(existingUnlockedDeck, loadEntitlements())).toBe(true);
  });

  it('allows local dev simulation only in dev mode with a clearly labeled DEV-SIM ref', () => {
    const onComplete = vi.fn();
    const outcome = runCheckoutAttempt({
      sku: 'squad_pass',
      piTotal: '17.23',
      expired: false,
      env: LOCAL_DEV_ENV,
      onComplete,
    });

    expect(outcome.status).toBe('simulated_dev');
    if (outcome.status === 'simulated_dev') {
      expect(outcome.piTxRef).toMatch(/^DEV-SIM-/);
    }
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete.mock.calls[0][0].piTxRef).toMatch(/^DEV-SIM-/);
  });

  it('removes legacy unverified checkout fallthrough and fake Unlocked with Pi copy from PegPayCheckoutModal', () => {
    const modalSrc = readFileSync(
      fileURLToPath(new URL('../components/PegPayCheckoutModal.tsx', import.meta.url)),
      'utf8',
    );
    expect(modalSrc).not.toContain('RD-PI-');
    expect(modalSrc).not.toContain('Unlocked with Pi');
    expect(modalSrc).not.toContain('window.Pi.createPayment(');
    expect(modalSrc).toContain('Purchases are currently unavailable');
    expect(modalSrc).toContain('Local Dev Simulation Only');
  });
  it('marks decks imported from squad share links with importedFromSquad instead of squadUnlocked', () => {
    const imported = squadDeckToLocalDeck(
      {
        title: 'Organic Chemistry Drill',
        subject: 'Chemistry',
        authorHandle: '@classmate',
        shareCode: 'RD-CHEM-9A2B',
        truncated: false,
        cards: [{ front: 'Alkane formula?', back: 'CnH2n+2', kind: 'basic' }],
      },
      () => createNewCardSchedule(1_700_000_000_000),
      1_700_000_000_000,
    );

    const emptyEnt = {
      tier: 'free' as const,
      unlockedSquadCodes: [],
      certificates: [],
      tips: [],
    };

    expect(imported.importedFromSquad).toBe(true);
    expect(imported.squadUnlocked).toBeUndefined();
    expect(isDeckSquadUnlocked(imported, emptyEnt)).toBe(false);
    expect(getDeckSquadButtonLabel(imported, emptyEnt, [])).toBe('Shared Deck');
    expect(canStartCheckoutForDeck('squad_pass', imported, emptyEnt, []).allowed).toBe(true);
  });

  it('preserves existing squad unlocks for legacy deck.squadUnlocked and entitlements.unlockedSquadCodes', () => {
    const legacyDeck = {
      shareCode: 'RD-LEG-1234',
      squadUnlocked: true,
      importedFromSquad: true,
    };
    const entitledDeck = {
      shareCode: 'RD-ENT-5678',
      importedFromSquad: true,
    };
    const normalDeck = {
      shareCode: 'RD-NORM-0001',
    };

    const ent = {
      tier: 'free' as const,
      unlockedSquadCodes: ['RD-ENT-5678'],
      certificates: [],
      tips: [],
    };

    expect(isDeckSquadUnlocked(legacyDeck, ent)).toBe(true);
    expect(getDeckSquadButtonLabel(legacyDeck, ent, [])).toBe('Squad On');

    expect(isDeckSquadUnlocked(entitledDeck, ent)).toBe(true);
    expect(getDeckSquadButtonLabel(entitledDeck, ent, [])).toBe('Squad On');

    expect(isDeckSquadUnlocked(normalDeck, ent)).toBe(false);
    expect(getDeckSquadButtonLabel(normalDeck, ent, [])).toBe('Squad Pass');
  });
});
