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

export function styleGuide(audience) {
  return audience === 'barn'
    ? 'Mjuk, färgglad 3D-tecknad stil, pastellfärger, runda former, seriens lilla robot som huvudfigur, vänligt ljus.'
    : 'Filmisk, stiliserad 3D-animation, dov färgskala, mjukt kontrastrikt ljus, seriens robot som återkommande figur.';
}

export function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}
