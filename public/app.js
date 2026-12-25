import { importRunFiles } from './import.js';

const W = 1080;
const H = 1920;
const FPS = 60;
const ROUTE_CX = 540;
const ROUTE_CY = 770;
const ROUTE_RADIUS = 385;
const BOX_HALF = 430;
const BOX_X0 = ROUTE_CX - BOX_HALF;
const BOX_Y0 = ROUTE_CY - BOX_HALF;
const BOX_SIZE = BOX_HALF * 2;
const MAX_SEG_JUMP = ROUTE_RADIUS * 0.35;
const NEON = '#d4ff26';

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const bgVideo = document.getElementById('bg-video');
const statusEl = document.getElementById('status-banner');
const summaryStrip = document.getElementById('summary-strip');
const exportNote = document.getElementById('export-note');
const exportDownload = document.getElementById('export-download');
const stageLoader = document.getElementById('stage-loader');
const stageLoaderText = document.getElementById('stage-loader-text');
const offlinePill = document.getElementById('offline-pill');
const stravaProfileRow = document.getElementById('strava-profile-row');
const stravaProfileLink = document.getElementById('strava-profile-link');

function setLoading(msg) {
  if (msg) {
    stageLoaderText.textContent = msg;
    stageLoader.classList.remove('hidden');
    statusEl.textContent = msg;
  } else {
    stageLoader.classList.add('hidden');
  }
}

const trailsCanvas = document.createElement('canvas');
trailsCanvas.width = BOX_SIZE;
trailsCanvas.height = BOX_SIZE;
const trailsCtx = trailsCanvas.getContext('2d');

const state = {
  athlete: { id: null, name: 'Runner', avatar: null },
  avatarImg: null,
  runs: [],
  stravaRunsByYear: null,
  year: 2026,
  durationSec: 15,
  bgMode: 'image',
  bgImg: null,
  mediaObjectUrl: '',
  brightness: 0.56,
  showScrim: true,
  showHeader: true,
  playing: false,
  rafId: 0,
  captureTrack: null,
  token: sessionStorage.getItem('strava_token') || '',
  clientId: '',
  deferredPrompt: null,
};

// --- PWA Install, Offline & Service Worker ---
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
function syncOnline() {
  offlinePill.classList.toggle('hidden', navigator.onLine);
}
window.addEventListener('online', syncOnline);
window.addEventListener('offline', syncOnline);
syncOnline();

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  if (localStorage.getItem('yis_install_dismissed') === '1') return;
  state.deferredPrompt = e;
  document.getElementById('btn-install').classList.remove('hidden');
});
document.getElementById('btn-install').addEventListener('click', async () => {
  if (!state.deferredPrompt) return;
  state.deferredPrompt.prompt();
  const { outcome } = await state.deferredPrompt.userChoice;
  if (outcome === 'dismissed') localStorage.setItem('yis_install_dismissed', '1');
  state.deferredPrompt = null;
  document.getElementById('btn-install').classList.add('hidden');
});

// --- Polyline & Radial Normalization ---
function decodePolyline(str) {
  const pts = [];
  let idx = 0, lat = 0, lng = 0;
  while (idx < str.length) {
    for (let k = 0; k < 2; k++) {
      let shift = 0, res = 0, b;
      do {
        b = str.charCodeAt(idx++) - 63;
        res |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = (res & 1) ? ~(res >> 1) : (res >> 1);
      if (k === 0) lat += d;
      else lng += d;
    }
    pts.push([lat / 1e5, lng / 1e5]);
  }
  return pts;
}

function normalizeRadial(latlngs) {
  if (latlngs.length < 2) return [];
  const midLat = latlngs.reduce((s, p) => s + p[0], 0) / latlngs.length;
  const cosLat = Math.cos((midLat * Math.PI) / 180);
  const raw = latlngs.map(([lat, lng]) => [lng * cosLat, -lat]);
  const mx = raw.reduce((s, p) => s + p[0], 0) / raw.length;
  const my = raw.reduce((s, p) => s + p[1], 0) / raw.length;
  const rs = raw.map(([x, y]) => Math.hypot(x - mx, y - my));
  const rms = Math.sqrt(rs.reduce((s, r) => s + r * r, 0) / rs.length);
  const maxR = Math.max(...rs);
  const scale = Math.max(rms / 0.48, maxR / 0.98, 1e-6);
  return raw.map(([x, y]) => [
    BOX_HALF + ((x - mx) / scale) * ROUTE_RADIUS,
    BOX_HALF + ((y - my) / scale) * ROUTE_RADIUS,
  ]);
}

function splitSegments(pts) {
  if (pts.length < 2) return [];
  const segs = [[pts[0]]];
  for (let i = 1; i < pts.length; i++) {
    const prev = segs[segs.length - 1][segs[segs.length - 1].length - 1];
    if (Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]) > MAX_SEG_JUMP) {
      if (segs[segs.length - 1].length >= 2) segs.push([pts[i]]);
      else segs[segs.length - 1] = [pts[i]];
    } else {
      segs[segs.length - 1].push(pts[i]);
    }
  }
  return segs.filter((s) => s.length >= 2);
}

