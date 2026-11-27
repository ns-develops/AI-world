import { config } from './config.mjs';

const RESULT_TOOL = {
  name: 'submit_result',
  description: 'Lämna ditt slutliga svar som ett strukturerat objekt med fälten som efterfrågas.',
  input_schema: { type: 'object', additionalProperties: true },
};

async function callClaude(body) {
  const t0 = Date.now();
  console.log(`[claude] anrop startat (max_tokens ${body.max_tokens})`);
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.anthropicKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model: config.model, ...body }),
    // Ett anrop får ta max 2 minuter; hänger det görs ett nytt försök (se askClaudeJson)
    signal: AbortSignal.timeout(120000),
  }).catch((err) => {
    if (err.name === 'TimeoutError') {
      console.log(`[claude] inget svar efter ${Math.round((Date.now() - t0) / 1000)} s`);
      const e = new Error('Claude svarade inte inom 2 minuter – försök igen');
      e.code = 'timeout';
      throw e;
    }
    throw err;
  });
  if (!res.ok) {
    const text = await res.text();
    console.log(`[claude] fel ${res.status} efter ${Math.round((Date.now() - t0) / 1000)} s`);
    throw new Error(`Claude API ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json();
  console.log(`[claude] klart på ${Math.round((Date.now() - t0) / 1000)} s (${data.usage?.output_tokens ?? '?'} output-tokens, stop: ${data.stop_reason})`);
  return data;
}

const textOf = (data) =>
  data.content
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');

export async function askClaude({ system, prompt, maxTokens = 3000, webSearch = false }) {
  const data = await callClaude({
    max_tokens: maxTokens,
    system,
    messages: [{ role: 'user', content: prompt }],
    ...(webSearch ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }] } : {}),
  });
  return textOf(data);
}

export function parseJson(text) {
  const cleaned = text.replace(/```(?:json)?/g, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('Claude svarade inte med JSON');
  return JSON.parse(cleaned.slice(start, end + 1));
}

/**
 * Ber Claude om strukturerad data. Svaret kommer via ett verktygsanrop (tool use), så Claude
 * behöver aldrig skriva JSON som text – då kan citattecken eller långa texter inte förstöra formatet.
 */
export async function askClaudeJson(opts) {
  try {
    return await askClaudeJsonOnce(opts);
  } catch (err) {
    // Klipptes svaret av? Försök en gång till med dubbelt så mycket utrymme (man betalar bara för det som skrivs)
    if (err.code === 'max_tokens') return askClaudeJsonOnce({ ...opts, maxTokens: Math.min((opts.maxTokens || 3000) * 2, 64000) });
    // Hängde anropet, eller var Claude tillfälligt överbelastad? Ett nytt försök brukar gå snabbt
    if (err.code === 'timeout' || /Claude API (429|500|502|503|529)/.test(err.message)) {
      console.log('[claude] nytt försök');
      return askClaudeJsonOnce(opts);
    }
    throw err;
  }
}

async function askClaudeJsonOnce({ system, prompt, maxTokens = 3000, webSearch = false }) {
  const tools = [RESULT_TOOL, ...(webSearch ? [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }] : [])];
  const data = await callClaude({
    max_tokens: maxTokens,
    system: `${system} Lämna alltid ditt slutliga svar genom att anropa verktyget submit_result exakt en gång, med alla efterfrågade fält. Skriv ingen annan text.`,
    messages: [{ role: 'user', content: prompt }],
    tools,
    // Alla modeller tillåter inte att verktyget tvingas fram, så Claude väljer själv (instruktionen styr)
    tool_choice: { type: 'auto' },
  });

  if (data.stop_reason === 'max_tokens') {
    const err = new Error('Claudes svar blev för långt och klipptes av – försök igen');
    err.code = 'max_tokens';
    throw err;
  }
  const call = data.content.find((b) => b.type === 'tool_use' && b.name === RESULT_TOOL.name);
  if (call?.input && typeof call.input === 'object') return call.input;

  // Reserv: om Claude ändå svarade med text, försök tolka den – annars be Claude göra om den
  const text = textOf(data);
  try {
    return parseJson(text);
  } catch {
    const fixed = await callClaude({
      max_tokens: maxTokens,
      system: 'Omvandla innehållet till ett strukturerat objekt och lämna det via verktyget submit_result. Ändra inte innehållet.',
      messages: [{ role: 'user', content: text.slice(0, 20000) }],
      tools: [RESULT_TOOL],
      tool_choice: { type: 'auto' },
    });
    const retry = fixed.content.find((b) => b.type === 'tool_use' && b.name === RESULT_TOOL.name);
    if (retry?.input) return retry.input;
    throw new Error('Claude lämnade inget giltigt svar – försök igen');
  }
}
