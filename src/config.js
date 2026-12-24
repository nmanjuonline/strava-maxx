export const CONFIG = {
  APP_NAME: 'Strava Year in Sport',
  STRAVA: {
    TOKEN_URL: 'https://www.strava.com/oauth/token',
    CODE_RE: /^[a-zA-Z0-9_-]{8,128}$/,
  },
  LIMITS: {
    MAX_JSON_BYTES: 2048,
  },
  SECURITY_HEADERS: {
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' blob: data: https://*.cloudfront.net https://*.strava.com",
      "media-src 'self' blob:",
      "connect-src 'self' https://www.strava.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  },
};

export function getStravaConfig(env) {
  return {
    clientId: String(env.STRAVA_CLIENT_ID || '').trim(),
    clientSecret: String(env.STRAVA_CLIENT_SECRET || '').trim(),
  };
}
