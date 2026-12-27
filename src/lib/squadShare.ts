/**
 * Study-Squad deck sharing.
 *
 * A Squad Share Link carries the classmate's ACTUAL deck (title, subject, author,
 * share code, and every card front/back/kind) in a compact, URL-safe payload in the
 * URL hash: https://recalldeck-app.pages.dev/#squad=<payload>
 *
 * Payload = "1" + base64url(deflate-raw(JSON)) when compression is available,
 * or "0" + base64url(JSON) otherwise. Decoders accept both.
 */

import type { Deck, Flashcard } from './types';

export const SQUAD_SHARE_ORIGIN = 'https://recalldeck-app.pages.dev';
export const SQUAD_HASH_KEY = 'squad';
export const SQUAD_MAX_CARDS = 300;
export const SQUAD_MAX_PAYLOAD_CHARS = 24000; // keeps links usable in chat apps / QR
export const SQUAD_MAX_TEXT_CHARS = 2000; // per card side

export interface SquadSharedDeck {
  title: string;
  subject: string;
  authorHandle: string;
  shareCode: string;
  cards: Array<{ front: string; back: string; kind: 'basic' | 'cloze' }>;
  truncated: boolean;
}

export type SquadDecodeResult =
  | { ok: true; deck: SquadSharedDeck }
  | { ok: false; error: string };

export type SquadInputKind =
  | { kind: 'link'; payload: string }
  | { kind: 'legacy'; code: string }
  | { kind: 'empty' }
  | { kind: 'invalid' };

const CORRUPT_MESSAGE =
  'This Squad Share Link looks damaged or incomplete. Ask your classmate to send the full link again.';

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('bad base64url');
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipeBytes(bytes: Uint8Array, stream: { readable: ReadableStream; writable: WritableStream }): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  void writer.write(bytes).catch(() => {});
  void writer.close().catch(() => {});
  const buf = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    return await pipeBytes(bytes, new CompressionStream('deflate-raw') as unknown as { readable: ReadableStream; writable: WritableStream });
  } catch {
    return null;
  }
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('no inflate');
  return pipeBytes(bytes, new DecompressionStream('deflate-raw') as unknown as { readable: ReadableStream; writable: WritableStream });
}

function clip(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

export async function encodeSquadDeck(
  deck: Pick<Deck, 'title' | 'subject' | 'authorHandle' | 'shareCode' | 'cards'>,
): Promise<{ payload: string; includedCards: number; truncated: boolean }> {
  const all = deck.cards.filter((c) => (c.front || '').trim() || (c.back || '').trim());
  let cards = all.slice(0, SQUAD_MAX_CARDS);
  const build = async (list: Flashcard[]) => {
    const json = JSON.stringify({
      v: 1,
      t: clip(deck.title, 200),
      s: clip(deck.subject, 120),
      a: clip(deck.authorHandle, 80),
      c: clip(deck.shareCode, 40),
      k: list.map((c) => [clip(c.front, SQUAD_MAX_TEXT_CHARS), clip(c.back, SQUAD_MAX_TEXT_CHARS), c.kind === 'cloze' ? 1 : 0]),
    });
    const raw = new TextEncoder().encode(json);
    const zipped = await deflateRaw(raw);
    if (zipped && zipped.length < raw.length) return '1' + bytesToBase64Url(zipped);
    return '0' + bytesToBase64Url(raw);
  };
  let payload = await build(cards);
  // Size guard: drop trailing cards until the link fits.
  while (payload.length > SQUAD_MAX_PAYLOAD_CHARS && cards.length > 1) {
    cards = cards.slice(0, Math.max(1, Math.floor(cards.length * 0.8)));
    payload = await build(cards);
  }
  return { payload, includedCards: cards.length, truncated: cards.length < all.length };
}

export function buildSquadShareLink(payload: string, origin: string = SQUAD_SHARE_ORIGIN): string {
  return origin.replace(/\/+$/, '') + '/#' + SQUAD_HASH_KEY + '=' + payload;
}

export async function decodeSquadPayload(payload: string): Promise<SquadDecodeResult> {
  try {
    const clean = (payload || '').trim();
    if (clean.length < 3) return { ok: false, error: CORRUPT_MESSAGE };
    if (clean.length > SQUAD_MAX_PAYLOAD_CHARS + 2000) {
      return { ok: false, error: 'This Squad Share Link is too large to open safely.' };
    }
    const flag = clean[0];
    const bytes = base64UrlToBytes(clean.slice(1));
    let jsonBytes: Uint8Array;
    if (flag === '1') jsonBytes = await inflateRaw(bytes);
    else if (flag === '0') jsonBytes = bytes;
    else return { ok: false, error: CORRUPT_MESSAGE };
    if (jsonBytes.length > 2_000_000) return { ok: false, error: 'This Squad Share Link is too large to open safely.' };
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes)) as Record<string, unknown>;
    if (!data || typeof data !== 'object' || data.v !== 1 || !Array.isArray(data.k)) {
      return { ok: false, error: CORRUPT_MESSAGE };
    }
    const title = clip(data.t, 200).trim();
    if (!title) return { ok: false, error: CORRUPT_MESSAGE };
    const rawCards = data.k as unknown[];
    const truncated = rawCards.length > SQUAD_MAX_CARDS;
    const cards: SquadSharedDeck['cards'] = [];
    for (const entry of rawCards.slice(0, SQUAD_MAX_CARDS)) {
      if (!Array.isArray(entry)) continue;
      const front = clip(entry[0], SQUAD_MAX_TEXT_CHARS);
      const back = clip(entry[1], SQUAD_MAX_TEXT_CHARS);
      if (!front.trim() && !back.trim()) continue;
      cards.push({ front, back, kind: entry[2] === 1 ? 'cloze' : 'basic' });
    }
    if (cards.length === 0) return { ok: false, error: 'This Squad Share Link has no cards in it.' };
    return {
      ok: true,
      deck: {
        title,
        subject: clip(data.s, 120).trim() || 'Class Study Squad',
        authorHandle: clip(data.a, 80).trim() || '@classmate',
        shareCode: clip(data.c, 40).trim().toUpperCase(),
        cards,
        truncated,
      },
    };
  } catch {
    return { ok: false, error: CORRUPT_MESSAGE };
  }
}

