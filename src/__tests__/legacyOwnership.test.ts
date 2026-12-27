import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimLegacyData,
  createStarterDecks,
  createStarterStudyLog,
  getUserStorageScope,
  hasClaimableLegacyData,
  LEGACY_UNOWNED,
  loadDecks,
  loadEntitlements,
  loadStudyLog,
  loadSession,
  saveDecks,
  saveEntitlements,
  saveSession,
  saveStudyLog,
} from '../lib/storage';
import type { Deck, PiUserSession } from '../lib/types';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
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
    this.map.set(key, String(value));
  }
}

const ALICE: PiUserSession = { uid: 'pi-uid-alice', username: 'alice_pi', mode: 'pi_browser', signedInAt: 1 };
const BOB: PiUserSession = { uid: 'pi-uid-bob', username: 'bob_pi', mode: 'pi_browser', signedInAt: 2 };

const legacyDeck: Deck = { ...createStarterDecks()[0], id: 'legacy-deck', title: 'Legacy Notes' };
const legacyEnt = { tier: 'term_pass', unlockedSquadCodes: ['RD-LEG-1'], certificates: [], tips: [] };

function seedUnownedLegacy(ls: Storage) {
  ls.setItem('recalldeck_decks_v1', JSON.stringify([legacyDeck]));
  ls.setItem('recalldeck_entitlements_v1', JSON.stringify(legacyEnt));
  ls.setItem('recalldeck_study_log_v1', JSON.stringify({ '2026-12-20': 27 }));
}

describe('Legacy ownership decided once, unowned legacy data, and explicit claim', () => {
  let ls: MemoryStorage;

  beforeEach(() => {
    ls = new MemoryStorage();
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('sessionStorage', new MemoryStorage());
    vi.stubGlobal('document', { cookie: '' });
  });

  it('does not make a later signer-in the owner when the previous user signed out before the update, even after reload', () => {
    seedUnownedLegacy(ls);
    // Previous user signed out before the update: no stored session.
    expect(ls.getItem('recalldeck_session_v1')).toBeNull();

    // Update first loads, signed out.
    expect(loadSession()).toBeNull();
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(LEGACY_UNOWNED);

    // Bob signs in.
    saveSession(BOB);
    // Bob reloads the page.
    expect(loadSession()?.uid).toBe(BOB.uid);
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(LEGACY_UNOWNED);

    expect(loadDecks(BOB).some((d) => d.id === 'legacy-deck')).toBe(false);
    expect(loadEntitlements(BOB).tier).toBe('free');
    expect(loadEntitlements(BOB).unlockedSquadCodes).toEqual([]);
    expect(loadStudyLog(BOB)['2026-12-20']).not.toBe(27);

    // Reload again: still not inherited.
    loadSession();
    expect(loadEntitlements(BOB).tier).toBe('free');
    // Legacy copies remain stored separately.
    expect(ls.getItem('recalldeck_entitlements_v1')).toContain('term_pass');
    expect(hasClaimableLegacyData(BOB)).toBe(true);
  });

  it('records the signed-in session stored at first load as the legacy owner, and keeps it after others sign in', () => {
    seedUnownedLegacy(ls);
    ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
    expect(loadSession()?.uid).toBe(ALICE.uid);
    expect(ls.getItem('recalldeck_legacy_owner_v1')).toBe(getUserStorageScope(ALICE));

    saveSession(null);
    saveSession(BOB);
    loadSession();
    expect(loadEntitlements(BOB).tier).toBe('free');
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-deck')).toBe(false);

    saveSession(null);
    saveSession(ALICE);
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-deck')).toBe(true);
    expect(loadEntitlements(ALICE).tier).toBe('term_pass');
    expect(loadStudyLog(ALICE)['2026-12-20']).toBe(27);
  });

  it('lets the recorded owner inherit legacy decks and study log even when starter data was already written to the scoped keys', () => {
    seedUnownedLegacy(ls);
    ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
    loadSession();
    // Simulate the old bug: starters written into Alice's scoped keys before inheritance.
    ls.setItem('recalldeck_decks_v1::' + getUserStorageScope(ALICE), JSON.stringify(createStarterDecks()));
    ls.setItem('recalldeck_study_log_v1::' + getUserStorageScope(ALICE), JSON.stringify(createStarterStudyLog()));

    const decks = loadDecks(ALICE);
    expect(decks.some((d) => d.id === 'legacy-deck')).toBe(true);
    expect(loadStudyLog(ALICE)['2026-12-20']).toBe(27);
    expect(loadEntitlements(ALICE).unlockedSquadCodes).toEqual(['RD-LEG-1']);
  });

  it('does not resurrect legacy decks the recorded owner deleted after inheriting', () => {
    seedUnownedLegacy(ls);
    ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
    loadSession();
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-deck')).toBe(true);
    saveDecks(loadDecks(ALICE).filter((d) => d.id !== 'legacy-deck'), ALICE);
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-deck')).toBe(false);
  });

  it('lets a user explicitly claim unowned legacy data, merging it into existing data and keeping existing unlocks', () => {
    seedUnownedLegacy(ls);
    loadSession(); // first load signed out -> unowned
    saveSession(BOB);
    loadSession();

    const bobDeck: Deck = { ...createStarterDecks()[1], id: 'bob-own-deck', title: 'Bob Own Deck' };
    saveDecks([bobDeck], BOB);
    saveEntitlements({ tier: 'exam_pack', unlockedSquadCodes: ['RD-BOB-1'], certificates: [], tips: [] }, BOB);
    saveStudyLog({ '2026-12-20': 3, '2026-12-21': 9 }, BOB);

    expect(hasClaimableLegacyData(BOB)).toBe(true);
    const res = claimLegacyData(BOB);
    expect(res.ok).toBe(true);

    const ids = loadDecks(BOB).map((d) => d.id);
    expect(ids).toContain('bob-own-deck');
    expect(ids).toContain('legacy-deck');

    const ent = loadEntitlements(BOB);
    expect(ent.tier).toBe('term_pass');
    expect(ent.unlockedSquadCodes).toEqual(expect.arrayContaining(['RD-BOB-1', 'RD-LEG-1']));

    const log = loadStudyLog(BOB);
    expect(log['2026-12-20']).toBe(27);
    expect(log['2026-12-21']).toBe(9);

    // Original legacy copies untouched.
    expect(ls.getItem('recalldeck_decks_v1')).toContain('legacy-deck');
    // Claim is settled: not offered again, and another user does not get it automatically.
    expect(hasClaimableLegacyData(BOB)).toBe(false);
    saveSession(null);
    saveSession(ALICE);
    loadSession();
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-deck')).toBe(false);
    expect(loadEntitlements(ALICE).tier).toBe('free');
  });

  it('claim works when the user only has auto-written starter decks', () => {
    seedUnownedLegacy(ls);
    loadSession();
    saveSession(BOB);
    loadDecks(BOB); // writes starters
    loadStudyLog(BOB);
    const res = claimLegacyData(BOB);
    expect(res.ok).toBe(true);
    expect(res.decks.some((d) => d.id === 'legacy-deck')).toBe(true);
    expect(loadStudyLog(BOB)['2026-12-20']).toBe(27);
  });

  it('refuses a claim when the legacy data has a recorded owner', () => {
    seedUnownedLegacy(ls);
    ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
    loadSession();
    expect(hasClaimableLegacyData(BOB)).toBe(false);
    expect(claimLegacyData(BOB).ok).toBe(false);
    expect(loadEntitlements(BOB).tier).toBe('free');
  });
});
