import { canCommitPaymentUnlock, type CheckoutEnv } from './checkoutPolicy';
import {
  ENTITLEMENT_SAVE_FAILED_MESSAGE,
  formatPendingSaveFailedMessage,
  removePendingPaymentUnlock,
  saveEntitlements,
  upsertPendingPaymentUnlock,
  type UserScopeInput,
} from './storage';
import type { Deck, PegPaySku, PendingPaymentUnlock, UserEntitlements } from './types';

export function normalizeSquadCode(code: string): string {
  return code.trim().toUpperCase();
}

/**
 * Single source of truth for whether a deck has a Study-Squad Pass unlocked.
 * Canonical state lives in `entitlements.unlockedSquadCodes`.
 * Legacy `deck.squadUnlocked` is only read for backwards compatibility with pre-existing stored decks
 * and is never written during checkout, so a failed deck write can never lose an unlock.
 */
export function isDeckSquadUnlocked(
  deck: Pick<Deck, 'shareCode' | 'squadUnlocked'>,
  entitlements: Pick<UserEntitlements, 'unlockedSquadCodes'>,
): boolean {
  const target = normalizeSquadCode(deck.shareCode);
  if (
    target &&
    entitlements.unlockedSquadCodes.some((code) => normalizeSquadCode(code) === target)
  ) {
    return true;
  }
  return Boolean(deck.squadUnlocked);
}


export type DeckSquadButtonLabel = 'Squad On' | 'Retry Squad' | 'Shared Deck' | 'Squad Pass';

/**
 * Resolve the button label for a deck's Study-Squad action.
 * - Real entitlements (or legacy pre-existing deck.squadUnlocked) show "Squad On".
 * - Pending payment unlocks show "Retry Squad".
 * - Decks imported from a classmate's squad share link show "Shared Deck" without granting an entitlement.
 */
export function getDeckSquadButtonLabel(
  deck: Pick<Deck, 'shareCode' | 'squadUnlocked' | 'importedFromSquad'>,
  entitlements: Pick<UserEntitlements, 'unlockedSquadCodes'>,
  pendingUnlocks: PendingPaymentUnlock[] = [],
): DeckSquadButtonLabel {
  if (isDeckSquadUnlocked(deck, entitlements)) return 'Squad On';
  if (hasPendingSquadUnlock(deck, pendingUnlocks)) return 'Retry Squad';
  if (deck.importedFromSquad) return 'Shared Deck';
  return 'Squad Pass';
}

export function hasPendingSquadUnlock(
  deck: Pick<Deck, 'shareCode'>,
  pendingUnlocks: PendingPaymentUnlock[],
): PendingPaymentUnlock | undefined {
  const target = normalizeSquadCode(deck.shareCode);
  if (!target) return undefined;
  return pendingUnlocks.find(
    (p) => p.sku === 'squad_pass' && normalizeSquadCode(p.shareCode ?? '') === target,
  );
}

/**
 * Guard against duplicate purchases before opening checkout.
 */
export function canStartCheckoutForDeck(
  sku: PegPaySku,
  deck: Pick<Deck, 'shareCode' | 'squadUnlocked'> | undefined,
  entitlements: Pick<UserEntitlements, 'unlockedSquadCodes'>,
  pendingUnlocks: PendingPaymentUnlock[] = [],
): { allowed: true } | { allowed: false; reason: string } {
  if (sku === 'squad_pass' && deck) {
    if (isDeckSquadUnlocked(deck, entitlements)) {
      return {
        allowed: false,
        reason: `Study-Squad Pass is already unlocked for ${deck.shareCode}.`,
      };
    }
    const pending = hasPendingSquadUnlock(deck, pendingUnlocks);
    if (pending) {
      return {
        allowed: false,
        reason: `Payment ${pending.piTxRef} is already recorded for ${deck.shareCode}. Tap Retry unlock instead of paying again.`,
      };
    }
  }
  return { allowed: true };
}

/**
 * Pure, idempotent entitlement application for a verified payment record.
 * Never mutates decks; all unlocks live in UserEntitlements.
 */
