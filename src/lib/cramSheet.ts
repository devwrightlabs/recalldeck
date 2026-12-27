import type { Deck } from './types';

export const CRAM_SHEET_MAX_CARDS = 200;

function esc(value: string): string {
  return (value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Cards closest to being forgotten first: due/lapsed cards, then lowest stability. */
export function orderForCramSheet(deck: Pick<Deck, 'cards'>, now = Date.now()) {
  return [...deck.cards].sort((a, b) => {
    const aDue = a.schedule.dueAt <= now ? 0 : 1;
    const bDue = b.schedule.dueAt <= now ? 0 : 1;
    if (aDue !== bDue) return aDue - bDue;
    if (b.schedule.lapses !== a.schedule.lapses) return b.schedule.lapses - a.schedule.lapses;
    return a.schedule.stability - b.schedule.stability;
  });
}

/**
 * Printable one-page-per-~25-cards cram sheet (HTML file). Answers sit in a
 * column the learner can fold away. Weakest cards come first.
 */
export function buildCramSheetHtml(deck: Deck, now = Date.now()): string {
  const cards = orderForCramSheet(deck, now).slice(0, CRAM_SHEET_MAX_CARDS);
  const rows = cards
    .map((c, i) => {
      const front = c.kind === 'cloze' ? c.front.replace(/\{\{([^}]+)\}\}/g, '_____') : c.front;
      const back = c.kind === 'cloze'
        ? [...c.front.matchAll(/\{\{([^}]+)\}\}/g)].map((m) => m[1]).join(', ') || c.back
        : c.back;
      return '<tr><td class="n">' + (i + 1) + '</td><td>' + esc(front) + '</td><td class="a">' + esc(back) + '</td></tr>';
    })
    .join('\n');
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + esc(deck.title) + ' — Cram Sheet</title>',
    '<style>body{font-family:system-ui,-apple-system,sans-serif;margin:20px;color:#0f172a}h1{font-size:20px;margin:0 0 4px}p{margin:0 0 12px;color:#475569;font-size:13px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #cbd5e1;padding:8px;vertical-align:top;font-size:14px;text-align:left}th{background:#eef2ff}.n{width:28px;color:#64748b}.a{width:45%}@media print{.a{color:#0f172a}}</style>',
    '</head><body>',
    '<h1>' + esc(deck.title) + '</h1>',
    '<p>Cram sheet · ' + cards.length + ' cards · weakest and due cards first · fold along the answer column to self-test.</p>',
    '<table><thead><tr><th class="n">#</th><th>Prompt</th><th class="a">Answer</th></tr></thead><tbody>',
    rows,
    '</tbody></table></body></html>',
  ].join('\n');
}
