// Koppling till YouTube via Googles officiella inloggning (OAuth 2.0).
// Du loggar in hos Google och godkänner – AI-World ser aldrig ditt lösenord.
// Behörigheten gäller bara uppladdning av videor (+ läsa kanalens namn).
import { randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.mjs';
import { emit } from './bus.mjs';

const SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'];
const tokenFile = () => path.join(config.outputDir, 'youtube.json');
const states = new Map(); // state -> utgångstid (skydd mot förfalskade inloggningssvar)

const clientId = () => process.env.YOUTUBE_CLIENT_ID || '';
const clientSecret = () => process.env.YOUTUBE_CLIENT_SECRET || '';
/** Serverns egen publika adress, t.ex. https://ai-world-production-xxxx.up.railway.app */
const publicUrl = () => (process.env.PUBLIC_URL || `http://localhost:${config.port}`).replace(/\/$/, '');
export const redirectUri = () => `${publicUrl()}/api/youtube/callback`;
/** Vart du skickas tillbaka efter inloggningen (din Vercel-sida) */
const frontendUrl = () =>
  (process.env.FRONTEND_URL || (process.env.ALLOWED_ORIGINS || '').split(',')[0] || 'http://localhost:5173').trim().replace(/\/$/, '');

export const configured = () => Boolean(clientId() && clientSecret());

async function readToken() {
  try {
    return JSON.parse(await readFile(tokenFile(), 'utf8'));
  } catch {
    return null;
  }
}

export async function status() {
  const t = await readToken();
  return { configured: configured(), connected: Boolean(t?.refresh_token), channelTitle: t?.channelTitle || null };
}

async function broadcast() {
  emit({ type: 'youtube', status: await status() });
}

export function authUrl() {
  if (!configured()) throw new Error('YouTube är inte inställt: lägg in YOUTUBE_CLIENT_ID och YOUTUBE_CLIENT_SECRET');
  const state = randomBytes(16).toString('hex');
  states.set(state, Date.now() + 10 * 60 * 1000);
  const q = new URLSearchParams({
    client_id: clientId(),
    redirect_uri: redirectUri(),
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
}

async function tokenRequest(params) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...params }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google ${res.status}: ${data.error_description || data.error || 'okänt fel'}`);
  return data;
}

/** Google skickar tillbaka hit efter att du godkänt. Returnerar adressen du ska skickas vidare till. */
export async function handleCallback(url) {
  const state = url.searchParams.get('state');
  const expires = states.get(state);
  states.delete(state);
  const back = (result) => `${frontendUrl()}/?youtube=${result}`;
  if (!expires || expires < Date.now()) return back('expired');
  if (url.searchParams.get('error')) return back('denied');
  const code = url.searchParams.get('code');
  if (!code) return back('error');

  const tokens = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri() });
  if (!tokens.refresh_token) return back('norefresh');
  let channelTitle = null;
  try {
    const res = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
      headers: { authorization: `Bearer ${tokens.access_token}` },
    });
    channelTitle = (await res.json()).items?.[0]?.snippet?.title || null;
  } catch {
    /* kanalnamnet är bara för visning */
  }
  await mkdir(config.outputDir, { recursive: true });
  await writeFile(tokenFile(), JSON.stringify({ refresh_token: tokens.refresh_token, channelTitle, connectedAt: Date.now() }), { mode: 0o600 });
  await broadcast();
  return back('connected');
}

export async function disconnect() {
  const t = await readToken();
  if (t?.refresh_token) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.refresh_token)}`, { method: 'POST' }).catch(() => {});
  }
  await rm(tokenFile(), { force: true });
  await broadcast();
  return status();
}

async function accessToken() {
  const t = await readToken();
  if (!t?.refresh_token) throw new Error('YouTube är inte anslutet');
  try {
    const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
    return data.access_token;
  } catch (err) {
    if (/invalid_grant|expired or revoked|revoked/i.test(err.message)) {
      // Kopplingen har gått ut (t.ex. efter 7 dagar i Googles testläge) – du behöver ansluta igen
      await rm(tokenFile(), { force: true });
      await broadcast();
      throw new Error('YouTube-kopplingen har gått ut – klicka "Anslut YouTube" igen');
    }
    throw err;
  }
}

