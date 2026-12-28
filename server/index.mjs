import { ROOT } from './loadEnv.mjs';
import http from 'node:http';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { cleanMp3 } from './mp3.mjs';
import { createReadStream } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { bus } from './bus.mjs';
import { config } from './config.mjs';
import { approve, createJob, deleteJob, getJob, getState, loadJobs, requestChanges, retryUpload, saveVideo } from './orchestrator.mjs';
import * as youtube from './youtube.mjs';
import { clientIp, isAuthorized, locked, unlock } from './auth.mjs';
import * as jarvis from './jarvis.mjs';
import * as ideas from './ideas.mjs';
import * as nwf from './nwf.mjs';
import * as promoter from './promoter.mjs';

// Bara dessa webbadresser (t.ex. din Vercel-sida) får prata med servern från en webbläsare
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/$/, ''))
  .filter(Boolean);

// Tak för antal produktioner per dygn, så att krediterna aldrig kan dra iväg
const DAILY_JOB_LIMIT = Number(process.env.DAILY_JOB_LIMIT || 20);
let quotaDay = '';
let quotaUsed = 0;
function takeQuota() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== quotaDay) {
    quotaDay = today;
    quotaUsed = 0;
  }
  if (quotaUsed >= DAILY_JOB_LIMIT) {
    const err = new Error(`Dagens gräns på ${DAILY_JOB_LIMIT} produktioner är nådd. Försök igen i morgon.`);
    err.status = 429;
    throw err;
  }
  quotaUsed += 1;
}
const refundQuota = () => (quotaUsed = Math.max(0, quotaUsed - 1));

