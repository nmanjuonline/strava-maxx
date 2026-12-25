import { CONFIG, getStravaConfig } from '../config.js';
import { jsonResponse, withSecurityHeaders } from '../router.js';

const AVATAR_HOST_RE = /(^|\.)(cloudfront\.net|strava\.com)$/i;

export function registerAuthRoutes(router) {
  router.on('GET', '/api/avatar', async (request) => {
    const reqUrl = new URL(request.url);
    const target = reqUrl.searchParams.get('url') || '';
    let parsed;
    try {
      parsed = new URL(target);
    } catch {
      return jsonResponse({ error: 'Invalid avatar URL.' }, 400);
    }
    if (parsed.protocol !== 'https:' || !AVATAR_HOST_RE.test(parsed.hostname)) {
      return jsonResponse({ error: 'Avatar host not allowed.' }, 403);
    }
    try {
      const upstream = await fetch(parsed.toString(), { redirect: 'follow' });
      const ct = upstream.headers.get('content-type') || '';
      if (!upstream.ok || !ct.startsWith('image/')) {
        return jsonResponse({ error: 'Avatar unavailable.' }, 502);
      }
      return withSecurityHeaders(
        new Response(upstream.body, {
          status: 200,
          headers: {
            'Content-Type': ct,
            'Cache-Control': 'public, max-age=86400',
          },
        })
      );
    } catch {
      return jsonResponse({ error: 'Avatar fetch failed.' }, 502);
    }
  });

  router.on('GET', '/api/config', async (_request, env) => {
    const { clientId } = getStravaConfig(env);
    return jsonResponse({ clientId });
  });

  router.on('POST', '/api/strava-token', async (request, env) => {
    const { clientId, clientSecret } = getStravaConfig(env);
    if (!clientId || !clientSecret) {
      return jsonResponse({ error: 'Strava OAuth is not configured on this server.' }, 503);
    }

    const ct = request.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('application/json')) {
      return jsonResponse({ error: 'Unsupported content type.' }, 415);
    }

    const raw = await request.text();
    if (raw.length > CONFIG.LIMITS.MAX_JSON_BYTES) {
      return jsonResponse({ error: 'Request payload too large.' }, 413);
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }

    const code = typeof body?.code === 'string' ? body.code.trim() : '';
    if (!CONFIG.STRAVA.CODE_RE.test(code)) {
      return jsonResponse({ error: 'Invalid authorization code.' }, 400);
    }

    try {
      const tokenRes = await fetch(CONFIG.STRAVA.TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          grant_type: 'authorization_code',
        }),
      });
      const data = await tokenRes.json();
      if (!tokenRes.ok || !data?.access_token) {
        return jsonResponse({ error: 'Strava authorization failed.' }, 401);
      }
      return jsonResponse({ access_token: data.access_token });
    } catch {
      return jsonResponse({ error: 'Unable to reach Strava.' }, 502);
    }
  });

  router.on('POST', '/api/strava-deauthorize', async (request) => {
    const ct = request.headers.get('content-type') || '';
    if (!ct.toLowerCase().includes('application/json')) {
      return jsonResponse({ error: 'Unsupported content type.' }, 415);
    }
    const raw = await request.text();
    if (raw.length > CONFIG.LIMITS.MAX_JSON_BYTES) {
      return jsonResponse({ error: 'Request payload too large.' }, 413);
    }
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const token = typeof body?.access_token === 'string' ? body.access_token.trim() : '';
    if (!token || token.length > 256) {
      return jsonResponse({ error: 'Invalid token.' }, 400);
    }
    try {
      const deauthRes = await fetch('https://www.strava.com/oauth/deauthorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ access_token: token }),
      });
      return jsonResponse({ ok: deauthRes.ok }, deauthRes.ok ? 200 : 502);
    } catch {
      return jsonResponse({ ok: false }, 502);
    }
  });
}
