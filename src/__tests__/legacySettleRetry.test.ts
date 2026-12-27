import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimLegacyData,
  createStarterDecks,
  getUserStorageScope,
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
  /** Keys whose writes fail, as when device storage is full. */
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
const aliceScope = () => getUserStorageScope(ALICE)!;
const scoped = (base: string) => `${base}::${aliceScope()}`;

const legacyA: Deck = { ...createStarterDecks()[0], id: 'legacy-a', title: 'Legacy A' };
const legacyB: Deck = { ...createStarterDecks()[1], id: 'legacy-b', title: 'Legacy B' };
const legacyEnt = { tier: 'term_pass', unlockedSquadCodes: ['RD-LEG-1'], certificates: [], tips: [] };
const legacyPending = [{ id: 'p1', sku: 'exam_pack', piTotal: '1.00', piTxRef: 'tx-legacy-1', recordedAt: 5 }];

function seedOwnedLegacy(ls: Storage) {
  ls.setItem('recalldeck_decks_v1', JSON.stringify([legacyA, legacyB]));
  ls.setItem('recalldeck_entitlements_v1', JSON.stringify(legacyEnt));
  ls.setItem('recalldeck_study_log_v1', JSON.stringify({ '2026-12-20': 27 }));
  ls.setItem('recalldeck_pending_unlocks_v1', JSON.stringify(legacyPending));
  ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
}

function failAliceScopedWrites(ls: MemoryStorage) {
  ls.failKeys = new Set([
    scoped('recalldeck_decks_v1'),
    scoped('recalldeck_entitlements_v1'),
    scoped('recalldeck_study_log_v1'),
    scoped('recalldeck_pending_unlocks_v1'),
  ]);
}

function countIds(decks: Deck[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of decks) out[d.id] = (out[d.id] ?? 0) + 1;
  return out;
}

