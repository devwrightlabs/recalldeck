import { createNewCardSchedule } from './fsrs';
import type {
  Deck,
  PendingPaymentUnlock,
  PiUserSession,
  StudyLogMap,
  UserEntitlements,
} from './types';

const KEYS = {
  SESSION: 'recalldeck_session_v1',
  SIGNED_OUT_TOMBSTONE: 'recalldeck_signed_out_v1',
  DECKS: 'recalldeck_decks_v1',
  ENTITLEMENTS: 'recalldeck_entitlements_v1',
  PENDING_UNLOCKS: 'recalldeck_pending_unlocks_v1',
  STUDY_LOG: 'recalldeck_study_log_v1',
  LEGACY_OWNER: 'recalldeck_legacy_owner_v1',
  LEGACY_SETTLED: 'recalldeck_legacy_settled_v1',
  LEGACY_CLAIM_DISMISSED: 'recalldeck_legacy_claim_dismissed_v1',
  FEEDBACK: 'recalldeck_feedback_v1',
};

const SIGNED_OUT_COOKIE = 'recalldeck_signed_out_v1';
const AUTH_BROADCAST_CHANNEL = 'recalldeck_auth_v1';

let signedOutInMemory = false;

export type UserScopeInput = Pick<PiUserSession, 'uid' | 'username' | 'mode'> | string | null | undefined;

export function getUserStorageScope(user: UserScopeInput): string | null {
  if (!user) return null;
  if (typeof user === 'string') {
    const trimmed = user.trim();
    return trimmed ? `user:${encodeURIComponent(trimmed)}` : null;
  }
  if (user.mode === 'preview') {
    const uname = (user.username || user.uid || '').trim().toLowerCase();
    return uname ? `preview:${encodeURIComponent(uname)}` : null;
  }
  const uid = (user.uid || '').trim();
  if (uid) return `pi:${encodeURIComponent(uid)}`;
  const uname = (user.username || '').trim().toLowerCase();
  return uname ? `pi_user:${encodeURIComponent(uname)}` : null;
}

function scopedKey(baseKey: string, user?: UserScopeInput): string {
  const scope = getUserStorageScope(user);
  return scope ? `${baseKey}::${scope}` : baseKey;
}

function readSignedOutCookie(): boolean {
  try {
    if (typeof document === 'undefined' || typeof document.cookie !== 'string') return false;
    return document.cookie
      .split(';')
      .some((part) => part.trim() === `${SIGNED_OUT_COOKIE}=1`);
  } catch {
    return false;
  }
}

function writeSignedOutCookie(signedOut: boolean): void {
  try {
    if (typeof document === 'undefined') return;
    if (signedOut) {
      document.cookie = `${SIGNED_OUT_COOKIE}=1; path=/; SameSite=Lax`;
    } else {
      document.cookie = `${SIGNED_OUT_COOKIE}=; path=/; Max-Age=0; SameSite=Lax`;
    }
  } catch {
    // ignore cookie write errors
  }
}

function broadcastSignOut(): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      ch.postMessage({ type: 'sign_out', at: Date.now() });
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel errors
  }
}

/** Test helper to simulate a fresh tab without clearing browser storage/cookies. */
export function resetInMemoryAuthStateForTests(): void {
  signedOutInMemory = false;
}

function hasAnyLegacyUnscopedData(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return Boolean(
      localStorage.getItem(KEYS.DECKS) ||
        localStorage.getItem(KEYS.ENTITLEMENTS) ||
        localStorage.getItem(KEYS.PENDING_UNLOCKS) ||
        localStorage.getItem(KEYS.STUDY_LOG),
    );
  } catch {
    return false;
  }
}

function getLegacyOwnerScope(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(KEYS.LEGACY_OWNER) || null;
  } catch {
    return null;
  }
}

/** Marker stored in LEGACY_OWNER when the legacy data has no known owner. */
export const LEGACY_UNOWNED = '__unowned__';

