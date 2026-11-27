import type { AgentId } from './types';

export const ORDER: AgentId[] = ['research', 'script', 'video', 'qc', 'ceo', 'publisher'];

export const AGENTS: Record<AgentId, { name: string; role: string; icon: string; color: number; css: string }> = {
  research: { name: 'Research Agent', role: 'Hittar ämne & fakta', icon: '🔎', color: 0x4f8cff, css: '#4f8cff' },
  script: { name: 'Script Agent', role: 'Skriver manus', icon: '✍️', color: 0xb07cff, css: '#b07cff' },
  video: { name: 'Video Agent', role: 'Klipp, ljud & undertexter', icon: '🎬', color: 0xff8a3d, css: '#ff8a3d' },
  qc: { name: 'Quality Control', role: 'Fakta, ljud, bild & upphovsrätt', icon: '🧪', color: 0x2ec4a6, css: '#2ec4a6' },
  ceo: { name: 'CEO – Du', role: 'Godkänner varje video', icon: '👑', color: 0xff6fb5, css: '#ff6fb5' },
  publisher: { name: 'YouTube Publisher', role: 'Publicerar efter godkännande', icon: '📡', color: 0xff4d5e, css: '#ff4d5e' },
};

export const FORMAT_LABEL: Record<string, string> = { short: 'Shorts', '5min': '5 min', '10min': '10 min', long: '5 min' };

export const STATUS_LABEL: Record<string, string> = {
  queued: 'I kö',
  research: 'Research',
  script: 'Manus',
  video: 'Video',
  qc: 'Kvalitetskontroll',
  awaiting_approval: 'Väntar på dig',
  publishing: 'Publiceras',
  published: 'Klar',
  failed: 'Fel',
};
