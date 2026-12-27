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
  LEGACY_MERGE_PROGRESS: 'recalldeck_legacy_merge_progress_v1',
  LEGACY_CLAIM_DISMISSED: 'recalldeck_legacy_claim_dismissed_v1',
  LEGACY_CLAIMANT: 'recalldeck_legacy_claimant_v1',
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
  const read = readLegacyOwnerSafe();
  return read.ok ? read.owner : null;
}

/** Owner marker, distinguishing "not recorded" from "storage could not be read". */
function readLegacyOwnerSafe(): { ok: true; owner: string | null } | { ok: false } {
  try {
    if (typeof localStorage === 'undefined') return { ok: false };
    return { ok: true, owner: localStorage.getItem(KEYS.LEGACY_OWNER) || null };
  } catch {
    return { ok: false };
  }
}

/** Account that started claiming unowned legacy data, if any. Read errors are reported, not hidden. */
function readLegacyClaimant(): { ok: true; claimant: string | null } | { ok: false } {
  try {
    if (typeof localStorage === 'undefined') return { ok: false };
    return { ok: true, claimant: localStorage.getItem(KEYS.LEGACY_CLAIMANT) || null };
  } catch {
    return { ok: false };
  }
}

/**
 * Reserve unowned legacy data for one account before any of it is moved.
 * Returns true only when the reservation is confirmed stored for this account.
 * Once reserved, only that account may continue or retry the claim.
 */
function reserveLegacyClaim(scope: string): boolean {
  const current = readLegacyClaimant();
  if (!current.ok) return false;
  if (current.claimant === scope) return true;
  if (current.claimant) return false;
  try {
    localStorage.setItem(KEYS.LEGACY_CLAIMANT, scope);
  } catch {
    return false;
  }
  const after = readLegacyClaimant();
  return after.ok && after.claimant === scope;
}

/** Write the legacy owner marker and confirm it was stored. */
function writeLegacyOwner(scope: string): boolean {
  try {
    localStorage.setItem(KEYS.LEGACY_OWNER, scope);
  } catch {
    return false;
  }
  const after = readLegacyOwnerSafe();
  return after.ok && after.owner === scope;
}

