import { CONFIG } from './config.js';

export function withSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(CONFIG.SECURITY_HEADERS)) {
    headers.set(k, v);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function jsonResponse(data, status = 200) {
  return withSecurityHeaders(
    new Response(JSON.stringify(data), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    })
  );
}

export function createRouter() {
  const routes = [];
  return {
    on(method, path, handler) {
      routes.push({ method, path, handler });
    },
    async handle(request, env, fallback) {
      const url = new URL(request.url);
      for (const r of routes) {
        if (r.method === request.method && r.path === url.pathname) {
          return r.handler(request, env);
        }
      }
      const assetRes = await fallback(request);
      return withSecurityHeaders(assetRes);
    },
  };
}
