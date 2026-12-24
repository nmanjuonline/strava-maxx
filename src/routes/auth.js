import { CONFIG, getStravaConfig } from '../config.js';
import { jsonResponse } from '../router.js';

export function registerAuthRoutes(router) {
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
}
