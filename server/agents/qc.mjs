import { askClaudeJson } from '../claude.mjs';
import { config } from '../config.mjs';
import { FORMATS, normalizeFormat, sleep, wordCount } from './shared.mjs';

const KIDS_BLOCKLIST = ['döda', 'blod', 'vapen', 'skräck', 'läskig', 'köp nu', 'länk i bio', 'kill', 'blood', 'gun'];
const IP_WORDS = ['disney', 'marvel', 'pokemon', 'pokémon', 'mario', 'elsa', 'spider-man', 'pixar', 'nintendo', 'logo'];

// Matchar bara hela ord (så att t.ex. "gun" inte hittas i "gunga" och "mario" inte i "Marion")
const hasWord = (text, word) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text);

function localChecks(job) {
  const issues = [];
  const v = job.video;
  const s = job.script;
  const text = s.scenes.map((x) => `${x.narration} ${x.visual}`).join(' ').toLowerCase();

  // Ljud: talat tempo och längd
  const audio = { ok: true, note: `${v.durationSec} s berättarröst, röst: ${v.voice}` };
  const fmt = FORMATS[normalizeFormat(job.format)];
  if (v.durationSec > fmt.maxSec) {
    audio.ok = false;
    issues.push(`Videon är ${v.durationSec} s – max ${fmt.maxSec} s för ${fmt.label}. Korta manuset.`);
  }
  // Minsta längd kontrolleras bara med riktiga manus (mock-mallarna är alltid korta)
  if (config.useClaude && v.durationSec < fmt.minSec) {
    audio.ok = false;
    issues.push(`Videon är bara ${v.durationSec} s – minst ${fmt.minSec} s för ${fmt.label}. Skriv fler eller längre scener.`);
  }
  const long = s.scenes.filter((x) => wordCount(x.narration) > (job.audience === 'barn' ? 22 : 35));
  if (long.length) {
    audio.ok = false;
    issues.push(`${long.length} scen(er) har för långa repliker för målgruppen.`);
  }

  // Bild: alla scener har bild och licens
  const visual = { ok: true, note: `${v.scenes.length} scener, ${v.aspect}, ${v.subtitleCount} undertextrader` };
  if (v.scenes.some((x) => !x.visual || !x.asset?.license)) {
    visual.ok = false;
    issues.push('Någon scen saknar bildbeskrivning eller licens.');
  }

  // Upphovsrätt
  const ipHits = IP_WORDS.filter((w) => hasWord(text, w));
  const copyright = { ok: ipHits.length === 0, note: ipHits.length ? `Skyddade namn: ${ipHits.join(', ')}` : 'Bara egna illustrationer och licensfri stock' };
  if (ipHits.length) issues.push(`Upphovsrättsrisk: ${ipHits.join(', ')} förekommer i manuset.`);

  // Barnsäkerhet
  if (job.audience === 'barn') {
    const hits = KIDS_BLOCKLIST.filter((w) => hasWord(text, w));
    if (hits.length) issues.push(`Olämpligt för barn: ${hits.join(', ')}.`);
  }
  return { audio, visual, copyright, issues };
}

export async function run(job, ctx) {
  ctx.say('Kontrollerar ljud, bild och upphovsrätt…');
  const local = localChecks(job);
  let facts;
  const issues = [...local.issues]; // allvarliga problem
  const suggestions = []; // förbättringsförslag – visas för CEO, stoppar inget

  if (config.useClaude) {
    ctx.say('Faktagranskar manuset mot researchen…');
    const review = await askClaudeJson({
      maxTokens: 6000,
      system:
        'Du är Quality Control Agent i en YouTube-studio. Var noggrann och ärlig. Svara med de fält som efterfrågas.',
      prompt: [
        `Målgrupp: ${job.audience}. Serie: ${job.series}.`,
        'Research (verifierade fakta):',
        ...job.research.facts.map((f) => `- ${f.claim} [${f.source}]`),
        '',
        'Manus:',
        JSON.stringify(job.script),
        '',
        'Granska: 1) påståenden i manuset som inte stöds av researchen eller är fel,',
        '2) olämpligt innehåll för målgruppen, 3) upphovsrätts- eller varumärkesrisker i bildbeskrivningar,',
        '4) YouTube-policyrisker.',
        'Fält i svaret: {"factsOk": boolean, "factsNote": string, "serious": string[], "suggestions": string[]}',
        'serious = bara ALLVARLIGA problem: tydligt felaktiga fakta, innehåll som är olämpligt eller skrämmande för målgruppen,',
        'upphovsrätts-/varumärkesrisk, eller brott mot YouTubes regler. Tom lista om inget allvarligt finns.',
        'suggestions = mindre förbättringar: överdrifter, ordval, förenklingar, pedagogiska nyanser. Max 5, korta.',
      ].join('\n'),
    });
    facts = { ok: review.factsOk !== false, note: review.factsNote || '' };
    issues.push(...(review.serious || review.issues || []));
    suggestions.push(...(review.suggestions || []).slice(0, 5));
  } else {
    await sleep(1800);
    facts = { ok: true, note: 'Mock-läge: fakta inte verifierade mot riktiga källor' };
    if (Math.random() < 0.5) suggestions.push('Hooken kan göras mer exakt (mock-förslag).');
  }

  const checks = { fakta: facts, ljud: local.audio, bild: local.visual, upphovsratt: local.copyright };
  const okCount = Object.values(checks).filter((c) => c.ok).length;
  const passed = issues.length === 0;
  if (issues.length) ctx.say(`⚠ ${issues.length} allvarligt: ${issues[0]}${issues.length > 1 ? ' (+ fler i CEO-vyn)' : ''}`);
  if (suggestions.length) ctx.say(`${suggestions.length} förslag till CEO, t.ex.: ${suggestions[0]}`);
  if (!issues.length && !suggestions.length) ctx.say('Allt ser bra ut! ✔');
  return { passed, score: Math.round((okCount / 4) * 100), checks, issues, suggestions };
}