function readLegacySettledSafe(): { ok: true; settled: string | null } | { ok: false } {
  try {
    if (typeof localStorage === 'undefined') return { ok: false };
    return { ok: true, settled: localStorage.getItem(KEYS.LEGACY_SETTLED) || null };
  } catch {
    return { ok: false };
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

function markLegacySettled(scope: string): boolean {
  try {
    localStorage.setItem(KEYS.LEGACY_SETTLED, scope);
    return true;
  } catch {
    return false;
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

function unionPending(a: PendingPaymentUnlock[], b: PendingPaymentUnlock[]): PendingPaymentUnlock[] {
  const byTx = new Map<string, PendingPaymentUnlock>();
  for (const rec of [...a, ...b]) if (!byTx.has(rec.piTxRef)) byTx.set(rec.piTxRef, rec);
  return Array.from(byTx.values());
}

type LegacyPart = 'decks' | 'entitlements' | 'studyLog' | 'pending';
const LEGACY_PARTS: LegacyPart[] = ['decks', 'entitlements', 'studyLog', 'pending'];

interface LegacyMergeProgress {
  scope: string;
  done: LegacyPart[];
  /** Exact JSON written to each scoped key by the merge, used to tell whether the user changed it since. */
  written: Partial<Record<LegacyPart, string>>;
}

function legacyProgressKey(scope: string): string {
  return `${KEYS.LEGACY_MERGE_PROGRESS}::${scope}`;
}

function readLegacyProgressChecked(scope: string): { ok: true; progress: LegacyMergeProgress } | { ok: false } {
  const empty: LegacyMergeProgress = { scope, done: [], written: {} };
  let raw: string | null;
  try {
    raw = localStorage.getItem(legacyProgressKey(scope));
  } catch {
    return { ok: false };
  }
  try {
    if (!raw) return { ok: true, progress: empty };
    // A stored record that cannot be understood is corrupt, not empty. Treating it as empty
    // would forget which parts were already merged and could merge finished parts again.
    const parsed = JSON.parse(raw) as Partial<LegacyMergeProgress> | null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false };
    if (parsed.scope !== scope) return { ok: false };
    if (!Array.isArray(parsed.done)) return { ok: false };
    if (parsed.written !== undefined && (!parsed.written || typeof parsed.written !== 'object' || Array.isArray(parsed.written))) {
      return { ok: false };
    }
    return {
      ok: true,
      progress: {
        scope,
        done: parsed.done.filter((p): p is LegacyPart => LEGACY_PARTS.includes(p as LegacyPart)),
        written: parsed.written ?? {},
      },
    };
  } catch {
    return { ok: false };
  }
}

function writeLegacyProgress(progress: LegacyMergeProgress): boolean {
  try {
    localStorage.setItem(legacyProgressKey(progress.scope), JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}

function clearLegacyProgress(scope: string): void {
  try {
    localStorage.removeItem(legacyProgressKey(scope));
  } catch {
    // ignore
  }
}

function readRawSafe(key: string): { ok: true; raw: string | null } | { ok: false } {
  try {
    return { ok: true, raw: localStorage.getItem(key) };
  } catch {
    return { ok: false };
  }
}

function parseJsonSafe(raw: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

type PartOutcome =
  | { status: 'done'; written?: string }
  | { status: 'skip' } // nothing legacy to merge for this part
  | { status: 'failed' };

/**
 * Merge one legacy part into the owner's scoped key.
 * `priorWritten` is the JSON a previous partial attempt wrote for this part, if recorded.
 */
function mergeLegacyPart(part: LegacyPart, user: UserScopeInput, priorWritten: string | undefined): PartOutcome {
  if (part === 'decks') {
    const legacy = readRawSafe(KEYS.DECKS);
    if (!legacy.ok) return { status: 'failed' };
    if (!legacy.raw) return { status: 'skip' };
    const legacyParsed = parseJsonSafe(legacy.raw);
    if (!legacyParsed.ok || !Array.isArray(legacyParsed.value)) return { status: 'skip' }; // unreadable legacy: nothing usable
    const legacyDecks = legacyParsed.value as Deck[];
    const scopedKeyName = scopedKey(KEYS.DECKS, user);
    const scoped = readRawSafe(scopedKeyName);
    if (!scoped.ok) return { status: 'failed' };
    let existing: Deck[] | null = null;
    if (scoped.raw) {
      const parsed = parseJsonSafe(scoped.raw);
      if (!parsed.ok || !Array.isArray(parsed.value)) return { status: 'failed' }; // unreadable scoped data: never overwrite
      existing = parsed.value as Deck[];
    }
    let next: Deck[];
    if (!existing) {
      next = legacyDecks;
    } else if (priorWritten !== undefined && scoped.raw !== priorWritten) {
      // The user changed their decks after the earlier partial merge: keep their edits and
      // deletions, and only add legacy decks that are not already present.
      // The earlier attempt already merged every legacy deck, so anything missing now was
      // deleted by the user. Keep the user's current decks exactly as they are.
      next = existing;
    } else {
      next = mergeLegacyDecks(existing, legacyDecks);
    }
    const json = JSON.stringify(next);
    if (scoped.raw === json) return { status: 'done', written: json };
    if (!saveDecks(next, user)) return { status: 'failed' };
    return { status: 'done', written: json };
  }

  if (part === 'entitlements') {
    const legacy = readRawSafe(KEYS.ENTITLEMENTS);
    if (!legacy.ok) return { status: 'failed' };
    if (!legacy.raw) return { status: 'skip' };
    const legacyParsed = parseJsonSafe(legacy.raw);
    if (!legacyParsed.ok || !legacyParsed.value || typeof legacyParsed.value !== 'object') return { status: 'skip' };
    let legacyEnt: UserEntitlements;
    try {
      legacyEnt = parseEntitlementsRaw(legacy.raw);
    } catch {
      return { status: 'skip' };
    }
    const scoped = readRawSafe(scopedKey(KEYS.ENTITLEMENTS, user));
    if (!scoped.ok) return { status: 'failed' };
    let next = legacyEnt;
    if (scoped.raw) {
      const parsed = parseJsonSafe(scoped.raw);
      if (!parsed.ok) return { status: 'failed' }; // unreadable scoped entitlements: never overwrite
      try {
        next = mergeLegacyEntitlements(parseEntitlementsRaw(scoped.raw), legacyEnt);
      } catch {
        return { status: 'failed' };
      }
    }
    const json = JSON.stringify(next);
    if (scoped.raw === json) return { status: 'done', written: json };
    if (!saveEntitlements(next, user)) return { status: 'failed' };
    return { status: 'done', written: json };
  }

  if (part === 'studyLog') {
    const legacy = readRawSafe(KEYS.STUDY_LOG);
    if (!legacy.ok) return { status: 'failed' };
    if (!legacy.raw) return { status: 'skip' };
    const legacyParsed = parseJsonSafe(legacy.raw);
    if (!legacyParsed.ok || !legacyParsed.value || typeof legacyParsed.value !== 'object' || Array.isArray(legacyParsed.value)) {
      return { status: 'skip' };
    }
    const legacyLog = legacyParsed.value as StudyLogMap;
    const scoped = readRawSafe(scopedKey(KEYS.STUDY_LOG, user));
    if (!scoped.ok) return { status: 'failed' };
    let next = legacyLog;
    if (scoped.raw) {
      const parsed = parseJsonSafe(scoped.raw);
      if (parsed.ok && parsed.value && typeof parsed.value === 'object' && !Array.isArray(parsed.value)) {
        next = mergeLegacyStudyLog(parsed.value as StudyLogMap, legacyLog);
      }
    }
    const json = JSON.stringify(next);
    if (scoped.raw === json) return { status: 'done', written: json };
    if (!saveStudyLog(next, user)) return { status: 'failed' };
    return { status: 'done', written: json };
  }

  // pending
  const legacyLocal = readPendingChecked(safeLocal(), KEYS.PENDING_UNLOCKS);
  const legacySession = readPendingChecked(safeSession(), KEYS.PENDING_UNLOCKS);
  if (!legacyLocal.ok || !legacySession.ok) return { status: 'failed' };
  const legacyPending = [...legacyLocal.records, ...legacySession.records];
  if (!legacyPending.length) return { status: 'skip' };
  const key = scopedKey(KEYS.PENDING_UNLOCKS, user);
  const scopedLocal = readPendingChecked(safeLocal(), key);
  const scopedSession = readPendingChecked(safeSession(), key);
  if (!scopedLocal.ok || !scopedSession.ok) return { status: 'failed' };
  const scopedPending = [...scopedLocal.records, ...scopedSession.records];
  const next = unionPending(scopedPending, legacyPending);
  const res = savePendingPaymentUnlocks(next, user);
  // Only local storage survives closing the tab or clearing session storage.
  if (!res.localOk) return { status: 'failed' };
  return { status: 'done', written: JSON.stringify(next) };
}



function legacyKeysForPart(part: LegacyPart): string[] {
  if (part === 'decks') return [KEYS.DECKS];
  if (part === 'entitlements') return [KEYS.ENTITLEMENTS];
  if (part === 'studyLog') return [KEYS.STUDY_LOG];
  return [KEYS.PENDING_UNLOCKS];
}

/**
 * Remove the unscoped legacy copy of one part that was already merged. Removing frees space,
 * so it works even when storage is full. Returns true when no legacy copy of the part remains.
 */
function retireLegacyPart(part: LegacyPart): boolean {
  let gone = true;
  for (const key of legacyKeysForPart(part)) {
    try {
      localStorage.removeItem(key);
    } catch {
      // checked below
    }
    const left = readRawSafe(key);
    if (!left.ok || left.raw) gone = false;
    if (part === 'pending') {
      const ss = safeSession();
      try {
        ss?.removeItem(key);
      } catch {
        // checked below
      }
      try {
        if (ss?.getItem(key)) gone = false;
      } catch {
        gone = false;
      }
    }
  }
  return gone;
}

/**
 * Merge legacy data into the signed-in user's scoped keys, part by part.
 * Each part is recorded as done only after its own write succeeds. Parts that failed are
 * retried on the next load; parts already done are not merged again, so a retry never
 * duplicates data or brings back items the user deleted after a partial merge.
 * Returns true only when every part is done (the caller then marks the legacy data settled).
 */
function mergeLegacyPartsWithProgress(scope: string, user: UserScopeInput): boolean {
  const progressRead = readLegacyProgressChecked(scope);
  // If the record of finished parts cannot be read, merging could repeat finished parts
  // and bring back deleted items. Treat it as not finished and retry later.
  if (!progressRead.ok) return false;
  const progress = progressRead.progress;
  const completedNow: LegacyPart[] = [];
  let allDone = true;
  let progressPersisted = true;
  for (const part of LEGACY_PARTS) {
    if (progress.done.includes(part)) continue;
    const outcome = mergeLegacyPart(part, user, progress.written[part]);
    if (outcome.status === 'failed') {
      allDone = false;
      continue;
    }
    progress.done.push(part);
    completedNow.push(part);
    if (outcome.status === 'done' && outcome.written !== undefined) progress.written[part] = outcome.written;
    progressPersisted = writeLegacyProgress(progress);
  }
  const everyPartDone = LEGACY_PARTS.every((p) => progress.done.includes(p));
  if (!progressPersisted && completedNow.length > 0) {
    // A later part may have failed to record progress; try once more with the full picture.
    progressPersisted = writeLegacyProgress(progress);
  }
  if (!progressPersisted && completedNow.length > 0) {
    // The progress record could not be stored (for example storage is full). Retire the legacy
    // copies of the parts merged in this attempt, so a later retry cannot merge them again and
    // bring back items the user deleted. Parts finished in earlier attempts were recorded then.
    let retiredAll = true;
    for (const part of completedNow) if (!retireLegacyPart(part)) retiredAll = false;
    return allDone && everyPartDone && retiredAll;
  }
  return allDone && everyPartDone;
}


/**
 * True when an earlier partial merge already finished this part for this user.
 * Also true when the progress record is unreadable or corrupt, so the fallback paths
 * stop instead of merging a part that may already have been merged.
 */
function legacyPartAlreadyMerged(user: UserScopeInput, part: LegacyPart): boolean {
  const scope = getUserStorageScope(user);
  if (!scope) return false;
  const res = readLegacyProgressChecked(scope);
  if (!res.ok) return true;
  return res.progress.done.includes(part);
}

/** Record that a fallback path merged this part, so a later retry does not merge it again. */
function noteLegacyPartMerged(user: UserScopeInput, part: LegacyPart): void {
  const scope = getUserStorageScope(user);
  if (!scope) return;
  const res = readLegacyProgressChecked(scope);
  if (!res.ok) {
    // Never overwrite a corrupt or unreadable progress record with a fresh one, which would
    // drop the record of other finished parts. Retire this part's legacy copy instead, so a
    // later retry cannot merge it again.
    retireLegacyPart(part);
    return;
  }
  const progress = res.progress;
  if (!progress.done.includes(part)) progress.done.push(part);
  if (!writeLegacyProgress(progress)) retireLegacyPart(part);
}

/**
 * For the recorded legacy owner: merge legacy data into whatever is already in the
 * owner's scoped keys (including auto-written starter data), once. The legacy data is
 * marked settled only after every part has been written successfully; otherwise the
 * unfinished parts are retried on the next load.
 */
function settleLegacyForOwner(user: UserScopeInput): void {
  const scope = getUserStorageScope(user);
  if (!scope || !canInheritLegacyUnscopedData(user)) return;
  if (!mergeLegacyPartsWithProgress(scope, user)) return;
  if (markLegacySettled(scope)) clearLegacyProgress(scope);
}

/** Legacy pending payments kept only in session storage still count as legacy data. */
function hasLegacySessionPending(): boolean {
  const res = readPendingChecked(safeSession(), KEYS.PENDING_UNLOCKS);
  return res.ok && res.records.length > 0;
}

type ClaimState =
  | { kind: 'fresh' } // unowned, nobody has started a claim
  | { kind: 'resume' } // this account started a claim that has not finished
  | { kind: 'none' };

/**
 * Whether this signed-in user may start or continue a claim of unowned legacy data.
 * Once an account has started a claim, the data is reserved for it: only that account
 * can continue, even if the owner marker was already written or legacy copies were removed.
 */
function legacyClaimState(user?: UserScopeInput): ClaimState {
  const scope = getUserStorageScope(user);
  if (!scope) return { kind: 'none' };
  decideLegacyOwnershipOnce();
  const ownerRead = readLegacyOwnerSafe();
  const claimantRead = readLegacyClaimant();
  const settledRead = readLegacySettledSafe();
  if (!ownerRead.ok || !claimantRead.ok || !settledRead.ok) return { kind: 'none' };
  if (settledRead.settled) return { kind: 'none' };
  const owner = ownerRead.owner;
  const claimant = claimantRead.claimant;
  if (claimant) {
    if (claimant !== scope) return { kind: 'none' };
    return owner === LEGACY_UNOWNED || owner === scope ? { kind: 'resume' } : { kind: 'none' };
  }
  if (owner !== LEGACY_UNOWNED) return { kind: 'none' };
  try {
    const dismissed = JSON.parse(localStorage.getItem(KEYS.LEGACY_CLAIM_DISMISSED) || '[]') as unknown;
    if (Array.isArray(dismissed) && dismissed.includes(scope)) return { kind: 'none' };
  } catch {
    // ignore
  }
  return hasAnyLegacyUnscopedData() || hasLegacySessionPending() ? { kind: 'fresh' } : { kind: 'none' };
}

/** True when unowned legacy data from before the update is waiting and this signed-in user may claim it. */
export function hasClaimableLegacyData(user?: UserScopeInput): boolean {
  return legacyClaimState(user).kind !== 'none';
}

/** Hide the claim offer for this user only. The legacy data stays stored separately. */
export function dismissLegacyClaim(user?: UserScopeInput): void {
  const scope = getUserStorageScope(user);
  if (!scope) return;
  // A claim this account already started stays reserved for it; dismissing cannot release it.
  const claimant = readLegacyClaimant();
  if (claimant.ok && claimant.claimant === scope) return;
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

function legacyCopiesRemain(): boolean {
  if (hasAnyLegacyUnscopedData() || hasLegacySessionPending()) return true;
  // If storage cannot be read, do not claim the copies are gone.
  try {
    localStorage.getItem(KEYS.DECKS);
  } catch {
    return true;
  }
  return false;
}

function claimUnfinishedMessage(): string {
  if (legacyCopiesRemain()) {
    return 'Could not finish adding the earlier data on this device. Storage may be full. It is reserved for this account, and any earlier data not yet added is still kept separately. Try again after freeing some space.';
  }
  return 'Could not finish adding the earlier data on this device. Storage may be full. The earlier data was already moved into this account, which keeps it reserved. Try again after freeing some space.';
}

/**
 * Explicitly claim unowned legacy data for the signed-in user, merging it into
 * whatever that user already has.
 * - The claimant is recorded before any data is moved; if that write fails, nothing changes.
 * - A started claim is reserved for that account, so no other account can claim it.
 * - Success is returned only after the owner marker and the settled marker are both stored.
 * - Pending payments count as saved only when local storage saved them.
 */
export function claimLegacyData(user: UserScopeInput): LegacyClaimResult {
  const snapshot = () => ({
    decks: loadDecks(user),
    entitlements: loadEntitlements(user),
    studyLog: loadStudyLog(user),
    pendingUnlocks: loadPendingPaymentUnlocks(user),
  });
  const scope = getUserStorageScope(user);
  const state = scope ? legacyClaimState(user) : ({ kind: 'none' } as const);
  if (!scope || state.kind === 'none') {
    return { ok: false, ...snapshot(), error: 'There is no unclaimed data from before the update for this account.' };
  }

  if (!reserveLegacyClaim(scope)) {
    return {
      ok: false,
      ...snapshot(),
      error:
        'Could not reserve the earlier data for this account. Storage may be full. Nothing was changed, and the earlier data is still kept separately.',
    };
  }

  if (!mergeLegacyPartsWithProgress(scope, user)) {
    return { ok: false, ...snapshot(), error: claimUnfinishedMessage() };
  }

  if (!writeLegacyOwner(scope)) {
    return { ok: false, ...snapshot(), error: claimUnfinishedMessage() };
  }
  if (!markLegacySettled(scope)) {
    return { ok: false, ...snapshot(), error: claimUnfinishedMessage() };
  }
  const settledRead = readLegacySettledSafe();
  const ownerRead = readLegacyOwnerSafe();
  if (!settledRead.ok || settledRead.settled !== scope || !ownerRead.ok || ownerRead.owner !== scope) {
    return { ok: false, ...snapshot(), error: claimUnfinishedMessage() };
  }
  clearLegacyProgress(scope);
  return { ok: true, ...snapshot() };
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
  if (!raw && user && canInheritLegacyUnscopedData(user) && !legacyPartAlreadyMerged(user, 'decks')) {
    try {
      const legacyRaw = localStorage.getItem(KEYS.DECKS);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as Deck[];
        if (Array.isArray(parsed)) {
          if (saveDecks(parsed, user)) noteLegacyPartMerged(user, 'decks');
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

  if (user && canInheritLegacyUnscopedData(user) && !legacyPartAlreadyMerged(user, 'entitlements')) {
    try {
      const legacyRaw = localStorage.getItem(KEYS.ENTITLEMENTS);
      if (legacyRaw) {
        const migrated = parseEntitlementsRaw(legacyRaw);
        if (saveEntitlements(migrated, user)) noteLegacyPartMerged(user, 'entitlements');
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
  const res = readPendingChecked(storage, key);
  return res.ok ? res.records : [];
}

/** Like readPendingFrom, but reports a storage read error instead of treating it as "nothing stored". */
function readPendingChecked(
  storage: Storage | null,
  key: string,
): { ok: true; records: PendingPaymentUnlock[] } | { ok: false } {
  if (!storage) return { ok: true, records: [] };
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { ok: false };
  }
  if (!raw) return { ok: true, records: [] };
  try {
    const parsed = JSON.parse(raw) as unknown;
    return { ok: true, records: Array.isArray(parsed) ? parsed.filter(isValidPendingUnlock) : [] };
  } catch {
    return { ok: true, records: [] }; // unreadable JSON: nothing usable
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

  if (
    combined.length === 0 &&
    user &&
    canInheritLegacyUnscopedData(user) &&
    !legacyPartAlreadyMerged(user, 'pending')
  ) {
    const legacy = [...readPendingFrom(ls, KEYS.PENDING_UNLOCKS), ...readPendingFrom(ss, KEYS.PENDING_UNLOCKS)];
    if (legacy.length > 0) {
      combined.push(...legacy);
      if (savePendingPaymentUnlocks(legacy, user).localOk) noteLegacyPartMerged(user, 'pending');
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

  if (user && canInheritLegacyUnscopedData(user) && !legacyPartAlreadyMerged(user, 'studyLog')) {
    try {
      const legacyRaw = localStorage.getItem(KEYS.STUDY_LOG);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as StudyLogMap;
        if (saveStudyLog(parsed, user)) noteLegacyPartMerged(user, 'studyLog');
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
