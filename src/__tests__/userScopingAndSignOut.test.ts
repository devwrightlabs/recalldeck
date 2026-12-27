import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { commitPaymentUnlock } from '../lib/entitlements';
import {
  commitDecks,
  createStarterDecks,
  ENTITLEMENT_SAVE_FAILED_MESSAGE,
  loadDecks,
  loadEntitlements,
  loadPendingPaymentUnlocks,
  loadSession,
  loadStudyLog,
  resetInMemoryAuthStateForTests,
  saveEntitlements,
  saveSession,
  saveStudyLog,
  subscribeSignOut,
  upsertPendingPaymentUnlock,
} from '../lib/storage';
import type { PendingPaymentUnlock, PiUserSession } from '../lib/types';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  failSet = false;
  failRemove = false;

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
    if (this.failRemove) throw new Error('Storage removeItem blocked');
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    if (this.failSet) throw new Error('QuotaExceededError');
    this.map.set(key, String(value));
  }
}

class FakeCookieJar {
  private cookies = new Map<string, string>();
  get cookie(): string {
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
  set cookie(raw: string) {
    const [pair, ...attrs] = raw.split(';').map((s) => s.trim());
    const eq = pair.indexOf('=');
    if (eq === -1) return;
    const name = pair.slice(0, eq).trim();
    const val = pair.slice(eq + 1).trim();
    const expired = attrs.some((a) => /^max-age=0$/i.test(a));
    if (expired) {
      this.cookies.delete(name);
    } else {
      this.cookies.set(name, val);
    }
  }
}

class FakeBroadcastChannel {
  static channels = new Map<string, Set<FakeBroadcastChannel>>();
  private listeners = new Set<(ev: MessageEvent) => void>();
  name: string;