// --- Strava OAuth (with CSRF state) & API ---
function randomHex(bytes = 16) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function initAuth() {
  try {
    const cfg = await fetch('/api/config').then((r) => r.json());
    state.clientId = cfg.clientId || '';
  } catch {
    state.clientId = '';
  }

  const params = new URLSearchParams(location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  if (code) {
    const expectedState = sessionStorage.getItem('strava_oauth_state');
    sessionStorage.removeItem('strava_oauth_state');
    history.replaceState({}, '', '/');

    if (!expectedState || returnedState !== expectedState) {
      statusEl.textContent = 'Sign-in rejected: OAuth state mismatch. Please try again.';
      updateAuthUI();
      renderFrame(0);
      return;
    }

    setLoading('Signing in with Strava…');
    try {
      const res = await fetch('/api/strava-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok || !data.access_token) throw new Error(data.error || 'Token exchange failed');
      state.token = data.access_token;
      sessionStorage.setItem('strava_token', state.token);
    } catch (err) {
      setLoading('');
      statusEl.textContent = `Strava login error: ${err.message}`;
    }
  }

  updateAuthUI();
  if (state.token) await loadStravaRuns();
  else renderFrame(0);
}

function updateAuthUI() {
  const loggedIn = Boolean(state.token);
  document.getElementById('btn-connect').classList.toggle('hidden', loggedIn);
  document.getElementById('btn-disconnect').classList.toggle('hidden', !loggedIn);
}

document.getElementById('btn-connect').addEventListener('click', () => {
  if (!state.clientId) {
    statusEl.textContent = 'Strava OAuth is not configured on this server yet. Use Demo Runs to preview.';
    return;
  }
  const oauthState = randomHex(16);
  sessionStorage.setItem('strava_oauth_state', oauthState);
  const redirect = encodeURIComponent(location.origin + '/');
  location.href = `https://www.strava.com/oauth/authorize?client_id=${encodeURIComponent(state.clientId)}&response_type=code&redirect_uri=${redirect}&state=${oauthState}&approval_prompt=auto&scope=read,activity:read_all`;
});

async function deauthorizeStrava(token) {
  if (!token) return;
  sessionStorage.removeItem('strava_token');
  state.token = '';
  updateAuthUI();
  try {
    await fetch('/api/strava-deauthorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ access_token: token }),
      keepalive: true,
    });
  } catch {}
}

function updateStravaProfileLink() {
  if (!stravaProfileRow || !stravaProfileLink) return;
  const id = state.athlete?.id;
  if (id && state.stravaRunsByYear) {
    stravaProfileLink.href = `https://www.strava.com/athletes/${encodeURIComponent(id)}`;
    stravaProfileRow.classList.remove('hidden');
  } else {
    stravaProfileRow.classList.add('hidden');
  }
}

document.getElementById('btn-disconnect').addEventListener('click', () => {
  deauthorizeStrava(state.token);
  state.athlete = { id: null, name: 'Runner', avatar: null };
  state.runs = [];
  state.stravaRunsByYear = null;
  updateStravaProfileLink();
  updateSummaryStrip();
  statusEl.textContent = 'Disconnected. Connect with Strava or load Demo runs.';
  renderFrame(0);
});

async function loadStravaRuns() {
  const token = state.token;
  setLoading('Fetching your runs from Strava…');
  try {
    const headers = { Authorization: `Bearer ${token}` };
    const athlete = await fetch('https://www.strava.com/api/v3/athlete', { headers }).then((r) => {
      if (!r.ok) throw new Error('Session expired — please reconnect with Strava.');
      return r.json();
    });
    state.athlete = {
      id: athlete.id || null,
      name: `${athlete.firstname || ''} ${athlete.lastname || ''}`.trim() || athlete.username || 'Runner',
      avatar: athlete.profile || athlete.profile_medium || null,
    };
    loadAvatarImage(state.athlete.avatar);

    // Fetch 2024-2026 in one pass so we can deauthorize immediately and free the app slot
    const after = Math.floor(Date.UTC(2024, 0, 1) / 1000);
    const before = Math.floor(Date.UTC(2027, 0, 1) / 1000);
    let page = 1;
    const all = [];
    while (true) {
      setLoading(`Loading activities… (Page ${page}, ${all.length} fetched)`);
      const batch = await fetch(
        `https://www.strava.com/api/v3/athlete/activities?after=${after}&before=${before}&per_page=200&page=${page}`,
        { headers }
      ).then((r) => {
        if (!r.ok) throw new Error(`Could not load activities (HTTP ${r.status}).`);
        return r.json();
      });
      if (!Array.isArray(batch) || batch.length === 0) break;
      all.push(...batch);
      if (batch.length < 200) break;
      page++;
    }

    const byYear = { 2024: [], 2025: [], 2026: [] };
    all
      .filter((a) => ['Run', 'TrailRun', 'VirtualRun'].includes(a.sport_type || a.type))
      .sort((a, b) => new Date(a.start_date_local) - new Date(b.start_date_local))
      .forEach((a) => {
        const yr = new Date(a.start_date_local).getFullYear();
        if (!byYear[yr]) return;
        const pts = a.map?.summary_polyline ? normalizeRadial(decodePolyline(a.map.summary_polyline)) : [];
        byYear[yr].push({
          id: a.id,
          distKm: (a.distance || 0) / 1000,
          timeSec: a.moving_time || 0,
          elevM: a.total_elevation_gain || 0,
          segs: splitSegments(pts),
          pts,
        });
      });

    state.stravaRunsByYear = byYear;
    updateStravaProfileLink();
    const runs = byYear[state.year] || [];
    setLoading('');
    applyRuns(runs, `Loaded ${runs.length} runs for ${state.year} (${state.athlete.name}).`);
  } catch (err) {
    setLoading('');
    statusEl.textContent = err.message;
  } finally {
    // Always auto-deauthorize immediately so this athlete doesn't occupy a Strava API slot
    await deauthorizeStrava(token);
  }
}

function loadAvatarImage(url) {
  state.avatarImg = null;
  if (!url || !url.startsWith('https://')) return;
  const img = new Image();
  img.onload = () => {
    state.avatarImg = img;
    if (!state.playing) renderStaticEnd();
  };
  img.src = `/api/avatar?url=${encodeURIComponent(url)}`;
}

function updateSummaryStrip() {
  if (!state.runs.length) {
    summaryStrip.textContent = 'No runs loaded';
    return;
  }
  const dist = state.runs.reduce((s, r) => s + r.distKm, 0);
  const time = state.runs.reduce((s, r) => s + r.timeSec, 0);
  summaryStrip.textContent = `${state.runs.length} runs · ${dist.toLocaleString('en-US', { maximumFractionDigits: 1 })} km · ${fmtTime(time)}`;
}

function applyRuns(runs, msg) {
  state.runs = runs;
  statusEl.textContent = msg;
  updateSummaryStrip();
  const hasRuns = runs.length > 0;
  document.getElementById('btn-play').disabled = !hasRuns;
  document.getElementById('btn-export').disabled = !hasRuns;
  if (hasRuns) startPlayback();
  else renderFrame(0);
}

// --- Demo Generator ---
document.getElementById('btn-demo').addEventListener('click', () => {
  state.athlete = { id: null, name: 'Demo Runner', avatar: null };
  state.avatarImg = null;
  state.stravaRunsByYear = null;
  updateStravaProfileLink();
  const runs = Array.from({ length: 120 }, (_, i) => {
    const pts = [];
    const loops = 1 + (i % 3);
    const angle0 = (i * 0.618) * Math.PI * 2;
    for (let k = 0; k <= 60; k++) {
      const t = (k / 60) * Math.PI * 2;
      const r = 0.55 + 0.35 * Math.sin(t * loops + angle0) * Math.cos(t * 2);
      pts.push([
        BOX_HALF + Math.cos(t + angle0) * r * ROUTE_RADIUS,
        BOX_HALF + Math.sin(t + angle0) * r * ROUTE_RADIUS,
      ]);
    }
    return { id: i, distKm: 8 + (i % 14), timeSec: 2700 + (i % 9) * 420, elevM: 45 + (i % 11) * 18, segs: [pts], pts };
  });
  applyRuns(runs, `Loaded ${runs.length} demo runs for ${state.year}.`);
});

// --- Local File Import (Strava Export .zip / .csv / GPX / TCX) ---
const inpAthleteName = document.getElementById('inp-athlete-name');
const inpRuns = document.getElementById('inp-runs');

if (inpAthleteName) {
  inpAthleteName.addEventListener('input', () => {
    const val = inpAthleteName.value.trim();
    state.athlete.name = val || (state.athlete.id ? state.athlete.name : 'Runner');
    if (!state.playing) renderStaticEnd();
  });
}

if (inpRuns) {
  inpRuns.addEventListener('change', async (e) => {
    const files = e.target.files;
    if (!files || !files.length) return;
    setLoading('Parsing uploaded run files…');
    try {
      const { byYear, total, fitSkipped } = await importRunFiles(files, {
        fallbackYear: state.year,
        normalizeRadial,
        splitSegments,
        onProgress: (msg) => setLoading(msg),
      });
      setLoading('');
      if (total === 0) {
        statusEl.textContent = fitSkipped
          ? `No GPX/TCX/CSV run tracks found (${fitSkipped} .fit file(s) skipped — include activities.csv or GPX files).`
          : 'No running activities found for 2024–2026 in the selected file(s).';
        return;
      }

      const typedName = inpAthleteName?.value.trim();
      state.athlete = { id: null, name: typedName || 'Runner', avatar: null };
      state.avatarImg = null;
      state.stravaRunsByYear = byYear;
      updateStravaProfileLink();

      // Switch to the newest year with runs if current year is empty
      if (!byYear[state.year]?.length) {
        const bestYear = [2026, 2025, 2024].find((yr) => byYear[yr]?.length > 0);
        if (bestYear) {
          state.year = bestYear;
          const seg = document.getElementById('seg-year');
          if (seg) {
            seg.querySelectorAll('[role="radio"]').forEach((b) => {
              b.setAttribute('aria-checked', String(Number(b.dataset.val) === bestYear));
            });
          }
        }
      }

      const runs = byYear[state.year] || [];
      const fitNote = fitSkipped > 0 ? ` (${fitSkipped} .fit file(s) without GPX/TCX skipped.)` : '';
      applyRuns(runs, `Loaded ${runs.length} uploaded runs for ${state.year} (${total} total across 2024–2026).${fitNote}`);
    } catch (err) {
      setLoading('');
      statusEl.textContent = `Upload error: ${err.message}`;
    } finally {
      inpRuns.value = '';
    }
  });
}

// --- Canvas Rendering ---
function fmtTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

function drawCoverMedia(media, mw, mh) {
  const scale = Math.max(W / mw, H / mh);
  const dw = mw * scale;
  const dh = mh * scale;
  ctx.drawImage(media, (W - dw) / 2, (H - dh) / 2, dw, dh);
  if (state.brightness < 1) {
    ctx.fillStyle = `rgba(0, 0, 0, ${(1 - state.brightness).toFixed(3)})`;
    ctx.fillRect(0, 0, W, H);
  }
}

function drawBackground() {
  ctx.clearRect(0, 0, W, H);
  if (state.bgMode === 'dark') {
    ctx.fillStyle = '#0d1112';
    ctx.fillRect(0, 0, W, H);
  } else if (state.bgMode === 'image' && state.bgImg) {
    drawCoverMedia(state.bgImg, state.bgImg.naturalWidth || W, state.bgImg.naturalHeight || H);
  } else if (state.bgMode === 'video' && bgVideo.readyState >= 2) {
    drawCoverMedia(bgVideo, bgVideo.videoWidth || W, bgVideo.videoHeight || H);
  }

  if (state.showScrim && state.bgMode !== 'transparent') {
    const topG = ctx.createLinearGradient(0, 0, 0, H * 0.18);
    topG.addColorStop(0, 'rgba(0,0,0,0.35)');
    topG.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = topG;
    ctx.fillRect(0, 0, W, H * 0.18);

    const botG = ctx.createLinearGradient(0, H * 0.55, 0, H);
    botG.addColorStop(0, 'rgba(0,0,0,0)');
    botG.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = botG;
    ctx.fillRect(0, H * 0.55, W, H * 0.45);
  }
}

function drawHeader() {
  const x0 = 72, y0 = 96, avSize = 56;
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 3;

  if (state.showHeader) {
    let xText = x0;
    if (state.avatarImg) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x0 + avSize / 2, y0 + avSize / 2, avSize / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(state.avatarImg, x0, y0, avSize, avSize);
      ctx.restore();
      xText = x0 + avSize + 18;
    }
    ctx.font = '700 30px "Space Grotesk", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(state.athlete.name, xText, y0 + avSize / 2);
  }

  ctx.font = '700 22px "Space Grotesk", sans-serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.textAlign = 'right';
  ctx.fillText('ROUTE WRAP', W - 72, y0 + avSize / 2);
  ctx.restore();
}