export function applyPaymentUnlock(
  prev: UserEntitlements,
  record: PendingPaymentUnlock,
  opts?: { digest?: string },
): UserEntitlements {
  if (record.sku === 'exam_pack' || record.sku === 'term_pass') {
    const days = record.sku === 'term_pass' ? 120 : 30;
    const candidateExpiry = record.recordedAt + days * 86_400_000;
    const nextTier =
      prev.tier === 'term_pass' && (prev.expiresAt ?? 0) > record.recordedAt
        ? 'term_pass'
        : record.sku;
    return {
      ...prev,
      tier: nextTier,
      expiresAt: Math.max(prev.expiresAt ?? 0, candidateExpiry),
    };
  }

  if (record.sku === 'squad_pass') {
    const code = normalizeSquadCode(record.shareCode ?? '');
    if (!code) return prev;
    const alreadyPresent = prev.unlockedSquadCodes.some((c) => normalizeSquadCode(c) === code);
    if (alreadyPresent) return prev;
    return {
      ...prev,
      unlockedSquadCodes: [code, ...prev.unlockedSquadCodes],
    };
  }

  if (record.sku === 'mastery_badge') {
    if (prev.certificates.some((c) => c.piTxRef === record.piTxRef)) return prev;
    return {
      ...prev,
      certificates: [
        {
          id: `cert-${record.recordedAt}`,
          deckId: record.deckId ?? 'unknown',
          deckTitle: record.deckTitle ?? 'RecallDeck',
          learnerHandle: record.learnerHandle ?? '@pioneer',
          masteryPercent: record.masteryPercent ?? 80,
          cardCount: record.cardCount ?? 0,
          streakDays: record.streakDays ?? 1,
          issuedAt: record.recordedAt,
          digest: opts?.digest ?? record.piTxRef,
          piTxRef: record.piTxRef,
        },
        ...prev.certificates,
      ],
    };
  }

  if (record.sku === 'creator_tip') {
    if (prev.tips.some((t) => t.piTxRef === record.piTxRef)) return prev;
    return {
      ...prev,
      tips: [
        {
          id: `tip-${record.recordedAt}`,
          deckId: record.deckId ?? 'unknown',
          deckTitle: record.deckTitle ?? 'RecallDeck',
          recipientHandle: record.recipientHandle ?? '@creator',
          piAmount: record.piTotal,
          sentAt: record.recordedAt,
          piTxRef: record.piTxRef,
        },
        ...prev.tips,
      ],
    };
  }

  return prev;
}

export type CommitPaymentUnlockResult =
  | {
      ok: true;
      entitlements: UserEntitlements;
      pendingUnlocks: PendingPaymentUnlock[];
    }
  | {
      ok: false;
      entitlements: UserEntitlements;
      pendingUnlocks: PendingPaymentUnlock[];
      pendingPersisted: boolean;
      error: string;
    };

/**
 * Record the verified payment first so it can be recovered if saving entitlements fails,
 * then persist the updated UserEntitlements. On success, remove the pending record.
 * On failure, keep the pending record in storage (localStorage / sessionStorage) and memory
 * so the user can retry unlocking without paying again.
 */
export function commitPaymentUnlock(
  existing: UserEntitlements,
  record: PendingPaymentUnlock,
  currentPending: PendingPaymentUnlock[],
  opts?: { digest?: string; checkoutEnv?: CheckoutEnv; user?: UserScopeInput },
): CommitPaymentUnlockResult {
  const policy = canCommitPaymentUnlock(record, opts?.checkoutEnv);
  if (!policy.allowed) {
    return {
      ok: false,
      entitlements: existing,
      pendingUnlocks: currentPending,
      pendingPersisted: false,
      error: policy.reason,
    };
  }
  const { records: withPending, localOk, sessionOk } = upsertPendingPaymentUnlock(
    record,
    currentPending,
    opts?.user,
  );
  const pendingPersisted = localOk || sessionOk;
  const next = applyPaymentUnlock(existing, record, opts);
  if (!saveEntitlements(next, opts?.user)) {
    return {
      ok: false,
      entitlements: existing,
      pendingUnlocks: withPending,
      pendingPersisted,
      error: pendingPersisted
        ? ENTITLEMENT_SAVE_FAILED_MESSAGE
        : formatPendingSaveFailedMessage(record.piTxRef),
    };
  }
  const { records: cleaned } = removePendingPaymentUnlock(record.piTxRef, withPending, opts?.user);
  return {
    ok: true,
    entitlements: next,
    pendingUnlocks: cleaned,
  };
}