/** Laddar upp en videofil till YouTube (resumable upload). Returnerar videons id. */
export async function uploadVideo(file, metadata, onProgress = () => {}) {
  const token = await accessToken();
  const { size } = await stat(file);
  const type = file.endsWith('.webm') ? 'video/webm' : 'video/mp4';

  const start = async (meta) =>
    fetch('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json; charset=UTF-8',
        'x-upload-content-type': type,
        'x-upload-content-length': String(size),
      },
      body: JSON.stringify(meta),
    });

  let init = await start(metadata);
  if (!init.ok && init.status === 400) {
    // Äldre API-versioner känner inte till containsSyntheticMedia – försök utan
    const text = await init.text();
    if (/containsSyntheticMedia/i.test(text)) {
      const { containsSyntheticMedia, ...rest } = metadata.status;
      init = await start({ ...metadata, status: rest });
    } else throw new Error(`YouTube 400: ${text.slice(0, 200)}`);
  }
  if (!init.ok) throw new Error(`YouTube ${init.status}: ${(await init.text()).slice(0, 200)}`);
  const uploadUrl = init.headers.get('location');
  if (!uploadUrl) throw new Error('YouTube gav ingen uppladdningsadress');

  onProgress(0);
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': type, 'content-length': String(size) },
    body: createReadStream(file),
    duplex: 'half',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`YouTube-uppladdningen misslyckades (${res.status}): ${JSON.stringify(data.error?.message || data).slice(0, 200)}`);
  onProgress(1);
  return data.id;
}

export function videoFileFor(job) {
  for (const name of ['video.mp4', 'video.webm']) {
    const f = path.join(job.dir, name);
    if (existsSync(f)) return f;
  }
  return null;
}

/** Kanalens statistik: prenumeranter, totala visningar och de senaste videorna (max 50). Kräver youtube.readonly. */
export async function channelStats() {
  const token = await accessToken();
  const get = async (pathAndQuery) => {
    const res = await fetch(`https://www.googleapis.com/youtube/v3/${pathAndQuery}`, { headers: { authorization: `Bearer ${token}` } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`YouTube ${res.status}: ${data.error?.message || 'kunde inte hämta statistik'}`);
    return data;
  };
  const ch = (await get('channels?part=snippet,statistics,contentDetails&mine=true')).items?.[0];
  if (!ch) throw new Error('Hittade ingen YouTube-kanal på kontot');
  const uploads = ch.contentDetails?.relatedPlaylists?.uploads;
  let videos = [];
  if (uploads) {
    const items = (await get(`playlistItems?part=contentDetails&maxResults=50&playlistId=${encodeURIComponent(uploads)}`)).items || [];
    const ids = items.map((i) => i.contentDetails?.videoId).filter(Boolean);
    if (ids.length) {
      const vs = (await get(`videos?part=snippet,statistics,status&id=${ids.join(',')}`)).items || [];
      videos = vs
        .map((v) => ({
          id: v.id,
          title: v.snippet?.title || '',
          publishedAt: v.snippet?.publishedAt || null,
          privacy: v.status?.privacyStatus || 'unknown',
          views: Number(v.statistics?.viewCount || 0),
          likes: Number(v.statistics?.likeCount || 0),
          comments: Number(v.statistics?.commentCount || 0),
        }))
        .sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
    }
  }
  return {
    channelTitle: ch.snippet?.title || null,
    subscribers: ch.statistics?.hiddenSubscriberCount ? null : Number(ch.statistics?.subscriberCount || 0),
    totalViews: Number(ch.statistics?.viewCount || 0),
    videoCount: Number(ch.statistics?.videoCount || 0),
    videos,
  };
}
