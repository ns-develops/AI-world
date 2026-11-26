// Fas 1: bygger storyboard, timing, undertexter (SRT) och voiceover-manus.
// Fas 2: ElevenLabs-röst + Pexels-klipp + FFmpeg-rendering (se README).
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sleep, wordCount } from './shared.mjs';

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
  const aspect = job.format === 'long' ? '16:9' : '9:16';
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
        type: job.audience === 'barn' ? 'ai-illustration' : 'stock-video',
        source: job.audience === 'barn' ? 'Egen AI-illustration' : 'Pexels (licensfri) – hämtas i fas 2',
        license: job.audience === 'barn' ? 'egen' : 'pexels-license',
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
    files: ['storyboard.json', 'subtitles.srt', 'voiceover.txt'],
  };
}
