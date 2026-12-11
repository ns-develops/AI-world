export type AgentId = 'research' | 'script' | 'video' | 'qc' | 'ceo' | 'publisher';
export type AgentStatus = 'idle' | 'working' | 'waiting';

export interface CastMember {
  name: string;
  description: string;
  voiceId?: string;
}

export interface Scene {
  narration: string;
  visual: string;
  onScreenText?: string;
  /** Figurer som syns i scenen (namn från rollistan) */
  characters?: string[];
  /** Dialog: repliker med vem som pratar */
  lines?: { speaker: string; text: string }[];
  /** Dialog med riktig röst: när varje replik börjar och slutar (sekunder från scenens start) */
  lineTimings?: { speaker: string; text: string; start: number; end: number }[];
}

export interface Check {
  ok: boolean;
  note: string;
}

export interface Job {
  id: string;
  series: string;
  audience: 'barn' | 'vuxna';
  language: 'sv' | 'en';
  format: 'short' | '5min' | '10min';
  /** 'runway' = Runway AI-klipp (kostar), annars egna animationer i kod */
  clipSource?: 'animation' | 'runway';
  cast?: CastMember[];
  voiceMode?: 'narrator' | 'dialog';
  topic: string;
  status: string;
  revisions: number;
  createdAt: number;
  updatedAt: number;
  research: { topic: string; angle: string; facts: { claim: string; source: string }[]; keywords: string[]; risks: string[] } | null;
  script: { title: string; hook: string; scenes: Scene[]; outro: string; description: string; tags: string[] } | null;
  video: {
    aspect: string;
    durationSec: number;
    voice: string;
    audioFile?: string;
    /** Runway AI-klipp i spelordning (finns när avsnittet använder Runway) */
    runwayClips?: { id: string; scene: number; start: number; duration: number; file: string }[];
    runwayCredits?: number;
    /** Förklaring om Runway inte kunde användas fullt ut */
    runwayNote?: string;
    scenes: (Scene & { start?: number; duration: number; asset: { source: string } })[];
  } | null;
  qc: { passed: boolean; score: number; issues: string[]; suggestions?: string[]; checks: Record<string, Check> } | null;
  publish: { uploaded: boolean; mode: string; privacyStatus: string; url?: string; videoId?: string; reason?: string; channelTitle?: string | null } | null;
  ceoFeedback: string | null;
  error: string | null;
  /** Videofil inspelad i CEO-vyn (video.mp4 eller video.webm) */
  videoFile?: string | null;
  videoBytes?: number | null;
}

export interface State {
  mode: 'mock' | 'claude' | 'demo';
  model: string | null;
  agentStatus: Record<AgentId, AgentStatus>;
  jobs: Job[];
  /** Senaste raderna i agentchatten (sparade på servern) */
  log?: { ts: number; agent: AgentId; text: string }[];
  youtube?: YoutubeStatus;
}

export interface YoutubeStatus {
  configured: boolean;
  connected: boolean;
  channelTitle: string | null;
}

export type ServerEvent =
  | { type: 'hello'; state: State }
  | { type: 'job'; job: Job }
  | { type: 'agent_status'; agent: AgentId; status: AgentStatus; jobId: string | null }
  | { type: 'say'; agent: AgentId; text: string; jobId: string }
  | { type: 'handoff'; from: AgentId; to: AgentId; jobId: string; label: string }
  | { type: 'job_deleted'; id: string }
  | { type: 'youtube'; status: YoutubeStatus }
  | { type: 'nwf_lead'; lead: import('./api').NwfLead }
  | { type: 'nwf_removed'; id: string }
  | { type: 'nwf_say'; agent: string; text: string }
  | { type: 'nwf_status'; agent: string; status: string }
  | { type: 'nwf_handoff'; from: string; to: string }
  | { type: 'promo_lead'; lead: import('./api').PromoLead }
  | { type: 'promo_removed'; id: string }
  | { type: 'promo_say'; agent: string; text: string }
  | { type: 'promo_status'; agent: string; status: string }
  | { type: 'promo_handoff'; from: string; to: string };
