import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimLegacyData,
  createStarterDecks,
  dismissLegacyClaim,
  getUserStorageScope,
  hasClaimableLegacyData,
  LEGACY_UNOWNED,
  loadDecks,
  loadEntitlements,
  loadPendingPaymentUnlocks,
  loadSession,
  loadStudyLog,
  saveDecks,
} from '../lib/storage';
import type { Deck, PiUserSession } from '../lib/types';

class MemoryStorage implements Storage {
  map = new Map<string, string>();
  failKeys = new Set<string>();
  failProgress = false;
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    if (this.failKeys.has(key) || (this.failProgress && key.startsWith('recalldeck_legacy_merge_progress_v1'))) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.map.set(key, String(value));
  }
}

const ALICE: PiUserSession = { uid: 'pi-uid-alice', username: 'alice_pi', mode: 'pi_browser', signedInAt: 1 };
const BOB: PiUserSession = { uid: 'pi-uid-bob', username: 'bob_pi', mode: 'pi_browser', signedInAt: 2 };
const bobScope = () => getUserStorageScope(BOB)!;
const aliceScope = () => getUserStorageScope(ALICE)!;
const bobKey = (base: string) => `${base}::${bobScope()}`;

const legacyA: Deck = { ...createStarterDecks()[0], id: 'legacy-a', title: 'Legacy A' };
const legacyB: Deck = { ...createStarterDecks()[1], id: 'legacy-b', title: 'Legacy B' };
const legacyEnt = { tier: 'term_pass', unlockedSquadCodes: ['RD-LEG-1'], certificates: [], tips: [] };
const legacyPending = [{ id: 'p1', sku: 'exam_pack', piTotal: '1.00', piTxRef: 'tx-legacy-1', recordedAt: 5 }];

function seedUnownedLegacy(ls: Storage, ss?: Storage) {
  ls.setItem('recalldeck_decks_v1', JSON.stringify([legacyA, legacyB]));
  ls.setItem('recalldeck_entitlements_v1', JSON.stringify(legacyEnt));
  ls.setItem('recalldeck_study_log_v1', JSON.stringify({ '2026-12-20': 27 }));
  if (ss) ss.setItem('recalldeck_pending_unlocks_v1', JSON.stringify(legacyPending));
  else ls.setItem('recalldeck_pending_unlocks_v1', JSON.stringify(legacyPending));
  loadSession(); // signed out at first load -> unowned
}

