import { AGENTS, STATUS_LABEL } from './agents';
import { api } from './api';
import type { AgentId, Job, State } from './types';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

interface LogEntry {
  agent: AgentId;
  text: string;
  ts: number;
}

export class UI {
  private jobs = new Map<string, Job>();
  private logs: LogEntry[] = [];
  private filter: AgentId | null = null;
  private openJobId: string | null = null;
  private els: Record<string, HTMLElement> = {};
  private player: { stop: () => void } | null = null;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <header class="topbar">
        <div class="brand">🌍 <b>AI-World</b><span>Faceless Studio</span></div>
        <div class="pill" id="mode">ansluter…</div>
        <button class="pill approve-pill" id="pending" hidden>👑 <span></span> väntar på dig</button>
      </header>
      <aside class="panel">
        <section class="card">
          <h2>Ny produktion</h2>
          <form id="new">
            <label>Serie<input name="series" required maxlength="80" placeholder="t.ex. Lilla Varför" /></label>
            <div class="row">
              <label>Målgrupp
                <select name="audience"><option value="barn">Barn</option><option value="vuxna">Vuxna</option></select>
              </label>
              <label>Format
                <select name="format"><option value="short">Shorts 9:16</option><option value="long">Lång 16:9</option></select>
              </label>
              <label>Språk
                <select name="language"><option value="sv">Svenska</option><option value="en">English</option></select>
              </label>
            </div>
            <label>Ämne <small>(valfritt – annars hittar Research Agent ett)</small>
              <input name="topic" maxlength="200" placeholder="t.ex. Varför har zebror ränder?" />
            </label>
            <button class="primary" type="submit">▶ Starta produktion</button>
            <p class="error" id="form-error"></p>
          </form>
        </section>
        <section class="card">
          <h2>Avsnitt</h2>
          <ul class="jobs" id="jobs"><li class="empty">Inga avsnitt än.</li></ul>
        </section>
        <section class="card grow">
          <h2>Agentchatt <button class="link" id="clear-filter" hidden>visa alla</button></h2>
          <ul class="log" id="log"></ul>
        </section>
      </aside>
      <div class="modal" id="modal" hidden></div>
    `;
    for (const id of ['mode', 'pending', 'jobs', 'log', 'modal', 'clear-filter', 'form-error']) this.els[id] = root.querySelector(`#${id}`)!;