describe('Legacy settle retries after failed writes', () => {
  let ls: MemoryStorage;

  beforeEach(() => {
    ls = new MemoryStorage();
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('sessionStorage', new MemoryStorage());
    vi.stubGlobal('document', { cookie: '' });
  });

  it('does not mark legacy data settled when the first merge fails, and the next load restores all legacy data', () => {
    seedOwnedLegacy(ls);
    expect(loadSession()?.uid).toBe(ALICE.uid);
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(aliceScope());

    failAliceScopedWrites(ls);
    // First load while storage is full: nothing can be copied into Alice's keys.
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(true); // shown from legacy in memory
    loadEntitlements(ALICE);
    loadStudyLog(ALICE);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();
    // Legacy copies are still stored.
    expect(ls.getItem('recalldeck_decks_v1')).toContain('legacy-a');
    expect(ls.getItem('recalldeck_entitlements_v1')).toContain('term_pass');

    // Storage recovers; next load.
    ls.failKeys = new Set();
    const decks = loadDecks(ALICE);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(true);
    expect(decks.some((d) => d.id === 'legacy-b')).toBe(true);
    const ent = loadEntitlements(ALICE);
    expect(ent.tier).toBe('term_pass');
    expect(ent.unlockedSquadCodes).toEqual(['RD-LEG-1']);
    expect(loadStudyLog(ALICE)['2026-12-20']).toBe(27);
    expect(loadPendingPaymentUnlocks(ALICE).map((p) => p.piTxRef)).toContain('tx-legacy-1');
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBe(aliceScope());

    // Settled: later loads do not duplicate.
    const again = loadDecks(ALICE);
    expect(countIds(again)['legacy-a']).toBe(1);
    expect(countIds(again)['legacy-b']).toBe(1);
  });

  it('retries only the parts that failed and does not restore a deck deleted after a partial merge', () => {
    seedOwnedLegacy(ls);
    loadSession();
    // Decks can be written, but entitlements, study log and pending cannot.
    ls.failKeys = new Set([
      scoped('recalldeck_entitlements_v1'),
      scoped('recalldeck_study_log_v1'),
      scoped('recalldeck_pending_unlocks_v1'),
    ]);
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(true);
    loadEntitlements(ALICE);
    expect(ls.getItem(scoped('recalldeck_entitlements_v1'))).toBeNull(); // write failed
    expect(ls.getItem(scoped('recalldeck_decks_v1'))).toContain('legacy-a');
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();

    // Alice deletes Legacy A after the partial merge.
    expect(saveDecks(loadDecks(ALICE).filter((d) => d.id !== 'legacy-a'), ALICE)).toBe(true);

    // Storage recovers; next load retries the unfinished parts only.
    ls.failKeys = new Set();
    const decks = loadDecks(ALICE);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(false);
    expect(decks.some((d) => d.id === 'legacy-b')).toBe(true);
    expect(countIds(decks)['legacy-b']).toBe(1);
    expect(loadEntitlements(ALICE).tier).toBe('term_pass');
    expect(loadStudyLog(ALICE)['2026-12-20']).toBe(27);
    expect(loadPendingPaymentUnlocks(ALICE).map((p) => p.piTxRef)).toContain('tx-legacy-1');
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBe(aliceScope());

    // And the deletion stays deleted on later loads.
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(false);
  });

  it('does not restore a deleted deck when the merge progress record itself could not be saved', () => {
    seedOwnedLegacy(ls);
    loadSession();
    ls.failProgress = true;
    ls.failKeys = new Set([
      scoped('recalldeck_entitlements_v1'),
      scoped('recalldeck_study_log_v1'),
      scoped('recalldeck_pending_unlocks_v1'),
    ]);
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(true);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();

    expect(saveDecks(loadDecks(ALICE).filter((d) => d.id !== 'legacy-a'), ALICE)).toBe(true);

    ls.failKeys = new Set();
    ls.failProgress = false;
    const decks = loadDecks(ALICE);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(false);
    expect(decks.some((d) => d.id === 'legacy-b')).toBe(true);
    expect(loadEntitlements(ALICE).tier).toBe('term_pass');
    expect(loadStudyLog(ALICE)['2026-12-20']).toBe(27);
  });

  it('does not settle when the legacy entitlements cannot be read because storage throws, and retries later', () => {
    seedOwnedLegacy(ls);
    loadSession();
    const original = ls.getItem.bind(ls);
    let blocked = true;
    ls.getItem = (key: string) => {
      if (blocked && key === 'recalldeck_entitlements_v1') throw new Error('SecurityError');
      return original(key);
    };
    loadDecks(ALICE);
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();
    blocked = false;
    expect(loadEntitlements(ALICE).tier).toBe('term_pass');
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBe(aliceScope());
  });

  it('claim retry after a partial failure does not restore a deck deleted in between', () => {
    ls.setItem('recalldeck_decks_v1', JSON.stringify([legacyA, legacyB]));
    ls.setItem('recalldeck_entitlements_v1', JSON.stringify(legacyEnt));
    ls.setItem('recalldeck_study_log_v1', JSON.stringify({ '2026-12-20': 27 }));
    loadSession(); // signed out at first load -> unowned
    const bobScope = getUserStorageScope(BOB)!;
    ls.failKeys = new Set([`recalldeck_entitlements_v1::${bobScope}`]);
    const first = claimLegacyData(BOB);
    expect(first.ok).toBe(false);
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-a')).toBe(true);

    saveDecks(loadDecks(BOB).filter((d) => d.id !== 'legacy-a'), BOB);
    ls.failKeys = new Set();
    const second = claimLegacyData(BOB);
    expect(second.ok).toBe(true);
    const decks = loadDecks(BOB);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(false);
    expect(countIds(decks)['legacy-b']).toBe(1);
    expect(loadEntitlements(BOB).tier).toBe('term_pass');
    expect(loadStudyLog(BOB)['2026-12-20']).toBe(27);
  });
});