function drawActiveRun(pts, prog) {
  if (pts.length < 2 || prog <= 0) return;
  const exact = Math.min(pts.length - 1, Math.max(1, prog * (pts.length - 1)));
  const whole = Math.floor(exact);
  const frac = exact - whole;
  const sub = pts.slice(0, whole + 1);
  if (whole < pts.length - 1 && frac > 0) {
    sub.push([
      pts[whole][0] + (pts[whole + 1][0] - pts[whole][0]) * frac,
      pts[whole][1] + (pts[whole + 1][1] - pts[whole][1]) * frac,
    ]);
  }

  ctx.save();
  ctx.translate(BOX_X0, BOX_Y0);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const segs = splitSegments(sub);
  ctx.strokeStyle = 'rgba(212, 255, 38, 0.25)';
  ctx.lineWidth = 14;
  for (const s of segs) {
    ctx.beginPath();
    ctx.moveTo(s[0][0], s[0][1]);
    for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0], s[i][1]);
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(212, 255, 38, 0.65)';
  ctx.lineWidth = 8;
  for (const s of segs) {
    ctx.beginPath();
    ctx.moveTo(s[0][0], s[0][1]);
    for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0], s[i][1]);
    ctx.stroke();
  }

  ctx.strokeStyle = '#f2ff8c';
  ctx.lineWidth = 4;
  for (const s of segs) {
    ctx.beginPath();
    ctx.moveTo(s[0][0], s[0][1]);
    for (let i = 1; i < s.length; i++) ctx.lineTo(s[i][0], s[i][1]);
    ctx.stroke();
  }

  const [hx, hy] = sub[sub.length - 1];
  ctx.fillStyle = 'rgba(212, 255, 38, 0.35)';
  ctx.beginPath();
  ctx.arc(hx, hy, 15, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffeb';
  ctx.beginPath();
  ctx.arc(hx, hy, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawStats(count, distKm, timeSec, elevM) {
  const xL = 72, xR = W - 72, yK = 1348;
  ctx.save();
  ctx.textBaseline = 'top';
  ctx.shadowColor = 'rgba(0,0,0,0.65)';
  ctx.shadowOffsetX = 2;
  ctx.shadowOffsetY = 3;
  ctx.shadowBlur = 0;

  ctx.font = '800 26px "Montserrat", sans-serif';
  ctx.fillStyle = NEON;
  ctx.fillText('ANNUAL RUN RECAP', xL, yK);

  ctx.font = '900 142px "Unbounded", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(String(state.year), xL, yK + 34);

  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,255,255,0.26)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(762, yK + 38);
  ctx.lineTo(762, yK + 168);
  ctx.stroke();

  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.font = '800 72px "Montserrat", sans-serif';
  ctx.fillStyle = NEON;
  ctx.fillText(String(count), 796, yK + 28);

  ctx.font = '700 22px "Space Grotesk", sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText('ACTIVITIES', 796, yK + 108);

  ctx.font = '500 21px "Space Grotesk", sans-serif';
  ctx.fillStyle = 'rgba(220,224,228,0.9)';
  ctx.fillText('JAN — DEC', 796, yK + 136);

  const yH = yK + 204;
  const yLbl = yH + 26;
  const yVal = yLbl + 32;
  ctx.shadowColor = 'transparent';
  ctx.strokeStyle = 'rgba(255,255,255,0.2)';
  ctx.beginPath();
  ctx.moveTo(xL, yH);
  ctx.lineTo(xR, yH);
  ctx.moveTo(412, yLbl);
  ctx.lineTo(412, yVal + 58);
  ctx.moveTo(720, yLbl);
  ctx.lineTo(720, yVal + 58);
  ctx.stroke();

  const cols = [
    [xL, 'TOTAL DISTANCE', `${distKm.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`, NEON],
    [438, 'MOVING TIME', fmtTime(timeSec), '#ffffff'],
    [746, 'ELEVATION GAIN', `${Math.round(elevM).toLocaleString('en-US')} m`, '#ffffff'],
  ];
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  for (const [cx, lbl, val, color] of cols) {
    ctx.font = '600 20px "Space Grotesk", sans-serif';
    ctx.fillStyle = 'rgba(220,224,228,0.88)';
    ctx.fillText(lbl, cx, yLbl);
    ctx.font = '800 44px "Montserrat", sans-serif';
    ctx.fillStyle = color;
    ctx.fillText(val, cx, yVal);
  }
  ctx.restore();
}

function commitTrail(segs) {
  trailsCtx.save();
  trailsCtx.strokeStyle = 'rgba(255, 255, 255, 0.19)';
  trailsCtx.lineWidth = 2;
  trailsCtx.lineCap = 'round';
  trailsCtx.lineJoin = 'round';
  for (const s of segs) {
    trailsCtx.beginPath();
    trailsCtx.moveTo(s[0][0], s[0][1]);
    for (let i = 1; i < s.length; i++) trailsCtx.lineTo(s[i][0], s[i][1]);
    trailsCtx.stroke();
  }
  trailsCtx.restore();
}

function renderFrame(tNorm) {
  drawBackground();
  drawHeader();

  const n = state.runs.length;
  if (n === 0) {
    drawStats(0, 0, 0, 0);
    return;
  }

  const animFrac = Math.min(1, tNorm / 0.94);
  const exactRun = animFrac * n;
  const activeIdx = Math.min(n - 1, Math.floor(exactRun));
  const runProg = animFrac >= 1 ? 1 : exactRun - activeIdx;

  ctx.drawImage(trailsCanvas, BOX_X0, BOX_Y0);
  if (animFrac < 1) drawActiveRun(state.runs[activeIdx].pts, runProg);

  let dist = 0, time = 0, elev = 0;
  const doneCount = animFrac >= 1 ? n : activeIdx;
  for (let i = 0; i < doneCount; i++) {
    dist += state.runs[i].distKm;
    time += state.runs[i].timeSec;
    elev += state.runs[i].elevM;
  }
  if (animFrac < 1) {
    dist += state.runs[activeIdx].distKm * runProg;
    time += state.runs[activeIdx].timeSec * runProg;
    elev += state.runs[activeIdx].elevM * runProg;
  }
  drawStats(animFrac >= 1 ? n : activeIdx + 1, dist, Math.round(time), elev);
}

function renderStaticEnd() {
  trailsCtx.clearRect(0, 0, BOX_SIZE, BOX_SIZE);
  for (const r of state.runs) commitTrail(r.segs);
  renderFrame(1);
}

function startPlayback(onComplete) {
  cancelAnimationFrame(state.rafId);
  trailsCtx.clearRect(0, 0, BOX_SIZE, BOX_SIZE);
  state.playing = true;
  const playBtn = document.getElementById('btn-play');
  if (playBtn) playBtn.textContent = 'Stop Preview';
  let committed = 0;
  const start = performance.now();
  const totalMs = state.durationSec * 1000;

  if (state.bgMode === 'video' && bgVideo.src) {
    bgVideo.currentTime = 0;
    bgVideo.play().catch(() => {});
  }

  renderFrame(0);

  const tick = (now) => {
    const tNorm = Math.min(1, (now - start) / totalMs);
    const animFrac = Math.min(1, tNorm / 0.94);
    const targetDone = animFrac >= 1 ? state.runs.length : Math.floor(animFrac * state.runs.length);
    while (committed < targetDone) {
      commitTrail(state.runs[committed].segs);
      committed++;
    }
    renderFrame(tNorm);
    if (state.captureTrack?.requestFrame) state.captureTrack.requestFrame();

    if (tNorm < 1 && state.playing) {
      state.rafId = requestAnimationFrame(tick);
    } else {
      state.playing = false;
      if (playBtn) playBtn.textContent = 'Play Preview';
      if (onComplete) onComplete();
    }
  };
  state.rafId = requestAnimationFrame(tick);
}

// --- Accessible Segmented Radiogroup Helper ---
function bindSegmented(groupId, onSelect) {
  const group = document.getElementById(groupId);
  const btns = Array.from(group.querySelectorAll('[role="radio"]'));
  const activate = (btn) => {
    for (const b of btns) b.setAttribute('aria-checked', String(b === btn));
    onSelect(btn.dataset.val);
  };
  btns.forEach((btn, idx) => {
    btn.addEventListener('click', () => activate(btn));
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = btns[(idx + 1) % btns.length];
        next.focus();
        activate(next);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = btns[(idx - 1 + btns.length) % btns.length];
        prev.focus();
        activate(prev);
      }
    });
  });
}

