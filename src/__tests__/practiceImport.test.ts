import { describe, expect, it } from 'vitest';
import { applyMissesToFsrs, buildPracticeTest, isAnswerCorrect, scorePractice } from '../lib/practiceTest';
import { importedCardsToDeck, parseDeckImport, parseDelimited, IMPORT_MAX_CARDS } from '../lib/deckImport';
import { buildCramSheetHtml, orderForCramSheet } from '../lib/cramSheet';
import { createNewCardSchedule } from '../lib/fsrs';
import type { Deck, Flashcard } from '../lib/types';

function card(id: string, front: string, back: string, kind: 'basic' | 'cloze' = 'basic'): Flashcard {
  return { id, front, back, kind, schedule: createNewCardSchedule(1_000) };
}
function deck(cards: Flashcard[]): Deck {
  return { id: 'd1', title: 'Bio', subject: 'Biology', authorHandle: '@me', shareCode: 'RD-BIO', createdAt: 1, updatedAt: 1, cards };
}

describe('Practice test mode', () => {
  const d = deck([
    card('1', 'Mitochondria', 'Powerhouse'),
    card('2', 'Ribosome', 'Makes proteins'),
    card('3', 'Nucleus', 'Holds DNA'),
    card('4', 'Golgi', 'Packages proteins'),
    card('5', 'The {{cell wall}} supports plants', 'cell wall', 'cloze'),
  ]);

  it('builds reproducible questions with the answer among the choices', () => {
    const a = buildPracticeTest(d, 42);
    const b = buildPracticeTest(d, 42);
    expect(a).toEqual(b);
    expect(a.length).toBe(5);
    for (const q of a) {
      expect(q.kind).toBe('choice');
      expect(q.choices).toContain(q.answer);
      expect(new Set(q.choices).size).toBe(q.choices.length);
    }
    const cloze = a.find((q) => q.cardId === '5')!;
    expect(cloze.prompt).toBe('The _____ supports plants');
    expect(cloze.answer).toBe('cell wall');
  });

  it('falls back to typed answers for tiny decks and caps question count', () => {
    const small = buildPracticeTest(deck([card('1', 'A', 'a'), card('2', 'B', 'b')]), 1);
    expect(small.every((q) => q.kind === 'typed')).toBe(true);
    const big = deck(Array.from({ length: 40 }, (_, i) => card(String(i), 'Q' + i, 'A' + i)));
    expect(buildPracticeTest(big, 3).length).toBe(20);
  });

  it('scores answers leniently and feeds misses back into FSRS as Again', () => {
    expect(isAnswerCorrect('  powerhouse! ', 'Powerhouse')).toBe(true);
    expect(isAnswerCorrect('', 'Powerhouse')).toBe(false);
    const result = scorePractice([
      { cardId: '1', given: 'x', correct: false },
      { cardId: '2', given: 'Makes proteins', correct: true },
    ]);
    expect(result.percent).toBe(50);
    expect(result.missedCardIds).toEqual(['1']);
    const now = 5_000_000;
    const { deck: next, updated } = applyMissesToFsrs(d, ['1'], now);
    expect(updated).toBe(1);
    const missed = next.cards.find((c) => c.id === '1')!;
    expect(missed.schedule.lapses).toBe(1);
    expect(missed.schedule.dueAt).toBeLessThanOrEqual(now + 11 * 60_000);
    expect(next.cards.find((c) => c.id === '2')!.schedule.reps).toBe(0);
  });
});

describe('Anki / Quizlet import', () => {
  it('imports Anki TSV with directives and HTML', () => {
    const res = parseDeckImport('#separator:tab\n#html:true\n#tags column:3\nmito<br>chondria\tpower<b>house</b>\tribosome\tmakes proteins\n');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.format).toBe('anki-tsv');
    expect(res.cards[0]).toEqual({ front: 'mito\nchondria', back: 'powerhouse' });
  });

  it('imports Quizlet CSV with quotes, header, duplicates and incomplete rows', () => {
    const csv = 'Term,Definition\n"Hello, world","A greeting"\n"He said ""hi""",Greeting\nLonely,\n"Hello, world","A greeting"\n';
    const res = parseDeckImport(csv);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.format).toBe('csv');
    expect(res.cards.length).toBe(2);
    expect(res.cards[0].front).toBe('Hello, world');
    expect(res.cards[1].front).toBe('He said "hi"');
    expect(res.skippedRows).toBe(1);
    expect(res.duplicates).toBe(1);
    expect(res.warnings.length).toBe(2);
  });

  it('handles quoted newlines and semicolon exports', () => {
    expect(parseDelimited('"a\nb",c', ',')).toEqual([['a\nb', 'c']]);
    const res = parseDeckImport('uno;one\ndos;two');
    expect(res.ok && res.format).toBe('semicolon');
  });

  it('returns clear errors for empty, unseparated, binary, and incomplete input', () => {
    const empty = parseDeckImport('   ');
    expect(empty.ok).toBe(false);
    const none = parseDeckImport('just some words\nmore words');
    expect(!none.ok && none.error).toMatch(/No tab, comma, or semicolon/);
    const bin = parseDeckImport('PK\u0003\u0004binary');
    expect(!bin.ok && bin.error).toMatch(/apkg/);
    const incomplete = parseDeckImport('front,\nback,');
    expect(!incomplete.ok && incomplete.error).toMatch(/missing a front or a back/);
  });

  it('caps very large imports at the card limit', () => {
    const lines = Array.from({ length: IMPORT_MAX_CARDS + 5 }, (_, i) => 'f' + i + '\tb' + i).join('\n');
    const res = parseDeckImport(lines);
    expect(res.ok && res.cards.length).toBe(IMPORT_MAX_CARDS);
    expect(res.ok && res.truncated).toBe(true);
  });

  it('builds a deck with new FSRS schedules', () => {
    const d = importedCardsToDeck('Imported', '', [{ front: 'a', back: 'b' }], '@me', 10);
    expect(d.cards[0].schedule.state).toBe('new');
    expect(d.subject).toBe('Imported');
  });
});

describe('Cram sheet', () => {
  it('escapes HTML and puts due cards first', () => {
    const later = card('2', '<script>alert(1)</script>', 'safe');
    later.schedule = { ...later.schedule, dueAt: Date.now() + 1e9, stability: 50 };
    const due = card('1', 'Due', 'Now');
    const d = deck([later, due]);
    expect(orderForCramSheet(d)[0].id).toBe('1');
    const html = buildCramSheetHtml(d);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
