export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/api/config') {
      return Response.json({ clientId: env.STRAVA_CLIENT_ID || '' });
    }

    if (request.method === 'POST' && url.pathname === '/api/strava-token') {
      if (!env.STRAVA_CLIENT_ID || !env.STRAVA_CLIENT_SECRET) {
        return Response.json(
          { error: 'STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET secrets are not configured on this Worker.' },
          { status: 500 }
        );
      }
      try {
        const { code } = await request.json();
        if (!code) return Response.json({ error: 'Missing OAuth code.' }, { status: 400 });

        const tokenRes = await fetch('https://www.strava.com/oauth/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: env.STRAVA_CLIENT_ID,
            client_secret: env.STRAVA_CLIENT_SECRET,
            code,
            grant_type: 'authorization_code',
          }),
        });
        const data = await tokenRes.json();
        if (!tokenRes.ok) {
          return Response.json({ error: data.message || 'Strava token exchange failed' }, { status: tokenRes.status });
        }
        return Response.json({ access_token: data.access_token });
      } catch (err) {
        return Response.json({ error: err.message }, { status: 500 });
      }
    }

    return env.ASSETS.fetch(request);
  },
};
