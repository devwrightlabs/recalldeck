import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  applyPaymentUnlock,
  canStartCheckoutForDeck,
  commitPaymentUnlock,
  hasPendingSquadUnlock,
  isDeckSquadUnlocked,
} from '../lib/entitlements';
import {
  commitDecks,
  createStarterDecks,
  ENTITLEMENT_SAVE_FAILED_MESSAGE,
  loadEntitlements,
  loadPendingPaymentUnlocks,
  loadSession,
  saveDecks,
  saveEntitlements,
  saveSession,
} from '../lib/storage';
import type { PendingPaymentUnlock, PiUserSession, UserEntitlements } from '../lib/types';

const DECKS_KEY = 'recalldeck_decks_v1';
const ENTITLEMENTS_KEY = 'recalldeck_entitlements_v1';
const PENDING_KEY = 'recalldeck_pending_unlocks_v1';
const SESSION_KEY = 'recalldeck_session_v1';

class MemoryStorage {
  data = new Map<string, string>();
  failSetKeys = new Set<string>();
  failRemoveKeys = new Set<string>();
  failAllSets = false;
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    if (this.failAllSets || this.failSetKeys.has(k)) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.data.set(k, String(v));
  }
  removeItem(k: string) {
    if (this.failRemoveKeys.has(k)) {
      const err = new Error('SecurityError');
      err.name = 'SecurityError';
      throw err;
    }
    this.data.delete(k);
  }
}

let ls: MemoryStorage;
let ss: MemoryStorage;
const g = globalThis as unknown as { localStorage?: unknown; sessionStorage?: unknown };

const emptyEntitlements = (): UserEntitlements => ({
  tier: 'free',
  unlockedSquadCodes: [],
  certificates: [],
  tips: [],
});

beforeEach(() => {
  ls = new MemoryStorage();
  ss = new MemoryStorage();
  g.localStorage = ls;
  g.sessionStorage = ss;
});

afterEach(() => {
  delete g.localStorage;
  delete g.sessionStorage;
});

describe('Squad Pass single source of truth & failed deck saves', () => {
  it('succeeds and stays unlocked even when deck storage is full and saveDecks fails', () => {
    const decks = createStarterDecks();
    expect(saveDecks(decks)).toBe(true);
    const target = decks[0];

    // Simulate deck storage failing with QuotaExceededError.
    ls.failSetKeys.add(DECKS_KEY);
    expect(commitDecks(decks, decks).ok).toBe(false);

    const record: PendingPaymentUnlock = {
      id: 'unlock-1',
      sku: 'squad_pass',
      piTotal: '17.23',
      piTxRef: 'TX-SQUAD-001',
      recordedAt: 1_700_000_000_000,
      deckId: target.id,
      deckTitle: target.title,
      shareCode: target.shareCode,
    };

    const res = commitPaymentUnlock(emptyEntitlements(), record, []);
    expect(res.ok).toBe(true);
    expect(res.pendingUnlocks).toEqual([]);
    // Deck object itself was never mutated, yet single source of truth reports unlocked.
    expect(target.squadUnlocked).toBeUndefined();
    expect(isDeckSquadUnlocked(target, res.entitlements)).toBe(true);
    // Persists across reload.
    expect(isDeckSquadUnlocked(target, loadEntitlements())).toBe(true);
  });
});