function safeLocal(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

function readStoredSessionRaw(): PiUserSession | null {
  try {
    const raw = localStorage.getItem(KEYS.SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PiUserSession> | null;
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.username !== 'string' || !parsed.uid || !parsed.username) {
      return null;
    }
    return parsed as PiUserSession;
  } catch {
    return null;
  }
}

function isSignedOutMarked(): boolean {
  if (signedOutInMemory || readSignedOutCookie()) return true;
  const ss = safeSession();
  try {
    if (ss && ss.getItem(KEYS.SIGNED_OUT_TOMBSTONE) === '1') return true;
  } catch {
    // ignore
  }
  return false;
}

/**
 * Decide legacy ownership exactly once, from the session already stored when this
 * version first runs on the device.
 * - A stored, still signed-in session becomes the recorded legacy owner.
 * - If nobody was signed in (for example the previous user signed out before the
 *   update), the legacy data is recorded as unowned and is never auto-assigned to
 *   whoever signs in later. It stays separate and can only be claimed explicitly.
 * Once recorded, later sign-ins, sign-outs, or reloads never change the decision.
 */
export function decideLegacyOwnershipOnce(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (localStorage.getItem(KEYS.LEGACY_OWNER)) return;
    const stored = isSignedOutMarked() ? null : readStoredSessionRaw();
    const scope = stored ? getUserStorageScope(stored) : null;
    localStorage.setItem(KEYS.LEGACY_OWNER, scope || LEGACY_UNOWNED);
  } catch {
    // best effort
  }
}

function legacySettled(): boolean {
  try {
    return Boolean(localStorage.getItem(KEYS.LEGACY_SETTLED));
  } catch {
    return false;
  }
}

function markLegacySettled(scope: string): void {
  try {
    localStorage.setItem(KEYS.LEGACY_SETTLED, scope);
  } catch {
    // ignore
  }
}

function canInheritLegacyUnscopedData(user?: UserScopeInput): boolean {
  const scope = getUserStorageScope(user);
  if (!scope) return false;
  decideLegacyOwnershipOnce();
  const owner = getLegacyOwnerScope();
  if (owner === null || owner === LEGACY_UNOWNED || owner !== scope) return false;
  return !legacySettled();
}

function readLegacyJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function deckIdSignature(list: Deck[]): string {
  return list.map((d) => d.id).sort().join('|');
}

function isStarterDeckList(decks: Deck[]): boolean {
  return deckIdSignature(decks) === deckIdSignature(createStarterDecks(0));
}

/** Merge legacy decks into existing decks. Existing decks win on id conflicts; starter-only lists yield to legacy. */
export function mergeLegacyDecks(existing: Deck[], legacy: Deck[]): Deck[] {
  if (isStarterDeckList(existing)) {
    const legacyIds = new Set(legacy.map((d) => d.id));
    return [...legacy, ...existing.filter((d) => !legacyIds.has(d.id))];
  }
  const ids = new Set(existing.map((d) => d.id));
  return [...existing, ...legacy.filter((d) => !ids.has(d.id))];
}

export function mergeLegacyStudyLog(existing: StudyLogMap, legacy: StudyLogMap): StudyLogMap {
  const base = JSON.stringify(existing) === JSON.stringify(createStarterStudyLog()) ? {} : existing;
  const out: StudyLogMap = { ...legacy };
  for (const [day, count] of Object.entries(base)) {
    out[day] = Math.max(out[day] ?? 0, count);
  }
  return out;
}

const TIER_RANK: Record<string, number> = { free: 0, exam_pack: 1, term_pass: 2 };

/** Union of unlocks: never drops an existing legitimate unlock. */
export function mergeLegacyEntitlements(existing: UserEntitlements, legacy: UserEntitlements): UserEntitlements {
  const tier = (TIER_RANK[legacy.tier] ?? 0) > (TIER_RANK[existing.tier] ?? 0) ? legacy.tier : existing.tier;
  const expires = [existing.expiresAt, legacy.expiresAt].filter((n): n is number => typeof n === 'number');
  const unionById = <T extends { id: string }>(a: T[], b: T[]) => {
    const seen = new Set(a.map((x) => x.id));
    return [...a, ...b.filter((x) => !seen.has(x.id))];
  };
  return {
    tier,
    ...(expires.length ? { expiresAt: Math.max(...expires) } : {}),
    unlockedSquadCodes: Array.from(new Set([...existing.unlockedSquadCodes, ...legacy.unlockedSquadCodes])),
    certificates: unionById(existing.certificates, legacy.certificates),
    tips: unionById(existing.tips, legacy.tips),
  };
}

