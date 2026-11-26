import { DemoEngine } from './demo';
import type { Job, ServerEvent } from './types';

type JobInput = { series: string; audience: string; topic: string; language: string; format: string };

let demo: DemoEngine | null = null;

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Något gick fel');
  return data as T;
}

const runDemo = <T>(fn: (d: DemoEngine) => T): Promise<T> => {
  try {
    return Promise.resolve(fn(demo!));
  } catch (err) {
    return Promise.reject(err);
  }
};

/** Finns backend-servern? På Vercel (eller utan `npm run server`) svarar den inte → demoläge. */
async function backendAvailable() {
  if (new URLSearchParams(location.search).has('demo')) return false;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch('/api/state', { signal: ctrl.signal });
    clearTimeout(timer);
    return res.ok && (res.headers.get('content-type') || '').includes('application/json');
  } catch {
    return false;
  }
}

export const api = {
  createJob: (input: JobInput) => (demo ? runDemo((d) => d.createJob(input)) : post<Job>('/api/jobs', input)),
  approve: (id: string) => (demo ? runDemo((d) => d.approve(id)) : post<Job>(`/api/jobs/${id}/approve`, {})),
  requestChanges: (id: string, feedback: string) =>
    demo ? runDemo((d) => d.requestChanges(id, feedback)) : post<Job>(`/api/jobs/${id}/changes`, { feedback }),
  fileUrl: (id: string, name: string) => (demo ? demo.fileUrl(id, name) : `/api/jobs/${id}/files/${name}`),

  async connect(onEvent: (e: ServerEvent) => void, onStatus: (online: boolean) => void) {
    if (!(await backendAvailable())) {
      demo = new DemoEngine(onEvent);
      onStatus(true);
      demo.start();
      return;
    }
    const es = new EventSource('/api/events');
    es.onopen = () => onStatus(true);
    es.onerror = () => onStatus(false);
    es.onmessage = (m) => onEvent(JSON.parse(m.data) as ServerEvent);
  },
};
