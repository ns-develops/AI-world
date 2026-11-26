import { ROOT } from './loadEnv.mjs';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { bus } from './bus.mjs';
import { config } from './config.mjs';
import { approve, createJob, getJob, getState, requestChanges } from './orchestrator.mjs';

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
  'youtube-metadata.json': 'application/json; charset=utf-8',
};
const STATIC_TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (req.method === 'GET' && p === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(`data: ${JSON.stringify({ type: 'hello', state: getState() })}\n\n`);
      clients.add(res);
      const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => {
        clients.delete(res);
        clearInterval(keepAlive);
      });
      return;
    }
    if (req.method === 'GET' && p === '/api/state') return json(res, 200, getState());
    if (req.method === 'POST' && p === '/api/jobs') return json(res, 201, createJob(await readBody(req)));

    let m = p.match(/^\/api\/jobs\/([\w-]+)\/(approve|changes)$/);
    if (req.method === 'POST' && m) {
      const body = await readBody(req);
      return json(res, 200, m[2] === 'approve' ? approve(m[1]) : requestChanges(m[1], body.feedback));
    }

    m = p.match(/^\/api\/jobs\/([\w-]+)\/files\/([\w.-]+)$/);
    if (req.method === 'GET' && m) {
      const job = getJob(m[1]);
      const type = JOB_FILES[m[2]];
      const file = job && type ? path.join(job.dir, m[2]) : null;
      if (!file || !existsSync(file)) return json(res, 404, { error: 'Filen finns inte än' });
      res.writeHead(200, { 'content-type': type });
      return res.end(await readFile(file));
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
    json(res, 400, { error: err.message });
  }
});

server.listen(config.port, () => {
  const mode = config.useClaude ? `Claude API (${config.model})` : 'mock-läge';
  console.log(`🌍 AI-World-servern körs på http://localhost:${config.port} – ${mode}`);
  console.log(`   Projektmapp: ${ROOT}`);
});
