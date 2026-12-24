# Strava Year in Sport PWA

Installable Progressive Web App that connects to Strava via OAuth, fetches your runs for any year, renders the animated route web + stats on a transparent or video background, and exports `.webm` directly in the browser.

## Setup (for sharing with friends)

1. Create a Strava API application at **https://www.strava.com/settings/api**.
   - Set **Authorization Callback Domain** to your host (e.g., `localhost` for local testing, or `your-app.vercel.app` / `your-domain.com` when deployed).
2. Run locally with Node.js (v18+):
   ```powershell
   $env:STRAVA_CLIENT_ID="YOUR_CLIENT_ID"
   $env:STRAVA_CLIENT_SECRET="YOUR_CLIENT_SECRET"
   node server.js
   ```
   Open `http://localhost:3000`.
3. To test the animation immediately without Strava OAuth, click **Load Demo Runs**.

## Deploying to Share
Host `server.js` + static files on any Node host (Render, Railway, Fly.io, or a VPS with HTTPS). HTTPS is required for PWA installation and Strava OAuth on public domains.
