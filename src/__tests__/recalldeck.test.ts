import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  computeDeckMastery,
  createNewCardSchedule,
  formatInterval,
  isCardDue,
  previewIntervals,
  scheduleCard,
} from '../lib/fsrs';
import { parseStudyNotes, SAMPLE_LECTURE_NOTES } from '../lib/notesParser';
import {
  ALL_SKUS,
  buildExamIcs,
  buildReferenceQuote,
  exportDeckAsAnkiTsv,
  exportDeckAsCsv,
  formatPiAmount,
  generateMasteryDigest,
  isQuoteExpired,
  PEGPAY_ITEMS,
} from '../lib/pegpay';
import { computeStreak, createStarterDecks, todayKey } from '../lib/storage';
import { buildCertificateShareText, shareMasteryCertificate } from '../lib/certificateShare';
import {
  buildSquadShareLink,
  classifySquadInput,
  decodeSquadPayload,
  encodeSquadDeck,
  extractSquadPayload,
  readSquadPayloadFromLocation,
  squadDeckToLocalDeck,
  SQUAD_MAX_CARDS,
  SQUAD_MAX_PAYLOAD_CHARS,
} from '../lib/squadShare';
import type { Deck } from '../lib/types';

describe('FSRS-lite spaced repetition scheduler', () => {
  it('schedules new cards cleanly across all 4 ratings', () => {
    const now = 1_760_000_000_000;
    const base = createNewCardSchedule(now);

    const again = scheduleCard(base, 1, now);
    const hard = scheduleCard(base, 2, now);
    const good = scheduleCard(base, 3, now);
    const easy = scheduleCard(base, 4, now);

    expect(again.next.state).toBe('learning');
    expect(again.next.lapses).toBe(1);
    expect(hard.intervalDays).toBeLessThan(good.intervalDays);
    expect(good.intervalDays).toBeLessThan(easy.intervalDays);
    expect(easy.next.state).toBe('review');
  });

  it('grows stability on Good/Easy reviews and drops to relearning on Again lapse', () => {
    const now = 1_760_000_000_000;
    const first = scheduleCard(createNewCardSchedule(now), 3, now).next;
    const second = scheduleCard(first, 3, now + 2 * 86_400_000).next;
    expect(second.stability).toBeGreaterThan(first.stability);
    expect(second.reps).toBe(2);

    const lapsed = scheduleCard(second, 1, now + 5 * 86_400_000).next;
    expect(lapsed.state).toBe('relearning');
    expect(lapsed.lapses).toBe(1);
    expect(lapsed.stability).toBeLessThan(second.stability);
  });

  it('formats intervals and computes deck mastery accurately', () => {
    expect(formatInterval(10 / (24 * 60))).toBe('10m');
    expect(formatInterval(0.5)).toBe('12h');
    expect(formatInterval(5)).toBe('5d');
    expect(formatInterval(45)).toBe('1.5mo');

    const previews = previewIntervals(createNewCardSchedule());
    expect(previews[1]).toBe('10m');
    expect(previews[4]).toBe('4d');

    const decks = createStarterDecks();
    const mastery = computeDeckMastery(decks[0].cards);
    expect(mastery).toBeGreaterThan(0);
    expect(mastery).toBeLessThan(100);
    expect(isCardDue(decks[0].cards[0])).toBe(true);
  });
});

describe('One-Tap Study-Notes-to-Deck parser', () => {
  it('parses colons, dashes, Q/A pairs, bullets, double-colons, and {{cloze}}', () => {
    const parsed = parseStudyNotes(SAMPLE_LECTURE_NOTES);
    expect(parsed.length).toBe(6);
    expect(parsed.some((c) => c.kind === 'cloze' && c.front.includes('_____') && c.back === 'sinoatrial node')).toBe(true);
    expect(parsed.some((c) => c.front.includes('mitosis') && c.back.includes('diploid'))).toBe(true);
    expect(parsed.some((c) => c.front === 'Mitochondria')).toBe(true);
    expect(parsed.some((c) => c.front === 'Homeostasis')).toBe(true);
  });

  it('parses tab-separated spreadsheet paste', () => {
    const parsed = parseStudyNotes('ATP\tAdenosine triphosphate\nDNA\tDeoxyribonucleic acid');
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({ front: 'ATP', back: 'Adenosine triphosphate', kind: 'basic' });
  });
});

