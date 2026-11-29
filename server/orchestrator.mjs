// Orkestreraren: styr flödet mellan agenterna.
// Research → Script → Video → QC (→ tillbaka till Script vid fel) → CEO (du) → Publisher
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { emit } from './bus.mjs';
import { config } from './config.mjs';
import { normalizeCast, normalizeClipSource, normalizeFormat, sleep } from './agents/shared.mjs';
import * as research from './agents/research.mjs';
import * as script from './agents/script.mjs';
import * as video from './agents/video.mjs';
import * as runwayAgent from './agents/runway.mjs';
import * as qc from './agents/qc.mjs';
import * as publisher from './agents/publisher.mjs';
import * as youtube from './youtube.mjs';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

// report (standard): QC granskar en gång och allt går vidare till CEO. full: ett automatiskt omvarv vid allvarliga problem.
const MAX_QC_ROUNDS = process.env.QC_MODE === 'full' ? 1 : 0;
const jobs = new Map();
const agentStatus = { research: 'idle', script: 'idle', video: 'idle', qc: 'idle', ceo: 'idle', publisher: 'idle' };

// Produktionslinan tar ett jobb i taget, så agenterna inte krockar i världen.
let line = Promise.resolve();
const enqueue = (fn) => {
  line = line.then(fn).catch((err) => console.error(err));
};

function publicJob(job) {
  const { previousTitles, dir, log, qcForRewrite, ...rest } = job;
  return rest;
}

// ---------- Sparning: varje avsnitt sparas som job.json i sin mapp ----------
const saveTimers = new Map();
function persist(job) {
  clearTimeout(saveTimers.get(job.id));
  saveTimers.set(
    job.id,
    setTimeout(async () => {
      saveTimers.delete(job.id);
      if (!jobs.has(job.id)) return; // raderat under tiden
      try {
        await mkdir(job.dir, { recursive: true });
        const { dir, ...data } = job;
        await writeFile(path.join(job.dir, 'job.json'), JSON.stringify(data, null, 2));
      } catch (err) {
        console.error('Kunde inte spara avsnitt', job.id, err.message);
      }
    }, 300),
  );
}

function logEntry(job, entry) {
  job.log.push(entry);
  if (job.log.length > 400) job.log.splice(0, job.log.length - 400);
  persist(job);
}

function update(job, patch) {
  Object.assign(job, patch, { updatedAt: Date.now() });
  emit({ type: 'job', job: publicJob(job) });
  persist(job);
}

const RUNNING = new Set(['queued', 'research', 'script', 'video', 'qc', 'publishing']);

/** Läser in sparade avsnitt när servern startar. Pågående avsnitt kan inte fortsätta och markeras som avbrutna. */
export async function loadJobs() {
  let dirs = [];
  try {
    dirs = await readdir(config.outputDir, { withFileTypes: true });
  } catch {
    return 0; // ingen mapp än
  }
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    try {
      const job = JSON.parse(await readFile(path.join(config.outputDir, d.name, 'job.json'), 'utf8'));
      job.dir = path.join(config.outputDir, d.name);
      job.log ??= [];
      if (RUNNING.has(job.status)) {
        job.status = 'failed';
        job.error = 'Avbröts när servern startades om – radera avsnittet eller gör ett nytt';
      }
      jobs.set(job.id, job);
    } catch {
      /* mapp utan job.json (äldre avsnitt) hoppas över */
    }
  }
  for (const job of jobs.values()) {
    job.previousTitles = [...jobs.values()].filter((j) => j.series === job.series && j.script && j.id !== job.id).map((j) => j.script.title);
    persist(job);
  }
  if ([...jobs.values()].some((j) => j.status === 'awaiting_approval')) agentStatus.ceo = 'waiting';
  return jobs.size;
}

/** Senaste raderna i agentchatten (sparas i bakgrunden i varje avsnitts job.json, visas inte vid omladdning). */
export function recentLog(limit = 150) {
  return [...jobs.values()]
    .flatMap((j) =>
      j.log.map((e) =>
        e.from ? { ts: e.ts, agent: e.from, text: `→ lämnar ${e.label} till ${e.to}` } : { ts: e.ts, agent: e.agent, text: e.text },
      ),
    )
    .sort((a, b) => a.ts - b.ts)
    .slice(-limit);
}

function setStatus(agent, status, jobId) {
  agentStatus[agent] = status;
  emit({ type: 'agent_status', agent, status, jobId });
}

async function handoff(from, to, job, label) {
  emit({ type: 'handoff', from, to, jobId: job.id, label });
  logEntry(job, { ts: Date.now(), from, to, label });
  await sleep(config.handoffMs);
}

