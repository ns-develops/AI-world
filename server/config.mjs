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
  // Riktig röst med ElevenLabs (kräver nyckel och MOCK_MODE=false)
  useVoice: Boolean(process.env.ELEVENLABS_API_KEY) && process.env.MOCK_MODE !== 'true',
  // Runway AI-klipp för avsnitt där man valt "Runway AI-klipp" (kräver nyckel och MOCK_MODE=false)
  useRunway: Boolean(process.env.RUNWAY_API_KEY) && process.env.MOCK_MODE !== 'true',
  // Var avsnitten sparas. På Railway: koppla en Volume och sätt DATA_DIR till dess sökväg (t.ex. /data).
  outputDir: process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'output'),
  distDir: path.join(ROOT, 'dist'),
};
