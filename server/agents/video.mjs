// Fas 1: bygger storyboard, timing, undertexter (SRT), voiceover-manus och en klipplista.
// Klipplistan delar varje scen i klipp på max 10 s – redo för egna animationer i kod
// eller för AI-videoklipp (t.ex. Runway) i fas 2. Fas 2: ElevenLabs-röst + FFmpeg-rendering.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cleanMp3 } from '../mp3.mjs';
import { FORMATS, NARRATOR, normalizeClipSource, normalizeFormat, sleep, styleGuide, wordCount } from './shared.mjs';

const MAX_CLIP_SEC = 10; // AI-videotjänster gör oftast klipp på 5–10 sekunder

function srtTime(sec) {
  const ms = Math.round(sec * 1000);
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${s},${String(ms % 1000).padStart(3, '0')}`;
}

// Dela upp en lång replik i undertextrader på max ~8 ord.
function chunk(text, size = 8) {
  const words = text.split(/\s+/).filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i += size) out.push(words.slice(i, i + size).join(' '));
  return out;
}

function buildSrt(scenes) {
  let n = 0;
  const srt = scenes
    .flatMap((s) => {
      if (s.lineTimings?.length) {
        // Dialog: en undertext per replik, med namnet på den som pratar
        return s.lineTimings.flatMap((l) => {
          const text = l.speaker && l.speaker !== NARRATOR ? `${l.speaker}: ${l.text}` : l.text;
          const parts = chunk(text, 9);
          const per = (l.end - l.start) / parts.length;
          return parts.map((line, k) => {
            n += 1;
            return `${n}\n${srtTime(s.start + l.start + k * per)} --> ${srtTime(s.start + l.start + (k + 1) * per)}\n${line}\n`;
          });
        });
      }
      const lines = chunk(s.narration);
      const per = s.duration / lines.length;
      return lines.map((line, k) => {
        n += 1;
        return `${n}\n${srtTime(s.start + k * per)} --> ${srtTime(s.start + (k + 1) * per)}\n${line}\n`;
      });
    })
    .join('\n');
  return { srt, count: n };
}

export async function run(job, ctx) {
  const wordsPerSec = job.audience === 'barn' ? 2.1 : 2.6;
  const aspect = FORMATS[normalizeFormat(job.format)].aspect;
  const style = styleGuide(job.audience, job.cast || []);
  const provider = normalizeClipSource(job.clipSource);
  let t = 0;

  ctx.say('Räknar ut timing för varje scen…');
  const scenes = job.script.scenes.map((scene, i) => {
    const duration = Math.max(2.5, wordCount(scene.narration) / wordsPerSec + 0.6);
    const s = {
      index: i + 1,
      start: t,
      end: t + duration,
      duration,
      narration: scene.narration,
      visual: scene.visual,
      onScreenText: scene.onScreenText || '',
      characters: scene.characters || [],
      ...(scene.lines ? { lines: scene.lines } : {}),
      asset: {
        type: provider === 'runway' ? 'runway-ai-video' : 'code-animation',
        source: provider === 'runway' ? 'Runway AI-klipp' : 'Egen animation i kod',
        license: 'egen',
      },
    };
    t += duration;
    return s;
  });

  await sleep(1200);
  ctx.say(job.audience === 'barn' ? 'Väljer en varm, lugn berättarröst…' : 'Väljer en tydlig berättarröst…');
  await sleep(1200);

  const { srt, count: n } = buildSrt(scenes);

  // Klipplista: varje scen delas i klipp på max 10 s med en färdig bildprompt
  const clips = scenes.flatMap((s) => {
    const parts = Math.max(1, Math.ceil(s.duration / MAX_CLIP_SEC));
    return Array.from({ length: parts }, (_, k) => ({
      id: `s${s.index}-c${k + 1}`,
      scene: s.index,
      characters: s.characters || [],
      start: Number((s.start + (k * s.duration) / parts).toFixed(2)),
      duration: Number((s.duration / parts).toFixed(2)),
      aspect,
      provider,
      prompt: `${s.visual}. ${style}${parts > 1 ? ` Del ${k + 1} av ${parts}, fortsätt rörelsen från förra klippet.` : ''}`,
    }));
  });
  await writeFile(path.join(ctx.jobDir, 'clips.json'), JSON.stringify({ provider, aspect, style, clips }, null, 2));

  const voiceover = scenes.map((s) => `[Scen ${s.index}] ${s.narration}`).join('\n\n');
  const storyboard = { title: job.script.title, aspect, durationSec: t, scenes };

  await writeFile(path.join(ctx.jobDir, 'subtitles.srt'), srt);
  await writeFile(path.join(ctx.jobDir, 'voiceover.txt'), voiceover);
  await writeFile(path.join(ctx.jobDir, 'storyboard.json'), JSON.stringify(storyboard, null, 2));

  ctx.say(`Storyboard klar: ${scenes.length} scener, ${t.toFixed(0)} s, ${aspect}.`);
  return {
    mode: 'storyboard (fas 1)',
    aspect,
    durationSec: Math.round(t),
    voice: job.audience === 'barn' ? 'varm och lugn' : 'tydlig och engagerande',
    scenes,
    subtitleCount: n,
    clipCount: clips.length,
    provider,
    files: ['storyboard.json', 'clips.json', 'subtitles.srt', 'voiceover.txt'],
  };
}

// ---------- Steg 1 i riktigt läge: röst med ElevenLabs ----------
// Körs efter att QC har godkänt manuset, så att röst bara spelas in för manus som håller.
const MP3_BITRATE = 128000; // output_format mp3_44100_128 är konstant bitrate → längd = bytes * 8 / bitrate

export async function voice(job, ctx) {
  const key = process.env.ELEVENLABS_API_KEY;
  const kids = job.audience === 'barn';
  // En röst per målgrupp och språk, t.ex. ELEVENLABS_VOICE_ID_KIDS_SV. Faller tillbaka på ELEVENLABS_VOICE_ID_KIDS.
  const base = `ELEVENLABS_VOICE_ID_${kids ? 'KIDS' : 'ADULTS'}`;
  const varName = `${base}_${job.language === 'en' ? 'EN' : 'SV'}`;
  // Flera röster går att ange kommaseparerat. Varje serie får alltid samma röst (vald utifrån serienamnet).
  const voices = (process.env[varName] || process.env[base] || '').split(',').map((v) => v.trim()).filter(Boolean);
  if (!voices.length) throw new Error(`Saknar ${varName} – lägg in ett röst-ID från ElevenLabs`);
  let hash = 0;
  for (const ch of job.series.toLowerCase()) hash = (hash * 31 + ch.codePointAt(0)) >>> 0;
  const voiceId = voices[hash % voices.length];
  // Dialog: varje figur får sitt eget röst-ID från rollistan, annars en annan röst ur listan än berättaren
  // Figurer utan eget röst-ID får i första hand röster som varken berättaren eller andra figurer använder
  const used = new Set([voiceId, ...(job.cast || []).map((c) => c.voiceId).filter(Boolean)]);
  const pool = [...voices.filter((v) => !used.has(v)), ...voices.filter((v) => v !== voiceId)];
  let next = 0;
  const castVoice = new Map((job.cast || []).map((c) => [c.name, c.voiceId || (pool.length ? pool[next++ % pool.length] : voiceId)]));
  const voiceFor = (speaker) => castVoice.get(speaker) || voiceId;
  const model = process.env.ELEVENLABS_MODEL || 'eleven_multilingual_v2';
  const maxChars = Number(process.env.ELEVENLABS_MAX_CHARS || 12000);
  const src = job.video.scenes;
  const chars = src.reduce((sum, s) => sum + s.narration.length, 0);
  if (chars > maxChars) throw new Error(`Manuset har ${chars} tecken – max ${maxChars} per video (ELEVENLABS_MAX_CHARS)`);

  ctx.say(`Spelar in rösten med ElevenLabs (${chars} tecken)…`);
  const buffers = [];
  const scenes = [];
  let t = 0;
  const speak = async (text, voice, prev, next) => {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: model,
        // Grannmeningarna hjälper ElevenLabs att få en jämn ton genom hela videon
        previous_text: prev,
        next_text: next,
      }),
    });
    if (!res.ok) throw new Error(`ElevenLabs ${res.status}: ${(await res.text()).slice(0, 200)}`);
    // Ta bort rubrikerna i varje bit, annars spelar webbläsaren bara första biten
    const raw = Buffer.from(await res.arrayBuffer());
    const cleaned = cleanMp3(raw);
    const buf = cleaned.buffer.length ? cleaned.buffer : raw;
    return { buf, duration: cleaned.seconds || (raw.length * 8) / MP3_BITRATE };
  };

  for (let i = 0; i < src.length; i++) {
    const s = src[i];
    if (s.lines?.length) {
      // Dialog: varje replik spelas in med rätt figurs röst
      const lineTimings = [];
      let lt = 0;
      for (let k = 0; k < s.lines.length; k++) {
        const l = s.lines[k];
        const { buf, duration } = await speak(l.text, voiceFor(l.speaker), s.lines[k - 1]?.text, s.lines[k + 1]?.text);
        buffers.push(buf);
        lineTimings.push({ speaker: l.speaker, text: l.text, start: lt, end: lt + duration });
        lt += duration;
      }
      scenes.push({ ...s, start: t, end: t + lt, duration: lt, lineTimings });
      t += lt;
    } else {
      const { buf, duration } = await speak(s.narration, voiceId, src[i - 1]?.narration, src[i + 1]?.narration);
      buffers.push(buf);
      scenes.push({ ...s, start: t, end: t + duration, duration });
      t += duration;
    }
    if ((i + 1) % 5 === 0 && i + 1 < src.length) ctx.say(`Röst: ${i + 1} av ${src.length} scener klara…`);
  }

  await writeFile(path.join(ctx.jobDir, 'voice.mp3'), Buffer.concat(buffers));
  const { srt, count } = buildSrt(scenes);
  await writeFile(path.join(ctx.jobDir, 'subtitles.srt'), srt);
  await writeFile(path.join(ctx.jobDir, 'storyboard.json'), JSON.stringify({ title: job.script.title, aspect: job.video.aspect, durationSec: t, scenes }, null, 2));

  ctx.say(`Rösten är klar: ${Math.round(t)} s. Undertexterna följer nu den riktiga rösten.`);
  return {
    ...job.video,
    scenes,
    durationSec: Math.round(t),
    subtitleCount: count,
    voice: job.voiceMode === 'dialog'
      ? `ElevenLabs dialog (${castVoice.size} figurer${new Set([voiceId, ...castVoice.values()]).size > 1 ? ', egna röster' : ', samma röst – lägg till röst-ID i rollistan'})`
      : `ElevenLabs (${kids ? 'barnröst' : 'vuxenröst'}${voices.length > 1 ? ` ${voices.indexOf(voiceId) + 1} av ${voices.length}` : ''}, ${job.language === 'en' ? 'engelska' : 'svenska'})`,
    audioFile: 'voice.mp3',
    voiceChars: chars,
    files: [...new Set([...(job.video.files || []), 'voice.mp3'])],
  };
}