    const form = root.querySelector<HTMLFormElement>('#new')!;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
      this.els['form-error'].textContent = '';
      try {
        await api.createJob({ series: data.series, audience: data.audience, topic: data.topic, language: data.language, format: data.format });
        (form.elements.namedItem('topic') as HTMLInputElement).value = '';
      } catch (err) {
        this.els['form-error'].textContent = (err as Error).message;
      }
    });
    this.els['clear-filter'].addEventListener('click', () => this.setFilter(null));
    this.els.pending.addEventListener('click', () => {
      const job = [...this.jobs.values()].find((j) => j.status === 'awaiting_approval');
      if (job) this.openJob(job.id);
    });
    this.els.jobs.addEventListener('click', (e) => {
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-job]');
      if (li) this.openJob(li.dataset.job!);
    });
    this.els.modal.addEventListener('click', (e) => {
      if (e.target === this.els.modal) this.closeModal();
    });
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.closeModal());
  }

  setConnection(online: boolean, state?: State) {
    const m = this.els.mode;
    if (!online) {
      m.textContent = '⚠ servern svarar inte';
      m.className = 'pill offline';
    } else if (state) {
      m.textContent =
        state.mode === 'claude' ? `● Claude API · ${state.model}` : state.mode === 'demo' ? '● Demoläge – simulerade agenter' : '● Mock-läge';
      m.className = `pill ${state.mode}`;
      if (state.mode === 'demo') {
        const series = document.querySelector<HTMLInputElement>('#new input[name="series"]');
        if (series && !series.value) series.value = 'Lilla Varför';
      }
    }
  }

  setJobs(jobs: Job[]) {
    this.jobs = new Map(jobs.map((j) => [j.id, j]));
    this.renderJobs();
  }

  upsertJob(job: Job) {
    const prev = this.jobs.get(job.id);
    this.jobs.set(job.id, job);
    this.renderJobs();
    if (this.openJobId === job.id && prev?.status !== job.status) this.openJob(job.id);
    if (job.status === 'awaiting_approval' && prev?.status !== 'awaiting_approval') this.toast(`👑 "${job.script?.title}" väntar på ditt godkännande`);
  }

  addLog(agent: AgentId, text: string) {
    this.logs.push({ agent, text, ts: Date.now() });
    if (this.logs.length > 300) this.logs.shift();
    if (!this.filter || this.filter === agent) this.els.log.prepend(this.logItem(this.logs[this.logs.length - 1]));
  }

  setFilter(agent: AgentId | null) {
    this.filter = agent;
    this.els['clear-filter'].hidden = !agent;
    this.els.log.innerHTML = '';
    for (const l of this.logs.filter((l) => !agent || l.agent === agent)) this.els.log.prepend(this.logItem(l));
    if (agent && !this.logs.some((l) => l.agent === agent)) {
      this.els.log.innerHTML = `<li class="empty">${esc(AGENTS[agent].name)} har inte sagt något än.</li>`;
    }
  }

  private logItem(l: LogEntry) {
    const a = AGENTS[l.agent];
    const li = document.createElement('li');
    li.style.setProperty('--c', a.css);
    li.innerHTML = `<span class="who">${esc(a.name)}</span><span class="time">${new Date(l.ts).toLocaleTimeString('sv-SE')}</span><p>${esc(l.text)}</p>`;
    return li;
  }

  private renderJobs() {
    const list = [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt);
    const pending = list.filter((j) => j.status === 'awaiting_approval').length;
    this.els.pending.hidden = pending === 0;
    this.els.pending.querySelector('span')!.textContent = String(pending);
    if (!list.length) {
      this.els.jobs.innerHTML = '<li class="empty">Inga avsnitt än.</li>';
      return;
    }
    this.els.jobs.innerHTML = list
      .map(
        (j) => `<li data-job="${j.id}" class="job s-${j.status}">
          <div><b>${esc(j.script?.title || j.research?.topic || j.topic || 'Letar ämne…')}</b>
          <small>${esc(j.series)} · ${j.audience === 'barn' ? '🧸 Barn' : '🧑 Vuxna'} · ${j.format === 'long' ? '16:9' : 'Shorts'}${j.revisions ? ` · ${j.revisions} QC-varv` : ''}</small></div>
          <span class="status">${esc(STATUS_LABEL[j.status] || j.status)}</span>
        </li>`,
      )
      .join('');
  }

  // ---------- CEO-vy ----------
  openJob(id: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.player?.stop();
    this.openJobId = id;
    const m = this.els.modal;
    m.hidden = false;
    const awaiting = job.status === 'awaiting_approval';
    const s = job.script;
    const qc = job.qc;

    m.innerHTML = `
      <div class="sheet">
        <button class="close" aria-label="Stäng">✕</button>
        <p class="eyebrow">${esc(job.series)} · ${job.audience === 'barn' ? 'Barn' : 'Vuxna'} · ${esc(STATUS_LABEL[job.status] || job.status)}</p>
        <h2>${esc(s?.title || job.research?.topic || 'Produktion pågår…')}</h2>
        ${job.error ? `<p class="error">${esc(job.error)}</p>` : ''}
        ${job.video ? `
          <div class="player ${job.video.aspect === '9:16' ? 'vertical' : ''}" id="player">
            <div class="stage"><div class="visual"></div><div class="ost"></div><div class="sub"></div></div>
            <div class="controls"><button class="primary" id="play">▶ Spela upp förhandsvisning</button>
            <span>${job.video.durationSec} s · ${job.video.scenes.length} scener · röst: ${esc(job.video.voice)}</span></div>
            <p class="hint">Fas 1: storyboard med webbläsarens röst. Riktig video (ElevenLabs + klipp) kommer i fas 2.</p>
          </div>` : '<p class="hint">Agenterna jobbar på det här avsnittet…</p>'}
        ${qc ? `
          <h3>Quality Control ${qc.passed ? '✅' : '⚠️'} <small>${qc.score}/100</small></h3>
          <div class="checks">${Object.entries(qc.checks)
            .map(([k, c]) => `<div class="check ${c.ok ? 'ok' : 'bad'}"><b>${{ fakta: 'Fakta', ljud: 'Ljud', bild: 'Bild', upphovsratt: 'Upphovsrätt' }[k] || k}</b><span>${esc(c.note)}</span></div>`)
            .join('')}</div>
          ${qc.issues.length ? `<ul class="issues">${qc.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}` : ''}
        ${s ? `
          <h3>Manus</h3>
          <ol class="scenes">${s.scenes.map((sc) => `<li><p>${esc(sc.narration)}</p><small>🎨 ${esc(sc.visual)}</small></li>`).join('')}</ol>
          <p class="hint">Outro: ${esc(s.outro)}</p>` : ''}
        ${job.research ? `
          <details><summary>Research & källor</summary>
            <p><b>Vinkel:</b> ${esc(job.research.angle)}</p>
            <ul>${job.research.facts.map((f) => `<li>${esc(f.claim)} <small>– ${esc(f.source)}</small></li>`).join('')}</ul>
          </details>` : ''}
        ${job.video ? `<p class="files">Filer: ${['storyboard.json', 'subtitles.srt', 'voiceover.txt', ...(job.publish ? ['youtube-metadata.json'] : [])]
          .map((f) => `<a href="${api.fileUrl(job.id, f)}" target="_blank">${f}</a>`).join(' · ')}</p>` : ''}
        ${job.publish ? `<p class="done">📡 Klar för YouTube (privat, ${job.publish.mode}). ${job.audience === 'barn' ? 'Markerad som Made for Kids.' : ''}</p>` : ''}
        ${awaiting ? `
          <div class="decision">
            <textarea id="feedback" rows="2" placeholder="Vad ska ändras? (krävs för att begära ändringar)"></textarea>
            <div class="row">
              <button class="secondary" id="changes">↩ Begär ändringar</button>
              <button class="primary gold" id="approve">👑 Godkänn & publicera</button>
            </div>
            <p class="error" id="decision-error"></p>
          </div>` : ''}
      </div>`;

    m.querySelector('.close')!.addEventListener('click', () => this.closeModal());
    m.querySelector('#play')?.addEventListener('click', () => this.play(job));
    const err = m.querySelector<HTMLElement>('#decision-error');
    m.querySelector('#approve')?.addEventListener('click', async () => {
      try {
        await api.approve(job.id);
        this.closeModal();
      } catch (e) {
        err!.textContent = (e as Error).message;
      }
    });
    m.querySelector('#changes')?.addEventListener('click', async () => {
      const fb = (m.querySelector('#feedback') as HTMLTextAreaElement).value.trim();
      if (!fb) {
        err!.textContent = 'Skriv vad Script Agent ska ändra.';
        return;
      }
      try {
        await api.requestChanges(job.id, fb);
        this.closeModal();
      } catch (e) {
        err!.textContent = (e as Error).message;
      }
    });
  }

  private play(job: Job) {
    this.player?.stop();
    const root = this.els.modal.querySelector('#player')!;
    const visual = root.querySelector<HTMLElement>('.visual')!;
    const ost = root.querySelector<HTMLElement>('.ost')!;
    const sub = root.querySelector<HTMLElement>('.sub')!;
    const scenes = job.video!.scenes;
    const kids = job.audience === 'barn';
    const palettes = kids
      ? ['#ffd6e7,#ffe9a8', '#c8f1ff,#e3d9ff', '#d4f7c5,#fff1b8', '#ffe0c7,#ffd1f0', '#d9e8ff,#ffe8f0']
      : ['#1b2238,#3a2f5c', '#10272e,#25485a', '#2b1d2f,#5a2f3f', '#1d2b1f,#2f4d3b', '#22202b,#43405e'];
    let i = 0;
    let stopped = false;
    let timer = 0;
    const synth = window.speechSynthesis;

    const next = () => {
      if (stopped) return;
      if (i >= scenes.length) {
        sub.textContent = '— Slut —';
        return;
      }
      const sc = scenes[i];
      root.querySelector<HTMLElement>('.stage')!.style.background = `linear-gradient(160deg, ${palettes[i % palettes.length]})`;
      root.classList.toggle('dark', !kids);
      visual.textContent = `🎨 ${sc.visual}`;
      ost.textContent = sc.onScreenText || '';
      sub.textContent = sc.narration;
      i++;
      const fallback = () => (timer = window.setTimeout(next, sc.duration * 1000));
      if (!synth) return fallback();
      const u = new SpeechSynthesisUtterance(sc.narration);
      u.lang = job.language === 'en' ? 'en-US' : 'sv-SE';
      u.rate = kids ? 0.95 : 1.05;
      u.pitch = kids ? 1.2 : 1;
      u.onend = () => !stopped && (timer = window.setTimeout(next, 250));
      u.onerror = fallback;
      synth.speak(u);
    };
    this.player = {
      stop: () => {
        stopped = true;
        clearTimeout(timer);
        synth?.cancel();
      },
    };
    synth?.cancel();
    next();
  }

  private closeModal() {
    this.player?.stop();
    this.player = null;
    this.openJobId = null;
    this.els.modal.hidden = true;
    this.els.modal.innerHTML = '';
  }

  toast(text: string) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(() => t.classList.add('out'), 4000);
    setTimeout(() => t.remove(), 4600);
  }
}
