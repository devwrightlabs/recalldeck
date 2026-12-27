import type { MasteryCertificate } from './types';

export const CERTIFICATE_SHARE_URL = 'https://recalldeck-app.pages.dev';

export type CertificateShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export function buildCertificateShareText(cert: MasteryCertificate): string {
  return [
    'Pi-Verified Mastery Certificate',
    cert.deckTitle,
    cert.learnerHandle +
      ' · ' +
      cert.masteryPercent +
      '% mastered · ' +
      cert.cardCount +
      ' cards · ' +
      cert.streakDays +
      ' day streak',
    'Proof: ' + cert.digest,
    CERTIFICATE_SHARE_URL,
  ].join('\n');
}

export interface CertificateShareDeps {
  share?: (data: ShareData) => Promise<void>;
  writeText?: (text: string) => Promise<void>;
}

function isAbort(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: string }).name === 'AbortError'
  );
}

export async function shareMasteryCertificate(
  cert: MasteryCertificate,
  deps: CertificateShareDeps = {},
): Promise<CertificateShareOutcome> {
  const text = buildCertificateShareText(cert);
  // Native share sheets append data.url, so drop the trailing URL from data.text
  // to avoid showing the link twice. Clipboard fallback keeps the full text.
  const shareText = text.endsWith('\n' + CERTIFICATE_SHARE_URL)
    ? text.slice(0, -(CERTIFICATE_SHARE_URL.length + 1))
    : text;
  const data: ShareData = {
    title: 'Pi-Verified Mastery Certificate',
    text: shareText,
    url: CERTIFICATE_SHARE_URL,
  };

  const shareFn =
    deps.share ??
    (typeof navigator !== 'undefined' && typeof navigator.share === 'function'
      ? navigator.share.bind(navigator)
      : undefined);

  if (shareFn) {
    try {
      await shareFn(data);
      return 'shared';
    } catch (err) {
      if (isAbort(err)) return 'cancelled';
    }
  }

  const write =
    deps.writeText ??
    (typeof navigator !== 'undefined' && navigator.clipboard?.writeText
      ? navigator.clipboard.writeText.bind(navigator.clipboard)
      : undefined);

  if (!write) return 'failed';
  try {
    await write(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
