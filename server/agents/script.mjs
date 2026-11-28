import { askClaudeJson } from '../claude.mjs';
import { config } from '../config.mjs';
import { audienceGuide, formatGuide, LANG, NARRATOR, normalizeFormat, sleep, styleGuide } from './shared.mjs';

// Ordbudget så att videon håller längden: barn läses i ca 2,1 ord/s, vuxna i ca 2,6 ord/s (samma tempo som Video Agent räknar med)
function wordBudget(job) {
  const kids = job.audience === 'barn';
  const f = normalizeFormat(job.format);
  const maxSec = { short: 52, '5min': 290, '10min': 580 }[f];
  const minSec = { short: 30, '5min': 200, '10min': 450 }[f];
  const wps = kids ? 2.1 : 2.6;
  const perScene = kids ? 18 : 30;
  return `ORDBUDGET (viktigt): all text som läses upp tillsammans ska vara ${Math.round(minSec * wps)}–${Math.round(maxSec * wps)} ord, och varje scen max ${perScene} ord. Räkna orden innan du svarar.`;
}

function castGuide(job) {
  const cast = job.cast || [];
  if (!cast.length) return '';
  const names = cast.map((c) => c.name).join(', ');
  return [
    'ROLLISTA (använd bara dessa figurer, och skriv deras namn i visual när de är med):',
    ...cast.map((c) => `- ${c.name}: ${c.description || 'en vänlig figur'}`),
    `Varje scen har fältet "characters": de figurer som syns i scenen (0–3 av: ${names}). Max 3 per scen.`,
    job.voiceMode === 'dialog'
      ? [
          'BERÄTTARFORM: DIALOG. Figurerna pratar med varandra.',
          `Varje scen har "lines": [{"speaker": en av ${names} eller "${NARRATOR}", "text": string}].`,
          'Korta, levande repliker (1–2 meningar). Berättaren används sparsamt, t.ex. i början och slutet.',
          'Figurerna ska bara säga fakta som stöds av researchen.',
        ].join('\n')
      : 'BERÄTTARFORM: BERÄTTARE. En berättarröst berättar om figurerna i "narration".',
  ].join('\n');
}

/** Gör manuset konsekvent: rätt figurnamn, och i dialog byggs narration av replikerna. */
function normalizeScript(job, result) {
  const cast = job.cast || [];
  const names = new Map(cast.map((c) => [c.name.toLowerCase(), c.name]));
  for (const sc of result.scenes || []) {
    sc.characters = (Array.isArray(sc.characters) ? sc.characters : [])
      .map((n) => names.get(String(n).toLowerCase()))
      .filter(Boolean)
      .slice(0, 3);
    if (job.voiceMode === 'dialog' && Array.isArray(sc.lines) && sc.lines.length) {
      sc.lines = sc.lines
        .map((l) => ({ speaker: names.get(String(l.speaker || '').toLowerCase()) || NARRATOR, text: String(l.text || '').trim() }))
        .filter((l) => l.text);
      sc.narration = sc.lines.map((l) => l.text).join(' ');
    } else {
      delete sc.lines;
    }
  }
  return result;
}

