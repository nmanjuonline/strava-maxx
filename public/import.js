// Zero-dependency client-side importer for Strava bulk exports (.zip, activities.csv)
// and individual GPX / TCX (.gz supported) track files. Everything runs locally in the browser.

const RUN_TYPES = new Set([
  'run',
  'running',
  'trailrun',
  'trail run',
  'trail running',
  'virtualrun',
  'virtual run',
  'virtual running',
  '9',
]);
const MAX_TRACK_POINTS = 220;

function isRunType(raw) {
  if (!raw) return true;
  return RUN_TYPES.has(String(raw).trim().toLowerCase());
}

function downsample(arr, maxPts) {
  if (arr.length <= maxPts) return arr;
  const out = [];
  const step = (arr.length - 1) / (maxPts - 1);
  for (let i = 0; i < maxPts; i++) {
    out.push(arr[Math.round(i * step)]);
  }
  return out;
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeTrackStats(samples) {
  let distKm = 0;
  let elevM = 0;
  let movingSec = 0;
  let lastEle = null;

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    const d = haversineKm(prev.lat, prev.lon, curr.lat, curr.lon);
    distKm += d;

    if (Number.isFinite(prev.time) && Number.isFinite(curr.time)) {
      const dt = (curr.time - prev.time) / 1000;
      if (dt > 0 && dt <= 60) {
        movingSec += dt;
      }
    }

    if (Number.isFinite(curr.ele)) {
      if (lastEle === null) {
        lastEle = curr.ele;
      } else {
        const diff = curr.ele - lastEle;
        if (diff > 1.5) {
          elevM += diff;
          lastEle = curr.ele;
        } else if (diff < -1.5) {
          lastEle = curr.ele;
        }
      }
    }
  }

  return { distKm, elevM, timeSec: Math.round(movingSec) };
}

function parseDateYear(str) {
  if (!str) return null;
  const t = Date.parse(str);
  if (!Number.isNaN(t)) return { year: new Date(t).getFullYear(), ts: t };
  const m = String(str).match(/\b(20\d{2})\b/);
  if (m) return { year: Number(m[1]), ts: 0 };
  return null;
}

function parseDurationSec(raw) {
  if (raw == null || raw === '') return 0;
  const s = String(raw).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  const parts = s.split(':').map(Number);
  if (parts.every(Number.isFinite)) {
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    if (parts.length === 2) return parts[0] * 60 + parts[1];
  }
  return 0;
}

