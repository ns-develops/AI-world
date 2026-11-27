// Fas 1: bygger storyboard, timing, undertexter (SRT), voiceover-manus och en klipplista.
// Klipplistan delar varje scen i klipp på max 10 s – redo för egna animationer i kod
// eller för AI-videoklipp (t.ex. Runway) i fas 2. Fas 2: ElevenLabs-röst + FFmpeg-rendering.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FORMATS, normalizeFormat, sleep, styleGuide, VIDEO_PROVIDER, wordCount } from './shared.mjs';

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

export async function run(job, ctx) {
  const wordsPerSec = job.audience === 'barn' ? 2.1 : 2.6;
  const aspect = FORMATS[normalizeFormat(job.format)].aspect;
  const style = styleGuide(job.audience);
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
      asset: {
        type: VIDEO_PROVIDER === 'ai' ? 'ai-video' : 'code-animation',
        source: VIDEO_PROVIDER === 'ai' ? 'AI-genererat klipp (fas 2)' : 'Egen animation i kod',
        license: 'egen',
      },
    };
    t += duration;
    return s;
  });

  await sleep(1200);
  ctx.say(job.audience === 'barn' ? 'Väljer en varm, lugn berättarröst…' : 'Väljer en tydlig berättarröst…');
  await sleep(1200);

  let n = 0;
  const srt = scenes
    .flatMap((s) => {
      const lines = chunk(s.narration);
      const per = s.duration / lines.length;
      return lines.map((line, k) => {
        n += 1;
        return `${n}\n${srtTime(s.start + k * per)} --> ${srtTime(s.start + (k + 1) * per)}\n${line}\n`;
      });
    })
    .join('\n');

  // Klipplista: varje scen delas i klipp på max 10 s med en färdig bildprompt
  const clips = scenes.flatMap((s) => {
    const parts = Math.max(1, Math.ceil(s.duration / MAX_CLIP_SEC));
    return Array.from({ length: parts }, (_, k) => ({
      id: `s${s.index}-c${k + 1}`,
      scene: s.index,
      start: Number((s.start + (k * s.duration) / parts).toFixed(2)),
      duration: Number((s.duration / parts).toFixed(2)),
      aspect,
      provider: VIDEO_PROVIDER,
      prompt: `${s.visual}. ${style}${parts > 1 ? ` Del ${k + 1} av ${parts}, fortsätt rörelsen från förra klippet.` : ''}`,
    }));
  });
  await writeFile(path.join(ctx.jobDir, 'clips.json'), JSON.stringify({ provider: VIDEO_PROVIDER, aspect, style, clips }, null, 2));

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
    provider: VIDEO_PROVIDER,
    files: ['storyboard.json', 'clips.json', 'subtitles.srt', 'voiceover.txt'],
  };
}
