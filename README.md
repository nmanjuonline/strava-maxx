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
3. To test the animation immediately without Strava OAuth, click **Demo Runs**.

## Deploying to Share

Deploy via Cloudflare Workers (`wrangler.jsonc`, serving `./public`) or host `server.js` + static files on any Node host with HTTPS. HTTPS is required for PWA installation and Strava OAuth on public domains.

## Strava App Review Checklist

- Official unmodified assets from **https://developers.strava.com/guidelines/** are bundled under `icons/` and `public/icons/`:
  - `btn_strava_connect_with_orange_x2.png` (`474×96`, rendered at `48px` height @1x)
  - `api_logo_pwrdBy_strava_horiz_white.png` (`365×37`, rendered without a box in the app footer and privacy notice — excluded from video export)
- Keep `public/` synced with the root static files (`index.html`, `privacy.html`, `app.js`, `styles.css`, `sw.js`, `manifest.webmanifest`, `icons/`).
- Verify your live app serves `/privacy.html` and shows the **View on Strava** link when Strava data is loaded.
- Submit via the Developer Program form at **https://developers.strava.com/docs/rate-limits/**.
