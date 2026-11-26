import path from 'node:path';
import { ROOT } from './loadEnv.mjs';

const key = process.env.ANTHROPIC_API_KEY || '';

export const config = {
  port: Number(process.env.PORT || 8787),
  anthropicKey: key,
  model: process.env.CLAUDE_MODEL || 'claude-sonnet-5-5',
  webSearch: process.env.RESEARCH_WEB_SEARCH === 'true',
  handoffMs: Number(process.env.HANDOFF_MS || 2600),
  useClaude: Boolean(key) && process.env.MOCK_MODE !== 'true',
  outputDir: path.join(ROOT, 'output'),
  distDir: path.join(ROOT, 'dist'),
};
