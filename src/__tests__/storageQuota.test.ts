import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  commitDecks,
  createStarterDecks,
  DECK_SAVE_FAILED_MESSAGE,
  loadDecks,
  saveDecks,
  saveEntitlements,
  saveFeedback,
  saveSession,
  saveStudyLog,
} from '../lib/storage';
import { importedCardsToDeck } from '../lib/deckImport';
import type { Deck } from '../lib/types';

const DECKS_KEY = 'recalldeck_decks_v1';

class MemoryStorage {
  data = new Map<string, string>();
  failKeys = new Set<string>();
  getItem(k: string) { return this.data.has(k) ? this.data.get(k)! : null; }
  setItem(k: string, v: string) {
    if (this.failKeys.has(k)) {
      const err = new Error('QuotaExceededError');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.data.set(k, String(v));
  }
  removeItem(k: string) { this.data.delete(k); }
}

let store: MemoryStorage;
const g = globalThis as unknown as { localStorage?: unknown };

beforeEach(() => {
  store = new MemoryStorage();
  g.localStorage = store;
});
afterEach(() => {
  delete g.localStorage;
});

describe('Storage quota failures are reported and keep existing data', () => {
  it('saveDecks returns true on success and false when storage is full', () => {
    const decks = createStarterDecks();
    expect(saveDecks(decks)).toBe(true);
    store.failKeys.add(DECKS_KEY);
    expect(saveDecks([])).toBe(false);
  });

  it('a large import that exceeds the quota is not added and existing decks are preserved', () => {
    const existing = createStarterDecks();
    expect(saveDecks(existing)).toBe(true);
    const before = store.getItem(DECKS_KEY);

    const bigCards = Array.from({ length: 1000 }, (_, i) => ({ front: 'term ' + i + ' ' + 'x'.repeat(200), back: 'definition ' + i }));
    const imported: Deck = importedCardsToDeck('Huge Anki export', 'Biology', bigCards, '@student');
    store.failKeys.add(DECKS_KEY);

    const result = commitDecks(existing, (prev) => [imported, ...prev]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe(DECK_SAVE_FAILED_MESSAGE);
    // Caller keeps the existing list, so the imported deck is never shown as added.
    expect(result.decks).toBe(existing);
    expect(result.decks.some((d) => d.id === imported.id)).toBe(false);
    // Stored data is byte-for-byte unchanged.
    expect(store.getItem(DECKS_KEY)).toBe(before);
    expect(loadDecks().map((d) => d.id)).toEqual(existing.map((d) => d.id));
  });

  it('a successful import is written before it is reported', () => {
    const existing = createStarterDecks();
    saveDecks(existing);
    const imported = importedCardsToDeck('Small', 'Bio', [{ front: 'a', back: 'b' }], '@student');
    const result = commitDecks(existing, (prev) => [imported, ...prev]);
    expect(result.ok).toBe(true);
    expect(loadDecks()[0].id).toBe(imported.id);
  });

  it('later edits after a failed import still persist the existing decks', () => {
    const existing = createStarterDecks();
    saveDecks(existing);
    store.failKeys.add(DECKS_KEY);
    const imported = importedCardsToDeck('Huge', 'Bio', [{ front: 'a', back: 'b' }], '@s');
    expect(commitDecks(existing, [imported, ...existing]).ok).toBe(false);
    store.failKeys.delete(DECKS_KEY);
    const edited = commitDecks(existing, (prev) => prev.slice(1));
    expect(edited.ok).toBe(true);
    expect(loadDecks().map((d) => d.id)).toEqual(existing.slice(1).map((d) => d.id));
  });

  it('does not overwrite unreadable stored decks with starters', () => {
    store.setItem(DECKS_KEY, '{not json');
    loadDecks();
    expect(store.getItem(DECKS_KEY)).toBe('{not json');
  });

  it('other save paths report failures too', () => {
    expect(saveSession(null)).toBe(true);
    expect(saveEntitlements({ tier: 'free', unlockedSquadCodes: [], certificates: [], tips: [] })).toBe(true);
    expect(saveStudyLog({})).toBe(true);
    expect(saveFeedback({ id: 'x' })).toBe(true);
    store.failKeys = new Set(['recalldeck_session_v1', 'recalldeck_entitlements_v1', 'recalldeck_study_log_v1', 'recalldeck_feedback_v1']);
    expect(saveSession({ uid: 'u', username: 'n', mode: 'preview', signedInAt: 1 })).toBe(false);
    expect(saveEntitlements({ tier: 'free', unlockedSquadCodes: [], certificates: [], tips: [] })).toBe(false);
    expect(saveStudyLog({ '2026-12-27': 1 })).toBe(false);
    expect(saveFeedback({ id: 'y' })).toBe(false);
    expect(JSON.parse(store.getItem('recalldeck_feedback_v1')!)).toEqual([{ id: 'x' }]);
  });
});
