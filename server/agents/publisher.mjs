// YouTube Publisher: körs först när du har godkänt avsnittet som CEO.
// Laddar upp videofilen som PRIVAT video till din kanal – du gör den publik själv i YouTube Studio.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sleep } from './shared.mjs';
import * as youtube from '../youtube.mjs';

export async function run(job, ctx) {
  ctx.say('Förbereder titel, beskrivning och taggar…');
  const metadata = {
    snippet: {
      title: job.script.title.slice(0, 100),
      description: `${job.script.description}\n\n#${job.series.replace(/\s+/g, '')}`.slice(0, 5000),
      tags: job.script.tags.slice(0, 15),
      categoryId: job.audience === 'barn' ? '27' : '28', // 27 = Education, 28 = Science & Technology
      defaultLanguage: job.language,
      defaultAudioLanguage: job.language,
    },
    status: {
      privacyStatus: job.privacy === 'public' ? 'public' : 'private', // väljs av CEO när avsnittet godkänns (standard: privat)
      selfDeclaredMadeForKids: job.audience === 'barn',
      containsSyntheticMedia: true, // AI-genererat innehåll ska märkas
    },
  };
  await writeFile(path.join(ctx.jobDir, 'youtube-metadata.json'), JSON.stringify(metadata, null, 2));
  ctx.say(job.audience === 'barn' ? 'Markerad som "Made for Kids".' : 'Metadata klar.');

  const yt = await youtube.status();
  const file = youtube.videoFileFor(job);
  if (!yt.connected || !file) {
    await sleep(800);
    const why = !yt.connected ? 'YouTube är inte anslutet' : 'ingen videofil är inspelad';
    ctx.say(`Laddar inte upp: ${why}. Metadatan är sparad.`);
    return { uploaded: false, mode: 'metadata', reason: why, metadataFile: 'youtube-metadata.json', privacyStatus: 'private' };
  }

  const privacy = metadata.status.privacyStatus;
  const label = privacy === 'public' ? 'offentlig' : 'privat';
  ctx.say(`Laddar upp till YouTube${yt.channelTitle ? ` (${yt.channelTitle})` : ''} som ${label} video…`);
  const videoId = await youtube.uploadVideo(file, metadata);
  const url = `https://youtu.be/${videoId}`;
  ctx.say(`Uppladdad som ${label} video! ${url}`);
  return { uploaded: true, mode: 'youtube', videoId, url, privacyStatus: privacy, channelTitle: yt.channelTitle };
}