function readLegacyPending(): PendingPaymentUnlock[] {
  return [...readPendingFrom(safeLocal(), KEYS.PENDING_UNLOCKS), ...readPendingFrom(safeSession(), KEYS.PENDING_UNLOCKS)];
}

function unionPending(a: PendingPaymentUnlock[], b: PendingPaymentUnlock[]): PendingPaymentUnlock[] {
  const byTx = new Map<string, PendingPaymentUnlock>();
  for (const rec of [...a, ...b]) if (!byTx.has(rec.piTxRef)) byTx.set(rec.piTxRef, rec);
  return Array.from(byTx.values());
}

/**
 * For the recorded legacy owner: merge legacy data into whatever is already in the
 * owner's scoped keys (including auto-written starter data), once.
 */
function settleLegacyForOwner(user: UserScopeInput): void {
  const scope = getUserStorageScope(user);
  if (!scope || !canInheritLegacyUnscopedData(user)) return;

  const scopedDecksRaw = (() => {
    try {
      return localStorage.getItem(scopedKey(KEYS.DECKS, user));
    } catch {
      return null;
    }
  })();
  const legacyDecks = readLegacyJson<Deck[]>(KEYS.DECKS);
  if (Array.isArray(legacyDecks)) {
    let existing: Deck[] | null = null;
    if (scopedDecksRaw) {
      try {
        const parsed = JSON.parse(scopedDecksRaw) as Deck[];
        if (Array.isArray(parsed)) existing = parsed;
      } catch {
        existing = null;
      }
    }
    if (scopedDecksRaw && existing === null) return; // unreadable scoped data: never overwrite
    saveDecks(existing ? mergeLegacyDecks(existing, legacyDecks) : legacyDecks, user);
  }

  let legacyEntRaw: string | null = null;
  try {
    legacyEntRaw = localStorage.getItem(KEYS.ENTITLEMENTS);
  } catch {
    legacyEntRaw = null;
  }
  if (legacyEntRaw) {
    try {
      const legacyEnt = parseEntitlementsRaw(legacyEntRaw);
      const scopedRaw = localStorage.getItem(scopedKey(KEYS.ENTITLEMENTS, user));
      saveEntitlements(scopedRaw ? mergeLegacyEntitlements(parseEntitlementsRaw(scopedRaw), legacyEnt) : legacyEnt, user);
    } catch {
      // ignore
    }
  }

  const legacyLog = readLegacyJson<StudyLogMap>(KEYS.STUDY_LOG);
  if (legacyLog && typeof legacyLog === 'object') {
    const scopedLog = readLegacyJson<StudyLogMap>(scopedKey(KEYS.STUDY_LOG, user));
    saveStudyLog(scopedLog && typeof scopedLog === 'object' ? mergeLegacyStudyLog(scopedLog, legacyLog) : legacyLog, user);
  }

  const legacyPending = readLegacyPending();
  if (legacyPending.length) {
    const key = scopedKey(KEYS.PENDING_UNLOCKS, user);
    const scopedPending = [...readPendingFrom(safeLocal(), key), ...readPendingFrom(safeSession(), key)];
    savePendingPaymentUnlocks(unionPending(scopedPending, legacyPending), user);
  }

  markLegacySettled(scope);
}

/** True when unowned legacy data from before the update is waiting and this signed-in user may claim it. */
export function hasClaimableLegacyData(user?: UserScopeInput): boolean {
  const scope = getUserStorageScope(user);
  if (!scope) return false;
  decideLegacyOwnershipOnce();
  if (getLegacyOwnerScope() !== LEGACY_UNOWNED) return false;
  if (legacySettled()) return false;
  try {
    const dismissed = JSON.parse(localStorage.getItem(KEYS.LEGACY_CLAIM_DISMISSED) || '[]') as unknown;
    if (Array.isArray(dismissed) && dismissed.includes(scope)) return false;
  } catch {
    // ignore
  }
  return hasAnyLegacyUnscopedData();
}

