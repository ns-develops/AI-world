// Orkestreraren: styr flödet mellan agenterna.
// Research → Script → Video → QC (→ tillbaka till Script vid fel) → CEO (du) → Publisher
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { emit } from './bus.mjs';
import { config } from './config.mjs';
import { normalizeFormat, sleep } from './agents/shared.mjs';
import * as research from './agents/research.mjs';
import * as script from './agents/script.mjs';
import * as video from './agents/video.mjs';
import * as qc from './agents/qc.mjs';
import * as publisher from './agents/publisher.mjs';

const MAX_QC_ROUNDS = 2;
const jobs = new Map();
const agentStatus = { research: 'idle', script: 'idle', video: 'idle', qc: 'idle', ceo: 'idle', publisher: 'idle' };

// Produktionslinan tar ett jobb i taget, så agenterna inte krockar i världen.
let line = Promise.resolve();
const enqueue = (fn) => {
  line = line.then(fn).catch((err) => console.error(err));
};

function publicJob(job) {
  const { previousTitles, ...rest } = job;
  return rest;
}

function update(job, patch) {
  Object.assign(job, patch, { updatedAt: Date.now() });
  emit({ type: 'job', job: publicJob(job) });
}

function setStatus(agent, status, jobId) {
  agentStatus[agent] = status;
  emit({ type: 'agent_status', agent, status, jobId });
}

async function handoff(from, to, job, label) {
  emit({ type: 'handoff', from, to, jobId: job.id, label });
  job.log.push({ ts: Date.now(), from, to, label });
  await sleep(config.handoffMs);
}

async function step(job, agent, module) {
  update(job, { status: agent });
  setStatus(agent, 'working', job.id);
  const ctx = {
    jobDir: job.dir,
    say: (text) => {
      emit({ type: 'say', agent, text, jobId: job.id });
      job.log.push({ ts: Date.now(), agent, text });
    },
  };
  try {
    const result = await module.run(job, ctx);
    await writeFile(path.join(job.dir, `${agent}.json`), JSON.stringify(result, null, 2));
    return result;
  } finally {
    setStatus(agent, 'idle', job.id);
  }
}

async function fail(job, agent, err) {
  console.error(`[${agent}]`, err);
  emit({ type: 'say', agent, text: `Fel: ${err.message}`, jobId: job.id });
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
    await handoff('qc', 'ceo', job, 'färdig video');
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
  const audience = input.audience === 'barn' ? 'barn' : 'vuxna';
  const id = randomUUID().slice(0, 8);
  const job = {
    id,
    series,
    audience,
    language: input.language === 'en' ? 'en' : 'sv',
    format: normalizeFormat(input.format),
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

export function approve(id) {
  const job = getAwaiting(id);
  update(job, { status: 'publishing' });
  ceoIdleIfDone();
  (async () => {
    try {
      emit({ type: 'say', agent: 'ceo', text: `Godkänt: "${job.script.title}" 👑`, jobId: id });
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
  job.qc = null;
  job.revisions = 0;
  update(job, { status: 'queued' });
  ceoIdleIfDone();
  enqueue(async () => {
    emit({ type: 'say', agent: 'ceo', text: `Ändra: ${text}`, jobId: id });
    await handoff('ceo', 'script', job, 'CEO-feedback');
    await produceFromScript(job);
  });
  return publicJob(job);
}

export function getJob(id) {
  return jobs.get(id);
}

export function getState() {
  return {
    mode: config.useClaude ? 'claude' : 'mock',
    model: config.useClaude ? config.model : null,
    agentStatus,
    jobs: [...jobs.values()].map(publicJob).sort((a, b) => b.createdAt - a.createdAt),
  };
}
