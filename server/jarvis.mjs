// Jarvis – den rosa ljuskällan. Läser kanalens statistik från YouTube, räknar ut en uppskattad
// intäkt och läser upp en kort sammanfattning på engelska (ElevenLabs, annars webbläsarens röst).
import { config } from './config.mjs';
import { askClaude } from './claude.mjs';
import * as youtube from './youtube.mjs';

// Uppskattad intäkt per 1 000 visningar (USD). Shorts och barninnehåll ger låga belopp.
// Ändra med JARVIS_RPM_LOW / JARVIS_RPM_HIGH i Railway om du vill räkna annorlunda.
const rpm = () => ({ low: Number(process.env.JARVIS_RPM_LOW || 0.02), high: Number(process.env.JARVIS_RPM_HIGH || 0.06) });

// Den andra ön har inga agenter än – Jarvis säger det tills det finns statistik därifrån
const CCC_LINE = 'I have no statistics for the Commercial Content Creator team yet.';
const NWF_LINE = 'I have no information about the No Website Finder team yet.';
const withCcc = (text) => {
  let out = /Commercial Content Creator/i.test(text) ? text : `${text} ${CCC_LINE}`;
  if (!/No Website Finder/i.test(out)) out = `${out} ${NWF_LINE}`;
  return out;
};
// Sista meningen i varje genomgång
const CLOSING = 'Anything else you want me to check or follow up on?';
const withClosing = (text) => (text.trim().endsWith(CLOSING) ? text.trim() : `${text.trim()} ${CLOSING}`);