bindSegmented('seg-year', (val) => {
  state.year = Number(val);
  if (state.stravaRunsByYear) {
    const runs = state.stravaRunsByYear[state.year] || [];
    applyRuns(runs, `Loaded ${runs.length} runs for ${state.year} (${state.athlete.name}).`);
  } else if (state.token) {
    loadStravaRuns();
  } else if (state.runs.length) {
    renderStaticEnd();
  } else {
    renderFrame(0);
  }
});

bindSegmented('seg-bg', (val) => {
  state.bgMode = val;
  const isMedia = val === 'video' || val === 'image';
  document.getElementById('media-upload-row').classList.toggle('hidden', !isMedia);
  document.getElementById('brightness-row').classList.toggle('hidden', !isMedia);
  if (isMedia) {
    const isImg = val === 'image';
    document.getElementById('lbl-media').textContent = isImg ? 'Image File' : 'Video File';
    const inp = document.getElementById('inp-media');
    inp.accept = isImg ? 'image/*' : 'video/*';
    inp.value = '';
  }
  if (!state.playing) renderStaticEnd();
  document.getElementById('btn-export').textContent = val === 'transparent' ? 'Export Overlay (.webm)' : 'Export Video (.mp4)';
});

document.getElementById('inp-media').addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const isImg = state.bgMode === 'image';
  if ((isImg && !file.type.startsWith('image/')) || (!isImg && !file.type.startsWith('video/'))) {
    statusEl.textContent = `Please select a valid ${isImg ? 'image' : 'video'} file.`;
    return;
  }
  if (state.mediaObjectUrl) URL.revokeObjectURL(state.mediaObjectUrl);
  state.mediaObjectUrl = URL.createObjectURL(file);
  if (isImg) {
    const img = new Image();
    img.onload = () => { state.bgImg = img; if (!state.playing) renderStaticEnd(); };
    img.src = state.mediaObjectUrl;
  } else {
    bgVideo.src = state.mediaObjectUrl;
    bgVideo.onloadeddata = () => { if (!state.playing) renderStaticEnd(); };
  }
});