describe('Pi utility, PegPay quotes, proof digests & exports', () => {
  it('builds valid Pi-only quotes for every SKU and respects quote expiry', () => {
    const now = 1_760_000_000_000;
    for (const sku of ALL_SKUS) {
      const q = buildReferenceQuote(sku, now);
      expect(q.piSubtotal).toMatch(/^\d+\.\d{2}$/);
      expect(q.piTotal).toMatch(/^\d+\.\d{2}$/);
      expect(Number(q.piTotal)).toBeCloseTo(Number(q.piSubtotal) + 0.01, 2);
      expect(isQuoteExpired(q, now + 1000)).toBe(false);
      expect(isQuoteExpired(q, q.expiresAt + 1)).toBe(true);
    }
    expect(PEGPAY_ITEMS.exam_pack.usdPeg).toBe(1.99);
    expect(PEGPAY_ITEMS.term_pass.usdPeg).toBe(3.99);
  });

  it('generates deterministic tamper-evident Proof-of-Study digests', async () => {
    const input = {
      learnerHandle: '@beejayy223',
      deckTitle: 'Anatomy Sprint',
      masteryPercent: 92,
      cardCount: 25,
      issuedAt: 1_760_000_000_000,
    };
    const d1 = await generateMasteryDigest(input);
    const d2 = await generateMasteryDigest(input);
    const d3 = await generateMasteryDigest({ ...input, masteryPercent: 80 });
    expect(d1).toMatch(/^RD-PROOF-[A-F0-9]+$/);
    expect(d1).toBe(d2);
    expect(d1).not.toBe(d3);
  });

  it('exports valid .ics calendar, CSV, and Anki TSV + computes streaks', () => {
    const deck = createStarterDecks()[0];
    const ics = buildExamIcs(deck, '2027-01-15');
    expect(ics).toContain('BEGIN:VCALENDAR');
    expect(ics).toContain('BEGIN:VEVENT');
    expect(ics).toContain(deck.title);

    const csv = exportDeckAsCsv(deck);
    expect(csv.startsWith('Front,Back,Type')).toBe(true);

    const tsv = exportDeckAsAnkiTsv(deck);
    expect(tsv.split('\n')).toHaveLength(deck.cards.length);
    expect(tsv.includes('\t')).toBe(true);

    const now = Date.now();
    const log = {
      [todayKey(now)]: 10,
      [todayKey(now - 86_400_000)]: 5,
      [todayKey(now - 2 * 86_400_000)]: 8,
    };
    expect(computeStreak(log, now)).toBe(3);
  });
});

describe('Standing rules & UI copy compliance', () => {
  it('uses single Sign in with Pi button, Pi-only pricing copy, and Powered by PegPay attribution', () => {
    const landing = readFileSync(fileURLToPath(new URL('../pages/LandingPage.tsx', import.meta.url)), 'utf8');
    const modal = readFileSync(fileURLToPath(new URL('../components/PegPayCheckoutModal.tsx', import.meta.url)), 'utf8');
    const dash = readFileSync(fileURLToPath(new URL('../pages/DashboardApp.tsx', import.meta.url)), 'utf8');

    expect(landing).toContain('Sign in with Pi');
    expect(landing).toContain('Powered by PegPay');
    expect(landing).not.toMatch(/sign in with google|gmail|create password/i);

    expect(modal).toContain('Powered by PegPay');
    expect(modal).toContain('Refresh expired Pi quote');
    expect(dash).toContain('Powered by PegPay');
    // No dollar-sign prices in user-facing JSX
    expect(dash).not.toMatch(/\$\d+\.\d{2}/);
    expect(modal).not.toMatch(/\$\d+\.\d{2}/);
  });

  it('formats Pi prices as plain text "Pi" with zero \u03c0 glyphs in formatters or UI copy', () => {
    const formatted = [
      formatPiAmount(35.4),
      formatPiAmount('35.40'),
      formatPiAmount(0.01),
      ...ALL_SKUS.map((sku) => formatPiAmount(buildReferenceQuote(sku).piTotal)),
    ];
    for (const label of formatted) {
      expect(label).toMatch(/^\d+\.\d{2} Pi$/);
      expect(label).not.toContain('\u03c0');
    }
    expect(formatPiAmount(35.4)).toBe('35.40 Pi');

    const uiFiles = [
      '../lib/pegpay.ts',
      '../components/PegPayCheckoutModal.tsx',
      '../pages/DashboardApp.tsx',
      '../pages/LandingPage.tsx',
      '../pages/SupportPage.tsx',
      '../components/StudySession.tsx',
      '../../pages/_worker.js',
      '../../index.html',
    ];
    for (const rel of uiFiles) {
      const src = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
      expect(src, rel).not.toContain('\u03c0');
      expect(src, rel).not.toMatch(/\$\d/);
    }
  });

  it('keeps Pi utility copy non-custodial direct Pi checkout with no escrow, yield, resale, or stored value', () => {
    const dash = readFileSync(fileURLToPath(new URL('../pages/DashboardApp.tsx', import.meta.url)), 'utf8');
    const modal = readFileSync(fileURLToPath(new URL('../components/PegPayCheckoutModal.tsx', import.meta.url)), 'utf8');
    const peg = readFileSync(fileURLToPath(new URL('../lib/pegpay.ts', import.meta.url)), 'utf8');
    const support = readFileSync(fileURLToPath(new URL('../pages/SupportPage.tsx', import.meta.url)), 'utf8');
    const copy = [dash, modal, peg, support].join('\n');
    expect(dash).toContain('Study-Squad Pass / Sponsor-a-Study-Table');
    expect(copy).toMatch(/non-custodial direct Pi checkout/i);
    expect(modal).toContain('Non-Custodial Pi Checkout');
    expect(peg).toContain('Exam Pack');
    expect(peg).toContain('Term Pass');
    expect(peg).toContain('Pi-Verified Mastery Certificate');
    for (const src of [dash, modal, support]) {
      expect(src).not.toMatch(/\bescrow\b/i);
      expect(src).not.toMatch(/\byield\b/i);
      expect(src).not.toMatch(/\bresale\b|\bresell\b/i);
      expect(src).not.toMatch(/stored value/i);
    }
  });
});