export async function run(job, ctx) {
  const prevQc = job.qc || (job.ceoFeedback ? job.qcForRewrite : null);
  const feedback = [
    ...(prevQc?.issues || []).map((i) => `QC (allvarligt): ${i}`),
    ...(job.ceoFeedback ? (prevQc?.suggestions || []).map((i) => `QC-förslag (följ om CEO ber om det): ${i}`) : []),
    ...(job.ceoFeedback ? [`CEO: ${job.ceoFeedback}`] : []),
  ];

  if (config.useClaude) {
    ctx.say(feedback.length ? `Skriver om manuset (${feedback.length} ändringar)…` : 'Skriver manus…');
    const result = await askClaudeJson({
      maxTokens: { short: 10000, '5min': 24000, '10min': 40000 }[normalizeFormat(job.format)],
      system:
        'Du är Script Agent i en faceless YouTube-studio. Du skriver manus för berättarröst + bildbeskrivningar. ' +
        'Bildbeskrivningar ska gå att skapa med AI-illustration eller licensfri stock-video – aldrig kända figurer, ' +
        'varumärken, logotyper eller upphovsrättsskyddade karaktärer. Svara med de fält som efterfrågas.',
      prompt: [
        `Serie: "${job.series}". Avsnittets ämne: ${job.research.topic}. Vinkel: ${job.research.angle}.`,
        audienceGuide(job.audience),
        formatGuide(job.format),
        wordBudget(job),
        `Bildstil för alla scener: ${styleGuide(job.audience, job.cast || [])}`,
        castGuide(job),
        `Skriv allt på ${LANG[job.language]}.`,
        'Fakta du får använda (hitta inte på nya):',
        ...job.research.facts.map((f) => `- ${f.claim} [${f.source}]`),
        feedback.length ? `\nÄndringar som MÅSTE göras:\n${feedback.map((f) => '- ' + f).join('\n')}` : '',
        job.script ? `\nFörra versionen av manuset:\n${JSON.stringify(job.script)}` : '',
        '',
        'Fält i svaret:',
        '{"title": string, "hook": string,',
        job.voiceMode === 'dialog'
          ? ' "scenes": [{"lines": [{"speaker": string, "text": string}], "characters": string[], "visual": string, "onScreenText": string}],'
          : ` "scenes": [{"narration": string, "visual": string, "onScreenText": string${job.cast?.length ? ', "characters": string[]' : ''}}],`,
        ' "outro": string, "description": string, "tags": string[]}',
      ].join('\n'),
    });
    normalizeScript(job, result);
    ctx.say(`Klart: "${result.title}" – ${result.scenes.length} scener${job.voiceMode === 'dialog' ? ' med dialog' : ''}.`);
    return result;
  }

  ctx.say(feedback.length ? `Skriver om manuset (${feedback.length} ändringar)…` : 'Skriver manus…');
  await sleep(2200);
  const t = job.research.topic;
  const kids = job.audience === 'barn';
  const en = job.language === 'en';
  const scenes = kids
    ? [
        { narration: `Hej kompis! Har du någonsin undrat… ${t.toLowerCase()}`, visual: 'Glad tecknad kompis tittar upp mot en stor ljus himmel', onScreenText: t },
        { narration: 'Det är faktiskt en riktig liten gåta. Ska vi lösa den tillsammans?', visual: 'Kompisen tar fram ett förstoringsglas', onScreenText: 'Gåtan!' },
        { narration: 'Först tittar vi på det allra viktigaste ledtråden.', visual: 'Mjuk animation av första ledtråden, pastellfärger', onScreenText: 'Ledtråd 1' },
        { narration: 'Och sen händer något riktigt häftigt!', visual: 'Färgglada former som snurrar och glittrar', onScreenText: 'Wow!' },
        { narration: 'Så nu vet du hemligheten. Du kan berätta den för någon du tycker om!', visual: 'Kompisen vinkar, stjärnor runt omkring', onScreenText: 'Nu vet du!' },
      ]
    : [
        { narration: `${t} Svaret är konstigare än du tror.`, visual: 'Långsam inzoomning, mörk filmisk bakgrund', onScreenText: t },
        { narration: 'Forskare har länge undrat över just det här.', visual: 'Stock-video: laboratorium, mjukt ljus', onScreenText: '' },
        { narration: 'Det visar sig att förklaringen ligger i något vi gör varje dag.', visual: 'Vardagsscen i slow motion', onScreenText: 'Varje dag' },
        { narration: 'Och när man väl ser det kan man inte sluta se det.', visual: 'Abstrakt animation som byggs upp lager för lager', onScreenText: '' },
        { narration: 'Följ serien för fler frågor du inte visste att du hade.', visual: 'Seriens logga-skylt (egen design), lugn bakgrund', onScreenText: job.series },
      ];
  if (feedback.length) scenes[0].narration = scenes[0].narration.replace('!', '!!');
  // Mock: fördela figurerna och gör en enkel dialog om det är valt
  const cast = job.cast || [];
  scenes.forEach((sc, i) => {
    if (cast.length) sc.characters = cast.slice(0, Math.min(cast.length, 1 + (i % 3))).map((c) => c.name);
    if (job.voiceMode === 'dialog' && cast.length) {
      const a = cast[i % cast.length].name;
      const b = cast[(i + 1) % cast.length].name;
      const parts = sc.narration.split(/(?<=[.!?…])\s+/);
      sc.lines = parts.map((text, k) => ({ speaker: i === 0 && k === 0 ? NARRATOR : k % 2 ? b : a, text }));
    }
  });
  return {
    title: en ? `${t} (episode)` : `${t} | ${job.series}`,
    hook: scenes[0].narration,
    scenes,
    outro: kids ? 'Hej då, vi ses nästa gång!' : 'Vi ses i nästa avsnitt.',
    description: `${t} – ett avsnitt av ${job.series}. (Mock-manus)`,
    tags: [job.series, ...job.research.keywords],
  };
}
