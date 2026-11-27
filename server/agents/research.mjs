import { askClaudeJson } from '../claude.mjs';
import { config } from '../config.mjs';
import { audienceGuide, formatGuide, LANG, sleep } from './shared.mjs';

const MOCK_TOPICS = {
  barn: [
    { topic: 'Varför är himlen blå?', angle: 'Solljuset som studsar runt i luften', keywords: ['himmel', 'ljus', 'färger'] },
    { topic: 'Hur sover djuren?', angle: 'Delfiner som sover med halva hjärnan', keywords: ['djur', 'sömn', 'natur'] },
    { topic: 'Vart tar regnet vägen?', angle: 'Vattnets resa runt jorden', keywords: ['vatten', 'moln', 'regn'] },
  ],
  vuxna: [
    { topic: 'Varför glömmer vi drömmar?', angle: 'Hjärnans städpatrull under sömnen', keywords: ['hjärnan', 'sömn', 'minne'] },
    { topic: 'Hur fungerar en svart hål?', angle: 'Platsen där tiden saktar ner', keywords: ['rymden', 'fysik', 'tid'] },
    { topic: 'Varför känns tiden snabbare när vi blir äldre?', angle: 'Nya minnen som saktar ner tiden', keywords: ['psykologi', 'tid', 'minne'] },
  ],
};

export async function run(job, ctx) {
  if (config.useClaude) {
    ctx.say(job.topic ? `Gräver i "${job.topic}"…` : 'Letar efter ett ämne som passar serien…');
    const result = await askClaudeJson({
      webSearch: config.webSearch,
      maxTokens: 3000,
      system:
        'Du är Research Agent i en faceless YouTube-studio. Du hittar ämnen och samlar verifierbara fakta med källor. ' +
        'Svara med de fält som efterfrågas.',
      prompt: [
        `Serie: "${job.series}".`,
        audienceGuide(job.audience),
        formatGuide(job.format),
        `Språk för videon: ${LANG[job.language]}.`,
        job.topic ? `Ämne från CEO: ${job.topic}` : 'Föreslå själv ett ämne som passar serien.',
        job.previousTitles.length ? `Undvik ämnen som redan gjorts: ${job.previousTitles.join('; ')}` : '',
        '',
        'Fält i svaret:',
        '{"topic": string, "angle": string, "whyItWorks": string,',
        ' "facts": [{"claim": string, "source": string}],  // 4–8 fakta, källa = namn + URL om du har',
        ' "keywords": string[], "risks": string[]}  // risker: osäkra fakta, känsliga områden',
      ].join('\n'),
    });
    ctx.say(`Hittade ${result.facts?.length ?? 0} fakta om "${result.topic}".`);
    return result;
  }

  ctx.say(job.topic ? `Gräver i "${job.topic}"…` : 'Bläddrar bland trender och idéer…');
  await sleep(1800);
  const pool = MOCK_TOPICS[job.audience] ?? MOCK_TOPICS.vuxna;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  const topic = job.topic || pick.topic;
  ctx.say('Samlar fakta och källor…');
  await sleep(1600);
  return {
    topic,
    angle: job.topic ? `En överraskande vinkel på ${job.topic.toLowerCase()}` : pick.angle,
    whyItWorks: 'Nyfikenhetsfråga med ett tydligt "aha!" i slutet – passar serieformatet.',
    facts: [
      { claim: `Grundfakta om ${topic.toLowerCase()} (mock)`, source: 'Mock-källa – byt mot riktig research' },
      { claim: 'Ett överraskande exempel som publiken kan relatera till (mock)', source: 'Mock-källa' },
      { claim: 'En siffra eller jämförelse som gör det konkret (mock)', source: 'Mock-källa' },
      { claim: 'Ett avslutande "visste du att…" (mock)', source: 'Mock-källa' },
    ],
    keywords: pick.keywords,
    risks: ['Mock-läge: fakta är inte verifierade'],
  };
}