document.getElementById('rng-bright').addEventListener('input', (e) => {
  state.brightness = Number(e.target.value) / 100;
  document.getElementById('lbl-bright').textContent = `${e.target.value}%`;
  if (!state.playing) renderStaticEnd();
});
document.getElementById('chk-scrim').addEventListener('change', (e) => {
  state.showScrim = e.target.checked;
  if (!state.playing) renderStaticEnd();
});
document.getElementById('chk-header').addEventListener('change', (e) => {
  state.showHeader = e.target.checked;
  if (!state.playing) renderStaticEnd();
});

document.getElementById('btn-play').addEventListener('click', () => {
  if (!state.runs.length) return;
  if (state.playing) {
    state.playing = false;
    cancelAnimationFrame(state.rafId);
    document.getElementById('btn-play').textContent = 'Play Preview';
    return;
  }
  document.getElementById('stage-bg').scrollIntoView({ behavior: 'smooth', block: 'center' });
  startPlayback();
});

async function exportWithWebCodecs(exportBtn) {
  const totalFrames = state.durationSec * FPS;
  const frameDurationUs = Math.round(1_000_000 / FPS);
  const useMp4 = state.bgMode !== 'transparent' && typeof Mp4Muxer !== 'undefined';

  let encoderCodec, target, muxer, mimeType, ext;
  if (useMp4) {
    const h264Candidates = ['avc1.64002a', 'avc1.4d002a', 'avc1.42e02a'];
    for (const c of h264Candidates) {
      const chk = await VideoEncoder.isConfigSupported({ codec: c, width: W, height: H, bitrate: 12_000_000, framerate: FPS });
      if (chk.supported) { encoderCodec = c; break; }
    }
  }

  if (useMp4 && encoderCodec) {
    target = new Mp4Muxer.ArrayBufferTarget();
    muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: 'avc', width: W, height: H },
      fastStart: 'in-memory',
    });
    mimeType = 'video/mp4';
    ext = 'mp4';
  } else {
    const vp9Check = await VideoEncoder.isConfigSupported({ codec: 'vp09.00.10.08', width: W, height: H, bitrate: 8_000_000, framerate: FPS });
    encoderCodec = vp9Check.supported ? 'vp09.00.10.08' : 'vp8';
    target = new WebMMuxer.ArrayBufferTarget();
    muxer = new WebMMuxer.Muxer({
      target,
      video: { codec: vp9Check.supported ? 'V_VP9' : 'V_VP8', width: W, height: H, frameRate: FPS },
    });
    mimeType = 'video/webm';
    ext = 'webm';
  }

  let encodeErr = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => { encodeErr = err; },
  });
  encoder.configure({
    codec: encoderCodec,
    width: W,
    height: H,
    bitrate: useMp4 ? 12_000_000 : 8_000_000,
    framerate: FPS,
    hardwareAcceleration: 'prefer-hardware',
  });

  cancelAnimationFrame(state.rafId);
  state.playing = false;
  trailsCtx.clearRect(0, 0, BOX_SIZE, BOX_SIZE);

  const hasVideoBg = state.bgMode === 'video' && bgVideo.readyState >= 1 && Number.isFinite(bgVideo.duration) && bgVideo.duration > 0;
  if (hasVideoBg) bgVideo.pause();

  // Pre-render static background (for image/dark) and header once for 60fps speed
  let staticBgCanvas = null;
  if (!hasVideoBg && state.bgMode !== 'transparent') {
    staticBgCanvas = document.createElement('canvas');
    staticBgCanvas.width = W;
    staticBgCanvas.height = H;
    drawBackground();
    staticBgCanvas.getContext('2d').drawImage(canvas, 0, 0);
  }
  const headerCanvas = document.createElement('canvas');
  headerCanvas.width = W;
  headerCanvas.height = 220;
  ctx.clearRect(0, 0, W, H);
  drawHeader();
  headerCanvas.getContext('2d').drawImage(canvas, 0, 0, W, 220, 0, 0, W, 220);

  let committed = 0;
  for (let i = 0; i < totalFrames; i++) {
    if (encodeErr) throw encodeErr;
    const tNorm = i / Math.max(1, totalFrames - 1);
    const animFrac = Math.min(1, tNorm / 0.94);
    const targetDone = animFrac >= 1 ? state.runs.length : Math.floor(animFrac * state.runs.length);
    while (committed < targetDone) {
      commitTrail(state.runs[committed].segs);
      committed++;
    }

    if (hasVideoBg && i % 2 === 0) {
      const targetTime = (i / FPS) % bgVideo.duration;
      if (Math.abs(bgVideo.currentTime - targetTime) > 0.015) {
        await new Promise((resolve) => {
          const onSeeked = () => { bgVideo.removeEventListener('seeked', onSeeked); resolve(); };
          bgVideo.addEventListener('seeked', onSeeked);
          bgVideo.currentTime = targetTime;
        });
      }
    }

    if (staticBgCanvas) {
      ctx.drawImage(staticBgCanvas, 0, 0);
    } else if (state.bgMode === 'transparent') {
      ctx.clearRect(0, 0, W, H);
    } else {
      drawBackground();
    }
    ctx.drawImage(headerCanvas, 0, 0);

    const n = state.runs.length;
    if (n === 0) {
      drawStats(0, 0, 0, 0);
    } else {
      const exactRun = animFrac * n;
      const activeIdx = Math.min(n - 1, Math.floor(exactRun));
      const runProg = animFrac >= 1 ? 1 : exactRun - activeIdx;
      ctx.drawImage(trailsCanvas, BOX_X0, BOX_Y0);
      if (animFrac < 1) drawActiveRun(state.runs[activeIdx].pts, runProg);

      let dist = 0, time = 0, elev = 0;
      const doneCount = animFrac >= 1 ? n : activeIdx;
      for (let j = 0; j < doneCount; j++) {
        dist += state.runs[j].distKm;
        time += state.runs[j].timeSec;
        elev += state.runs[j].elevM;
      }
      if (animFrac < 1) {
        dist += state.runs[activeIdx].distKm * runProg;
        time += state.runs[activeIdx].timeSec * runProg;
        elev += state.runs[activeIdx].elevM * runProg;
      }
      drawStats(animFrac >= 1 ? n : activeIdx + 1, dist, Math.round(time), elev);
    }

    const frame = new VideoFrame(canvas, { timestamp: i * frameDurationUs, duration: frameDurationUs });
    encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
    frame.close();

    while (encoder.encodeQueueSize > 16) {
      await new Promise((r) => setTimeout(r, 4));
    }

    if (i % 30 === 0 || i === totalFrames - 1) {
      const pct = Math.round(((i + 1) / totalFrames) * 100);
      exportNote.textContent = `Rendering ${ext.toUpperCase()} (${FPS} fps)… ${pct}%`;
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  await encoder.flush();
  encoder.close();
  muxer.finalize();

  const blob = new Blob([target.buffer], { type: mimeType });
  const filename = `route-wrap-${state.year}-recap.${ext}`;
  const url = URL.createObjectURL(blob);
  exportDownload.href = url;
  exportDownload.download = filename;
  exportDownload.textContent = `Download ${filename} (${(blob.size / 1e6).toFixed(1)} MB)`;
  exportDownload.classList.remove('hidden');
  exportNote.textContent = `Ready! (${(blob.size / 1e6).toFixed(1)} MB)`;
  exportDownload.click();
  exportBtn.disabled = false;
}

document.getElementById('btn-export').addEventListener('click', async () => {
  const exportBtn = document.getElementById('btn-export');
  exportDownload.classList.add('hidden');

  if (typeof VideoEncoder !== 'undefined' && typeof WebMMuxer !== 'undefined') {
    exportBtn.disabled = true;
    exportNote.textContent = 'Starting WebCodecs video render…';
    try {
      await exportWithWebCodecs(exportBtn);
      return;
    } catch (err) {
      exportBtn.disabled = false;
      exportNote.textContent = `Export failed: ${err.message}`;
      return;
    }
  }

  if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
    exportNote.textContent = 'Video export is not supported in this browser. Try Chrome or Edge.';
    return;
  }

  let stream, rec;
  const mime = ['video/webm;codecs=vp9', 'video/mp4', 'video/webm']
    .find((m) => MediaRecorder.isTypeSupported(m)) || '';
  try {
    stream = canvas.captureStream(FPS);
    state.captureTrack = stream.getVideoTracks()[0] || null;
    rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 6_000_000 } : { videoBitsPerSecond: 6_000_000 });
  } catch (err) {
    state.captureTrack = null;
    exportNote.textContent = `Export failed to start: ${err.message}`;
    return;
  }

  const chunks = [];
  let stopped = false;
  let countdownId = 0;
  let safetyTimer = 0;

  const cleanup = () => {
    clearInterval(countdownId);
    clearTimeout(safetyTimer);
    state.captureTrack = null;
    stream.getTracks().forEach((t) => t.stop());
    exportBtn.disabled = false;
  };

  const finishRecording = () => {
    if (stopped) return;
    stopped = true;
    if (rec.state === 'recording') {
      try { rec.requestData(); } catch {}
      rec.stop();
    }
  };

  rec.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };
  rec.onerror = (e) => {
    cleanup();
    exportNote.textContent = `Export error: ${e.error?.message || 'Recording failed.'}`;
  };
  rec.onstop = () => {
    cleanup();
    const blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
    if (blob.size < 10_000) {
      exportNote.textContent = `Export produced an empty file (${blob.size} bytes).`;
      return;
    }
    const ext = (rec.mimeType || '').includes('mp4') ? 'mp4' : 'webm';
    const filename = `route-wrap-${state.year}-recap.${ext}`;
    const url = URL.createObjectURL(blob);
    exportDownload.href = url;
    exportDownload.download = filename;
    exportDownload.textContent = `Download ${filename} (${(blob.size / 1e6).toFixed(1)} MB)`;
    exportDownload.classList.remove('hidden');
    exportNote.textContent = `Ready! Click below if download didn't start automatically.`;
    exportDownload.click();
  };

  exportBtn.disabled = true;
  let left = state.durationSec;
  exportNote.textContent = `Recording ${left}s video… keep this tab open.`;
  countdownId = setInterval(() => {
    left = Math.max(0, left - 1);
    if (rec.state === 'recording') exportNote.textContent = `Recording… ${left}s remaining (keep tab open)`;
  }, 1000);

  safetyTimer = setTimeout(finishRecording, state.durationSec * 1000 + 1500);
  rec.start(250);
  startPlayback(() => setTimeout(finishRecording, 150));
});

document.fonts.ready.then(() => initAuth());