describe('Pi-Verified Mastery Certificate sharing', () => {
  const cert = {
    id: 'cert-1',
    deckId: 'deck-1',
    deckTitle: 'Anatomy Sprint',
    learnerHandle: '@pioneer',
    masteryPercent: 92,
    cardCount: 24,
    streakDays: 14,
    issuedAt: 1,
    digest: 'abc123proof',
    piTxRef: 'ref-1',
  };

  it('builds plain-text Pi share copy with the public app link', () => {
    const text = buildCertificateShareText(cert);
    expect(text).toContain('Pi-Verified Mastery Certificate');
    expect(text).toContain('Anatomy Sprint');
    expect(text).toContain('92% mastered');
    expect(text).toContain('abc123proof');
    expect(text).toContain('https://recalldeck-app.pages.dev');
    expect(text.includes('\u03c0')).toBe(false);
  });

  it('uses the native share sheet when navigator.share succeeds', async () => {
    const shared: { data: ShareData | null } = { data: null };
    const outcome = await shareMasteryCertificate(cert, {
      share: async (data) => {
        shared.data = data;
      },
      writeText: async () => {
        throw new Error('clipboard should not run');
      },
    });
    expect(outcome).toBe('shared');
    expect(shared.data?.title).toBe('Pi-Verified Mastery Certificate');
    expect(shared.data?.url).toBe('https://recalldeck-app.pages.dev');
    expect(shared.data?.text).toContain('Anatomy Sprint');
    expect(shared.data?.text?.includes('https://recalldeck-app.pages.dev')).toBe(false);
  });

  it('falls back to clipboard copy when native share is unavailable', async () => {
    let copied = '';
    const outcome = await shareMasteryCertificate(cert, {
      writeText: async (text) => {
        copied = text;
      },
    });
    expect(outcome).toBe('copied');
    expect(copied).toContain('Anatomy Sprint');
    expect(copied).toContain('https://recalldeck-app.pages.dev');
  });

  it('does not copy when the user cancels the share sheet', async () => {
    let copied = false;
    const outcome = await shareMasteryCertificate(cert, {
      share: async () => {
        const err = new Error('cancelled');
        err.name = 'AbortError';
        throw err;
      },
      writeText: async () => {
        copied = true;
      },
    });
    expect(outcome).toBe('cancelled');
    expect(copied).toBe(false);
  });
});