describe('Failed entitlement saves & payment recovery without paying again', () => {
  it('keeps a recoverable payment record when saveEntitlements fails and recovers once space is freed', () => {
    const decks = createStarterDecks();
    const target = decks[0];
    const initial = emptyEntitlements();
    saveEntitlements(initial);

    // Entitlements write fails due to quota.
    ls.failSetKeys.add(ENTITLEMENT_SAVE_FAILED_MESSAGE); // irrelevant
    ls.failSetKeys.add(ENTITLEMENTS_KEY);

    const record: PendingPaymentUnlock = {
      id: 'unlock-2',
      sku: 'squad_pass',
      piTotal: '17.23',
      piTxRef: 'TX-SQUAD-RETRY-1',
      recordedAt: 1_700_000_100_000,
      deckId: target.id,
      deckTitle: target.title,
      shareCode: target.shareCode,
    };

    const failed = commitPaymentUnlock(initial, record, []);
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error).toBe(ENTITLEMENT_SAVE_FAILED_MESSAGE);
    expect(isDeckSquadUnlocked(target, failed.entitlements)).toBe(false);
    expect(failed.pendingUnlocks).toHaveLength(1);
    expect(failed.pendingUnlocks[0].piTxRef).toBe('TX-SQUAD-RETRY-1');
    // Saved in storage so reload can recover it.
    expect(loadPendingPaymentUnlocks().map((p) => p.piTxRef)).toEqual(['TX-SQUAD-RETRY-1']);
    expect(hasPendingSquadUnlock(target, loadPendingPaymentUnlocks())?.piTxRef).toBe('TX-SQUAD-RETRY-1');

    // User frees space and retries unlock without paying again.
    ls.failSetKeys.delete(ENTITLEMENT_SAVE_FAILED_MESSAGE);
    ls.failSetKeys.delete(ENTITLEMENTS_KEY);
    const recovered = commitPaymentUnlock(failed.entitlements, record, loadPendingPaymentUnlocks());
    expect(recovered.ok).toBe(true);
    expect(recovered.pendingUnlocks).toEqual([]);
    expect(loadPendingPaymentUnlocks()).toEqual([]);
    expect(isDeckSquadUnlocked(target, recovered.entitlements)).toBe(true);
    expect(isDeckSquadUnlocked(target, loadEntitlements())).toBe(true);
  });

  it('falls back to sessionStorage for pending unlock recovery when all localStorage writes fail', () => {
    const decks = createStarterDecks();
    const target = decks[0];
    ls.failAllSets = true;

    const record: PendingPaymentUnlock = {
      id: 'unlock-3',
      sku: 'squad_pass',
      piTotal: '17.23',
      piTxRef: 'TX-SESSION-FALLBACK',
      recordedAt: 1_700_000_200_000,
      deckId: target.id,
      shareCode: target.shareCode,
    };

    const failed = commitPaymentUnlock(emptyEntitlements(), record, []);
    expect(failed.ok).toBe(false);
    expect(ls.getItem(PENDING_KEY)).toBeNull();
    // sessionStorage still captured the verified payment record for recovery.
    expect(loadPendingPaymentUnlocks().map((p) => p.piTxRef)).toEqual(['TX-SESSION-FALLBACK']);

    // Once localStorage has room again, recovery succeeds.
    ls.failAllSets = false;
    const recovered = commitPaymentUnlock(emptyEntitlements(), record, loadPendingPaymentUnlocks());
    expect(recovered.ok).toBe(true);
    expect(loadPendingPaymentUnlocks()).toEqual([]);
    expect(isDeckSquadUnlocked(target, loadEntitlements())).toBe(true);
  });

  it('retrying an unlock is idempotent and never duplicates certificates, tips, or squad codes', () => {
    const decks = createStarterDecks();
    const target = decks[0];
    const certRecord: PendingPaymentUnlock = {
      id: 'unlock-cert',
      sku: 'mastery_badge',
      piTotal: '8.53',
      piTxRef: 'TX-CERT-1',
      recordedAt: 1_700_000_300_000,
      deckId: target.id,
      deckTitle: target.title,
      learnerHandle: '@maya',
      masteryPercent: 92,
      cardCount: 5,
      streakDays: 4,
    };
    const once = applyPaymentUnlock(emptyEntitlements(), certRecord, { digest: 'abc123' });
    const twice = applyPaymentUnlock(once, certRecord, { digest: 'abc123' });
    expect(twice.certificates).toHaveLength(1);

    const tipRecord: PendingPaymentUnlock = {
      id: 'unlock-tip',
      sku: 'creator_tip',
      piTotal: '8.53',
      piTxRef: 'TX-TIP-1',
      recordedAt: 1_700_000_400_000,
      deckId: target.id,
      deckTitle: target.title,
      recipientHandle: '@maya_med',
    };
    const tipOnce = applyPaymentUnlock(twice, tipRecord);
    const tipTwice = applyPaymentUnlock(tipOnce, tipRecord);
    expect(tipTwice.tips).toHaveLength(1);
  });
});

