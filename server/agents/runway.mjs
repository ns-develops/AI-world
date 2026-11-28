// Runway AI-klipp (steg 2). Körs efter rösten, när manuset är godkänt av QC.
// För varje klipp: 1) startbild med seriens robot (text_to_image) 2) bilden animeras (image_to_video, gen4_turbo).
// Seriens robot skapas en gång per serie och används som referens, så att figuren ser likadan ut i alla avsnitt.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { config } from '../config.mjs';
import { castTag, styleGuide } from './shared.mjs';

const API = 'https://api.dev.runwayml.com/v1';
const VERSION = '2024-11-06';
const CREDITS_PER_SEC = 5; // gen4_turbo
const IMAGE_CREDITS = 2; // gen4_image_turbo
const POLL_MS = 5000;
const TASK_TIMEOUT_MS = 10 * 60 * 1000;
const PARALLEL = 2;

const maxPerVideo = () => Number(process.env.RUNWAY_MAX_SECONDS_PER_VIDEO || 60);
const maxPerDay = () => Number(process.env.RUNWAY_MAX_SECONDS_PER_DAY || 240);

async function runway(pathname, body) {
  const res = await fetch(`${API}${pathname}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      authorization: `Bearer ${process.env.RUNWAY_API_KEY}`,
      'x-runway-version': VERSION,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { error: text };
  }
  if (!res.ok) throw new Error(`Runway ${res.status}: ${(data.error || data.message || text).toString().slice(0, 200)}`);
  return data;
}

/** Startar en uppgift hos Runway och väntar tills den är klar. Returnerar första output-URL:en. */
async function runTask(pathname, body) {
  const { id } = await runway(pathname, body);
  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const task = await runway(`/tasks/${id}`);
    if (task.status === 'SUCCEEDED') return task.output?.[0];
    if (task.status === 'FAILED' || task.status === 'CANCELLED') {
      throw new Error(`Runway-uppgiften misslyckades: ${task.failure || task.failureCode || 'okänt fel'}`);
    }
    if (Date.now() - started > TASK_TIMEOUT_MS) throw new Error('Runway tog för lång tid (över 10 min)');
  }
}

/** Försöker igen vid tillfälliga fel hos Runway (t.ex. "internal exception" eller överbelastning). */
async function withRetry(fn, tries = 2) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = String(err.message);
      const permanent = /Runway 4(00|01|02|03)|moderation|SAFETY|content/i.test(msg);
      if (permanent) throw err; // fel nyckel, inga krediter eller innehållsspärr – lönar sig inte att försöka igen
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  throw lastErr;
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Kunde inte hämta klipp från Runway (${res.status})`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
}

// ---------- Dygnsgräns (sparas på disk så att den överlever omstarter) ----------
const usageFile = () => path.join(config.outputDir, 'runway-usage.json');
async function readUsage() {
  const today = new Date().toISOString().slice(0, 10);
  try {
    const u = JSON.parse(await readFile(usageFile(), 'utf8'));
    return u.day === today ? u : { day: today, seconds: 0 };
  } catch {
    return { day: today, seconds: 0 };
  }
}
async function addUsage(seconds) {
  const u = await readUsage();
  u.seconds = Math.max(0, u.seconds + seconds);
  await mkdir(config.outputDir, { recursive: true });
  await writeFile(usageFile(), JSON.stringify(u));
}

const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'serie';

/** Seriens figur: skapas en gång per serie och sparas, så att alla avsnitt får samma figur. */
async function seriesCharacter(job, ratio, ctx, member = null) {
  const dir = path.join(config.outputDir, 'series', `${slug(job.series)}-${job.audience}`);
  const file = path.join(dir, member ? `char-${castTag(member.name)}.png` : 'character.png');
  if (existsSync(file)) return readFile(file);
  ctx.say(member ? `Skapar figuren ${member.name}…` : `Skapar seriens robot för "${job.series}"…`);
  const prompt = member
    ? [`Character reference sheet of ${member.name}: ${member.description || 'a friendly character'}. Full body, centered, plain soft background.`, styleGuide(job.audience, job.cast)].join(' ')
    : [
        'Character reference sheet of a small, friendly robot mascot, full body, centered, plain soft background.',
        'Boxy head with a dark visor and glowing eyes, short antenna, round hands, small feet.',
        styleGuide(job.audience),
      ].join(' ');
  const url = await runTask('/text_to_image', { model: 'gen4_image', promptText: prompt.slice(0, 1000), ratio });
  await mkdir(dir, { recursive: true });
  await download(url, file);
  return readFile(file);
}

export async function clips(job, ctx) {
  const list = JSON.parse(await readFile(path.join(job.dir, 'clips.json'), 'utf8')).clips;
  const portrait = job.video.aspect === '9:16';
  const videoRatio = portrait ? '720:1280' : '1280:720';
  // Beställ så många hela sekunder som scenen behöver (2–10 s). Godtar inte Runway längden används 5 eller 10 s.
  const orders = list.map((c) => ({ ...c, runwaySec: Math.min(10, Math.max(2, Math.ceil(c.duration))) }));
  const seconds = orders.reduce((s, c) => s + c.runwaySec, 0);

  const credits = seconds * CREDITS_PER_SEC + orders.length * IMAGE_CREDITS;
  // Reserv: animationer i kod. Inget beställs hos Runway, så inget debiteras.
  const fallback = (reason) => {
    ctx.say(`${reason} Visar animation i stället – inga Runway-klipp beställdes, så inget debiterades.`);
    return { ...job.video, runwayClips: [], runwayNote: `${reason} Animation visas i stället, inget debiterades.` };
  };

  if (seconds > maxPerVideo()) {
    return fallback(`Videon behöver ${seconds} s Runway-klipp men max är ${maxPerVideo()} s per video (RUNWAY_MAX_SECONDS_PER_VIDEO).`);
  }
  const usage = await readUsage();
  if (usage.seconds + seconds > maxPerDay()) {
    return fallback(`Dagens Runway-gräns: ${usage.seconds} av ${maxPerDay()} s använda, videon behöver ${seconds} s.`);
  }
  // Kolla saldot hos Runway innan något beställs
  try {
    const org = await runway('/organization');
    const balance = org.creditBalance ?? org.credits ?? org.balance;
    if (typeof balance === 'number' && balance < credits + 10) {
      return fallback(`Runway har för lite krediter (${balance} kvar, videon behöver ca ${credits}).`);
    }
  } catch (err) {
    if (/Runway 40[13]/.test(err.message)) return fallback('Runway-nyckeln fungerar inte.');
    // annars: saldot gick inte att läsa – fortsätt, Runway säger ifrån om krediterna inte räcker
  }

  ctx.say(`Beställer ${orders.length} Runway-klipp (${seconds} s, ca ${credits} krediter ≈ ${(credits / 100).toFixed(2)} $)…`);
  await addUsage(seconds); // räknas direkt så att två avsnitt samtidigt inte kan gå över gränsen

  // Referensbilder: seriens robot, eller en bild per figur i rollistan
  const refs = new Map(); // namn ('' = roboten) -> { uri, tag }
  const toRef = (img, tag) => (img.length < 3_000_000 ? { uri: `data:image/png;base64,${img.toString('base64')}`, tag } : null);
  try {
    if (job.cast?.length) {
      for (const member of job.cast) {
        const ref = toRef(await seriesCharacter(job, videoRatio, ctx, member), castTag(member.name));
        if (ref) refs.set(member.name, ref);
      }
    } else {
      const ref = toRef(await seriesCharacter(job, videoRatio, ctx), 'robot');
      if (ref) refs.set('', ref);
    }
  } catch (err) {
    if (/credits|Runway 40[0-3]/i.test(err.message)) {
      await addUsage(-seconds);
      return fallback(`Runway kunde inte starta (${err.message.slice(0, 120)}).`);
    }
    ctx.say('Kunde inte skapa alla figurer – klippen görs utan referensbild där den saknas.');
  }

  const clipDir = path.join(job.dir, 'clips');
  await mkdir(clipDir, { recursive: true });
  const done = [];
  let next = 0;
  let finished = 0;
  let stopError = null; // första felet: inga nya klipp startas efter det
  const broken = new Set(); // modeller som har strulat i det här avsnittet hoppas över för resten av klippen

  async function worker() {
    while (!stopError && next < orders.length) {
      const c = orders[next++];
      try {
      // Startbild: först med seriens robot som referens, sedan enklare varianter om Runway strular
      // Figurerna i just den här scenen (max 3), annars seriens robot
      const sceneRefs = (job.cast?.length ? (c.characters || []).map((n) => refs.get(n)) : [refs.get('')]).filter(Boolean).slice(0, 3);
      const mention = sceneRefs.map((r) => `@${r.tag}`).join(' and ');
      const attempts = [
        ...(sceneRefs.length
          ? [
              { model: 'gen4_image_turbo', promptText: `${mention} ${c.prompt}`, referenceImages: sceneRefs },
              { model: 'gen4_image', promptText: `${mention} ${c.prompt}`, referenceImages: sceneRefs },
            ]
          : []),
        { model: 'gen4_image', promptText: c.prompt },
      ];
      let imageUrl;
      let lastErr;
      for (const a of attempts.filter((x, i) => !broken.has(x.model) || i === attempts.length - 1)) {
        try {
          imageUrl = await withRetry(() => runTask('/text_to_image', { ...a, promptText: a.promptText.slice(0, 1000), ratio: videoRatio }));
          break;
        } catch (err) {
          lastErr = err;
          broken.add(a.model);
          ctx.say(`Runway strulade med en startbild (${c.id}) – provar ett annat sätt…`);
        }
      }
      if (!imageUrl) throw lastErr;
      const videoBody = (duration) => ({
        model: 'gen4_turbo',
        promptImage: imageUrl,
        promptText: `${c.prompt} Smooth gentle camera motion, the robot moves naturally.`.slice(0, 1000),
        ratio: videoRatio,
        duration,
      });
      let videoUrl;
      try {
        videoUrl = await withRetry(() => runTask('/image_to_video', videoBody(c.runwaySec)));
      } catch (err) {
        // Runway godtog inte längden → avrunda till 5 eller 10 s (kostar lite mer, men fungerar)
        if (!/Runway 400/.test(err.message) || !/duration/i.test(err.message) || [5, 10].includes(c.runwaySec)) throw err;
        const fallbackSec = c.runwaySec <= 5 ? 5 : 10;
        await addUsage(fallbackSec - c.runwaySec);
        c.runwaySec = fallbackSec;
        videoUrl = await withRetry(() => runTask('/image_to_video', videoBody(fallbackSec)));
      }
      const file = `${c.id}.mp4`;
      await download(videoUrl, path.join(clipDir, file));
      done.push({ id: c.id, scene: c.scene, start: c.start, duration: c.duration, file });
      finished += 1;
      ctx.say(`Runway: ${finished} av ${orders.length} klipp klara…`);
      } catch (err) {
        stopError ??= err;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PARALLEL, orders.length) }, worker));
  // Klipp som aldrig blev av räknas inte mot dygnsgränsen
  const used = done.reduce((sum, d) => sum + (orders.find((o) => o.id === d.id)?.runwaySec || 0), 0);
  if (used < seconds) await addUsage(-(seconds - used));

  done.sort((a, b) => a.start - b.start);
  if (stopError) {
    console.error('[runway]', stopError);
    if (!done.length) return fallback(`Runway misslyckades (${stopError.message.slice(0, 120)}).`);
    const note = `${done.length} av ${orders.length} Runway-klipp blev klara innan Runway strulade (${stopError.message.slice(0, 100)}). Resten visas som animation – du betalar bara för de klara klippen.`;
    ctx.say(note);
    return { ...job.video, runwayClips: done, runwaySeconds: used, runwayCredits: used * CREDITS_PER_SEC + done.length * IMAGE_CREDITS, runwayNote: note };
  }
  ctx.say('Alla Runway-klipp är klara. 🎬');
  return { ...job.video, runwayClips: done, runwaySeconds: seconds, runwayCredits: credits };
}