/** Hide the claim offer for this user only. The legacy data stays stored separately. */
export function dismissLegacyClaim(user?: UserScopeInput): void {
  const scope = getUserStorageScope(user);
  if (!scope) return;
  try {
    const dismissed = JSON.parse(localStorage.getItem(KEYS.LEGACY_CLAIM_DISMISSED) || '[]') as unknown;
    const list = Array.isArray(dismissed) ? dismissed.filter((x) => typeof x === 'string') : [];
    if (!list.includes(scope)) list.push(scope);
    localStorage.setItem(KEYS.LEGACY_CLAIM_DISMISSED, JSON.stringify(list));
  } catch {
    // ignore
  }
}

export interface LegacyClaimResult {
  ok: boolean;
  decks: Deck[];
  entitlements: UserEntitlements;
  studyLog: StudyLogMap;
  pendingUnlocks: PendingPaymentUnlock[];
  error?: string;
}

/**
 * Explicitly claim unowned legacy data for the signed-in user, merging it into
 * whatever that user already has. The original legacy copies are left untouched.
 */
export function claimLegacyData(user: UserScopeInput): LegacyClaimResult {
  const snapshot = () => ({
    decks: loadDecks(user),
    entitlements: loadEntitlements(user),
    studyLog: loadStudyLog(user),
    pendingUnlocks: loadPendingPaymentUnlocks(user),
  });
  const scope = getUserStorageScope(user);
  if (!scope || !hasClaimableLegacyData(user)) {
    return { ok: false, ...snapshot(), error: 'There is no unclaimed data from before the update for this account.' };
  }
  const current = snapshot();

  const legacyDecks = readLegacyJson<Deck[]>(KEYS.DECKS);
  let legacyEntRaw: string | null = null;
  try {
    legacyEntRaw = localStorage.getItem(KEYS.ENTITLEMENTS);
  } catch {
    legacyEntRaw = null;
  }
  const legacyLog = readLegacyJson<StudyLogMap>(KEYS.STUDY_LOG);
  const legacyPending = readLegacyPending();

  const decks = Array.isArray(legacyDecks) ? mergeLegacyDecks(current.decks, legacyDecks) : current.decks;
  let entitlements = current.entitlements;
  if (legacyEntRaw) {
    try {
      entitlements = mergeLegacyEntitlements(current.entitlements, parseEntitlementsRaw(legacyEntRaw));
    } catch {
      // ignore unreadable legacy entitlements
    }
  }
  const studyLog =
    legacyLog && typeof legacyLog === 'object' ? mergeLegacyStudyLog(current.studyLog, legacyLog) : current.studyLog;
  const pendingUnlocks = unionPending(current.pendingUnlocks, legacyPending);

  const okDecks = saveDecks(decks, user);
  const okEnt = saveEntitlements(entitlements, user);
  const okLog = saveStudyLog(studyLog, user);
  const pend = legacyPending.length ? savePendingPaymentUnlocks(pendingUnlocks, user) : { localOk: true, sessionOk: true };
  if (!okDecks || !okEnt || !okLog || !(pend.localOk || pend.sessionOk)) {
    return {
      ok: false,
      ...current,
      error:
        'Could not save the earlier data on this device. Storage may be full. The earlier data is still kept separately.',
    };
  }
  try {
    localStorage.setItem(KEYS.LEGACY_OWNER, scope);
  } catch {
    // ignore
  }
  markLegacySettled(scope);
  return { ok: true, decks, entitlements, studyLog, pendingUnlocks };
}


function getSessionStorage(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function todayKey(now = Date.now()): string {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function generateShareCode(title: string): string {
  const prefix = title
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4)
    .padEnd(4, 'X');
  const rand = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, '7');
  return `RD-${prefix}-${rand}`;
}

