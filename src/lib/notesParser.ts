import { createNewCardSchedule } from './fsrs';
import type { Flashcard } from './types';

export interface ParsedCardDraft {
  front: string;
  back: string;
  kind: 'basic' | 'cloze';
}

const CLOZE_RE = /\{\{([^}]+)\}\}/g;

/**
 * One-Tap Study-Notes-to-Deck parser.
 * Converts messy lecture notes, Q/A pairs, tab-separated spreadsheets,
 * bullet lists, and {{cloze}} sentences into clean flashcards.
 */
export function parseStudyNotes(rawText: string): ParsedCardDraft[] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const cards: ParsedCardDraft[] = [];
  let pendingQ: string | null = null;

  for (const rawLine of lines) {
    // Strip leading bullets or numbering
    const line = rawLine.replace(/^([-*•]|\d+[.)])\s+/, '').trim();
    if (!line) continue;

    // 1. Q: / A: pair handling
    if (/^Q\s*[:\-]\s*/i.test(line)) {
      pendingQ = line.replace(/^Q\s*[:\-]\s*/i, '').trim();
      continue;
    }
    if (/^A\s*[:\-]\s*/i.test(line) && pendingQ) {
      const answer = line.replace(/^A\s*[:\-]\s*/i, '').trim();
      if (answer) {
        cards.push({ front: pendingQ, back: answer, kind: 'basic' });
      }
      pendingQ = null;
      continue;
    }
    pendingQ = null;

    // 2. {{cloze}} fill-in-the-blank sentence
    if (CLOZE_RE.test(line)) {
      CLOZE_RE.lastIndex = 0;
      const answers: string[] = [];
      const prompt = line.replace(CLOZE_RE, (_m, inner: string) => {
        answers.push(inner.trim());
        return '_____';
      });
      if (answers.length > 0) {
        cards.push({
          front: prompt,
          back: answers.join(' · '),
          kind: 'cloze',
        });
      }
      continue;
    }

    // 3. Tab-separated (spreadsheet paste)
    if (line.includes('\t')) {
      const [left, ...rest] = line.split('\t');
      const right = rest.join(' ').trim();
      if (left.trim() && right) {
        cards.push({ front: left.trim(), back: right, kind: 'basic' });
        continue;
      }
    }

    // 4. Double-colon or arrow separators (::, ->, =>)
    const strongMatch = line.match(/^(.+?)\s*(?:::|->|=>)\s*(.+)$/);
    if (strongMatch) {
      cards.push({
        front: strongMatch[1].trim(),
        back: strongMatch[2].trim(),
        kind: 'basic',
      });
      continue;
    }

    // 5. Colon or dash separator ("Term: Definition" or "Term - Definition")
    const softMatch = line.match(/^([^:—–-]{2,80}?)\s*(?::|—|–|\s-\s)\s*(.{2,})$/);
    if (softMatch) {
      cards.push({
        front: softMatch[1].trim(),
        back: softMatch[2].trim(),
        kind: 'basic',
      });
    }
  }

  return cards;
}

export function draftsToFlashcards(drafts: ParsedCardDraft[], now = Date.now()): Flashcard[] {
  return drafts.map((draft, idx) => ({
    id: `card-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    front: draft.front,
    back: draft.back,
    kind: draft.kind,
    schedule: createNewCardSchedule(now),
  }));
}

export const SAMPLE_LECTURE_NOTES = `Mitochondria: Powerhouse of the cell that generates most of the cell's supply of ATP
The {{sinoatrial node}} acts as the heart's natural pacemaker
Q: What is the difference between mitosis and meiosis?
A: Mitosis produces 2 identical diploid cells; meiosis produces 4 genetically unique haploid gametes.
Osmosis - Net movement of water across a semipermeable membrane from low to high solute concentration
Homeostasis :: Ability of a biological system to maintain internal stability despite external changes
- Action potential: Rapid rise and fall in membrane potential along a neuron's axon`;
