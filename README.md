# Route Wrap — Annual Run Recap PWA

Installable Progressive Web App that connects to Strava via OAuth (compatible with Strava, not affiliated with Strava, Inc.), fetches your own runs for 2024–2026 in a single pass, immediately deauthorizes your token, renders an animated route recap video in the browser, and exports `.mp4` / `.webm` locally.

## Setup (for sharing with friends)

1. Create a Strava API application at **https://www.strava.com/settings/api**.
   - Set **Authorization Callback Domain** to your host (e.g., `localhost` for local testing, or your deployed HTTPS domain).
2. Run locally with Node.js (v18+):
   ```powershell
   $env:STRAVA_CLIENT_ID="YOUR_CLIENT_ID"
   $env:STRAVA_CLIENT_SECRET="YOUR_CLIENT_SECRET"
   node server.js
   ```
   Open `http://localhost:3000`.
3. To bypass Strava OAuth limits, users can upload a **Strava bulk export (`.zip` / `activities.csv`)** or individual **`.gpx` / `.tcx` (`.gz`)** files directly under **Upload Runs (No Login)** — parsed 100% locally in the browser.
4. To test the animation immediately without Strava OAuth or files, click **Demo Runs**.

## Deploying to Share

Deploy via Cloudflare Workers (`wrangler.jsonc`, serving `./public`) or host `server.js` + static files on any Node host with HTTPS. HTTPS is required for PWA installation and Strava OAuth on public domains.

## Strava App Review Checklist

Before submitting for athlete capacity beyond 10 via **https://developers.strava.com/docs/rate-limits/**:

- Download official unmodified assets from **https://developers.strava.com/guidelines/**:
  - Replace the `#btn-connect` inner content in `index.html` / `public/index.html` with the official **Connect with Strava** button (`48px @1x`, `96px @2x`).
  - Add the official **Powered by Strava** logo to the app footer and exported media if using Strava logo attribution.
- Keep `public/` synced with the root static files (`index.html`, `privacy.html`, `app.js`, `import.js`, `styles.css`, `sw.js`, `manifest.webmanifest`).
- Verify your live app serves `/privacy.html` and shows the **View on Strava** link when Strava data is loaded.
