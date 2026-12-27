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
  failKeys = new Set<string>();
  throwReads = new Set<string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    if (this.throwReads.has(key)) throw new Error('SecurityError');
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    if (this.failKeys.has(key)) {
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
const bobScope = () => getUserStorageScope(BOB)!;
const scoped = (base: string, scope = aliceScope()) => `${base}::${scope}`;
const progressKey = (scope = aliceScope()) => `recalldeck_legacy_merge_progress_v1::${scope}`;

const legacyA: Deck = { ...createStarterDecks()[0], id: 'legacy-a', title: 'Legacy A' };
const legacyB: Deck = { ...createStarterDecks()[1], id: 'legacy-b', title: 'Legacy B' };
const legacyEnt = { tier: 'term_pass', unlockedSquadCodes: ['RD-LEG-1'], certificates: [], tips: [] };
const legacyPending = [{ id: 'p1', sku: 'exam_pack', piTotal: '1.00', piTxRef: 'tx-legacy-1', recordedAt: 5 }];

function seedLegacy(ls: Storage) {
  ls.setItem('recalldeck_decks_v1', JSON.stringify([legacyA, legacyB]));
  ls.setItem('recalldeck_entitlements_v1', JSON.stringify(legacyEnt));
  ls.setItem('recalldeck_study_log_v1', JSON.stringify({ '2026-12-20': 27 }));
  ls.setItem('recalldeck_pending_unlocks_v1', JSON.stringify(legacyPending));
}

/** Partial merge for the owner: decks merged, the other parts failed. Then Legacy A is deleted. */
function partialOwnerMergeThenDelete(ls: MemoryStorage) {
  seedLegacy(ls);
  ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
  loadSession();
  ls.failKeys = new Set([
    scoped('recalldeck_entitlements_v1'),
    scoped('recalldeck_study_log_v1'),
    scoped('recalldeck_pending_unlocks_v1'),
  ]);
  expect(loadDecks(ALICE).some((d) => d.id === 'legacy-a')).toBe(true);
  expect(ls.getItem(progressKey())).toContain('decks');
  expect(saveDecks(loadDecks(ALICE).filter((d) => d.id !== 'legacy-a'), ALICE)).toBe(true);
  ls.failKeys = new Set();
}

const CORRUPT: Record<string, (scope: string) => string> = {
  'invalid JSON': () => '{not json',
  'wrong scope': () => JSON.stringify({ scope: 'someone-else', done: ['decks'], written: {} }),
  'done is not a list': (scope) => JSON.stringify({ scope, done: 'decks', written: {} }),
  'not an object': () => JSON.stringify(['decks']),
  'written is not an object': (scope) => JSON.stringify({ scope, done: ['decks'], written: 'x' }),
};

describe('Corrupt legacy merge progress stops re-merging finished parts', () => {
  let ls: MemoryStorage;

  beforeEach(() => {
    ls = new MemoryStorage();
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('sessionStorage', new MemoryStorage());
    vi.stubGlobal('document', { cookie: '' });
  });

  for (const [label, make] of Object.entries(CORRUPT)) {
    it(`owner path: does not restore a deleted deck when the progress record is corrupt (${label})`, () => {
      partialOwnerMergeThenDelete(ls);
      ls.setItem(progressKey(), make(aliceScope()));
      const decks = loadDecks(ALICE);
      expect(decks.some((d) => d.id === 'legacy-a')).toBe(false);
      expect(decks.some((d) => d.id === 'legacy-b')).toBe(true);
      // Corrupt record is left as it is, not replaced with an empty one.
      expect(ls.getItem(progressKey())).toBe(make(aliceScope()));
      expect(ls.getItem('recalldeck_legacy_settled_v1')).toBeNull();
    });
  }

  it('owner path: fallback loaders do not merge legacy parts while the progress record is corrupt', () => {
    partialOwnerMergeThenDelete(ls);
    // Remove the scoped decks so the decks fallback path is reached.
    ls.removeItem(scoped('recalldeck_decks_v1'));
    ls.setItem(progressKey(), '{not json');
    const decks = loadDecks(ALICE);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(false);
    expect(decks.some((d) => d.id === 'legacy-b')).toBe(false);
  });

  it('owner path: does not restore a deleted deck when reading the progress record throws', () => {
    partialOwnerMergeThenDelete(ls);
    ls.throwReads.add(progressKey());
    const decks = loadDecks(ALICE);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(false);
    ls.throwReads.clear();
    // Once readable again, the retry finishes the other parts without bringing Legacy A back.
    const later = loadDecks(ALICE);
    expect(later.some((d) => d.id === 'legacy-a')).toBe(false);
    expect(loadEntitlements(ALICE).tier).toBe('term_pass');
    expect(loadStudyLog(ALICE)['2026-12-20']).toBe(27);
    expect(loadPendingPaymentUnlocks(ALICE).map((p) => p.piTxRef)).toContain('tx-legacy-1');
  });

  it('owner path: a missing progress record still merges legacy data normally', () => {
    seedLegacy(ls);
    ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
    loadSession();
    expect(ls.getItem(progressKey())).toBeNull();
    const decks = loadDecks(ALICE);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(true);
    expect(loadEntitlements(ALICE).tier).toBe('term_pass');
    expect(ls.getItem('recalldeck_legacy_settled_v1')).toBe(aliceScope());
  });

  it('claim path: does not restore a deleted deck when the progress record is corrupt', () => {
    seedLegacy(ls);
    loadSession(); // signed out at first load -> unowned
    ls.failKeys = new Set([
      scoped('recalldeck_entitlements_v1', bobScope()),
      scoped('recalldeck_study_log_v1', bobScope()),
      scoped('recalldeck_pending_unlocks_v1', bobScope()),
    ]);
    expect(claimLegacyData(BOB).ok).toBe(false);
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-a')).toBe(true);
    saveDecks(loadDecks(BOB).filter((d) => d.id !== 'legacy-a'), BOB);
    ls.failKeys = new Set();
    ls.setItem(progressKey(bobScope()), '{not json');
    const retry = claimLegacyData(BOB);
    expect(retry.ok).toBe(false);
    const decks = loadDecks(BOB);
    expect(decks.some((d) => d.id === 'legacy-a')).toBe(false);
    expect(ls.getItem(progressKey(bobScope()))).toBe('{not json');
  });
});