function applyCors(req, res) {
  const origin = req.headers.origin;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'content-type, authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  // En okänd webbsida får inte använda servern när den är låst
  return !origin || !locked || ALLOWED_ORIGINS.includes(origin) || origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}`;
}

const clients = new Set();
bus.on('event', (event) => {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of clients) res.write(data);
});

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 100_000) reject(new Error('För stor förfrågan'));
    });
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Ogiltig JSON'));
      }
    });
  });
}

const JOB_FILES = {
  'subtitles.srt': 'text/plain; charset=utf-8',
  'voiceover.txt': 'text/plain; charset=utf-8',
  'storyboard.json': 'application/json; charset=utf-8',
  'clips.json': 'application/json; charset=utf-8',
  'voice.mp3': 'audio/mpeg',
  'video.mp4': 'video/mp4',
  'video.webm': 'video/webm',
  'youtube-metadata.json': 'application/json; charset=utf-8',
};
const STATIC_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    const originOk = applyCors(req, res);
    if (p.startsWith('/api/')) {
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'GET' && p === '/api/config') return json(res, 200, { locked });
      // Google skickar tillbaka hit efter inloggningen (skyddas av en engångskod, "state")
      if (req.method === 'GET' && p === '/api/youtube/callback') {
        const to = await youtube.handleCallback(url).catch((err) => {
          console.error('[youtube]', err);
          return null;
        });
        res.writeHead(302, { location: to || '/' });
        return res.end();
      }
      if (!originOk) return json(res, 403, { error: 'Otillåten webbadress' });
      if (req.method === 'POST' && p === '/api/unlock') {
        const body = await readBody(req);
        return json(res, 200, unlock(body.code, clientIp(req)));
      }
      if (!isAuthorized(req, url)) return json(res, 401, { error: 'Ogiltig eller utgången inloggning' });
    }

    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ type: 'hello', state: await getState() })}\n\n`);
      clients.add(res);
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => {
        clients.delete(res);
        clearInterval(keepAlive);
      });
      return;
    }
    if (req.method === 'GET' && p === '/api/state') return json(res, 200, await getState());
    if (req.method === 'POST' && p === '/api/jobs') {
      const body = await readBody(req);
      takeQuota();
      try {
        return json(res, 201, createJob(body));
      } catch (err) {
        refundQuota();
        throw err;
      }
    }

    if (req.method === 'GET' && p === '/api/youtube/connect') {
      res.writeHead(302, { location: youtube.authUrl() });
      return res.end();
    }
    if (req.method === 'POST' && p === '/api/jarvis') return json(res, 200, await jarvis.briefing());
    if (req.method === 'GET' && p === '/api/ideas') return json(res, 200, await ideas.getIdeas());

    // Outreach and Campaigns
    if (req.method === 'GET' && p === '/api/promo') return json(res, 200, await promoter.state());
    if (req.method === 'POST' && p === '/api/promo/search') return json(res, 202, await promoter.search(await readBody(req)));
    if (req.method === 'POST' && p === '/api/promo/campaigns') return json(res, 200, await promoter.saveCampaign(await readBody(req)));
    const pc = p.match(/^\/api\/promo\/campaigns\/([\w-]+)\/delete$/);
    if (req.method === 'POST' && pc) return json(res, 200, await promoter.deleteCampaign(pc[1]));
    const pl = p.match(/^\/api\/promo\/leads\/([\w-]+)\/(approve|reject|decline)$/);
    if (req.method === 'POST' && pl) {
      const body = await readBody(req);
      if (pl[2] === 'approve') return json(res, 200, await promoter.approve(pl[1], body));
      if (pl[2] === 'reject') return json(res, 200, await promoter.reject(pl[1]));
      return json(res, 200, await promoter.decline(pl[1]));
    }

    // Website Promoter
    if (req.method === 'GET' && p === '/api/nwf') return json(res, 200, await nwf.state());
    if (req.method === 'POST' && p === '/api/nwf/ftp-test') return json(res, 200, await nwf.ftpTest());
    if (req.method === 'POST' && p === '/api/nwf/search') return json(res, 202, await nwf.search(await readBody(req)));
    const nm = p.match(/^\/api\/nwf\/leads\/([\w-]+)\/(approve|reject|rebuild|decline)$/);
    if (req.method === 'POST' && nm) {
      const body = await readBody(req);
      if (nm[2] === 'approve') return json(res, 200, await nwf.approve(nm[1], body));
      if (nm[2] === 'reject') return json(res, 200, await nwf.reject(nm[1]));
      if (nm[2] === 'rebuild') return json(res, 200, await nwf.rebuild(nm[1], body.feedback));
      return json(res, 200, await nwf.decline(nm[1]));
    }
    const pm = p.match(/^\/api\/nwf\/leads\/([\w-]+)\/preview$/);
    if (req.method === 'GET' && pm) {
      const html = await nwf.previewSite(pm[1]);
      if (!html) return json(res, 404, { error: 'Sidan finns inte än' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "script-src 'none'" });
      return res.end(html);
    }
    if (req.method === 'POST' && p === '/api/jarvis/voice') {
      // Inspelat tal från Jarvis (max 5 MB)
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 5 * 1024 * 1024) return json(res, 413, { error: 'Recording too long' });
        chunks.push(c);
      }
      let history = [];
      try {
        history = JSON.parse(url.searchParams.get('history') || '[]');
      } catch {
        history = [];
      }
      const type = String(req.headers['content-type'] || 'audio/webm').split(';')[0];
      return json(res, 200, await jarvis.voice(Buffer.concat(chunks), type, Array.isArray(history) ? history : []));
    }
    if (req.method === 'POST' && p === '/api/jarvis/ask') {
      const body = await readBody(req);
      return json(res, 200, await jarvis.ask(body.question, Array.isArray(body.history) ? body.history : []));
    }
    if (req.method === 'POST' && p === '/api/youtube/disconnect') return json(res, 200, await youtube.disconnect());

    let m = p.match(/^\/api\/jobs\/([\w-]+)\/video$/);
    if (req.method === 'POST' && m) return json(res, 200, await saveVideo(m[1], req));

    m = p.match(/^\/api\/jobs\/([\w-]+)\/delete$/);
    if (req.method === 'POST' && m) return json(res, 200, await deleteJob(m[1]));

    m = p.match(/^\/api\/jobs\/([\w-]+)\/upload$/);
    if (req.method === 'POST' && m) return json(res, 200, retryUpload(m[1], (await readBody(req)).privacy));

    m = p.match(/^\/api\/jobs\/([\w-]+)\/(approve|changes)$/);
    if (req.method === 'POST' && m) {
      const body = await readBody(req);
      if (m[2] === 'approve') return json(res, 200, approve(m[1], body.privacy));
      takeQuota();
      try {
        return json(res, 200, requestChanges(m[1], body.feedback));
      } catch (err) {
        refundQuota();
        throw err;
      }
    }

    m = p.match(/^\/api\/jobs\/([\w-]+)\/clips\/([\w-]+\.mp4)$/);
    if (req.method === 'GET' && m) {
      const job = getJob(m[1]);
      const file = job ? path.join(job.dir, 'clips', m[2]) : null;
      if (!file || !existsSync(file)) return json(res, 404, { error: 'Klippet finns inte' });
      const { size } = await stat(file);
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
        res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes', 'content-length': end - start + 1 });
        return createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': size, 'accept-ranges': 'bytes' });
      return createReadStream(file).pipe(res);
    }

    m = p.match(/^\/api\/jobs\/([\w-]+)\/files\/([\w.-]+)$/);
    if (req.method === 'GET' && m) {
      const job = getJob(m[1]);
      const type = JOB_FILES[m[2]];
      const file = job && type ? path.join(job.dir, m[2]) : null;
      if (!file || !existsSync(file)) return json(res, 404, { error: 'Filen finns inte än' });
      if (m[2] === 'voice.mp3' && !job.voiceCleaned) {
        // Äldre röstfiler: ta bort rubrikerna som fick uppspelningen att sluta efter första scenen
        const { buffer } = cleanMp3(await readFile(file));
        if (buffer.length) await writeFile(file, buffer);
        job.voiceCleaned = true;
      }
      const { size } = await stat(file);
      const download = m[2].startsWith('video.') ? { 'content-disposition': `attachment; filename="${m[1]}-${m[2]}"` } : {};
      res.writeHead(200, { 'content-type': type, 'content-length': size, ...download });
      return createReadStream(file).pipe(res);
    }

    // /avregistrera utan kod (t.ex. om någon skriver in adressen själv): förklara hur man gör
    if (req.method === 'GET' && /^\/(sites\/)?avregistrera\/?$/.test(p)) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Avregistrera</title>