async function step(job, agent, module) {
  update(job, { status: agent });
  setStatus(agent, 'working', job.id);
  const ctx = {
    jobDir: job.dir,
    say: (text) => {
      emit({ type: 'say', agent, text, jobId: job.id });
      logEntry(job, { ts: Date.now(), agent, text });
    },
  };
  // Livstecken i chatten när en agent jobbar länge (t.ex. när Claude skriver ett långt manus)
  const started = Date.now();
  const heartbeat = setInterval(() => {
    const sec = Math.round((Date.now() - started) / 1000);
    ctx.say(`Jobbar fortfarande… (${sec} s)`);
  }, 30000);
  try {
    const result = await module.run(job, ctx);
    await writeFile(path.join(job.dir, `${agent}.json`), JSON.stringify(result, null, 2));
    return result;
  } finally {
    clearInterval(heartbeat);
    setStatus(agent, 'idle', job.id);
  }
}

async function fail(job, agent, err) {
  console.error(`[${agent}]`, err);
  emit({ type: 'say', agent, text: `Fel: ${err.message}`, jobId: job.id });
  logEntry(job, { ts: Date.now(), agent, text: `Fel: ${err.message}` });
  update(job, { status: 'failed', error: `${agent}: ${err.message}` });
}

async function produceFromScript(job) {
  let agent = 'script';
  try {
    for (;;) {
      agent = 'script';
      job.script = await step(job, 'script', script);
      await handoff('script', 'video', job, 'manus');
      agent = 'video';
      job.video = await step(job, 'video', video);
      await handoff('video', 'qc', job, 'videoutkast');
      agent = 'qc';
      job.qc = await step(job, 'qc', qc);
      update(job, {});
      if (job.qc.passed || job.revisions >= MAX_QC_ROUNDS) break;
      job.revisions += 1;
      await handoff('qc', 'script', job, 'QC-anmärkningar');
    }
    const wantsRunway = job.clipSource === 'runway';
    if (config.useVoice || (wantsRunway && config.useRunway)) {
      // Röst och Runway-klipp beställs bara för manus som QC har godkänt
      await handoff('qc', 'video', job, 'godkänt manus');
      agent = 'video';
      if (config.useVoice) job.video = await step(job, 'video', { run: video.voice });
      if (wantsRunway && config.useRunway) job.video = await step(job, 'video', { run: runwayAgent.clips });
      await handoff('video', 'ceo', job, 'färdig video');
    } else {
      if (wantsRunway) {
        const text = 'Runway-nyckel saknas – förhandsvisningen visar animationer i stället.';
        emit({ type: 'say', agent: 'video', text, jobId: job.id });
        logEntry(job, { ts: Date.now(), agent: 'video', text });
      }
      await handoff('qc', 'ceo', job, 'färdig video');
    }
    job.ceoFeedback = null;
    setStatus('ceo', 'waiting', job.id);
    update(job, { status: 'awaiting_approval' });
  } catch (err) {
    await fail(job, agent, err);
  }
}

export function createJob(input) {
  const series = String(input.series || '').trim().slice(0, 80);
  if (!series) throw new Error('Ange ett serienamn');
  const audience = 'barn'; // bara barnserier för nu
  const id = randomUUID().slice(0, 8);
  const job = {
    id,
    series,
    audience,
    language: input.language === 'en' ? 'en' : 'sv',
    format: normalizeFormat(input.format),
    clipSource: normalizeClipSource(input.clipSource),
    cast: normalizeCast(input.cast),
    voiceMode: input.voiceMode === 'dialog' && normalizeCast(input.cast).length ? 'dialog' : 'narrator',
    topic: String(input.topic || '').trim().slice(0, 200),
    status: 'queued',
    revisions: 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    dir: path.join(config.outputDir, id),
    previousTitles: [...jobs.values()].filter((j) => j.series === series && j.script).map((j) => j.script.title),
    log: [],
    research: null,
    script: null,
    video: null,
    qc: null,
    ceoFeedback: null,
    publish: null,
    error: null,
  };
  jobs.set(id, job);
  update(job, {});

  enqueue(async () => {
    await mkdir(job.dir, { recursive: true });
    try {
      job.research = await step(job, 'research', research);
    } catch (err) {
      return fail(job, 'research', err);
    }
    await handoff('research', 'script', job, 'research');
    await produceFromScript(job);
  });
  return publicJob(job);
}

function getAwaiting(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('Jobbet finns inte');
  if (job.status !== 'awaiting_approval') throw new Error('Jobbet väntar inte på godkännande');
  return job;
}

function ceoIdleIfDone() {
  const waiting = [...jobs.values()].some((j) => j.status === 'awaiting_approval');
  setStatus('ceo', waiting ? 'waiting' : 'idle', null);
}

export function approve(id, privacy) {
  const job = getAwaiting(id);
  job.privacy = privacy === 'public' ? 'public' : 'private';
  update(job, { status: 'publishing' });
  ceoIdleIfDone();
  (async () => {
    try {
      emit({ type: 'say', agent: 'ceo', text: `Godkänt: "${job.script.title}"`, jobId: id });
      logEntry(job, { ts: Date.now(), agent: 'ceo', text: `Godkänt: "${job.script.title}"` });
      await handoff('ceo', 'publisher', job, 'godkänd video');
      job.publish = await step(job, 'publisher', publisher);
      update(job, { status: 'published' });
    } catch (err) {
      await fail(job, 'publisher', err);
    }
  })();
  return publicJob(job);
}

