import { scheduleCard } from './fsrs';
import type { Deck, Flashcard } from './types';

export const PRACTICE_MAX_QUESTIONS = 20;
export const PRACTICE_MIN_CARDS = 2;

export interface PracticeQuestion {
  cardId: string;
  prompt: string;
  answer: string;
  choices: string[];
  kind: 'choice' | 'typed';
}

export interface PracticeAnswer {
  cardId: string;
  given: string;
  correct: boolean;
}

export interface PracticeResult {
  total: number;
  correct: number;
  percent: number;
  missedCardIds: string[];
}

/** Deterministic PRNG so tests (and "retry same test") are reproducible. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], rand: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Cloze cards show the sentence with the blank hidden. */
export function practicePrompt(card: Flashcard): string {
  if (card.kind === 'cloze') return card.front.replace(/\{\{([^}]+)\}\}/g, '_____');
  return card.front;
}

export function practiceAnswer(card: Flashcard): string {
  if (card.kind === 'cloze') {
    const matches = [...card.front.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1].trim());
    if (matches.length > 0) return matches.join(', ');
  }
  return card.back;
}

function usable(card: Flashcard): boolean {
  return Boolean(practicePrompt(card).trim() && practiceAnswer(card).trim());
}

export function buildPracticeTest(deck: Pick<Deck, 'cards'>, seed = Date.now(), maxQuestions = PRACTICE_MAX_QUESTIONS): PracticeQuestion[] {
  const rand = mulberry32(seed);
  const cards = deck.cards.filter(usable);
  const picked = shuffle(cards, rand).slice(0, Math.max(1, maxQuestions));
  const distinctAnswers = new Set(cards.map((c) => practiceAnswer(c).trim().toLowerCase()));
  return picked.map((card) => {
    const answer = practiceAnswer(card).trim();
    const distractors = shuffle(
      [...new Set(cards.filter((c) => c.id !== card.id).map((c) => practiceAnswer(c).trim()))].filter(
        (a) => a.toLowerCase() !== answer.toLowerCase(),
      ),
      rand,
    ).slice(0, 3);
    const choice = distinctAnswers.size >= 3 && distractors.length >= 2;
    return {
      cardId: card.id,
      prompt: practicePrompt(card).trim(),
      answer,
      choices: choice ? shuffle([answer, ...distractors], rand) : [],
      kind: choice ? 'choice' : 'typed',
    };
  });
}

export function normalizeAnswer(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAnswerCorrect(given: string, expected: string): boolean {
  const g = normalizeAnswer(given);
  if (!g) return false;
  // Cloze answers joined with ", " — accept either separator style.
  const e = normalizeAnswer(expected);
  if (g === e) return true;
  const alternatives = expected.split(/\s*(?:\/|;|\bor\b)\s*/i).map(normalizeAnswer).filter(Boolean);
  return alternatives.length > 1 && alternatives.includes(g);
}

export function scorePractice(answers: PracticeAnswer[]): PracticeResult {
  const total = answers.length;
  const correct = answers.filter((a) => a.correct).length;
  return {
    total,
    correct,
    percent: total === 0 ? 0 : Math.round((correct / total) * 100),
    missedCardIds: answers.filter((a) => !a.correct).map((a) => a.cardId),
  };
}

/**
 * Feed missed cards back into FSRS as an "Again" rating so they come due for
 * review right away (relearning, ~10 minutes). Correct answers are left alone.
 */
export function applyMissesToFsrs(deck: Deck, missedCardIds: string[], now = Date.now()): { deck: Deck; updated: number } {
  const missed = new Set(missedCardIds);
  let updated = 0;
  const cards = deck.cards.map((card) => {
    if (!missed.has(card.id)) return card;
    updated += 1;
    const { next } = scheduleCard(card.schedule, 1, now);
    return { ...card, schedule: next };
  });
  return { deck: updated > 0 ? { ...deck, cards, updatedAt: now } : deck, updated };
}