export function createStarterDecks(now = Date.now()): Deck[] {
  const dayMs = 86_400_000;
  return [
    {
      id: 'deck-anat-101',
      title: 'Anatomy & Physiology Sprint',
      subject: 'Biology · Exam Prep',
      authorHandle: '@maya_med',
      shareCode: 'RD-ANAT-7K2P',
      examDate: new Date(now + 10 * dayMs).toISOString().slice(0, 10),
      createdAt: now - 5 * dayMs,
      updatedAt: now - dayMs,
      cards: [
        {
          id: 'anat-1',
          front: 'Which structure acts as the natural pacemaker of the human heart?',
          back: 'Sinoatrial (SA) node in the right atrium',
          kind: 'basic',
          schedule: createNewCardSchedule(now),
        },
        {
          id: 'anat-2',
          front: 'The _____ carries oxygenated blood from the left ventricle to systemic circulation.',
          back: 'aorta',
          kind: 'cloze',
          schedule: {
            state: 'review',
            stability: 6.5,
            difficulty: 4.2,
            reps: 3,
            lapses: 0,
            dueAt: now - 3600_000,
            lastReviewedAt: now - 3 * dayMs,
          },
        },
        {
          id: 'anat-3',
          front: 'What is the primary role of myelin sheaths on neuronal axons?',
          back: 'Insulate the axon and speed up saltatory conduction of action potentials',
          kind: 'basic',
          schedule: createNewCardSchedule(now),
        },
        {
          id: 'anat-4',
          front: 'Difference between sympathetic and parasympathetic nervous systems?',
          back: 'Sympathetic drives fight-or-flight arousal; parasympathetic drives rest-and-digest recovery',
          kind: 'basic',
          schedule: {
            state: 'review',
            stability: 9.0,
            difficulty: 3.8,
            reps: 4,
            lapses: 0,
            dueAt: now + 4 * dayMs,
            lastReviewedAt: now - dayMs,
          },
        },
        {
          id: 'anat-5',
          front: 'Gas exchange in the lungs happens across the thin walls of the _____.',
          back: 'alveoli',
          kind: 'cloze',
          schedule: createNewCardSchedule(now),
        },
      ],
    },
    {
      id: 'deck-web-201',
      title: 'Web Systems & TypeScript Core',
      subject: 'Computer Science',
      authorHandle: '@dev_kyle',
      shareCode: 'RD-WEBS-4M9Q',
      createdAt: now - 3 * dayMs,
      updatedAt: now - 12 * 3600_000,
      cards: [
        {
          id: 'web-1',
          front: 'Why does HTTP/3 use QUIC over UDP instead of TCP?',
          back: 'Eliminates TCP head-of-line blocking across streams and speeds up connection handshakes',
          kind: 'basic',
          schedule: createNewCardSchedule(now),
        },
        {
          id: 'web-2',
          front: 'In TypeScript, what is the difference between unknown and any?',
          back: 'unknown requires type narrowing before use (type-safe); any disables type checking completely',
          kind: 'basic',
          schedule: {
            state: 'review',
            stability: 12.0,
            difficulty: 3.5,
            reps: 5,
            lapses: 0,
            dueAt: now + 6 * dayMs,
            lastReviewedAt: now - dayMs,
          },
        },
        {
          id: 'web-3',
          front: 'The _____ header prevents browsers from MIME-sniffing a response away from its declared Content-Type.',
          back: 'X-Content-Type-Options: nosniff',
          kind: 'cloze',
          schedule: createNewCardSchedule(now),
        },
      ],
    },
  ];
}

export function createStarterStudyLog(now = Date.now()): StudyLogMap {
  const log: StudyLogMap = {};
  const dayMs = 86_400_000;
  const counts = [0, 8, 14, 6, 0, 12, 18, 9, 15, 22, 11, 7, 16, 10];
  for (let i = 0; i < counts.length; i++) {
    const k = todayKey(now - i * dayMs);
    if (counts[i] > 0) log[k] = counts[i];
  }
  return log;
}

export function computeStreak(log: StudyLogMap, now = Date.now()): number {
  const dayMs = 86_400_000;
  let streak = 0;
  for (let i = 0; i < 365; i++) {
    const k = todayKey(now - i * dayMs);
    if ((log[k] ?? 0) > 0) {
      streak++;
    } else if (i === 0) {
      // Today hasn't been studied yet — check yesterday before breaking
      continue;
    } else {
      break;
    }
  }
  return streak;
}