/** Godkänt avsnitt som inte kom upp på YouTube (t.ex. för att YouTube inte var anslutet) – försök igen. */
export function retryUpload(id, privacy) {
  const job = jobs.get(id);
  if (!job) throw new Error('Avsnittet finns inte');
  job.privacy = privacy === 'public' ? 'public' : 'private';
  if (job.status !== 'published' || job.publish?.uploaded) throw new Error('Avsnittet är redan uppladdat eller inte godkänt');
  update(job, { status: 'publishing' });
  (async () => {
    try {
      emit({ type: 'say', agent: 'ceo', text: `Ladda upp igen: "${job.script.title}" 📡`, jobId: id });
      await handoff('ceo', 'publisher', job, 'godkänd video');
      job.publish = await step(job, 'publisher', publisher);
      update(job, { status: 'published' });
    } catch (err) {
      await fail(job, 'publisher', err);
    }
  })();
  return publicJob(job);
}

export function requestChanges(id, feedback) {
  const job = getAwaiting(id);
  const text = String(feedback || '').trim().slice(0, 1000);
  if (!text) throw new Error('Skriv vad som ska ändras');
  job.ceoFeedback = text;
  job.qcForRewrite = job.qc; // Script Agent får se QC:s anmärkningar när du begär ändringar
  // En inspelad videofil gäller den gamla versionen – den tas bort
  if (job.videoFile) {
    void rm(path.join(job.dir, job.videoFile), { force: true });
    job.videoFile = null;
    job.videoBytes = null;
  }
  job.qc = null;
  job.revisions = 0;
  update(job, { status: 'queued' });
  ceoIdleIfDone();
  enqueue(async () => {
    emit({ type: 'say', agent: 'ceo', text: `Ändra: ${text}`, jobId: id });
    logEntry(job, { ts: Date.now(), agent: 'ceo', text: `Ändra: ${text}` });
    await handoff('ceo', 'script', job, 'CEO-feedback');
    await produceFromScript(job);
  });
  return publicJob(job);
}

// Avsnitt du inte är nöjd med kan raderas innan de publiceras (inte medan agenterna jobbar)
const DELETABLE = new Set(['awaiting_approval', 'failed', 'published']);

export async function deleteJob(id) {
  const job = jobs.get(id);
  if (!job) throw new Error('Avsnittet finns inte');
  if (job.status === 'publishing') throw new Error('Avsnittet laddas upp just nu – vänta tills det är klart');
  if (!DELETABLE.has(job.status)) throw new Error('Avsnittet kan inte raderas medan agenterna jobbar med det');
  jobs.delete(id);
  await rm(job.dir, { recursive: true, force: true });
  emit({ type: 'job_deleted', id });
  ceoIdleIfDone();
  return { ok: true };
}

export function getJob(id) {
  return jobs.get(id);
}

const MAX_VIDEO_BYTES = 300 * 1024 * 1024;

/** Tar emot videofilen som spelades in i webbläsaren och sparar den bredvid avsnittet. */
export async function saveVideo(id, req) {
  const job = jobs.get(id);
  if (!job) throw new Error('Avsnittet finns inte');
  const notUploaded = job.status === 'published' && !job.publish?.uploaded;
  if (job.status !== 'awaiting_approval' && !notUploaded) throw new Error('Videon kan bara sparas innan avsnittet är uppladdat');
  const type = String(req.headers['content-type'] || '');
  const ext = type.includes('mp4') ? 'mp4' : type.includes('webm') ? 'webm' : null;
  if (!ext) throw new Error('Fel filtyp – bara mp4 eller webm');
  if (Number(req.headers['content-length'] || 0) > MAX_VIDEO_BYTES) throw new Error('Videofilen är för stor (max 300 MB)');
  await mkdir(job.dir, { recursive: true });
  const name = `video.${ext}`;
  await rm(path.join(job.dir, ext === 'mp4' ? 'video.webm' : 'video.mp4'), { force: true });
  let bytes = 0;
  req.on('data', (c) => {
    bytes += c.length;
    if (bytes > MAX_VIDEO_BYTES) req.destroy(new Error('Videofilen är för stor (max 300 MB)'));
  });
  await pipeline(req, createWriteStream(path.join(job.dir, name)));
  update(job, { videoFile: name, videoBytes: bytes });
  logEntry(job, { ts: Date.now(), agent: 'video', text: `Videofil sparad (${(bytes / 1024 / 1024).toFixed(1)} MB)` });
  emit({ type: 'say', agent: 'video', text: `Videofil sparad (${(bytes / 1024 / 1024).toFixed(1)} MB) 🎞`, jobId: id });
  return publicJob(job);
}

export async function getState() {
  return {
    mode: config.useClaude ? 'claude' : 'mock',
    model: config.useClaude ? config.model : null,
    agentStatus,
    jobs: [...jobs.values()].map(publicJob).sort((a, b) => b.createdAt - a.createdAt),
    youtube: await youtube.status(),
  };
}