  constructor(name: string) {
    this.name = name;
    if (!FakeBroadcastChannel.channels.has(name)) {
      FakeBroadcastChannel.channels.set(name, new Set());
    }
    FakeBroadcastChannel.channels.get(name)!.add(this);
  }
  addEventListener(type: string, fn: (ev: MessageEvent) => void): void {
    if (type === 'message') this.listeners.add(fn);
  }
  removeEventListener(type: string, fn: (ev: MessageEvent) => void): void {
    if (type === 'message') this.listeners.delete(fn);
  }
  postMessage(data: unknown): void {
    const peers = FakeBroadcastChannel.channels.get(this.name);
    if (!peers) return;
    for (const peer of peers) {
      if (peer === this) continue;
      for (const fn of peer.listeners) {
        fn({ data } as MessageEvent);
      }
    }
  }
  close(): void {
    FakeBroadcastChannel.channels.get(this.name)?.delete(this);
    this.listeners.clear();
  }
}

const ALICE: PiUserSession = {
  uid: 'pi-uid-alice',
  username: 'alice_pi',
  mode: 'pi_browser',
  signedInAt: 1_700_000_000_000,
};

const BOB: PiUserSession = {
  uid: 'pi-uid-bob',
  username: 'bob_pi',
  mode: 'pi_browser',
  signedInAt: 1_700_000_100_000,
};

const DEV_ENV = { isProd: false, isDev: true, mode: 'development', hostname: 'localhost' };

describe('Per-user storage scoping, cross-tab sign-out, and pending-payment storage failure handling', () => {
  let ls: MemoryStorage;
  let ss: MemoryStorage;
  let jar: FakeCookieJar;

  beforeEach(() => {
    ls = new MemoryStorage();
    ss = new MemoryStorage();
    jar = new FakeCookieJar();
    FakeBroadcastChannel.channels.clear();
    vi.stubGlobal('localStorage', ls);
    vi.stubGlobal('sessionStorage', ss);
    vi.stubGlobal('document', jar);
    vi.stubGlobal('BroadcastChannel', FakeBroadcastChannel);
    resetInMemoryAuthStateForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetInMemoryAuthStateForTests();
  });

  it('isolates decks, entitlements, study log, and pending unlocks between two Pi users on the same device', () => {
    // Alice signs in and creates custom data
    saveSession(ALICE);
    const aliceDecks = loadDecks(ALICE);
    const customAliceDeck = {
      ...aliceDecks[0],
      id: 'alice-private-deck',
      title: 'Alice Private Biochemistry',
      shareCode: 'RD-ALIC-1111',
    };
    expect(commitDecks(aliceDecks, (prev) => [customAliceDeck, ...prev], ALICE).ok).toBe(true);
    expect(
      saveEntitlements(
        {
          tier: 'term_pass',
          expiresAt: 1_800_000_000_000,
          unlockedSquadCodes: ['RD-ALIC-1111'],
          certificates: [],
          tips: [],
        },
        ALICE,
      ),
    ).toBe(true);
    expect(saveStudyLog({ '2026-12-27': 42 }, ALICE)).toBe(true);
    const alicePending: PendingPaymentUnlock = {
      id: 'pend-alice',
      sku: 'squad_pass',
      piTotal: '17.23',
      piTxRef: 'DEV-SIM-ALICE1',
      recordedAt: 1_700_000_000_000,
      shareCode: 'RD-ALIC-2222',
    };
    upsertPendingPaymentUnlock(alicePending, [], ALICE);

    // Alice signs out, Bob signs in on the same device
    expect(saveSession(null)).toBe(true);
    expect(saveSession(BOB)).toBe(true);

    // Bob must NOT see Alice's decks, entitlements, study log, or pending unlocks
    const bobDecks = loadDecks(BOB);
    expect(bobDecks.some((d) => d.id === 'alice-private-deck')).toBe(false);
    expect(loadEntitlements(BOB).tier).toBe('free');
    expect(loadEntitlements(BOB).unlockedSquadCodes).toEqual([]);
    expect(loadStudyLog(BOB)['2026-12-27']).not.toBe(42);
    expect(loadPendingPaymentUnlocks(BOB)).toEqual([]);

    // Bob saves his own deck and signs out
    const customBobDeck = {
      ...bobDecks[0],
      id: 'bob-private-deck',
      title: 'Bob Algorithms',
      shareCode: 'RD-BOB-9999',
    };
    expect(commitDecks(bobDecks, (prev) => [customBobDeck, ...prev], BOB).ok).toBe(true);
    expect(saveSession(null)).toBe(true);

    // Alice signs back in — her data is intact and Bob's data does not leak to her
    expect(saveSession(ALICE)).toBe(true);
    const aliceReloadedDecks = loadDecks(ALICE);
    expect(aliceReloadedDecks.some((d) => d.id === 'alice-private-deck')).toBe(true);
    expect(aliceReloadedDecks.some((d) => d.id === 'bob-private-deck')).toBe(false);
    expect(loadEntitlements(ALICE).tier).toBe('term_pass');
    expect(loadEntitlements(ALICE).unlockedSquadCodes).toEqual(['RD-ALIC-1111']);
    expect(loadStudyLog(ALICE)['2026-12-27']).toBe(42);
    expect(loadPendingPaymentUnlocks(ALICE).map((p) => p.piTxRef)).toEqual(['DEV-SIM-ALICE1']);
  });

  it('preserves existing legacy unscoped data for its recorded owner without assigning it to another user', () => {
    // Simulate pre-upgrade unscoped data while Alice was signed in
    const legacyDecks = [
      { ...createStarterDecks()[0], id: 'legacy-alice-deck', title: 'Legacy Alice Notes' },
    ];
    ls.setItem('recalldeck_session_v1', JSON.stringify(ALICE));
    ls.setItem('recalldeck_decks_v1', JSON.stringify(legacyDecks));
    ls.setItem(
      'recalldeck_entitlements_v1',
      JSON.stringify({
        tier: 'exam_pack',
        unlockedSquadCodes: ['RD-LEG-A1'],
        certificates: [],
        tips: [],
      }),
    );
    ls.setItem('recalldeck_study_log_v1', JSON.stringify({ '2026-12-26': 33 }));

    // Alice signs out after upgrade — legacy owner is captured before clearing session
    saveSession(null);

    // Bob signs in on the same device: must NOT inherit Alice's legacy data
    saveSession(BOB);
    expect(loadDecks(BOB).some((d) => d.id === 'legacy-alice-deck')).toBe(false);
    expect(loadEntitlements(BOB).tier).toBe('free');
    expect(loadStudyLog(BOB)['2026-12-26']).not.toBe(33);

    // Alice signs back in: her legacy data IS preserved
    saveSession(null);
    saveSession(ALICE);
    expect(loadDecks(ALICE).some((d) => d.id === 'legacy-alice-deck')).toBe(true);
    expect(loadEntitlements(ALICE).tier).toBe('exam_pack');
    expect(loadEntitlements(ALICE).unlockedSquadCodes).toEqual(['RD-LEG-A1']);
    expect(loadStudyLog(ALICE)['2026-12-26']).toBe(33);
  });

  it('does not assign unowned legacy unscoped data to a new user and leaves legacy keys intact', () => {
    const legacyDecks = [
      { ...createStarterDecks()[0], id: 'unowned-legacy-deck', title: 'Unknown Prior User Deck' },
    ];
    ls.setItem('recalldeck_decks_v1', JSON.stringify(legacyDecks));
    ls.setItem(
      'recalldeck_entitlements_v1',
      JSON.stringify({ tier: 'term_pass', unlockedSquadCodes: ['RD-OLD-1'], certificates: [], tips: [] }),
    );

    // No prior session existed; Bob signs in
    saveSession(BOB);
    expect(loadDecks(BOB).some((d) => d.id === 'unowned-legacy-deck')).toBe(false);
    expect(loadEntitlements(BOB).tier).toBe('free');

    // Original legacy unscoped data remains preserved untouched in storage
    expect(ls.getItem('recalldeck_decks_v1')).toContain('unowned-legacy-deck');
    expect(ls.getItem('recalldeck_entitlements_v1')).toContain('term_pass');
  });

  it('persists sign-out across tabs via cookie tombstone and BroadcastChannel even when localStorage and sessionStorage fail', () => {
    saveSession(ALICE);
    expect(loadSession()?.uid).toBe(ALICE.uid);

    // Open a second tab subscriber
    const tab2SignOut = vi.fn();
    const unsubscribe = subscribeSignOut(tab2SignOut);

    // Both localStorage and sessionStorage completely fail during sign-out
    ls.failRemove = true;
    ls.failSet = true;
    ss.failSet = true;

    const cleared = saveSession(null);
    expect(cleared).toBe(false);

    // Already-open Tab 2 immediately receives BroadcastChannel sign-out
    expect(tab2SignOut).toHaveBeenCalledTimes(1);

    // A brand-new Tab 3 (fresh memory + empty sessionStorage) still sees signed-out via cookie tombstone
    resetInMemoryAuthStateForTests();
    vi.stubGlobal('sessionStorage', new MemoryStorage());
    expect(loadSession()).toBeNull();

    // Signing back in clears the cookie tombstone
    ls.failRemove = false;
    ls.failSet = false;
    expect(saveSession(BOB)).toBe(true);
    resetInMemoryAuthStateForTests();
    expect(loadSession()?.uid).toBe(BOB.uid);

    unsubscribe();
  });

  it('does not claim "Payment recorded" when neither localStorage nor sessionStorage saved the pending payment', () => {
    ls.failSet = true;
    ss.failSet = true;

    const pending: PendingPaymentUnlock = {
      id: 'pend-fail-both',
      sku: 'squad_pass',
      piTotal: '17.23',
      piTxRef: 'DEV-SIM-BOTH00',
      recordedAt: 1_700_000_000_000,
      shareCode: 'RD-FAIL-0001',
    };

    const res = commitPaymentUnlock(
      { tier: 'free', unlockedSquadCodes: [], certificates: [], tips: [] },
      pending,
      [],
      { checkoutEnv: DEV_ENV, user: ALICE },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.pendingPersisted).toBe(false);
      expect(res.error.toLowerCase()).not.toContain('payment recorded');
      expect(res.error.toLowerCase()).not.toContain('payment was recorded');
      expect(res.error).toContain('DEV-SIM-BOTH00');
      expect(res.pendingUnlocks.map((p) => p.piTxRef)).toContain('DEV-SIM-BOTH00');
    }
  });

  it('still reports ENTITLEMENT_SAVE_FAILED_MESSAGE when localStorage fails but sessionStorage persists the pending payment', () => {
    ls.failSet = true;
    ss.failSet = false;

    const pending: PendingPaymentUnlock = {
      id: 'pend-ss-ok',
      sku: 'squad_pass',
      piTotal: '17.23',
      piTxRef: 'DEV-SIM-SSOK01',
      recordedAt: 1_700_000_000_000,
      shareCode: 'RD-SSOK-0001',
    };

    const res = commitPaymentUnlock(
      { tier: 'free', unlockedSquadCodes: [], certificates: [], tips: [] },
      pending,
      [],
      { checkoutEnv: DEV_ENV, user: ALICE },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.pendingPersisted).toBe(true);
      expect(res.error).toBe(ENTITLEMENT_SAVE_FAILED_MESSAGE);
    }
  });
});