export function loadSession(): PiUserSession | null {
  decideLegacyOwnershipOnce();
  if (signedOutInMemory || readSignedOutCookie()) {
    return null;
  }
  try {
    const ss = getSessionStorage();
    if (ss && ss.getItem(KEYS.SIGNED_OUT_TOMBSTONE) === '1') {
      return null;
    }
  } catch {
    // ignore sessionStorage read errors
  }
  try {
    const raw = localStorage.getItem(KEYS.SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PiUserSession> | null;
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.username !== 'string' || !parsed.uid || !parsed.username) {
      return null;
    }
    return parsed as PiUserSession;
  } catch {
    return null;
  }
}

/**
 * Subscribe to cross-tab sign-out events (BroadcastChannel + storage event).
 * Works across open tabs even if localStorage / sessionStorage fail.
 */
export function subscribeSignOut(onSignOut: () => void): () => void {
  const cleanups: Array<() => void> = [];

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
      const handler = (ev: MessageEvent) => {
        if (ev.data && typeof ev.data === 'object' && (ev.data as { type?: string }).type === 'sign_out') {
          signedOutInMemory = true;
          onSignOut();
        }
      };
      ch.addEventListener('message', handler);
      cleanups.push(() => {
        ch.removeEventListener('message', handler);
        ch.close();
      });
    }
  } catch {
    // ignore
  }

  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const storageHandler = (ev: StorageEvent) => {
        if (ev.key === KEYS.SESSION && !ev.newValue) {
          signedOutInMemory = true;
          onSignOut();
        }
      };
      window.addEventListener('storage', storageHandler);
      cleanups.push(() => window.removeEventListener('storage', storageHandler));
    }
  } catch {
    // ignore
  }

  return () => {
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * Returns true only when the write (or removal) actually reached localStorage.
 * On sign-out (session === null), persists sign-out across tabs using:
 * 1. in-memory tombstone,
 * 2. sessionStorage tombstone,
 * 3. origin-wide cookie tombstone (shared across tabs even when Web Storage fails),
 * 4. BroadcastChannel notification to open tabs,
 * 5. localStorage removal with "" overwrite fallback.
 */
export function saveSession(session: PiUserSession | null): boolean {
  const ss = getSessionStorage();
  if (!session) {
    // Record legacy ownership once, from the session stored before this sign-out, if not decided yet.
    decideLegacyOwnershipOnce();

    signedOutInMemory = true;
    writeSignedOutCookie(true);
    try {
      ss?.setItem(KEYS.SIGNED_OUT_TOMBSTONE, '1');
    } catch {
      // best effort tombstone
    }
    broadcastSignOut();

    let cleared = false;
    try {
      localStorage.removeItem(KEYS.SESSION);
      const remaining = localStorage.getItem(KEYS.SESSION);
      cleared = !remaining;
    } catch {
      cleared = false;
    }

    if (!cleared) {
      try {
        localStorage.setItem(KEYS.SESSION, '');
        const remaining = localStorage.getItem(KEYS.SESSION);
        cleared = !remaining;
      } catch {
        cleared = false;
      }
    }

    return cleared;
  }

  // Decide legacy ownership before a new session replaces whatever was stored.
  decideLegacyOwnershipOnce();
  signedOutInMemory = false;
  writeSignedOutCookie(false);
  try {
    ss?.removeItem(KEYS.SIGNED_OUT_TOMBSTONE);
  } catch {
    // best effort clear tombstone
  }

  try {
    localStorage.setItem(KEYS.SESSION, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function loadDecks(user?: UserScopeInput): Deck[] {
  if (user) settleLegacyForOwner(user);
  const key = scopedKey(KEYS.DECKS, user);
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as Deck[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Unreadable stored data: show starters in memory but never overwrite what is stored.
    return createStarterDecks();
  }

  // If this user has no scoped decks yet, inherit legacy unscoped decks ONLY if this exact user owned them.
  if (!raw && user && canInheritLegacyUnscopedData(user)) {
    try {
      const legacyRaw = localStorage.getItem(KEYS.DECKS);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Deck[];
        if (Array.isArray(parsed)) {
          saveDecks(parsed, user);
          return parsed;
        }
      }
    } catch {
      // ignore corrupted legacy data
    }
  }

  const starters = createStarterDecks();
  if (!raw) saveDecks(starters, user);
  return starters;
}

/**
 * Persist decks. Returns true only when the write succeeded.
 * On failure (for example a QuotaExceededError) the previously stored decks are left untouched,
 * because localStorage.setItem is atomic: a failed write does not change the stored value.
 */
export function saveDecks(decks: Deck[], user?: UserScopeInput): boolean {
  try {
    localStorage.setItem(scopedKey(KEYS.DECKS, user), JSON.stringify(decks));
    return true;
  } catch {
    return false;
  }
}

export const DECK_SAVE_FAILED_MESSAGE =
  'Could not save your decks on this device. Storage may be full. Nothing was changed, and your existing decks are still saved. Delete a deck you no longer need, then try again.';

export const ENTITLEMENT_SAVE_FAILED_MESSAGE =
  'Your payment was recorded, but device storage is full so the unlock could not be saved yet. Delete a deck to free space and tap "Retry unlock" — you will not be charged again.';

export function formatPendingSaveFailedMessage(piTxRef: string): string {
  return `Device storage blocked saving both your unlock and pending recovery record (Ref: ${piTxRef}). Do not reload this page yet — note this reference, delete a deck to free space, and tap "Retry unlock" in this tab.`;
}

/**
 * Compute the next deck list and write it before anything is shown as saved.
 * On a failed write the caller keeps `existing` unchanged.
 */
export function commitDecks(
  existing: Deck[],
  update: Deck[] | ((prev: Deck[]) => Deck[]),
  user?: UserScopeInput,
): { ok: true; decks: Deck[] } | { ok: false; decks: Deck[]; error: string } {
  const next = typeof update === 'function' ? update(existing) : update;
  if (!saveDecks(next, user)) return { ok: false, decks: existing, error: DECK_SAVE_FAILED_MESSAGE };
  return { ok: true, decks: next };
}

function parseEntitlementsRaw(raw: string): UserEntitlements {
  const parsed = JSON.parse(raw) as Partial<UserEntitlements>;
  return {
    tier: parsed.tier === 'exam_pack' || parsed.tier === 'term_pass' ? parsed.tier : 'free',
    expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : undefined,
    unlockedSquadCodes: Array.isArray(parsed.unlockedSquadCodes) ? parsed.unlockedSquadCodes : [],
    certificates: Array.isArray(parsed.certificates) ? parsed.certificates : [],
    tips: Array.isArray(parsed.tips) ? parsed.tips : [],
  };
}

export function loadEntitlements(user?: UserScopeInput): UserEntitlements {
  if (user) settleLegacyForOwner(user);
  const key = scopedKey(KEYS.ENTITLEMENTS, user);
  try {
    const raw = localStorage.getItem(key);
    if (raw) return parseEntitlementsRaw(raw);
  } catch {
    // ignore
  }

  if (user && canInheritLegacyUnscopedData(user)) {
    try {
      const legacyRaw = localStorage.getItem(KEYS.ENTITLEMENTS);
      if (legacyRaw) {
        const migrated = parseEntitlementsRaw(legacyRaw);
        saveEntitlements(migrated, user);
        return migrated;
      }
    } catch {
      // ignore
    }
  }

  return {
    tier: 'free',
    unlockedSquadCodes: [],
    certificates: [],
    tips: [],
  };
}

export function saveEntitlements(ent: UserEntitlements, user?: UserScopeInput): boolean {
  try {
    localStorage.setItem(scopedKey(KEYS.ENTITLEMENTS, user), JSON.stringify(ent));
    return true;
  } catch {
    return false;
  }
}

function isValidPendingUnlock(item: unknown): item is PendingPaymentUnlock {
  if (!item || typeof item !== 'object') return false;
  const r = item as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    typeof r.sku === 'string' &&
    typeof r.piTotal === 'string' &&
    typeof r.piTxRef === 'string' &&
    typeof r.recordedAt === 'number'
  );
}

function readPendingFrom(storage: Storage | null, key: string): PendingPaymentUnlock[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isValidPendingUnlock) : [];
  } catch {
    return [];
  }
}

