// Fas 1: förbereder metadata för YouTube. Ingen riktig uppladdning sker.
// Fas 2: YouTube Data API v3 (videos.insert) med OAuth – se README.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sleep } from './shared.mjs';

export async function run(job, ctx) {
  ctx.say('Förbereder titel, beskrivning och taggar…');
  await sleep(1500);
  const metadata = {
    snippet: {
      title: job.script.title.slice(0, 100),
      description: `${job.script.description}\n\n#${job.series.replace(/\s+/g, '')}`,
      tags: job.script.tags.slice(0, 15),
      categoryId: job.audience === 'barn' ? '27' : '28', // 27 = Education, 28 = Science & Technology
      defaultLanguage: job.language,
    },
    status: {
      privacyStatus: 'private', // laddas upp privat först – du gör den publik själv
      selfDeclaredMadeForKids: job.audience === 'barn',
      containsSyntheticMedia: true, // AI-genererat innehåll ska märkas
    },
    files: { subtitles: 'subtitles.srt', video: 'video.mp4 (skapas i fas 2)' },
  };
  await writeFile(path.join(ctx.jobDir, 'youtube-metadata.json'), JSON.stringify(metadata, null, 2));
  ctx.say(job.audience === 'barn' ? 'Markerad som "Made for Kids".' : 'Metadata klar.');
  await sleep(1000);
  ctx.say('Redo för uppladdning (mock – inget laddades upp).');
  return { uploaded: false, mode: 'mock', metadataFile: 'youtube-metadata.json', privacyStatus: 'private' };
}