describe('Study-Squad Share Links carry the actual deck', () => {
  const schedule = () => ({ state: 'new' as const, stability: 0, difficulty: 5, reps: 0, lapses: 0, dueAt: 0 });
  const deck: Deck = {
    id: 'deck-bio',
    title: 'Biology Midterm — Cells & DNA',
    subject: 'Biology 201',
    authorHandle: '@maya_pi',
    shareCode: 'RD-BIOL-9Q2X',
    createdAt: 1,
    updatedAt: 1,
    cards: [
      { id: 'c1', front: 'What is the {{c1::mitochondria}}?', back: 'Powerhouse of the cell', kind: 'cloze', schedule: schedule() },
      { id: 'c2', front: 'DNA bases', back: 'Adenine, thymine, cytosine, guanine — π not used', kind: 'basic', schedule: schedule() },
      { id: 'c3', front: 'Ribosome', back: 'Builds proteins 🧬', kind: 'basic', schedule: schedule() },
    ],
  };

  it('round-trips title, subject, author, code, and every card through a URL-safe payload', async () => {
    const { payload, includedCards, truncated } = await encodeSquadDeck(deck);
    expect(includedCards).toBe(3);
    expect(truncated).toBe(false);
    expect(payload).toMatch(/^[01][A-Za-z0-9_-]+$/);
    const link = buildSquadShareLink(payload);
    expect(link.startsWith('https://recalldeck-app.pages.dev/#squad=')).toBe(true);
    const extracted = extractSquadPayload(link);
    expect(extracted).toBe(payload);
    const decoded = await decodeSquadPayload(extracted!);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.deck.title).toBe(deck.title);
    expect(decoded.deck.subject).toBe(deck.subject);
    expect(decoded.deck.authorHandle).toBe(deck.authorHandle);
    expect(decoded.deck.shareCode).toBe(deck.shareCode);
    expect(decoded.deck.cards.map((c) => [c.front, c.back, c.kind])).toEqual(
      deck.cards.map((c) => [c.front, c.back, c.kind]),
    );
  });

  it('imports the classmate\'s actual deck instead of sample cards', async () => {
    const { payload } = await encodeSquadDeck(deck);
    const decoded = await decodeSquadPayload(payload);
    if (!decoded.ok) throw new Error('decode failed');
    const imported = squadDeckToLocalDeck(decoded.deck, schedule, 1234);
    expect(imported.title).toBe('Biology Midterm — Cells & DNA');
    expect(imported.cards).toHaveLength(3);
    expect(imported.cards[2].back).toBe('Builds proteins 🧬');
    expect(imported.cards[0].kind).toBe('cloze');
    expect(imported.id).not.toBe(deck.id);
    expect(imported.cards[0].id).not.toBe('c1');
    expect(imported.title).not.toMatch(/Shared Squad Deck/);
  });

  it('decodes uncompressed payloads and classifies pasted links vs legacy codes', async () => {
    const json = JSON.stringify({ v: 1, t: 'Plain', s: '', a: '', c: 'RD-PLAI-1111', k: [['Q', 'A', 0]] });
    const b64 = Buffer.from(json, 'utf8').toString('base64url');
    const decoded = await decodeSquadPayload('0' + b64);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.deck.subject).toBe('Class Study Squad');
      expect(decoded.deck.cards[0]).toEqual({ front: 'Q', back: 'A', kind: 'basic' });
    }
    expect(classifySquadInput('https://recalldeck-app.pages.dev/#squad=1abcDEF_-9')).toEqual({ kind: 'link', payload: '1abcDEF_-9' });
    expect(classifySquadInput('rd-anat-7k2p')).toEqual({ kind: 'legacy', code: 'RD-ANAT-7K2P' });
    expect(classifySquadInput('   ')).toEqual({ kind: 'empty' });
    expect(classifySquadInput('hello')).toEqual({ kind: 'invalid' });
    expect(readSquadPayloadFromLocation({ hash: '#squad=1abc', search: '' })).toBe('1abc');
  });

  it('rejects corrupted, truncated, and empty payloads with a clear message', async () => {
    for (const bad of ['', '1', '1!!!!', '9abcdef', '1' + Buffer.from('not deflate').toString('base64url'), '0' + Buffer.from('{"v":2}').toString('base64url')]) {
      const res = await decodeSquadPayload(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.length).toBeGreaterThan(10);
    }
    const { payload } = await encodeSquadDeck(deck);
    const chopped = await decodeSquadPayload(payload.slice(0, Math.floor(payload.length * 0.6)));
    expect(chopped.ok).toBe(false);
    const empty = await decodeSquadPayload('0' + Buffer.from(JSON.stringify({ v: 1, t: 'Empty', k: [] })).toString('base64url'));
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toMatch(/no cards/);
  });

  it('caps very large decks so the link stays within the size guard', async () => {
    const big: Deck = {
      ...deck,
      cards: Array.from({ length: 900 }, (_, i) => ({
        id: 'b' + i,
        front: 'Question ' + i + ' ' + Math.random().toString(36).repeat(20),
        back: 'Answer ' + i + ' ' + Math.random().toString(36).repeat(20),
        kind: 'basic' as const,
        schedule: schedule(),
      })),
    };
    const { payload, includedCards, truncated } = await encodeSquadDeck(big);
    expect(truncated).toBe(true);
    expect(includedCards).toBeLessThanOrEqual(SQUAD_MAX_CARDS);
    expect(includedCards).toBeGreaterThan(0);
    expect(payload.length).toBeLessThanOrEqual(SQUAD_MAX_PAYLOAD_CHARS);
    const decoded = await decodeSquadPayload(payload);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.deck.cards).toHaveLength(includedCards);
      expect(decoded.deck.cards[0].front.startsWith('Question 0 ')).toBe(true);
    }
    const tooLong = await decodeSquadPayload('0' + 'A'.repeat(SQUAD_MAX_PAYLOAD_CHARS + 3000));
    expect(tooLong.ok).toBe(false);
  });
});