/** Pull a squad payload out of a URL hash, full URL, or raw pasted payload. */
export function extractSquadPayload(input: string): string | null {
  const text = (input || '').trim();
  if (!text) return null;
  const m = text.match(/[#&?]squad=([A-Za-z0-9_-]+)/);
  if (m) return m[1];
  return null;
}

const LEGACY_CODE_RE = /^RD-[A-Z0-9]{1,8}-[A-Z0-9]{1,8}$/;

/** Classify what a learner typed or pasted into the Study-Squad join box. */
export function classifySquadInput(input: string): SquadInputKind {
  const text = (input || '').trim();
  if (!text) return { kind: 'empty' };
  const fromUrl = extractSquadPayload(text);
  if (fromUrl) return { kind: 'link', payload: fromUrl };
  if (/^[01][A-Za-z0-9_-]{20,}$/.test(text) && !LEGACY_CODE_RE.test(text.toUpperCase())) {
    return { kind: 'link', payload: text };
  }
  const upper = text.toUpperCase();
  if (upper.startsWith('RD-') && upper.length >= 6) return { kind: 'legacy', code: upper };
  return { kind: 'invalid' };
}

export function readSquadPayloadFromLocation(loc: { hash?: string; search?: string } = typeof window !== 'undefined' ? window.location : {}): string | null {
  return extractSquadPayload(loc.hash || '') ?? extractSquadPayload(loc.search ? '?' + loc.search.replace(/^\?/, '') : '');
}

/** Build a fresh local deck from a shared payload, with new scheduling for the importer. */
export function squadDeckToLocalDeck(
  shared: SquadSharedDeck,
  makeSchedule: () => Flashcard['schedule'],
  now = Date.now(),
): Deck {
  return {
    id: 'squad-' + now.toString(36) + '-' + Math.random().toString(36).slice(2, 6),
    title: shared.title,
    subject: shared.subject,
    authorHandle: shared.authorHandle,
    shareCode: shared.shareCode || 'RD-SQUAD-' + now.toString(36).toUpperCase().slice(-4),
    importedFromSquad: true,
    createdAt: now,
    updatedAt: now,
    cards: shared.cards.map((c, i) => ({
      id: 'squad-card-' + now.toString(36) + '-' + i,
      front: c.front,
      back: c.back,
      kind: c.kind,
      schedule: makeSchedule(),
    })),
  };
}

export const SQUAD_LEGACY_UNKNOWN_MESSAGE =
  'Squad codes alone cannot carry a classmate\'s cards. Ask them for their Squad Share Link and paste it here.';
