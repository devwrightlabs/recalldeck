import type { Deck, LiveQuote, PegPaySku, QuoteBook } from './types';

/**
 * Public PegPay SDK pattern for RecallDeck.
 *
 * All items are USD-pegged internally and displayed STRICTLY in Pi only
 * (no currency symbols in user-facing UI), with subtle "Powered by PegPay" attribution.
 * Strictly non-custodial: zero wallet seeds, zero escrow, zero auto-renewing subscriptions.
 */

export interface PegPayItemSpec {
  sku: PegPaySku;
  title: string;
  tagline: string;
  /** Internal USD peg input used only by quote calculation — never shown in UI */
  usdPeg: number;
  durationLabel: string;
  category: 'pass' | 'utility';
  highlights: string[];
}

export const PEGPAY_ITEMS: Record<PegPaySku, PegPayItemSpec> = {
  exam_pack: {
    sku: 'exam_pack',
    title: 'Exam Pack',
    tagline: '30-day one-time study boost — never auto-renews',
    usdPeg: 1.99,
    durationLabel: '30 days · One-time',
    category: 'pass',
    highlights: [
      'Unlimited decks & cards for cram season',
      'Unlimited Cram Drills & Audio Readback mode',
      'Exam-date .ics calendar plan & offline export (CSV, Anki TSV, JSON)',
    ],
  },
  term_pass: {
    sku: 'term_pass',
    title: 'Term Pass',
    tagline: 'Full 120-day semester pass + class deck publishing',
    usdPeg: 3.99,
    durationLabel: '120 days · One-time',
    category: 'pass',
    highlights: [
      'Everything in Exam Pack for a full 120-day term',
      'Publish live updates to shared class decks',
      'Priority Proof-of-Study certificate stamping',
    ],
  },
  mastery_badge: {
    sku: 'mastery_badge',
    title: 'Pi-Verified Mastery Certificate',
    tagline: 'Stamp a tamper-evident SHA-256 Proof-of-Study badge',
    usdPeg: 0.49,
    durationLabel: 'Permanent proof stamp',
    category: 'utility',
    highlights: [
      'Cryptographic SHA-256 verification digest',
      'Shareable & printable completion card',
      'Proves mastery % and study streak',
    ],
  },
  squad_pass: {
    sku: 'squad_pass',
    title: 'Study-Squad Shared Pass',
    tagline: 'Unlock a shared class deck code for your whole group',
    usdPeg: 0.99,
    durationLabel: 'Per deck · One-time',
    category: 'utility',
    highlights: [
      'Shareable RD- deck code for classmates',
      'Works in any browser without requiring sign-up',
      'Synced deck updates for your study squad',
    ],
  },
  creator_tip: {
    sku: 'creator_tip',
    title: 'Tip Deck Creator',
    tagline: 'Thank a classmate or teacher directly in Pi',
    usdPeg: 0.49,
    durationLabel: 'Direct non-custodial Pi checkout',
    category: 'utility',
    highlights: [
      'Supports students sharing quality decks',
      'Non-custodial direct Pi checkout via PegPay',
      'Recorded in your study gratitude log',
    ],
  },
};

export const ALL_SKUS: PegPaySku[] = [
  'exam_pack',
  'term_pass',
  'mastery_badge',
  'squad_pass',
  'creator_tip',
];

/** Reference Dec 26, 2026 Kraken PI/USD rate (1 USD ≈ 17.79 PI) used only when live API is offline */
export const REFERENCE_PI_PER_USD = 17.79;
export const PI_NETWORK_FEE = 0.01;
export const QUOTE_TTL_MS = 180_000; // 3 minutes
export const QUOTE_CACHE_KEY = 'recalldeck_pegpay_quotes_v1';

export function formatPiAmount(amount: number | string): string {
  const n = typeof amount === 'number' ? amount : Number(amount);
  return `${n.toFixed(2)} Pi`;
}

export function buildReferenceQuote(sku: PegPaySku, now = Date.now(), piPerUsd = REFERENCE_PI_PER_USD): LiveQuote {
  const spec = PEGPAY_ITEMS[sku];
  const sub = Number((spec.usdPeg * piPerUsd).toFixed(2));
  const total = Number((sub + PI_NETWORK_FEE).toFixed(2));
  return {
    sku,
    piSubtotal: sub.toFixed(2),
    piNetworkFee: PI_NETWORK_FEE.toFixed(2),
    piTotal: total.toFixed(2),
    rateSource: 'fallback',
    expiresAt: now + QUOTE_TTL_MS,
  };
}

export function buildReferenceQuoteBook(now = Date.now()): QuoteBook {
  const quotes = {} as Record<PegPaySku, LiveQuote>;
  for (const sku of ALL_SKUS) {
    quotes[sku] = buildReferenceQuote(sku, now);
  }
  return { origin: 'reference', quotes, fetchedAt: now };
}

export function isQuoteExpired(quote: LiveQuote, now = Date.now()): boolean {
  return now >= quote.expiresAt;
}

const PI_NUM_RE = /^\d+\.\d{2}$/;

function parseOneQuote(raw: unknown, now: number): LiveQuote | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  if (typeof q.sku !== 'string' || !(q.sku in PEGPAY_ITEMS)) return null;
  if (
    typeof q.piSubtotal !== 'string' ||
    typeof q.piNetworkFee !== 'string' ||
    typeof q.piTotal !== 'string' ||
    !PI_NUM_RE.test(q.piSubtotal) ||
    !PI_NUM_RE.test(q.piNetworkFee) ||
    !PI_NUM_RE.test(q.piTotal)
  ) {
    return null;
  }
  const rateSource = q.rateSource === 'pegpay' || q.rateSource === 'last_known' ? q.rateSource : 'fallback';
  const expiresAt = typeof q.expiresAt === 'number' && q.expiresAt > now ? q.expiresAt : now + QUOTE_TTL_MS;
  return {
    sku: q.sku as PegPaySku,
    piSubtotal: q.piSubtotal,
    piNetworkFee: q.piNetworkFee,
    piTotal: q.piTotal,
    rateSource,
    expiresAt,
  };
}