function parseXmlTrack(text, format, fallbackYear) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) return null;

  let typeText = '';
  let dateStr = '';
  const samples = [];

  if (format === 'gpx') {
    const typeNode = doc.querySelector('trk > type');
    if (typeNode) typeText = typeNode.textContent || '';
    const metaTime = doc.querySelector('metadata > time');
    if (metaTime) dateStr = metaTime.textContent || '';

    const nodes = doc.querySelectorAll('trkpt');
    for (const node of nodes) {
      const lat = Number(node.getAttribute('lat'));
      const lon = Number(node.getAttribute('lon'));
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const eleNode = node.querySelector('ele');
      const timeNode = node.querySelector('time');
      const ele = eleNode ? Number(eleNode.textContent) : NaN;
      const time = timeNode ? Date.parse(timeNode.textContent) : NaN;
      if (!dateStr && Number.isFinite(time)) dateStr = timeNode.textContent;
      samples.push({ lat, lon, ele, time });
    }
  } else {
    const actNode = doc.querySelector('Activity');
    if (actNode) typeText = actNode.getAttribute('Sport') || '';
    const idNode = doc.querySelector('Activity > Id');
    if (idNode) dateStr = idNode.textContent || '';

    const nodes = doc.querySelectorAll('Trackpoint');
    for (const node of nodes) {
      const latNode = node.querySelector('LatitudeDegrees');
      const lonNode = node.querySelector('LongitudeDegrees');
      const lat = latNode ? Number(latNode.textContent) : NaN;
      const lon = lonNode ? Number(lonNode.textContent) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const eleNode = node.querySelector('AltitudeMeters');
      const timeNode = node.querySelector('Time');
      const ele = eleNode ? Number(eleNode.textContent) : NaN;
      const time = timeNode ? Date.parse(timeNode.textContent) : NaN;
      if (!dateStr && Number.isFinite(time)) dateStr = timeNode.textContent;
      samples.push({ lat, lon, ele, time });
    }
  }

  if (samples.length < 2) return null;
  if (typeText && !isRunType(typeText)) return null;

  const parsedDate = parseDateYear(dateStr);
  const stats = computeTrackStats(samples);
  const latlngs = downsample(samples, MAX_TRACK_POINTS).map((s) => [s.lat, s.lon]);

  return {
    year: parsedDate?.year || fallbackYear,
    ts: parsedDate?.ts || 0,
    distKm: stats.distKm,
    timeSec: stats.timeSec,
    elevM: stats.elevM,
    latlngs,
  };
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseActivitiesCsv(text) {
  const rows = parseCsvRows(text.replace(/^\uFEFF/, ''));
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => header.findIndex((h) => names.includes(h));

  const idxId = col('activity id', 'id');
  const idxDate = col('activity date', 'date', 'start date');
  const idxType = col('activity type', 'type', 'sport');
  const idxDist = col('distance', 'distance (km)');
  const idxTime = col('moving time', 'elapsed time');
  const idxElev = col('elevation gain', 'total elevation gain');
  const idxFile = col('filename', 'file');

  const records = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const type = idxType >= 0 ? r[idxType] : '';
    if (idxType >= 0 && !isRunType(type)) continue;

    const dateInfo = parseDateYear(idxDate >= 0 ? r[idxDate] : '');
    const rawDist = idxDist >= 0 ? Number(String(r[idxDist]).replace(/,/g, '')) : 0;
    // Strava activities.csv Distance column is in km (e.g. 5.42), while some exports store meters
    const distKm = Number.isFinite(rawDist) ? (rawDist > 250 ? rawDist / 1000 : rawDist) : 0;
    const timeSec = idxTime >= 0 ? parseDurationSec(r[idxTime]) : 0;
    const rawElev = idxElev >= 0 ? Number(String(r[idxElev]).replace(/,/g, '')) : 0;
    const elevM = Number.isFinite(rawElev) ? rawElev : 0;
    const filename = idxFile >= 0 ? String(r[idxFile] || '').trim().toLowerCase() : '';

    records.push({
      id: idxId >= 0 ? r[idxId] : `csv-${i}`,
      year: dateInfo?.year || null,
      ts: dateInfo?.ts || 0,
      distKm,
      timeSec,
      elevM,
      filename,
      baseName: filename.split('/').pop() || '',
    });
  }
  return records;
}

async function decompressBytes(bytes, format) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(`Your browser does not support built-in ${format} decompression. Unzip or extract files first.`);
  }
  const ds = new DecompressionStream(format);
  const stream = new Blob([bytes]).stream().pipeThrough(ds);
  const buf = await new Response(stream).arrayBuffer();
  return new Uint8Array(buf);
}

async function extractZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  // Locate End of Central Directory (EOCD) record
  const minPos = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Invalid ZIP file (missing central directory).');

  const entryCount = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder('utf-8');
  const entries = [];

  let pos = cdOffset;
  for (let i = 0; i < entryCount && pos + 46 <= bytes.length; i++) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    const lower = name.toLowerCase();
    if (lower.endsWith('/') || lower.includes('__macosx/')) continue;

    const isCsv = lower.endsWith('activities.csv');
    const isTrack =
      lower.endsWith('.gpx') ||
      lower.endsWith('.tcx') ||
      lower.endsWith('.gpx.gz') ||
      lower.endsWith('.tcx.gz');
    const isFit = lower.endsWith('.fit') || lower.endsWith('.fit.gz');

    if (!isCsv && !isTrack) {
      if (isFit) entries.push({ name, skipFit: true });
      continue;
    }

    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compData = bytes.subarray(dataStart, dataStart + compSize);

    entries.push({ name, method, compData });
  }

  return entries;
}

async function decodeEntryText(entry) {
  let raw = entry.compData;
  if (entry.method === 8) raw = await decompressBytes(raw, 'deflate-raw');
  else if (entry.method !== 0) throw new Error(`Unsupported ZIP compression method (${entry.method}).`);
  if (entry.name.toLowerCase().endsWith('.gz')) raw = await decompressBytes(raw, 'gzip');
  return new TextDecoder('utf-8').decode(raw);
}

