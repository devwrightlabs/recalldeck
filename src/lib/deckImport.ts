import { createNewCardSchedule } from './fsrs';
import { generateShareCode } from './storage';
import type { Deck, Flashcard } from './types';

export const IMPORT_MAX_CHARS = 1_000_000; // ~1 MB of text
export const IMPORT_MAX_CARDS = 1000;
export const IMPORT_MAX_SIDE_CHARS = 2000;

export interface ImportedCard {
  front: string;
  back: string;
}

export type ImportResult =
  | {
      ok: true;
      cards: ImportedCard[];
      format: 'anki-tsv' | 'tsv' | 'csv' | 'semicolon';
      skippedRows: number;
      duplicates: number;
      truncated: boolean;
      warnings: string[];
    }
  | { ok: false; error: string };

/** Parse delimited text with RFC-4180 style quotes ("" escapes, quoted newlines). */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function stripHtml(value: string): string {
  return value
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

const HEADER_FRONT = /^(front|question|term|prompt|q)$/i;
const HEADER_BACK = /^(back|answer|definition|response|a)$/i;

export function parseDeckImport(raw: string): ImportResult {
  const text = (raw || '').replace(/\r\n?/g, '\n');
  if (!text.trim()) {
    return { ok: false, error: 'Paste your Anki or Quizlet export, or choose a .txt, .tsv, or .csv file first.' };
  }
  if (text.length > IMPORT_MAX_CHARS) {
    return { ok: false, error: 'That file is too large (over 1 MB of text). Split it into smaller decks and import again.' };
  }
  if (/^PK\u0003\u0004/.test(text) || text.includes('\u0000')) {
    return { ok: false, error: 'That looks like an Anki .apkg or spreadsheet file. Export it from Anki as "Notes in Plain Text (.txt)" and import that.' };
  }

  // Anki header directives
  let delimiter: string | null = null;
  let html = false;
  const bodyLines: string[] = [];
  for (const line of text.split('\n')) {
    const directive = line.match(/^#([a-zA-Z ]+):(.*)$/);
    if (directive && bodyLines.every((l) => !l.trim())) {
      const key = directive[1].trim().toLowerCase();
      const value = directive[2].trim().toLowerCase();
      if (key === 'separator') {
        if (value === 'tab' || value === '\\t') delimiter = '\t';
        else if (value === 'comma') delimiter = ',';
        else if (value === 'semicolon') delimiter = ';';
        else if (value === 'space') delimiter = ' ';
        else if (value === 'pipe') delimiter = '|';
        else if (value === 'colon') delimiter = ':';
        else if (directive[2].length >= 1) delimiter = directive[2].slice(0, 1);
      } else if (key === 'html') {
        html = value === 'true';
      }
      continue;
    }
    bodyLines.push(line);
  }
  const body = bodyLines.join('\n');

  let format: 'anki-tsv' | 'tsv' | 'csv' | 'semicolon';
  if (delimiter) {
    format = delimiter === '\t' ? 'anki-tsv' : delimiter === ';' ? 'semicolon' : 'csv';
  } else {
    const sample = body.split('\n').filter((l) => l.trim()).slice(0, 20);
    const tabs = sample.filter((l) => l.includes('\t')).length;
    const semis = sample.filter((l) => l.includes(';')).length;
    const commas = sample.filter((l) => l.includes(',')).length;
    if (tabs > 0) {
      delimiter = '\t';
      format = 'tsv';
    } else if (commas >= semis && commas > 0) {
      delimiter = ',';
      format = 'csv';
    } else if (semis > 0) {
      delimiter = ';';
      format = 'semicolon';
    } else {
      return { ok: false, error: 'No tab, comma, or semicolon separators found. Each line needs a front and a back, like "Term<Tab>Definition" (Anki) or "Term,Definition" (Quizlet).' };
    }
  }

  const rows = parseDelimited(body, delimiter);
  const cards: ImportedCard[] = [];
  const seen = new Set<string>();
  let skippedRows = 0;
  let duplicates = 0;
  let truncated = false;
  let sawHeader = false;

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row.every((c) => !c.trim())) continue;
    let front = (row[0] ?? '').trim();
    // Quizlet exports sometimes have more columns; use the second column as the back.
    let back = (row[1] ?? '').trim();
    if (html || /<[a-z][^>]*>/i.test(front + back)) {
      front = stripHtml(front).trim();
      back = stripHtml(back).trim();
    }
    if (!sawHeader && cards.length === 0 && HEADER_FRONT.test(front) && HEADER_BACK.test(back)) {
      sawHeader = true;
      continue;
    }
    if (!front || !back) {
      skippedRows++;
      continue;
    }
    front = front.slice(0, IMPORT_MAX_SIDE_CHARS);
    back = back.slice(0, IMPORT_MAX_SIDE_CHARS);
    const key = front.toLowerCase() + '\u0000' + back.toLowerCase();
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    if (cards.length >= IMPORT_MAX_CARDS) {
      truncated = true;
      break;
    }
    cards.push({ front, back });
  }

  if (cards.length === 0) {
    return {
      ok: false,
      error: skippedRows > 0
        ? 'No complete cards found. ' + skippedRows + ' row' + (skippedRows === 1 ? ' was' : 's were') + ' missing a front or a back.'
        : 'No cards found in that text.',
    };
  }

  const warnings: string[] = [];
  if (skippedRows > 0) warnings.push('Skipped ' + skippedRows + ' row' + (skippedRows === 1 ? '' : 's') + ' missing a front or a back.');
  if (duplicates > 0) warnings.push('Skipped ' + duplicates + ' duplicate card' + (duplicates === 1 ? '' : 's') + '.');
  if (truncated) warnings.push('Imported the first ' + IMPORT_MAX_CARDS + ' cards; the rest were left out.');
  return { ok: true, cards, format, skippedRows, duplicates, truncated, warnings };
}

export function importedCardsToDeck(
  title: string,
  subject: string,
  cards: ImportedCard[],
  authorHandle: string,
  now = Date.now(),
): Deck {
  const cleanTitle = title.trim().slice(0, 120) || 'Imported deck';
  const flashcards: Flashcard[] = cards.map((c, i) => ({
    id: 'imp_' + now.toString(36) + '_' + i.toString(36),
    front: c.front,
    back: c.back,
    kind: /\{\{[^}]+\}\}/.test(c.front) ? 'cloze' : 'basic',
    schedule: createNewCardSchedule(now),
  }));
  return {
    id: 'deck_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 7),
    title: cleanTitle,
    subject: subject.trim().slice(0, 80) || 'Imported',
    authorHandle,
    shareCode: generateShareCode(cleanTitle),
    createdAt: now,
    updatedAt: now,
    cards: flashcards,
  };
}
