import { DemoEngine } from './demo';
import type { Job, ServerEvent } from './types';

type JobInput = {
  series: string;
  audience: string;
  topic: string;
  language: string;
  format: string;
  clipSource?: string;
  voiceMode?: string;
  cast?: { name: string; description: string; voiceId?: string }[];
};

/** Backend-adress. Tom = samma server (lokalt via Vites proxy). På Vercel pekar den på Railway. */
const BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const TOKEN_KEY = 'aiw_token';

const storage = {
  get: () => {
    try {
      return sessionStorage.getItem(TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set: (v: string) => {
    try {
      sessionStorage.setItem(TOKEN_KEY, v);
    } catch {
      /* privat läge – inloggningen gäller bara tills sidan laddas om */
    }
  },
  clear: () => {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch {
      /* ignorera */
    }
  },
};

let demo: DemoEngine | null = null;

/** AbortSignal.timeout finns inte i äldre Safari på iPhone */
function timeoutSignal(ms: number) {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(ms);
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}
let token: string | null = storage.get();

/** Läget som UI:t visar: kan man låsa upp, och är man inloggad? */
export const access = { canUnlock: false, unlocked: false };

const authHeaders = (): Record<string, string> => (token ? { authorization: `Bearer ${token}` } : {});
const forceDemo = () => new URLSearchParams(location.search).has('demo');

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + path, { ...init, signal: ctrl.signal, headers: { ...(init.headers || {}), ...authHeaders() } });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && token && path !== '/api/unlock') api.lock();
    if (!res.ok) throw new Error(data.error || 'Något gick fel');
    return data as T;
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw new Error('Servern svarar inte just nu. Försök igen om en stund.');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const post = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

const runDemo = <T>(fn: (d: DemoEngine) => T): Promise<T> => {
  try {
    return Promise.resolve(fn(demo!));
  } catch (err) {
    return Promise.reject(err);
  }
};

async function getConfig(): Promise<{ locked: boolean } | null> {
  try {
    const res = await fetch(BASE + '/api/config', { signal: timeoutSignal(4000) });
    if (!res.ok || !(res.headers.get('content-type') || '').includes('application/json')) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function tokenValid() {
  try {
    const res = await fetch(BASE + '/api/state', { headers: authHeaders(), signal: timeoutSignal(20000) });
    return res.ok;
  } catch {
    return false;
  }
}

export interface JarvisBrief {
  text: string;
  audio: string | null;
  stats: {
    channelTitle: string | null;
    subscribers: number | null;
    totalViews: number;
    videoCount: number;
    videos: { id: string; title: string; publishedAt: string | null; privacy: string; views: number; likes: number; comments: number }[];
  } | null;
  estimate: { views: number; rpmLow: number; rpmHigh: number; low: number; high: number; monetizable: boolean } | null;
}

export interface IdeasResponse {
  date: string;
  example?: boolean;
  ideas: { category: string; title: string; pitch: string; money: string; scale?: string; risk?: string; firstSteps: string[]; effort: string }[];
  history: { date: string; ideas: IdeasResponse['ideas'] }[];
}

export interface NwfLead {
  id: string;
  slug: string;
  test?: boolean;
  name: string;
  category: string;
  city: string;
  status: 'researching' | 'building' | 'drafting' | 'awaiting' | 'publishing' | 'sent' | 'declined' | 'failed';
  address?: string;
  phone?: string;
  rating?: number | null;
  ratingCount?: number;
  type?: string;
  email?: string | null;
  emailSource?: string | null;
  companyType?: 'ab' | 'hb' | 'enskild' | 'okänd';
  services?: string[];
  summary?: string;
  site?: { builtAt: number; url: string };
  draft?: { subject: string; body: string; to: string };
  sentAt?: number;
  sentTo?: string;
  sentVia?: string;
  clickedAt?: number;
  declinedAt?: number;
  error?: string;
  createdAt: number;
}
export interface NwfState {
  testMode: boolean;
  canSend: boolean;
  siteBase: string;
  ftpReady: boolean;
  resendKey: { looksRight: boolean; length: number } | null;
  limits: { perRun: number; leadsPerDay: number; mailsPerDay: number };
  usage: { leads: number; mails: number };
  leads: NwfLead[];
  declined: { leadId: string; name: string; email: string | null; at: number; via: string }[];
}

export interface PromoCampaign {
  id: string;
  name: string;
  target: string;
  targetDescription: string;
  subject: string;
  body: string;
  from: string;
  replyTo: string;
}
export interface PromoLead {
  id: string;
  test?: boolean;
  campaignId: string;
  campaignName: string;
  name: string;
  city: string;
  address?: string;
  website?: string;
  email?: string | null;
  emailSource?: string | null;
  note?: string;
  status: 'researching' | 'drafting' | 'awaiting' | 'sending' | 'sent' | 'declined' | 'failed';
  draft?: { to: string; subject: string; body: string };
  sentAt?: number;
  sentTo?: string;
  sentVia?: string;
  declinedAt?: number;
  error?: string | null;
  createdAt: number;
}
export interface PromoState {
  testMode: boolean;
  canSend: boolean;
  defaultFrom: string;
  senders?: { from: string; optout: string }[];
  limits: { perRun: number; leadsPerDay: number; mailsPerDay: number };
  usage: { leads: number; mails: number };
  campaigns: PromoCampaign[];
  leads: PromoLead[];
  declined: { leadId: string; name: string; email: string | null; campaign?: string; at: number; via: string }[];
}

export const api = {
  promoState: () => request<PromoState>('/api/promo'),
  promoSearch: (campaignId: string, city: string, max: number, type = '') => post<{ ok: boolean; max: number }>('/api/promo/search', { campaignId, city, type, max }),
  promoSaveCampaign: (c: Partial<PromoCampaign>) => post<PromoCampaign>('/api/promo/campaigns', c),
  promoDeleteCampaign: (id: string) => post<{ ok: boolean }>(`/api/promo/campaigns/${id}/delete`, {}),
  promoAction: (id: string, action: 'approve' | 'reject' | 'decline', body: Record<string, unknown> = {}) =>
    request<PromoLead>(`/api/promo/leads/${id}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 60000),
  nwfState: () => request<NwfState>('/api/nwf'),
  nwfSearch: (category: string, city: string, max: number) => post<{ ok: boolean; max: number }>('/api/nwf/search', { category, city, max }),
  nwfAction: (id: string, action: 'approve' | 'reject' | 'rebuild' | 'decline', body: Record<string, unknown> = {}) =>
    request<NwfLead>(`/api/nwf/leads/${id}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 120000),
  nwfFtpTest: () => request<{ ok: boolean; url: string | null }>('/api/nwf/ftp-test', { method: 'POST' }, 60000),
  nwfPreviewUrl: (id: string) => `${BASE}/api/nwf/leads/${id}/preview${token ? `?token=${encodeURIComponent(token)}` : ''}`,
  ideas: () => request<IdeasResponse>('/api/ideas', {}, 90000),
  jarvis: () => request<JarvisBrief>('/api/jarvis', { method: 'POST' }, 90000),
  async jarvisVoice(audio: Blob, history: { role: 'user' | 'jarvis'; text: string }[]) {
    const h = encodeURIComponent(JSON.stringify(history.slice(-8)).slice(0, 6000));
    const res = await fetch(`${BASE}/api/jarvis/voice?history=${h}`, {
      method: 'POST',
      headers: { 'content-type': audio.type || 'audio/webm', ...authHeaders() },
      body: audio,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Jarvis could not answer');
    return data as { question: string; text: string; audio: string | null; end: boolean };
  },
  jarvisAsk: (question: string, history: { role: 'user' | 'jarvis'; text: string }[]) =>
    request<{ text: string; audio: string | null; end: boolean }>(
      '/api/jarvis/ask',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ question, history }) },
      90000,
    ),
  createJob: (input: JobInput) => (demo ? runDemo((d) => d.createJob(input)) : post<Job>('/api/jobs', input)),
  approve: (id: string, privacy: 'private' | 'public' = 'private') =>
    demo ? runDemo((d) => d.approve(id)) : post<Job>(`/api/jobs/${id}/approve`, { privacy }),
  requestChanges: (id: string, feedback: string) =>
    demo ? runDemo((d) => d.requestChanges(id, feedback)) : post<Job>(`/api/jobs/${id}/changes`, { feedback }),
  retryUpload: (id: string, privacy: 'private' | 'public' = 'private') => post<Job>(`/api/jobs/${id}/upload`, { privacy }),
  deleteJob: (id: string) => (demo ? runDemo((d) => d.deleteJob(id)) : post<{ ok: boolean }>(`/api/jobs/${id}/delete`, {})),
  async uploadVideo(id: string, blob: Blob) {
    const res = await fetch(`${BASE}/api/jobs/${id}/video`, { method: 'POST', headers: { 'content-type': blob.type, ...authHeaders() }, body: blob });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Kunde inte spara videofilen');
    return data as Job;
  },
  youtubeConnectUrl: () => `${BASE}/api/youtube/connect${token ? `?token=${encodeURIComponent(token)}` : ''}`,
  youtubeDisconnect: () => post<unknown>('/api/youtube/disconnect', {}),
  clipUrl: (id: string, file: string) => `${BASE}/api/jobs/${id}/clips/${file}${token ? `?token=${encodeURIComponent(token)}` : ''}`,
  fileUrl: (id: string, name: string) =>
    demo ? demo.fileUrl(id, name) : `${BASE}/api/jobs/${id}/files/${name}${token ? `?token=${encodeURIComponent(token)}` : ''}`,

  /** Skickar koden till servern. Rätt kod ger en tillfällig inloggning och sidan laddas om i riktigt läge. */
  async unlock(code: string) {
    const res = await post<{ token: string }>('/api/unlock', { code });
    storage.set(res.token);
    location.reload();
  },

  lock() {
    storage.clear();
    token = null;
    location.reload();
  },

  async connect(onEvent: (e: ServerEvent) => void, onStatus: (online: boolean) => void) {
    const startDemo = () => {
      demo = new DemoEngine(onEvent);
      onStatus(true);
      demo.start();
    };
    const openStream = () => {
      const es = new EventSource(`${BASE}/api/events${token ? `?token=${encodeURIComponent(token)}` : ''}`);
      es.onopen = () => onStatus(true);
      es.onmessage = (m) => onEvent(JSON.parse(m.data) as ServerEvent);
      let checking = false;
      es.onerror = async () => {
        onStatus(false);
        if (checking || !token) return;
        checking = true;
        if (!(await tokenValid())) api.lock(); // utgången inloggning → tillbaka till demoläge
        checking = false;
      };
    };

    if (forceDemo()) return startDemo();

    // 1) Redan inloggad med kod
    if (token) {
      if (await tokenValid()) {
        access.canUnlock = true;
        access.unlocked = true;
        return openStream();
      }
      storage.clear();
      token = null;
    }

    // 2) Lokalt: servern körs utan koder → riktigt läge direkt
    if (!BASE) {
      const cfg = await getConfig();
      if (cfg && !cfg.locked) return openStream();
      if (cfg?.locked) access.canUnlock = true;
    } else {
      access.canUnlock = true; // Vercel: backend på Railway finns, visa kodfältet
    }

    // 3) Alla andra ser demoläget
    startDemo();
  },
};
