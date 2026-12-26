import type { CardSchedule, Flashcard, Rating } from './types';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const INITIAL_STABILITY: Record<Rating, number> = {
  1: 0.007, // ~10 min
  2: 0.5,   // 12 hours
  3: 1.5,   // 1.5 days
  4: 4.0,   // 4 days
};

const INITIAL_DIFFICULTY: Record<Rating, number> = {
  1: 7.4,
  2: 6.2,
  3: 4.9,
  4: 3.4,
};

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

export function createNewCardSchedule(now = Date.now()): CardSchedule {
  return {
    state: 'new',
    stability: 0,
    difficulty: 5.0,
    reps: 0,
    lapses: 0,
    dueAt: now,
  };
}

/**
 * FSRS-lite deterministic spaced repetition scheduler.
 * Keeps ratings intuitive (Again / Hard / Good / Easy) with realistic interval growth
 * and retrievability decay so learners review cards right before forgetting.
 */
export function scheduleCard(
  prev: CardSchedule,
  rating: Rating,
  now = Date.now(),
): { next: CardSchedule; intervalDays: number } {
  if (prev.state === 'new' || prev.reps === 0) {
    const stability = INITIAL_STABILITY[rating];
    const difficulty = INITIAL_DIFFICULTY[rating];
    const nextState = rating === 1 ? 'learning' : rating === 2 ? 'learning' : 'review';
    const intervalDays = rating === 1 ? 10 / (24 * 60) : stability;
    return {
      intervalDays,
      next: {
        state: nextState,
        stability,
        difficulty,
        reps: 1,
        lapses: rating === 1 ? prev.lapses + 1 : prev.lapses,
        dueAt: now + Math.round(intervalDays * DAY_MS),
        lastReviewedAt: now,
      },
    };
  }

  // Update difficulty (mean-reversion toward 5.0)
  const deltaD = rating === 1 ? 1.15 : rating === 2 ? 0.45 : rating === 3 ? -0.15 : -0.65;
  const difficulty = clamp(prev.difficulty + deltaD * 0.85 + (5.0 - prev.difficulty) * 0.08, 1.0, 10.0);

  if (rating === 1) {
    // Lapse -> relearning in 10 minutes, reduced stability
    const nextStability = clamp(Math.max(0.25, prev.stability * 0.35), 0.25, 365);
    const intervalDays = 10 / (24 * 60);
    return {
      intervalDays,
      next: {
        state: 'relearning',
        stability: nextStability,
        difficulty,
        reps: prev.reps + 1,
        lapses: prev.lapses + 1,
        dueAt: now + 10 * MINUTE_MS,
        lastReviewedAt: now,
      },
    };
  }

  const elapsedDays = prev.lastReviewedAt
    ? Math.max(0.01, (now - prev.lastReviewedAt) / DAY_MS)
    : Math.max(0.5, prev.stability);
  const retrievability = Math.exp(Math.log(0.9) * (elapsedDays / Math.max(0.25, prev.stability)));
  const difficultyFactor = (11 - difficulty) * 0.14;
  const ratingMultiplier = rating === 2 ? 0.82 : rating === 3 ? 1.0 : 1.38;

  const baseGrowth = 1 + difficultyFactor * (1.25 - retrievability * 0.5);
  const rawStability = Math.max(0.5, prev.stability) * Math.max(1.15, baseGrowth) * ratingMultiplier;
  const nextStability = clamp(Number(rawStability.toFixed(2)), 0.5, 365);
  const intervalDays = Math.max(rating === 2 ? 0.5 : 1, Math.round(nextStability * 10) / 10);

  return {
    intervalDays,
    next: {
      state: 'review',
      stability: nextStability,
      difficulty: Number(difficulty.toFixed(2)),
      reps: prev.reps + 1,
      lapses: prev.lapses,
      dueAt: now + Math.round(intervalDays * DAY_MS),
      lastReviewedAt: now,
    },
  };
}

export function formatInterval(intervalDays: number): string {
  const minutes = Math.round(intervalDays * 24 * 60);
  if (minutes < 60) return `${Math.max(1, minutes)}m`;
  const hours = Math.round(intervalDays * 24);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(intervalDays);
  if (days < 30) return `${days}d`;
  const months = Math.round((days / 30) * 10) / 10;
  return `${months}mo`;
}

export function previewIntervals(schedule: CardSchedule, now = Date.now()): Record<Rating, string> {
  return {
    1: formatInterval(scheduleCard(schedule, 1, now).intervalDays),
    2: formatInterval(scheduleCard(schedule, 2, now).intervalDays),
    3: formatInterval(scheduleCard(schedule, 3, now).intervalDays),
    4: formatInterval(scheduleCard(schedule, 4, now).intervalDays),
  };
}

export function isCardDue(card: Flashcard, now = Date.now()): boolean {
  return card.schedule.state === 'new' || card.schedule.dueAt <= now;
}

export function computeDeckMastery(cards: Flashcard[]): number {
  if (cards.length === 0) return 0;
  let score = 0;
  for (const card of cards) {
    if (card.schedule.state === 'new') {
      score += 0;
    } else if (card.schedule.state === 'learning' || card.schedule.state === 'relearning') {
      score += 0.35;
    } else {
      // Review card scales smoothly up to 1.0 by stability >= 7 days
      score += Math.min(1, 0.55 + (card.schedule.stability / 14) * 0.45);
    }
  }
  return Math.round((score / cards.length) * 100);
}