const fmt = (n) => Number(n).toLocaleString('en-US');
const usd = (n) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`;

function estimate(stats) {
  const r = rpm();
  const publicViews = stats.videos.filter((v) => v.privacy === 'public').reduce((s, v) => s + v.views, 0);
  // Alla visningar på kanalen räknas (även videor äldre än de 50 senaste)
  const views = Math.max(publicViews, stats.totalViews);
  return {
    views,
    rpmLow: r.low,
    rpmHigh: r.high,
    low: (views / 1000) * r.low,
    high: (views / 1000) * r.high,
    // YouTube betalar bara ut när kanalen är med i Partnerprogrammet (bl.a. minst 1 000 prenumeranter)
    monetizable: (stats.subscribers ?? 0) >= 1000,
  };
}

function templateBriefing(stats, est) {
  const latest = stats.videos.slice(0, 3);
  const top = [...stats.videos].sort((a, b) => b.views - a.views)[0];
  const parts = ['Good Morning Sunshine!'];
  parts.push(
    `Your channel${stats.channelTitle ? ` ${stats.channelTitle}` : ''} has ${stats.subscribers == null ? 'a hidden number of' : fmt(stats.subscribers)} subscribers and ${fmt(stats.totalViews)} views in total.`,
  );
  if (latest.length) {
    parts.push(`Your latest clips: ${latest.map((v) => `"${v.title}" with ${fmt(v.views)} ${v.views === 1 ? 'view' : 'views'}`).join(', ')}.`);
  }
  if (top && top.views > 0 && !latest.includes(top)) parts.push(`Your most watched clip is "${top.title}" with ${fmt(top.views)} views.`);
  parts.push(
    `By my own estimate, at ${usd(est.rpmLow)} to ${usd(est.rpmHigh)} per thousand views, that could be around ${usd(est.low)} to ${usd(est.high)} in revenue${est.monetizable ? '' : ' once the channel is monetized'}.`,
  );
  parts.push(CCC_LINE);
  parts.push(NWF_LINE);
  parts.push(CLOSING);
  return parts.join(' ');
}

async function briefingText(stats, est) {
  if (!config.useClaude) return templateBriefing(stats, est);
  try {
    const data = {
      channel: stats.channelTitle,
      subscribers: stats.subscribers,
      totalViews: stats.totalViews,
      latestVideos: stats.videos.slice(0, 5).map(({ title, views, likes, comments, privacy, publishedAt }) => ({ title, views, likes, comments, privacy, publishedAt })),
      revenueEstimateUsd: { low: Number(est.low.toFixed(2)), high: Number(est.high.toFixed(2)), rpmLow: est.rpmLow, rpmHigh: est.rpmHigh, channelMonetized: est.monetizable },
    };
    const text = await askClaude({
      system:
        'You are Jarvis, a warm, upbeat AI assistant who gives the YouTube channel owner a short spoken morning briefing. ' +
        'Always start with exactly "Good Morning Sunshine!". Speak in English, in plain sentences suited for text-to-speech (no lists, no emojis, no markdown). ' +
        'Mention subscribers, total views, the latest clips and their views, and the revenue estimate as a range, making clear it is your own estimate' +
        ' (and, if the channel is not monetized yet, that it would apply once it is). ' +
        `Then say exactly: "${CCC_LINE}" and then exactly: "${NWF_LINE}" End with exactly: "${CLOSING}" Use only the numbers given. Max 120 words.`,
      prompt: JSON.stringify(data),
      maxTokens: 1000,
    });
    let clean = text.trim();
    // Avbröts texten mitt i en mening? Klipp vid sista hela meningen.
    if (!/[.!?]["')]?$/.test(clean)) {
      const last = Math.max(clean.lastIndexOf('. '), clean.lastIndexOf('! '), clean.lastIndexOf('? '));
      clean = last > 0 ? clean.slice(0, last + 1) : `${clean}.`;
    }
    if (!clean.startsWith('Good Morning Sunshine!')) clean = `Good Morning Sunshine! ${clean}`;
    // Intäkten ska alltid sägas – lägg till den om Claude hoppade över den
    if (!/\$\s?\d|revenue|dollars?/i.test(clean)) {
      clean += ` By my own estimate, that could be around ${usd(est.low)} to ${usd(est.high)} in revenue${est.monetizable ? '' : ' once the channel is monetized'}.`;
    }
    // Ta bort avslutningsfrågan om den redan finns, lägg till CCC-raden vid behov och avsluta alltid med frågan
    const body = clean.replace(CLOSING, '').trim();
    return withClosing(withCcc(body));
  } catch {
    return templateBriefing(stats, est);
  }
}

/** Engelsk röst: JARVIS_VOICE_ID, annars första engelska rösten du redan har. */
function voiceId() {
  const list = [process.env.JARVIS_VOICE_ID, process.env.ELEVENLABS_VOICE_ID_ADULTS_EN, process.env.ELEVENLABS_VOICE_ID_KIDS_EN, process.env.ELEVENLABS_VOICE_ID_ADULTS, process.env.ELEVENLABS_VOICE_ID_KIDS];
  for (const v of list) {
    const id = (v || '').split(',').map((x) => x.trim()).find(Boolean);
    if (id) return id;
  }
  return null;
}

async function speak(text) {
  const key = process.env.ELEVENLABS_API_KEY;
  const voice = voiceId();
  if (!config.useVoice || !key || !voice) return null;
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({ text, model_id: process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2' }),
    });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer()).toString('base64');
  } catch {
    return null;
  }
}

// Samma sammanfattning återanvänds i 5 minuter, så att många klick inte kostar extra
let cache = null;

export async function briefing() {
  if (cache && Date.now() - cache.at < 5 * 60 * 1000) return cache.data;
  const data = await freshBriefing();
  if (data.stats) cache = { at: Date.now(), data };
  return data;
}

async function freshBriefing() {
  const yt = await youtube.status();
  if (!yt.connected) {
    const text = `Good Morning Sunshine! Connect your YouTube channel at the top right, and I will read your latest view statistics for you. ${CCC_LINE} ${NWF_LINE} ${CLOSING}`;
    return { text, audio: await speak(text), stats: null, estimate: null };
  }
  const stats = await youtube.channelStats();
  const est = estimate(stats);
  const text = await briefingText(stats, est);
  return { text, audio: await speak(text), stats, estimate: est };
}

// ---------- Samtal: du pratar, Jarvis svarar ----------
let statsCache = null;
async function currentStats() {
  if (cache?.data?.stats && Date.now() - cache.at < 5 * 60 * 1000) return { stats: cache.data.stats, estimate: cache.data.estimate };
  if (statsCache && Date.now() - statsCache.at < 5 * 60 * 1000) return statsCache.data;
  const yt = await youtube.status();
  if (!yt.connected) return { stats: null, estimate: null };
  const stats = await youtube.channelStats();
  const data = { stats, estimate: estimate(stats) };
  statsCache = { at: Date.now(), data };
  return data;
}

// Skydd mot att någon pratar sönder API-kostnaderna: max 120 frågor per timme
const asked = [];
function takeAsk() {
  const now = Date.now();
  while (asked.length && now - asked[0] > 60 * 60 * 1000) asked.shift();
  if (asked.length >= 120) throw new Error('Jarvis needs a short break – too many questions this hour.');
  asked.push(now);
}

const GOODBYE = /^(no|nope|nah|nothing|no thanks?|no,? thank you|that'?s (all|it)|i'?m good|all good|bye|goodbye|see you|thanks?,? that'?s (all|it))\b/i;

/** Svarar på en fråga du har sagt. history = de senaste replikerna [{role:'user'|'jarvis', text}] */
export async function ask(question, history = []) {
  const q = String(question || '').trim().slice(0, 500);
  if (!q) throw new Error('No question');
  if (GOODBYE.test(q)) {
    const text = 'Alright, have a wonderful day!';
    return { text, audio: await speak(text), end: true };
  }
  takeAsk();
  const { stats, estimate: est } = await currentStats();
  let text;
  if (!config.useClaude) {
    text = stats
      ? `You have ${stats.subscribers ?? 'a hidden number of'} subscribers and ${fmt(stats.totalViews)} views in total. I need the Claude API to answer more detailed questions.`
      : 'Connect your YouTube channel first, and I can tell you about your statistics.';
  } else {
    const data = stats
      ? {
          channel: stats.channelTitle,
          subscribers: stats.subscribers,
          totalViews: stats.totalViews,
          videoCount: stats.videoCount,
          videos: stats.videos.slice(0, 50).map(({ title, views, likes, comments, privacy, publishedAt }) => ({ title, views, likes, comments, privacy, publishedAt })),
          revenueEstimateUsd: { low: Number(est.low.toFixed(2)), high: Number(est.high.toFixed(2)), rpmLow: est.rpmLow, rpmHigh: est.rpmHigh, channelMonetized: est.monetizable },
          commercialContentCreatorTeam: 'no statistics yet',
          noWebsiteFinderTeam: 'no information yet',
        }
      : { youtube: 'not connected – ask the user to connect YouTube at the top right' };
    const convo = history
      .slice(-8)
      .map((h) => `${h.role === 'user' ? 'User' : 'Jarvis'}: ${String(h.text || '').slice(0, 600)}`)
      .join('\n');
    const reply = await askClaude({
      system:
        'You are Jarvis, a warm, upbeat AI assistant inside the AI-World app, talking out loud with the owner of a kids YouTube channel. ' +
        'Answer in English, briefly (max 60 words), in plain spoken sentences suitable for text-to-speech: no lists, no emojis, no markdown. ' +
        'Base answers about the channel only on the data provided; if something is not in the data, say you cannot see it yet. ' +
        'Revenue figures are your own estimates – say so. You cannot upload, delete or change anything; you can only read statistics and give advice. ' +
        'End with a short question only when it is natural to continue the conversation.',
      prompt: `Channel data (JSON): ${JSON.stringify(data)}\n\n${convo ? `Conversation so far:\n${convo}\n\n` : ''}User: ${q}`,
      maxTokens: 600,
    });
    text = reply.trim();
    if (!/[.!?]["')]?$/.test(text)) {
      const last = Math.max(text.lastIndexOf('. '), text.lastIndexOf('! '), text.lastIndexOf('? '));
      text = last > 0 ? text.slice(0, last + 1) : `${text}.`;
    }
  }
  return { text, audio: await speak(text), end: false };
}

// ---------- Tal till text (ElevenLabs Scribe) ----------
export async function transcribe(buffer, type = 'audio/webm') {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) throw new Error('ElevenLabs is not set up on the server (ELEVENLABS_API_KEY).');
  const ext = type.includes('mp4') ? 'mp4' : type.includes('ogg') ? 'ogg' : type.includes('wav') ? 'wav' : 'webm';
  const form = new FormData();
  form.append('model_id', process.env.ELEVENLABS_STT_MODEL || 'scribe_v2');
  form.append('language_code', 'en');
  form.append('tag_audio_events', 'false');
  form.append('file', new Blob([buffer], { type }), `speech.${ext}`);
  const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: form });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = JSON.stringify(data.detail || data).slice(0, 200);
    if (res.status === 401 || res.status === 403)
      throw new Error(`ElevenLabs speech-to-text isn't allowed for this API key – turn on "Speech to Text" in the key's permissions. (${msg})`);
    throw new Error(`ElevenLabs speech-to-text ${res.status}: ${msg}`);
  }
  return String(data.text || '').trim();
}

/** Ljud in → text → svar. Returnerar även vad som uppfattades. */
export async function voice(buffer, type, history = []) {
  const question = await transcribe(buffer, type);
  if (!question || question.replace(/[^a-z0-9]/gi, '').length < 2) return { question: '', text: '', audio: null, end: false };
  return { question, ...(await ask(question, history)) };
}