export async function fetchPegPayQuotes(): Promise<{ book: QuoteBook; error?: string }> {
  const now = Date.now();
  try {
    const res = await fetch('/api/pegpay/quotes', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`Quote service returned ${res.status}`);
    }
    const data = (await res.json()) as { quotes?: unknown[] };
    if (!Array.isArray(data.quotes)) {
      throw new Error('Malformed quote payload');
    }
    const parsed = {} as Record<PegPaySku, LiveQuote>;
    for (const item of data.quotes) {
      const q = parseOneQuote(item, now);
      if (q) parsed[q.sku] = q;
    }
    for (const sku of ALL_SKUS) {
      if (!parsed[sku]) parsed[sku] = buildReferenceQuote(sku, now);
    }
    const book: QuoteBook = { origin: 'live', quotes: parsed, fetchedAt: now };
    try {
      localStorage.setItem(QUOTE_CACHE_KEY, JSON.stringify(book));
    } catch {
      // ignore storage quota
    }
    return { book };
  } catch (err) {
    // Try cached quote book first, then reference fallback
    try {
      const cachedRaw = localStorage.getItem(QUOTE_CACHE_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as QuoteBook;
        if (cached && cached.quotes && ALL_SKUS.every((s) => Boolean(cached.quotes[s]))) {
          // Refresh expiry slightly so user can still inspect cached rates
          const refreshed = { ...cached.quotes };
          for (const sku of ALL_SKUS) {
            refreshed[sku] = { ...refreshed[sku], expiresAt: now + QUOTE_TTL_MS };
          }
          return {
            book: { origin: 'cached', quotes: refreshed, fetchedAt: cached.fetchedAt },
            error: err instanceof Error ? err.message : 'Live quote unavailable',
          };
        }
      }
    } catch {
      // ignore cache parse errors
    }
    return {
      book: buildReferenceQuoteBook(now),
      error: err instanceof Error ? err.message : 'Live quote unavailable',
    };
  }
}

/**
 * Generates a tamper-evident SHA-256 Proof-of-Study digest using Web Crypto API
 * (with deterministic fallback for environments without crypto.subtle).
 */
export async function generateMasteryDigest(input: {
  learnerHandle: string;
  deckTitle: string;
  masteryPercent: number;
  cardCount: number;
  issuedAt: number;
}): Promise<string> {
  const payload = `recalldeck:proof:v1|${input.learnerHandle}|${input.deckTitle}|${input.masteryPercent}|${input.cardCount}|${input.issuedAt}`;
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const encoded = new TextEncoder().encode(payload);
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoded);
    const bytes = Array.from(new Uint8Array(hashBuffer));
    const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    return `RD-PROOF-${hex.slice(0, 16).toUpperCase()}`;
  }
  // Deterministic fallback hash
  let h = 0x811c9dc5;
  for (let i = 0; i < payload.length; i++) {
    h ^= payload.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `RD-PROOF-${(h >>> 0).toString(16).padStart(8, '0').toUpperCase()}`;
}

/** Build an .ics calendar file with spaced review sessions leading up to examDate (YYYY-MM-DD). */
export function buildExamIcs(deck: Deck, examDateStr: string): string {
  const exam = new Date(`${examDateStr}T09:00:00`);
  if (Number.isNaN(exam.getTime())) return '';
  const now = new Date();
  const daysLeft = Math.max(1, Math.min(30, Math.ceil((exam.getTime() - now.getTime()) / 86_400_000)));
  const offsets = daysLeft <= 4 ? [daysLeft, Math.max(1, daysLeft - 1), 0] : [daysLeft, Math.round(daysLeft * 0.6), Math.round(daysLeft * 0.25), 1, 0];
  const uniqueOffsets = Array.from(new Set(offsets)).sort((a, b) => b - a);

  const fmtDate = (d: Date) =>
    d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  const events = uniqueOffsets.map((offset, idx) => {
    const sessionStart = new Date(exam.getTime() - offset * 86_400_000);
    const sessionEnd = new Date(sessionStart.getTime() + 25 * 60_000);
    const label = offset === 0 ? 'Final Cram Sprint' : `Spaced Review #${idx + 1}`;
    return [
      'BEGIN:VEVENT',
      `UID:recalldeck-${deck.id}-${idx}@devwrightlabs.app`,
      `DTSTAMP:${fmtDate(now)}`,
      `DTSTART:${fmtDate(sessionStart)}`,
      `DTEND:${fmtDate(sessionEnd)}`,
      `SUMMARY:RecallDeck: ${deck.title} (${label})`,
      `DESCRIPTION:Review ${deck.cards.length} cards in RecallDeck before your exam on ${examDateStr}.`,
      'END:VEVENT',
    ].join('\r\n');
  });

  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DevWright Labs//RecallDeck//EN',
    ...events,
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

export function exportDeckAsCsv(deck: Deck): string {
  const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const rows = ['Front,Back,Type', ...deck.cards.map((c) => `${esc(c.front)},${esc(c.back)},${c.kind}`)];
  return rows.join('\n');
}

export function exportDeckAsAnkiTsv(deck: Deck): string {
  const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim();
  return deck.cards.map((c) => `${clean(c.front)}\t${clean(c.back)}`).join('\n');
}