function writePendingTo(storage: Storage | null, key: string, records: PendingPaymentUnlock[]): boolean {
  if (!storage) return false;
  try {
    if (records.length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(records));
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Load recoverable pending payment unlock records from localStorage and sessionStorage,
 * scoped to the active Pi user and deduplicated by piTxRef.
 */
export function loadPendingPaymentUnlocks(user?: UserScopeInput): PendingPaymentUnlock[] {
  if (user) settleLegacyForOwner(user);
  const key = scopedKey(KEYS.PENDING_UNLOCKS, user);
  let ls: Storage | null = null;
  try {
    ls = typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    ls = null;
  }
  const ss = getSessionStorage();
  const combined = [...readPendingFrom(ls, key), ...readPendingFrom(ss, key)];

  if (combined.length === 0 && user && canInheritLegacyUnscopedData(user)) {
    const legacy = [...readPendingFrom(ls, KEYS.PENDING_UNLOCKS), ...readPendingFrom(ss, KEYS.PENDING_UNLOCKS)];
    if (legacy.length > 0) {
      combined.push(...legacy);
      savePendingPaymentUnlocks(legacy, user);
    }
  }

  const byTx = new Map<string, PendingPaymentUnlock>();
  for (const rec of combined) {
    if (!byTx.has(rec.piTxRef)) byTx.set(rec.piTxRef, rec);
  }
  return Array.from(byTx.values()).sort((a, b) => b.recordedAt - a.recordedAt);
}

export function savePendingPaymentUnlocks(
  records: PendingPaymentUnlock[],
  user?: UserScopeInput,
): { localOk: boolean; sessionOk: boolean } {
  const key = scopedKey(KEYS.PENDING_UNLOCKS, user);
  let ls: Storage | null = null;
  try {
    ls = typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    ls = null;
  }
  const localOk = writePendingTo(ls, key, records);
  const sessionOk = writePendingTo(getSessionStorage(), key, records);
  return { localOk, sessionOk };
}

export function upsertPendingPaymentUnlock(
  record: PendingPaymentUnlock,
  inMemory?: PendingPaymentUnlock[],
  user?: UserScopeInput,
): { records: PendingPaymentUnlock[]; localOk: boolean; sessionOk: boolean } {
  const base = inMemory ?? loadPendingPaymentUnlocks(user);
  const next = [record, ...base.filter((r) => r.piTxRef !== record.piTxRef)];
  const { localOk, sessionOk } = savePendingPaymentUnlocks(next, user);
  return { records: next, localOk, sessionOk };
}

export function removePendingPaymentUnlock(
  piTxRef: string,
  inMemory?: PendingPaymentUnlock[],
  user?: UserScopeInput,
): { records: PendingPaymentUnlock[]; localOk: boolean; sessionOk: boolean } {
  const base = inMemory ?? loadPendingPaymentUnlocks(user);
  const next = base.filter((r) => r.piTxRef !== piTxRef);
  const { localOk, sessionOk } = savePendingPaymentUnlocks(next, user);
  return { records: next, localOk, sessionOk };
}

export function loadStudyLog(user?: UserScopeInput): StudyLogMap {
  if (user) settleLegacyForOwner(user);
  const key = scopedKey(KEYS.STUDY_LOG, user);
  try {
    const raw = localStorage.getItem(key);
    if (raw) return JSON.parse(raw) as StudyLogMap;
  } catch {
    // ignore
  }

  if (user && canInheritLegacyUnscopedData(user)) {
    try {
      const legacyRaw = localStorage.getItem(KEYS.STUDY_LOG);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as StudyLogMap;
        saveStudyLog(parsed, user);
        return parsed;
      }
    } catch {
      // ignore
    }
  }

  const starter = createStarterStudyLog();
  saveStudyLog(starter, user);
  return starter;
}

export function saveStudyLog(log: StudyLogMap, user?: UserScopeInput): boolean {
  try {
    localStorage.setItem(scopedKey(KEYS.STUDY_LOG, user), JSON.stringify(log));
    return true;
  } catch {
    return false;
  }
}

/** Save support feedback. Returns false when it could not be stored. */
export function saveFeedback(entry: unknown): boolean {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEYS.FEEDBACK) || '[]') as unknown;
    const existing = Array.isArray(parsed) ? parsed : [];
    localStorage.setItem(KEYS.FEEDBACK, JSON.stringify([entry, ...existing].slice(0, 20)));
    return true;
  } catch {
    return false;
  }
}
