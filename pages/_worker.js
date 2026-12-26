// RecallDeck Cloudflare Pages Worker — health, PegPay quotes via PEGPAY service binding,
// server-side Pi auth verification, PiNet CSP, and real 404s for unknown routes.

const PEGPAY_SKUS = {
  exam_pack: 1.99,
  term_pass: 3.99,
  mastery_badge: 0.49,
  squad_pass: 0.99,
  creator_tip: 0.49,
};

// Honest static reference rate (Pi per 1 USD) — only ever labelled rateSource: "reference".
const REFERENCE_PI_PER_USD = 17.79;
const PI_NETWORK_FEE = 0.01;
const QUOTE_TTL_MS = 180_000;

const PINET_CSP = "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com";
const PEGPAY_PRICE_URL = 'https://pegpay.internal/v1/dashboard/price';
const PI_ME_URL = 'https://api.minepi.com/v2/me';

// Known SPA routes (client routes: "/" and "/support"; the rest are reserved app routes).
const SPA_ROUTES = new Set(['/', '/dashboard', '/study', '/passes', '/support']);

function normalizePath(pathname) {
  if (pathname.length > 1) return pathname.replace(/\/+$/, '');
  return pathname;
}

function isKnownSpaRoute(pathname) {
  return SPA_ROUTES.has(normalizePath(pathname));
}

function applyPageHeaders(res, status = res.status) {
  const headers = new Headers(res.headers);
  headers.set('content-security-policy', PINET_CSP);
  headers.delete('x-frame-options');
  if (status === 404) headers.set('x-robots-tag', 'noindex, nofollow');
  else headers.delete('x-robots-tag');
  return new Response(res.body, { status, statusText: status === res.status ? res.statusText : undefined, headers });
}

function jsonResponse(payload, status = 200) {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-security-policy': PINET_CSP,
  });
  if (status === 404) headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(JSON.stringify(payload), { status, headers });
}

function notFoundJson() {
  return jsonResponse({ error: 'Not found' }, 404);
}

/**
 * Ask the PEGPAY service binding for the live Pi price.
 * Returns { piPerUsd, rateSource: 'pegpay' } ONLY when the binding returns a valid live price.
 * Otherwise returns the static reference rate labelled rateSource: 'reference'.
 */
async function resolveRate(env) {
  const reference = { piPerUsd: REFERENCE_PI_PER_USD, rateSource: 'reference' };
  if (!env || !env.PEGPAY || typeof env.PEGPAY.fetch !== 'function') return reference;
  try {
    const res = await env.PEGPAY.fetch(PEGPAY_PRICE_URL, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res || !res.ok) return reference;
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object' || data.isLive === false) return reference;
    const raw = data.piUsdRate ?? data.priceUsd;
    const usdPerPi = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(usdPerPi) || usdPerPi <= 0) return reference;
    return { piPerUsd: 1 / usdPerPi, rateSource: 'pegpay' };
  } catch {
    return reference;
  }
}

function buildQuote(sku, piPerUsd, rateSource, now) {
  const usdPeg = PEGPAY_SKUS[sku];
  const sub = Number((usdPeg * piPerUsd).toFixed(2));
  const total = Number((sub + PI_NETWORK_FEE).toFixed(2));
  return {
    sku,
    piSubtotal: sub.toFixed(2),
    piNetworkFee: PI_NETWORK_FEE.toFixed(2),
    piTotal: total.toFixed(2),
    rateSource,
    expiresAt: now + QUOTE_TTL_MS,
  };
}

async function handlePiAuth(request) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400);
  }
  const accessToken = body && typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
  if (!accessToken) {
    return jsonResponse({ error: 'Missing accessToken' }, 400);
  }
  let res;
  try {
    res = await fetch(PI_ME_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return jsonResponse({ error: 'Pi verification unavailable' }, 502);
  }
  if (res.status === 401 || res.status === 403) {
    return jsonResponse({ error: 'Invalid Pi access token' }, 401);
  }
  if (!res.ok) {
    return jsonResponse({ error: `Pi verification failed (HTTP ${res.status})` }, 502);
  }
  const me = await res.json().catch(() => null);
  const uid = me && typeof me.uid === 'string' ? me.uid : '';
  const username = me && typeof me.username === 'string' ? me.username : '';
  if (!uid || !username) {
    return jsonResponse({ error: 'Pi verification returned no user' }, 401);
  }
  return jsonResponse({ ok: true, verified: true, user: { uid, username } });
}

async function serveIndex(env, url, request, status) {
  const indexRes = await env.ASSETS.fetch(new Request(new URL('/index.html', url), { method: 'GET' }));
  const headers = new Headers(indexRes.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  const body = request.method === 'HEAD' ? null : indexRes.body;
  return applyPageHeaders(new Response(body, { status: 200, headers }), status);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/health') {
      return jsonResponse({ ok: true, app: 'recalldeck', timestamp: Date.now() });
    }

    if (path === '/api/pegpay/quotes') {
      const now = Date.now();
      const { piPerUsd, rateSource } = await resolveRate(env);
      const quotes = Object.keys(PEGPAY_SKUS).map((sku) => buildQuote(sku, piPerUsd, rateSource, now));
      return jsonResponse({ quotes, rateSource, fetchedAt: now });
    }

    if (path === '/api/pegpay/quote') {
      const sku = url.searchParams.get('sku') || 'exam_pack';
      if (!(sku in PEGPAY_SKUS)) {
        return jsonResponse({ error: 'Unknown SKU' }, 400);
      }
      const { piPerUsd, rateSource } = await resolveRate(env);
      return jsonResponse(buildQuote(sku, piPerUsd, rateSource, Date.now()));
    }

    if (path === '/api/auth/pi') {
      return handlePiAuth(request);
    }

    if (path.startsWith('/api/')) {
      return notFoundJson();
    }

    if (normalizePath(path) === '/validation-key.txt') {
      const res = await env.ASSETS.fetch(new Request(new URL('/validation-key.txt', url), { method: request.method }));
      const type = res.headers.get('content-type') || '';
      if (res.ok && !type.includes('text/html')) {
        const headers = new Headers(res.headers);
        headers.set('content-type', 'text/plain; charset=utf-8');
        return applyPageHeaders(new Response(res.body, { status: 200, headers }), 200);
      }
      return applyPageHeaders(
        new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
        404,
      );
    }

    if (isKnownSpaRoute(path)) {
      return serveIndex(env, url, request, 200);
    }

    // Static assets (files with an extension) — serve as-is, 404 if missing.
    const assetRes = await env.ASSETS.fetch(request);
    const assetType = assetRes.headers.get('content-type') || '';
    const looksLikeSpaFallback = assetType.includes('text/html');
    // Pages serves index.html (200, text/html) for unknown extensionless paths, so any
    // HTML response here for a non-.html path is the SPA fallback -> treat as unknown route.
    if (assetRes.status !== 404 && (!looksLikeSpaFallback || path.endsWith('.html'))) {
      return applyPageHeaders(assetRes);
    }

    // Unknown route: real 404 + noindex, still render the SPA shell.
    if (!path.includes('.') || looksLikeSpaFallback) {
      return serveIndex(env, url, request, 404);
    }
    return applyPageHeaders(
      new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
      404,
    );
  },
};
