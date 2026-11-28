export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const LANG = { sv: 'svenska', en: 'engelska' };

export function audienceGuide(audience) {
  if (audience === 'barn') {
    return [
      'Målgrupp: barn 4–10 år.',
      'Korta meningar, enkla ord, varm och lekfull ton, inga skrämmande inslag.',
      'Inga uppmaningar att köpa något, inga länkar, inga insamlingar av personuppgifter.',
      'Videon ska markeras som "Made for Kids" på YouTube.',
    ].join(' ');
  }
  return [
    'Målgrupp: vuxna.',
    'Nyfiken, tydlig och engagerande ton. Får vara djupare och mer nyanserad.',
    'Stark hook de första 3 sekunderna.',
  ].join(' ');
}

// Videoformat: Shorts, 5 min eller 10 min. Varje format har längdgränser som QC kontrollerar.
export const FORMATS = {
  short: { label: 'Shorts', aspect: '9:16', minSec: 20, maxSec: 60, scenes: '5–8', guide: 'YouTube Shorts, stående 9:16, 35–60 sekunder' },
  '5min': { label: '5 min', aspect: '16:9', minSec: 180, maxSec: 330, scenes: '20–30', guide: 'liggande video 16:9, 4–5 minuter' },
  '10min': { label: '10 min', aspect: '16:9', minSec: 420, maxSec: 630, scenes: '40–60', guide: 'liggande video 16:9, 8–10 minuter' },
};

export function normalizeFormat(format) {
  if (format === 'long') return '5min'; // äldre värde
  return FORMATS[format] ? format : 'short';
}

export function formatGuide(format) {
  const f = FORMATS[normalizeFormat(format)];
  return `Format: ${f.guide}, ${f.scenes} scener. Varje scen ska gå att visa som ett animerat klipp på 4–10 sekunder.`;
}

// Hur bilderna skapas väljs per avsnitt: 'animation' = egna animationer i kod (gratis), 'runway' = Runway AI-klipp (kostar)
export const normalizeClipSource = (v) => (v === 'runway' ? 'runway' : 'animation');

export function styleGuide(audience, cast = []) {
  const who = cast.length ? 'seriens figurer från rollistan' : audience === 'barn' ? 'seriens lilla robot som huvudfigur' : 'seriens robot som återkommande figur';
  return audience === 'barn'
    ? `Mjuk, färgglad 3D-tecknad stil, pastellfärger, runda former, ${who}, vänligt ljus.`
    : `Filmisk, stiliserad 3D-animation, dov färgskala, mjukt kontrastrikt ljus, ${who}.`;
}

// ---------- Rollista: 1–3 figurer per serie ----------
export function normalizeCast(cast) {
  return (Array.isArray(cast) ? cast : [])
    .map((c) => ({
      name: String(c?.name || '').trim().slice(0, 30),
      description: String(c?.description || '').trim().slice(0, 200),
      voiceId: String(c?.voiceId || '').trim().replace(/[^\w-]/g, '').slice(0, 40),
    }))
    .filter((c) => c.name)
    .slice(0, 3);
}

/** Runway-taggar: 3–16 tecken, små bokstäver/siffror/_ och börjar med bokstav. */
export function castTag(name) {
  let t = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9_]/g, '');
  if (!/^[a-z]/.test(t)) t = `c${t}`;
  if (t.length < 3) t = `${t}_ch`;
  return t.slice(0, 16);
}

export const NARRATOR = 'Berättare';

export function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}