<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#fffdf8;color:#23263a;margin:0}div{text-align:center;padding:24px;max-width:460px}</style></head>
<body><div><h1>Avregistrera</h1><p>Klicka på avregistreringslänken längst ner i mejlet ni fick från oss, så hör vi inte av oss igen.</p><p>Ni kan också svara på mejlet med ”nej tack”.</p></div></body></html>`);
    }
    // Website Promoter: publika sidor (ingen inloggning)
    m = p.match(/^\/sites\/([a-z0-9-]+)\/?$/);
    if (req.method === 'GET' && m) {
      const html = await nwf.publicSite(m[1]);
      if (!html) return json(res, 404, { error: 'Sidan finns inte' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "script-src 'none'" });
      return res.end(html);
    }
    m = p.match(/^\/avregistrera\/([a-f0-9]{32})$/);
    if (req.method === 'GET' && m) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      await promoter.optout(m[1]); // länken kan höra till Outreach and Campaigns
      return res.end(await nwf.optout(m[1]));
    }

    // Produktionsläge: servera den byggda three.js-världen från dist/
    if (req.method === 'GET' && existsSync(config.distDir)) {
      const rel = p === '/' ? 'index.html' : p.slice(1);
      const file = path.join(config.distDir, path.normalize(rel));
      if (file.startsWith(config.distDir) && existsSync(file)) {
        res.writeHead(200, { 'content-type': STATIC_TYPES[path.extname(file)] || 'application/octet-stream' });
        return res.end(await readFile(file));
      }
    }
    json(res, 404, { error: 'Hittades inte' });
  } catch (err) {
    json(res, err.status || 400, { error: err.message });
  }
});

const loaded = await loadJobs();

// Utan åtkomstkoder (lokal utveckling) lyssnar servern bara på den egna datorn, så att ingen
// på samma wifi kan använda dina API-nycklar. Låst server (t.ex. Railway) lyssnar på alla nätverk.
const HOST = process.env.HOST || (locked ? '0.0.0.0' : '127.0.0.1');

server.listen(config.port, HOST, () => {
  const mode = `${config.useVoice ? 'röst: ElevenLabs, ' : ''}${config.useRunway ? 'Runway: på, ' : ''}${config.useClaude ? `Claude API (${config.model})` : 'mock-läge'}${locked ? ', låst med åtkomstkoder' : ', OLÅST (bara för lokal utveckling)'}`;
  console.log(`🌍 AI-World-servern körs på http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${config.port} – ${mode}`);
  console.log(`   Projektmapp: ${ROOT}`);
  console.log(`   Avsnitt sparas i: ${config.outputDir} (${loaded} inlästa)`);
  const vol = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (process.env.RAILWAY_ENVIRONMENT && !vol)
    console.warn('   ⚠️  Ingen Railway Volume kopplad – avsnitt och YouTube-koppling raderas vid nästa deploy. Lägg till en Volume (t.ex. /data).');
  else if (vol && !config.outputDir.startsWith(path.resolve(vol)))
    console.warn(`   ⚠️  DATA_DIR (${config.outputDir}) ligger inte på din Volume (${vol}) – avsnitten sparas inte permanent. Sätt DATA_DIR=${vol} eller ta bort DATA_DIR.`);
  if (youtube.configured()) console.log(`   YouTube: inställt – omdirigerings-adress för Google: ${youtube.redirectUri()}`);
});
