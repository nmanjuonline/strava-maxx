const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3000);
const CLIENT_ID = process.env.STRAVA_CLIENT_ID || '';
const CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET || '';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/api/config') {
    return sendJson(res, 200, { clientId: CLIENT_ID });
  }

  if (req.method === 'POST' && url.pathname === '/api/strava-token') {
    if (!CLIENT_ID || !CLIENT_SECRET) {
      return sendJson(res, 500, { error: 'STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET must be set on the server.' });
    }
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const { code } = JSON.parse(body || '{}');
      if (!code) return sendJson(res, 400, { error: 'Missing OAuth code.' });
      const tokenRes = await fetch('https://www.strava.com/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: CLIENT_ID,
          client_secret: CLIENT_SECRET,
          code,
          grant_type: 'authorization_code',
        }),
      });
      const data = await tokenRes.json();
      if (!tokenRes.ok) return sendJson(res, tokenRes.status, { error: data.message || 'Strava token exchange failed' });
      return sendJson(res, 200, { access_token: data.access_token });
    } catch (err) {
      return sendJson(res, 500, { error: err.message });
    }
  }

  const safePath = url.pathname === '/' ? '/index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, '');
  const filePath = path.join(__dirname, safePath);
  if (!filePath.startsWith(__dirname) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Strava Year in Sport PWA running at http://localhost:${PORT}`);
});
