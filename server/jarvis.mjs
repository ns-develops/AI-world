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
const withCcc = (text) => (/Commercial Content Creator/i.test(text) ? text : `${text} ${CCC_LINE}`);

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
  parts.push('Have a wonderful day!');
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
        `Before saying goodbye, say exactly: "${CCC_LINE}" Use only the numbers given. Max 120 words.`,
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
    return withCcc(clean);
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
    const text = `Good Morning Sunshine! Connect your YouTube channel at the top right, and I will read your latest view statistics for you. ${CCC_LINE}`;
    return { text, audio: await speak(text), stats: null, estimate: null };
  }
  const stats = await youtube.channelStats();
  const est = estimate(stats);
  const text = await briefingText(stats, est);
  return { text, audio: await speak(text), stats, estimate: est };
}