describe('Duplicate Squad Pass purchase prevention', () => {
  it('blocks checkout when deck is already unlocked in entitlements', () => {
    const decks = createStarterDecks();
    const target = decks[0];
    const ent: UserEntitlements = {
      ...emptyEntitlements(),
      unlockedSquadCodes: [target.shareCode.toLowerCase()],
    };
    expect(isDeckSquadUnlocked(target, ent)).toBe(true);
    const check = canStartCheckoutForDeck('squad_pass', target, ent);
    expect(check.allowed).toBe(false);
  });

  it('blocks checkout when deck has legacy deck.squadUnlocked flag', () => {
    const decks = createStarterDecks();
    const legacyDeck = { ...decks[0], squadUnlocked: true };
    expect(isDeckSquadUnlocked(legacyDeck, emptyEntitlements())).toBe(true);
    expect(canStartCheckoutForDeck('squad_pass', legacyDeck, emptyEntitlements()).allowed).toBe(false);
  });

  it('blocks duplicate checkout when a verified payment is already pending recovery', () => {
    const decks = createStarterDecks();
    const target = decks[0];
    const pending: PendingPaymentUnlock[] = [
      {
        id: 'unlock-p',
        sku: 'squad_pass',
        piTotal: '17.23',
        piTxRef: 'TX-PENDING-1',
        recordedAt: 1_700_000_500_000,
        shareCode: target.shareCode,
      },
    ];
    const check = canStartCheckoutForDeck('squad_pass', target, emptyEntitlements(), pending);
    expect(check.allowed).toBe(false);
  });
});

describe('Session persistence & shared-phone sign-out safety', () => {
  const sampleSession: PiUserSession = {
    uid: 'u-123',
    username: 'pioneer_scholar',
    mode: 'preview',
    signedInAt: 1_700_000_000_000,
  };

  it('reports false when sign-in session cannot be persisted', () => {
    ls.failSetKeys.add(SESSION_KEY);
    expect(saveSession(sampleSession)).toBe(false);
    expect(loadSession()).toBeNull();
  });

  it('falls back to overwriting localStorage when removeItem fails on sign-out so reload cannot restore session', () => {
    expect(saveSession(sampleSession)).toBe(true);
    expect(loadSession()?.username).toBe('pioneer_scholar');

    ls.failRemoveKeys.add(SESSION_KEY);
    expect(saveSession(null)).toBe(true);
    expect(ls.getItem(SESSION_KEY)).toBe('');
    expect(loadSession()).toBeNull();
  });

  it('sets a sessionStorage tombstone when both removeItem and setItem fail on sign-out so reload never restores the previous session', () => {
    expect(saveSession(sampleSession)).toBe(true);

    ls.failRemoveKeys.add(SESSION_KEY);
    ls.failSetKeys.add(SESSION_KEY);
    expect(saveSession(null)).toBe(false);
    // Even though localStorage still has the old value, loadSession must NOT restore it.
    expect(ls.getItem(SESSION_KEY)).not.toBeNull();
    expect(loadSession()).toBeNull();

    // A fresh explicit sign-in clears the tombstone and works normally once storage recovers.
    ls.failSetKeys.delete(SESSION_KEY);
    const nextUser: PiUserSession = {
      uid: 'u-456',
      username: 'new_user',
      mode: 'preview',
      signedInAt: 1_700_000_999_000,
    };
    expect(saveSession(nextUser)).toBe(true);
    expect(loadSession()?.username).toBe('new_user');
  });
});
