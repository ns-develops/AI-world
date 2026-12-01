// New Ideas: några nya förslag per dag på sätt att tjäna pengar (appar, hemsidor, AI-agenter m.m.).
// Skapas första gången du öppnar stenen varje dag och sparas, så samma dag kostar bara ett Claude-anrop.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.mjs';
import { askClaudeJson } from './claude.mjs';

const PER_DAY = () => Math.min(8, Math.max(1, Number(process.env.IDEAS_PER_DAY || 4)));
const file = () => path.join(config.outputDir, 'ideas.json');
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' }); // ÅÅÅÅ-MM-DD

async function load() {
  try {
    return JSON.parse(await readFile(file(), 'utf8'));
  } catch {
    return { days: {} };
  }
}
async function save(data) {
  await mkdir(config.outputDir, { recursive: true });
  await writeFile(file(), JSON.stringify(data, null, 2));
}

const CATEGORIES = ['app', 'hemsida', 'ai-agent', 'annat'];

const MOCK = [
  { category: 'app', title: 'Lokal loppis-app', pitch: 'En app där grannar säljer saker till varandra inom gångavstånd.', money: 'Gratis att lägga upp, liten avgift för att lyfta annonser.', firstSteps: ['Gör en enkel prototyp i SwiftUI', 'Testa i ett bostadsområde'], effort: 'medel' },
  { category: 'hemsida', title: 'Färdiga sajter för frisörer', pitch: 'Mallar med bokning som frisörer kan starta på en dag.', money: 'Månadsavgift per salong.', firstSteps: ['Bygg en mall', 'Visa för tre salonger'], effort: 'låg' },
  { category: 'ai-agent', title: 'Offert-agent för hantverkare', pitch: 'En AI som skriver offerter utifrån bilder och korta anteckningar.', money: 'Abonnemang per företag.', firstSteps: ['Intervjua två hantverkare', 'Bygg en enkel demo'], effort: 'medel' },
  { category: 'annat', title: 'Kurs i AI för småföretag', pitch: 'En kort onlinekurs om att använda AI i vardagen på jobbet.', money: 'Engångspris per deltagare.', firstSteps: ['Skriv en kursplan', 'Spela in första lektionen'], effort: 'låg' },
];

let generating = null;

async function generate(previousTitles) {
  if (!config.useClaude) return MOCK.slice(0, PER_DAY());
  const out = await askClaudeJson({
    system:
      'Du är en kreativ och skarp affärsrådgivare. Du ger en soloutvecklare i Sverige idéer med hög inkomstpotential – inte bara lite extrapengar. ' +
      'Använd aldrig orden "rik", "rikedom" eller "bli rik" i texterna – skriv "hög inkomst" eller "hög potential" i stället. ' +
      'Prioritera idéer som kan växa stort: skalbara produkter, återkommande intäkter (abonnemang), plattformar, nätverkseffekter, automatisering med AI-agenter och tillgångar som ökar i värde eller kan säljas. ' +
      'Personen bygger mobilappar (iOS/SwiftUI, React Native), webbappar (React, Node.js) och AI-agenter, och har ett projekt där AI-agenter gör YouTube-videor, reklamfilmer och hemsidor. ' +
      'Idéerna ska gå att börja med på egen hand och i liten skala, men ha en tydlig väg till något stort. Variera mellan kategorierna app, hemsida, ai-agent och annat, och ge nya idéer jämfört med tidigare. ' +
      'Var ärlig: stora möjligheter har risker, säg kort vilken den största är. Skriv på svenska. Hitta inte på siffror om marknader eller intäkter – beskriv hur pengarna tjänas och varför det kan växa, inte exakta belopp.',
    prompt:
      `Ge ${PER_DAY()} nya idéer för idag.\n` +
      (previousTitles.length ? `Upprepa inte dessa tidigare idéer:\n${previousTitles.map((t) => `- ${t}`).join('\n')}\n` : '') +
      'Fält per idé: category (app|hemsida|ai-agent|annat), title (kort), pitch (1–2 meningar), money (hur den tjänar pengar), scale (varför den kan bli riktigt stor, 1 mening), risk (största risken, 1 kort mening), firstSteps (2–3 korta steg), effort (låg|medel|hög). ' +
      'Returnera { "ideas": [...] }.',
    maxTokens: 4000,
  });
  const list = Array.isArray(out.ideas) ? out.ideas : [];
  return list
    .map((i) => ({
      category: CATEGORIES.includes(String(i.category).toLowerCase()) ? String(i.category).toLowerCase() : 'annat',
      title: String(i.title || '').slice(0, 120),
      pitch: String(i.pitch || '').slice(0, 600),
      money: String(i.money || '').slice(0, 400),
      scale: String(i.scale || '').slice(0, 400),
      risk: String(i.risk || '').slice(0, 300),
      firstSteps: (Array.isArray(i.firstSteps) ? i.firstSteps : []).map((x) => String(x).slice(0, 200)).slice(0, 4),
      effort: ['låg', 'medel', 'hög'].includes(i.effort) ? i.effort : 'medel',
    }))
    .filter((i) => i.title)
    .slice(0, PER_DAY());
}

/** Dagens idéer (skapas vid behov) plus de senaste dagarnas. */
export async function getIdeas() {
  const data = await load();
  // Utan Claude: visa exempelidéer, men spara dem inte (då skulle de ligga kvar hela dagen)
  if (!config.useClaude && !data.days[today()]?.length) return { ...format(data, today()), ideas: MOCK.slice(0, PER_DAY()), example: true };
  const day = today();
  if (!data.days[day]?.length) {
    generating ??= (async () => {
      try {
        const previous = Object.values(data.days).flat().map((i) => i.title).slice(-80);
        const ideas = await generate(previous);
        if (ideas.length) {
          const fresh = await load();
          fresh.days[day] = ideas;
          // spara bara de senaste 60 dagarna
          const keys = Object.keys(fresh.days).sort().slice(-60);
          fresh.days = Object.fromEntries(keys.map((k) => [k, fresh.days[k]]));
          await save(fresh);
          return fresh;
        }
        return data;
      } finally {
        generating = null;
      }
    })();
    const updated = await generating;
    return format(updated, day);
  }
  return format(data, day);
}

function format(data, day) {
  const history = Object.keys(data.days)
    .filter((d) => d !== day)
    .sort()
    .reverse()
    .slice(0, 14)
    .map((d) => ({ date: d, ideas: data.days[d] }));
  return { date: day, ideas: data.days[day] || [], history };
}
