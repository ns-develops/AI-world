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

export function formatGuide(format) {
  return format === 'long'
    ? 'Format: liggande video 16:9, 3–5 minuter, 10–16 scener.'
    : 'Format: YouTube Shorts, stående 9:16, 35–60 sekunder, 5–8 scener.';
}

export function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}