describe('Claiming unowned legacy data survives failed writes', () => {
  let ls: MemoryStorage;
  let ss: MemoryStorage;

  beforeEach(() => {
    ls = new MemoryStorage();
    ss = new MemoryStorage();
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('sessionStorage', ss);
    vi.stubGlobal('document', { cookie: '' });
  });

  it('does not report success when saving the owner marker fails, and another account cannot claim afterwards', () => {
    seedUnownedLegacy(ls);
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(LEGACY_UNOWNED);
    ls.failKeys = new Set(['recalldeck_legacy_owner_v1']);
    const res = claimLegacyData(BOB);
    expect(res.ok).toBe(false);
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(LEGACY_UNOWNED);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();
    expect(ls.getItem('recalldeck_legacy_claimant_v1')).toBe(bobScope());

    ls.failKeys = new Set();
    expect(hasClaimableLegacyData(ALICE)).toBe(false);
    expect(claimLegacyData(ALICE).ok).toBe(false);
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(false);
    expect(loadEntitlements(ALICE).tier).toBe('free');

    expect(hasClaimableLegacyData(BOB)).toBe(true);
    const retry = claimLegacyData(BOB);
    expect(retry.ok).toBe(true);
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(bobScope());
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBe(bobScope());
    expect(loadDecks(BOB).filter((d) => d.id === 'legacy-a')).toHaveLength(1);
    expect(loadEntitlements(BOB).tier).toBe('term_pass');
  });

  it('does not report success when saving the settled marker fails, and another account cannot claim afterwards', () => {
    seedUnownedLegacy(ls);
    ls.failKeys = new Set(['recalldeck_legacy_settled_v1']);
    const res = claimLegacyData(BOB);
    expect(res.ok).toBe(false);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();

    ls.failKeys = new Set();
    expect(hasClaimableLegacyData(ALICE)).toBe(false);
    expect(claimLegacyData(ALICE).ok).toBe(false);
    expect(loadEntitlements(ALICE).tier).toBe('free');
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(false);

    const retry = claimLegacyData(BOB);
    expect(retry.ok).toBe(true);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBe(bobScope());
    expect(loadDecks(BOB).filter((d) => d.id === 'legacy-b')).toHaveLength(1);
    expect(loadEntitlements(BOB).tier).toBe('term_pass');
    expect(claimLegacyData(ALICE).ok).toBe(false);
  });

  it('stops before moving any data when the claimant cannot be recorded', () => {
    seedUnownedLegacy(ls);
    ls.failKeys = new Set(['recalldeck_legacy_claimant_v1']);
    const res = claimLegacyData(BOB);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('still kept separately');
    expect(ls.getItem('recalldeck_legacy_claimant_v1')).toBeNull();
    expect(ls.getItem(bobKey('recalldeck_decks_v1')) ?? '').not.toContain('legacy-a');
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(LEGACY_UNOWNED);

    ls.failKeys = new Set();
    expect(hasClaimableLegacyData(BOB)).toBe(true);
    expect(claimLegacyData(BOB).ok).toBe(true);
  });

  it('reserves a partial claim for the first account so another account cannot claim before the retry', () => {
    seedUnownedLegacy(ls);
    ls.failKeys = new Set([bobKey('recalldeck_entitlements_v1')]);
    const first = claimLegacyData(BOB);
    expect(first.ok).toBe(false);
    expect(ls.getItem('recalldeck_legacy_claimant_v1')).toBe(bobScope());
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-a')).toBe(true);

    dismissLegacyClaim(BOB);

    ls.failKeys = new Set();
    expect(hasClaimableLegacyData(ALICE)).toBe(false);
    const alice = claimLegacyData(ALICE);
    expect(alice.ok).toBe(false);
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(false);
    expect(loadEntitlements(ALICE).tier).toBe('free');
    expect(ls.getItem(`recalldeck_entitlements_v1::${aliceScope()}`) ?? '').not.toContain('term_pass');

    expect(hasClaimableLegacyData(BOB)).toBe(true);
    const retry = claimLegacyData(BOB);
    expect(retry.ok).toBe(true);
    expect(loadEntitlements(BOB).tier).toBe('term_pass');
    expect(loadStudyLog(BOB)['2026-12-20']).toBe(27);
    expect(loadPendingPaymentUnlocks(BOB).some((p) => p.piTxRef === 'tx-legacy-1')).toBe(true);
    expect(loadDecks(BOB).filter((d) => d.id === 'legacy-a')).toHaveLength(1);
  });

  it('does not count pending payments as saved when only session storage saved them', () => {
    seedUnownedLegacy(ls);
    ls.failKeys = new Set([bobKey('recalldeck_pending_unlocks_v1')]);
    const first = claimLegacyData(BOB);
    expect(first.ok).toBe(false);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();
    expect(ss.getItem(bobKey('recalldeck_pending_unlocks_v1'))).toContain('tx-legacy-1');

    ss.clear();
    ls.failKeys = new Set();
    expect(hasClaimableLegacyData(ALICE)).toBe(false);
    expect(claimLegacyData(ALICE).ok).toBe(false);

    const retry = claimLegacyData(BOB);
    expect(retry.ok).toBe(true);
    expect(ls.getItem(bobKey('recalldeck_pending_unlocks_v1'))).toContain('tx-legacy-1');
    ss.clear();
    expect(loadPendingPaymentUnlocks(BOB).some((p) => p.piTxRef === 'tx-legacy-1')).toBe(true);
    expect(loadPendingPaymentUnlocks(ALICE).some((p) => p.piTxRef === 'tx-legacy-1')).toBe(false);
  });

  it('does not say the earlier data is kept separately after the old copies were removed', () => {
    seedUnownedLegacy(ls);
    ls.failProgress = true;
    ls.failKeys = new Set(['recalldeck_legacy_settled_v1']);
    const res = claimLegacyData(BOB);
    expect(res.ok).toBe(false);
    expect(ls.getItem('recalldeck_decks_v1')).toBeNull();
    expect(ls.getItem('recalldeck_entitlements_v1')).toBeNull();
    expect(res.error).not.toContain('kept separately');
    expect(res.error).toContain('reserved');

    ls.failProgress = false;
    ls.failKeys = new Set();
    expect(hasClaimableLegacyData(BOB)).toBe(true);
    const retry = claimLegacyData(BOB);
    expect(retry.ok).toBe(true);
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-a')).toBe(true);
    expect(loadEntitlements(BOB).tier).toBe('term_pass');
  });

  it('does not finish a claim when legacy decks cannot be read', () => {
    seedUnownedLegacy(ls);
    const original = ls.getItem.bind(ls);
    let blocked = true;
    ls.getItem = (key: string) => {
      if (blocked && key === 'recalldeck_decks_v1') throw new Error('SecurityError');
      return original(key);
    };
    const res = claimLegacyData(BOB);
    expect(res.ok).toBe(false);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();
    blocked = false;
    const retry = claimLegacyData(BOB);
    expect(retry.ok).toBe(true);
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-a')).toBe(true);
  });

  it('claim retry keeps a deck the claimant deleted after a partial claim', () => {
    seedUnownedLegacy(ls);
    ls.failKeys = new Set([bobKey('recalldeck_entitlements_v1')]);
    expect(claimLegacyData(BOB).ok).toBe(false);
    saveDecks(loadDecks(BOB).filter((d) => d.id !== 'legacy-a'), BOB);
    ls.failKeys = new Set();
    expect(claimLegacyData(BOB).ok).toBe(true);
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-a')).toBe(false);
  });
});
