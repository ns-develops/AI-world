import { config } from './config.mjs';

const RESULT_TOOL = {
  name: 'submit_result',
  description: 'Lämna ditt slutliga svar som ett strukturerat objekt med fälten som efterfrågas.',
  input_schema: { type: 'object', additionalProperties: true },
};

async function callClaude(body) {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.anthropicKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({ model: config.model, ...body }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Claude API ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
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
export async function askClaudeJson({ system, prompt, maxTokens = 3000, webSearch = false }) {
  const tools = [RESULT_TOOL, ...(webSearch ? [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }] : [])];
  const data = await callClaude({
    max_tokens: maxTokens,
    system: `${system} Lämna alltid ditt slutliga svar genom att anropa verktyget submit_result.`,
    messages: [{ role: 'user', content: prompt }],
    tools,
    // Utan webbsökning tvingas svaret direkt till verktyget; med webbsökning får Claude söka först
    tool_choice: webSearch ? { type: 'auto' } : { type: 'tool', name: RESULT_TOOL.name },
  });

  if (data.stop_reason === 'max_tokens') {
    throw new Error('Claudes svar blev för långt och klipptes av – försök igen');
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
      tool_choice: { type: 'tool', name: RESULT_TOOL.name },
    });
    const retry = fixed.content.find((b) => b.type === 'tool_use' && b.name === RESULT_TOOL.name);
    if (retry?.input) return retry.input;
    throw new Error('Claude lämnade inget giltigt svar – försök igen');
  }
}
