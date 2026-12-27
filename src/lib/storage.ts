import { createNewCardSchedule } from './fsrs';
import type { Deck, PiUserSession, StudyLogMap, UserEntitlements } from './types';

const KEYS = {
  SESSION: 'recalldeck_session_v1',
  DECKS: 'recalldeck_decks_v1',
  ENTITLEMENTS: 'recalldeck_entitlements_v1',
  STUDY_LOG: 'recalldeck_study_log_v1',
  FEEDBACK: 'recalldeck_feedback_v1',
};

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
  try {
    const raw = localStorage.getItem(KEYS.SESSION);
    return raw ? (JSON.parse(raw) as PiUserSession) : null;
  } catch {
    return null;
  }
}

/** Returns true only when the write (or removal) actually reached storage. */
export function saveSession(session: PiUserSession | null): boolean {
  try {
    if (!session) localStorage.removeItem(KEYS.SESSION);
    else localStorage.setItem(KEYS.SESSION, JSON.stringify(session));
    return true;
  } catch {
    return false;
  }
}

export function loadDecks(): Deck[] {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(KEYS.DECKS);
    if (raw) {
      const parsed = JSON.parse(raw) as Deck[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Unreadable stored data: show starters in memory but never overwrite what is stored.
    return createStarterDecks();
  }
  const starters = createStarterDecks();
  if (!raw) saveDecks(starters);
  return starters;
}

/**
 * Persist decks. Returns true only when the write succeeded.
 * On failure (for example a QuotaExceededError) the previously stored decks are left untouched,
 * because localStorage.setItem is atomic: a failed write does not change the stored value.
 */
export function saveDecks(decks: Deck[]): boolean {
  try {
    localStorage.setItem(KEYS.DECKS, JSON.stringify(decks));
    return true;
  } catch {
    return false;
  }
}

export const DECK_SAVE_FAILED_MESSAGE =
  'Could not save your decks on this device. Storage may be full. Nothing was changed, and your existing decks are still saved. Delete a deck you no longer need, then try again.';

/**
 * Compute the next deck list and write it before anything is shown as saved.
 * On a failed write the caller keeps `existing` unchanged.
 */
export function commitDecks(
  existing: Deck[],
  update: Deck[] | ((prev: Deck[]) => Deck[]),
): { ok: true; decks: Deck[] } | { ok: false; decks: Deck[]; error: string } {
  const next = typeof update === 'function' ? update(existing) : update;
  if (!saveDecks(next)) return { ok: false, decks: existing, error: DECK_SAVE_FAILED_MESSAGE };
  return { ok: true, decks: next };
}

export function loadEntitlements(): UserEntitlements {
  try {
    const raw = localStorage.getItem(KEYS.ENTITLEMENTS);
    if (raw) return JSON.parse(raw) as UserEntitlements;
  } catch {
    // ignore
  }
  return {
    tier: 'free',
    unlockedSquadCodes: [],
    certificates: [],
    tips: [],
  };
}

export function saveEntitlements(ent: UserEntitlements): boolean {
  try {
    localStorage.setItem(KEYS.ENTITLEMENTS, JSON.stringify(ent));
    return true;
  } catch {
    return false;
  }
}

export function loadStudyLog(): StudyLogMap {
  try {
    const raw = localStorage.getItem(KEYS.STUDY_LOG);
    if (raw) return JSON.parse(raw) as StudyLogMap;
  } catch {
    // ignore
  }
  const starter = createStarterStudyLog();
  saveStudyLog(starter);
  return starter;
}

export function saveStudyLog(log: StudyLogMap): boolean {
  try {
    localStorage.setItem(KEYS.STUDY_LOG, JSON.stringify(log));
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