/**
 * Parses uploaded FileList containing a Strava export .zip, activities.csv,
 * and/or GPX/TCX (.gz optional) files into year-bucketed run objects.
 */
export async function importRunFiles(fileList, { fallbackYear, normalizeRadial, splitSegments, onProgress }) {
  const files = Array.from(fileList || []);
  const byYear = { 2024: [], 2025: [], 2026: [] };
  const csvRecords = [];
  const tracksByBase = new Map();
  const orphanTracks = [];
  let fitSkipped = 0;

  for (const file of files) {
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.zip')) {
      onProgress?.(`Reading ${file.name}…`);
      const buf = await file.arrayBuffer();
      const entries = await extractZipEntries(buf);
      let done = 0;
      for (const entry of entries) {
        if (entry.skipFit) {
          fitSkipped++;
          continue;
        }
        const entryLower = entry.name.toLowerCase();
        const base = entryLower.split('/').pop();
        if (entryLower.endsWith('activities.csv')) {
          const text = await decodeEntryText(entry);
          csvRecords.push(...parseActivitiesCsv(text));
        } else {
          const fmt = entryLower.includes('.tcx') ? 'tcx' : 'gpx';
          const text = await decodeEntryText(entry);
          const track = parseXmlTrack(text, fmt, fallbackYear);
          if (track) {
            tracksByBase.set(base, track);
            orphanTracks.push({ base, track });
          }
        }
        done++;
        if (done % 25 === 0) onProgress?.(`Parsing export… (${done}/${entries.length})`);
      }
      continue;
    }

    if (lower.endsWith('.csv')) {
      onProgress?.(`Reading ${file.name}…`);
      csvRecords.push(...parseActivitiesCsv(await file.text()));
      continue;
    }

    if (lower.endsWith('.gpx') || lower.endsWith('.tcx') || lower.endsWith('.gpx.gz') || lower.endsWith('.tcx.gz')) {
      onProgress?.(`Parsing ${file.name}…`);
      let bytes = new Uint8Array(await file.arrayBuffer());
      if (lower.endsWith('.gz')) bytes = await decompressBytes(bytes, 'gzip');
      const text = new TextDecoder('utf-8').decode(bytes);
      const fmt = lower.includes('.tcx') ? 'tcx' : 'gpx';
      const track = parseXmlTrack(text, fmt, fallbackYear);
      if (track) {
        tracksByBase.set(lower, track);
        orphanTracks.push({ base: lower, track });
      }
      continue;
    }

    if (lower.endsWith('.fit') || lower.endsWith('.fit.gz')) {
      fitSkipped++;
    }
  }

  const usedBases = new Set();
  const pushRun = (year, item) => {
    const targetYear = byYear[year] ? year : null;
    if (!targetYear) return;
    byYear[targetYear].push(item);
  };

  for (const rec of csvRecords) {
    const matched = rec.baseName ? tracksByBase.get(rec.baseName) : null;
    if (matched) usedBases.add(rec.baseName);
    const year = rec.year || matched?.year;
    if (!byYear[year]) continue;
    const pts = matched ? normalizeRadial(matched.latlngs) : [];
    pushRun(year, {
      id: rec.id,
      ts: rec.ts || matched?.ts || 0,
      distKm: rec.distKm || matched?.distKm || 0,
      timeSec: rec.timeSec || matched?.timeSec || 0,
      elevM: rec.elevM || matched?.elevM || 0,
      segs: splitSegments(pts),
      pts,
    });
  }

  for (const { base, track } of orphanTracks) {
    if (usedBases.has(base)) continue;
    if (!byYear[track.year]) continue;
    const pts = normalizeRadial(track.latlngs);
    pushRun(track.year, {
      id: base,
      ts: track.ts,
      distKm: track.distKm,
      timeSec: track.timeSec,
      elevM: track.elevM,
      segs: splitSegments(pts),
      pts,
    });
  }

  for (const yr of Object.keys(byYear)) {
    byYear[yr].sort((a, b) => a.ts - b.ts);
  }

  const total = byYear[2024].length + byYear[2025].length + byYear[2026].length;
  return { byYear, total, fitSkipped };
}
