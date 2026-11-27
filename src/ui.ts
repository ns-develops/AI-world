import { AGENTS, FORMAT_LABEL, STATUS_LABEL } from './agents';
import { access, api } from './api';
import { drawPoster, playScenes } from './scenes';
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
  private real = false;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <header class="topbar">
        <div class="brand">🌍 <b>AI-World</b></div>
        <div class="pill" id="mode">ansluter…</div>
        <button class="pill approve-pill" id="pending" hidden>👑 <span></span> väntar på dig</button>
        <form class="access" id="access" hidden autocomplete="off">
          <input type="password" name="code" placeholder="Åtkomstkod" aria-label="Åtkomstkod" autocomplete="off" />
          <button type="submit">Lås upp</button>
          <span class="access-error" id="access-error"></span>
        </form>
        <button class="pill lock-pill" id="lock" hidden>🔓 Riktigt läge · Lås</button>
        <div class="pill nav-hint"><span class="desk">Pilar/WASD: flytta · Dra: snurra · Scroll: zooma</span><span class="mob">1 finger: flytta · 2 fingrar: zooma/snurra</span></div>
      </header>
      <aside class="panel" id="panel" data-tab="new">
        <nav class="tabs">
          <button type="button" data-tab="new" class="active">Ny produktion</button>
          <button type="button" data-tab="jobs">Avsnitt</button>
          <button type="button" data-tab="log">Chatt</button>
          <button type="button" class="toggle" aria-label="Fäll ihop panelen">▾</button>
        </nav>
        <section class="card" data-tab="new">
          <h2>Ny produktion</h2>
          <form id="new">
            <label>Serie<input name="series" required maxlength="80" placeholder="t.ex. Lilla Varför" /></label>
            <div class="row">
              <label>Målgrupp
                <select name="audience"><option value="barn">Barn</option><option value="vuxna">Vuxna</option></select>
              </label>
              <label>Format
                <select name="format"><option value="short">Shorts 9:16 (max 60 s)</option></select>
              </label>
              <label>Språk
                <select name="language"><option value="sv">Svenska</option><option value="en">English</option></select>
              </label>
            </div>
            <label class="real-only" hidden>Bild
              <select name="clipSource">
                <option value="animation">Animation i kod</option>
                <option value="runway">Runway AI-klipp</option>
              </select>
            </label>
            <label>Ämne <small>(valfritt – annars hittar Research Agent ett)</small>
              <input name="topic" maxlength="200" placeholder="t.ex. Varför har zebror ränder?" />
            </label>
            <button class="primary" type="submit">▶ Starta produktion</button>
            <p class="error" id="form-error"></p>
          </form>
        </section>
        <section class="card" data-tab="jobs">
          <h2>Avsnitt</h2>
          <ul class="jobs" id="jobs"><li class="empty">Inga avsnitt än.</li></ul>
        </section>
        <section class="card grow" data-tab="log">
          <h2>Agentchatt <button class="link" id="clear-filter" hidden>visa alla</button></h2>
          <ul class="log" id="log"></ul>
        </section>
      </aside>
      <div class="modal" id="modal" hidden></div>
    `;
    for (const id of ['mode', 'pending', 'jobs', 'log', 'modal', 'clear-filter', 'form-error']) this.els[id] = root.querySelector(`#${id}`)!;

    // Mobil: panelen blir ett utfällbart ark med flikar
    const panel = root.querySelector<HTMLElement>('#panel')!;
    this.els.panel = panel;
    root.querySelectorAll<HTMLButtonElement>('.tabs [data-tab]').forEach((btn) =>
      btn.addEventListener('click', () => this.showTab(btn.dataset.tab!)),
    );
    root.querySelector('.tabs .toggle')!.addEventListener('click', () => this.setCollapsed(!panel.classList.contains('collapsed')));

    const form = root.querySelector<HTMLFormElement>('#new')!;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(form)) as Record<string, string>;
      this.els['form-error'].textContent = '';
      try {
        await api.createJob({
          series: data.series,
          audience: data.audience,
          topic: data.topic,
          language: data.language,
          format: data.format,
          ...(this.real ? { clipSource: data.clipSource } : {}),
        });
        (form.elements.namedItem('topic') as HTMLInputElement).value = '';
        if (window.matchMedia('(max-width: 800px)').matches) {
          (document.activeElement as HTMLElement | null)?.blur();
          this.showTab('log');
          this.setCollapsed(true);
        }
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
      const del = (e.target as HTMLElement).closest<HTMLButtonElement>('.delete-job');
      if (del) {
        e.stopPropagation();
        void this.confirmDelete(del);
        return;
      }
      const li = (e.target as HTMLElement).closest<HTMLElement>('[data-job]');
      if (li) this.openJob(li.dataset.job!);
    });
    this.els.modal.addEventListener('click', (e) => {
      if (e.target === this.els.modal) this.closeModal();
    });
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.closeModal());

    // Åtkomstkod för riktiga API-läget (kontrolleras på servern, aldrig här)
    const accessForm = root.querySelector<HTMLFormElement>('#access')!;
    const accessError = root.querySelector<HTMLElement>('#access-error')!;
    this.els.access = accessForm;
    this.els.lock = root.querySelector<HTMLElement>('#lock')!;
    accessForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = accessForm.elements.namedItem('code') as HTMLInputElement;
      const button = accessForm.querySelector('button')!;
      accessError.textContent = '';
      if (!input.value.trim()) {
        accessError.textContent = 'Skriv en kod';
        return;
      }
      button.disabled = true;
      button.textContent = 'Kollar…';
      try {
        await api.unlock(input.value.trim());
      } catch (err) {
        accessError.textContent = (err as Error).message;
        input.value = '';
        button.disabled = false;
        button.textContent = 'Lås upp';
      }
    });
    accessForm.querySelector('input')!.addEventListener('input', () => (accessError.textContent = ''));
    this.els.lock.addEventListener('click', () => api.lock());
  }

  renderAccess() {
    this.els.access.hidden = !(access.canUnlock && !access.unlocked);
    this.els.lock.hidden = !access.unlocked;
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
      // Valen för riktiga klipp visas bara när man har åtkomst (inte i demoläget)
      this.real = state.mode !== 'demo';
      document.querySelectorAll<HTMLElement>('.real-only').forEach((el) => (el.hidden = !this.real));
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

  /** Visar sparad agentchatt när sidan laddas. */
  setLogs(entries: { ts: number; agent: AgentId; text: string }[]) {
    this.logs = entries.slice(-300).map((e) => ({ ...e }));
    this.setFilter(this.filter);
  }

  addLog(agent: AgentId, text: string) {
    this.logs.push({ agent, text, ts: Date.now() });
    if (this.logs.length > 300) this.logs.shift();
    if (!this.filter || this.filter === agent) this.els.log.prepend(this.logItem(this.logs[this.logs.length - 1]));
  }

  showTab(tab: string) {
    const panel = this.els.panel;
    panel.dataset.tab = tab;
    panel.querySelectorAll<HTMLButtonElement>('.tabs [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    this.setCollapsed(false);
  }

  setCollapsed(collapsed: boolean) {
    const panel = this.els.panel;
    panel.classList.toggle('collapsed', collapsed);
    const t = panel.querySelector<HTMLButtonElement>('.tabs .toggle')!;
    t.textContent = collapsed ? '▴' : '▾';
    t.setAttribute('aria-label', collapsed ? 'Fäll ut panelen' : 'Fäll ihop panelen');
  }

  setFilter(agent: AgentId | null) {
    this.filter = agent;
    if (agent && this.els.panel && window.matchMedia('(max-width: 800px)').matches) this.showTab('log');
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

  removeJob(id: string) {
    this.jobs.delete(id);
    if (this.openJobId === id) this.closeModal();
    this.renderJobs();
  }

  /** Radera i två steg: första klicket frågar, andra klicket raderar. */
  private async confirmDelete(btn: HTMLButtonElement) {
    const id = btn.dataset.id!;
    const job = this.jobs.get(id);
    if (job && !['awaiting_approval', 'failed'].includes(job.status)) return;
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.textContent = 'Radera?';
      btn.classList.add('confirm');
      setTimeout(() => {
        if (btn.isConnected && btn.dataset.confirm === '1') {
          btn.dataset.confirm = '';
          btn.textContent = '🗑';
          btn.classList.remove('confirm');
        }
      }, 3500);
      return;
    }
    try {
      await api.deleteJob(id);
      this.removeJob(id);
      this.toast('Avsnittet är raderat');
    } catch (err) {
      this.toast((err as Error).message);
    }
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
          <small>${esc(j.series)} · ${j.audience === 'barn' ? '🧸 Barn' : '🧑 Vuxna'} · ${FORMAT_LABEL[j.format] || j.format}${j.clipSource === 'runway' ? ' · <span class="runway-tag">Runway</span>' : ''}${j.revisions ? ` · ${j.revisions} QC-varv` : ''}</small></div>
          <span class="status">${esc(STATUS_LABEL[j.status] || j.status)}</span>
          ${['awaiting_approval', 'failed'].includes(j.status) ? `<button type="button" class="delete-job" data-id="${j.id}" aria-label="Radera avsnittet" title="Radera">🗑</button>` : ''}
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
        <p class="eyebrow">${esc(job.series)} · ${job.audience === 'barn' ? 'Barn' : 'Vuxna'} · ${esc(FORMAT_LABEL[job.format] || job.format)}${job.clipSource === 'runway' ? ' · <span class="runway-tag">Runway AI-klipp</span>' : ''} · ${esc(STATUS_LABEL[job.status] || job.status)}</p>
        <h2>${esc(s?.title || job.research?.topic || 'Produktion pågår…')}</h2>
        ${job.error ? `<p class="error">${esc(job.error)}</p>` : ''}
        ${job.video ? `
          <div class="player ${job.video.aspect === '9:16' ? 'vertical' : ''}" id="player">
            <canvas class="stage" id="stage" width="${job.video.aspect === '9:16' ? 270 : 640}" height="${job.video.aspect === '9:16' ? 480 : 360}"></canvas>
            <div class="controls"><button class="primary" id="play">▶ Spela upp förhandsvisning</button>
            <span>${job.video.durationSec} s · ${job.video.scenes.length} scener · röst: ${esc(job.video.voice)}</span></div>
            <p class="hint">${job.video.audioFile ? 'Animerad förhandsvisning med den riktiga rösten från ElevenLabs.' : 'Animerad förhandsvisning, uppläst av webbläsarens röst.'}${job.clipSource === 'runway' ? (job.video.runwayNote ? ` ${esc(job.video.runwayNote)}` : job.video.runwayClips?.length ? ` Bilden är ${job.video.runwayClips.length} Runway AI-klipp (ca ${job.video.runwayCredits} krediter).` : ' Runway-klipp saknas, så animationer visas i stället.') : ''} Färdig mp4-fil kommer i nästa steg.</p>
          </div>` : '<p class="hint">Agenterna jobbar på det här avsnittet…</p>'}
        ${qc ? `
          <h3>Quality Control ${qc.passed ? '✅' : '⚠️'} <small>${qc.score}/100</small></h3>
          <div class="checks">${Object.entries(qc.checks)
            .map(([k, c]) => `<div class="check ${c.ok ? 'ok' : 'bad'}"><b>${{ fakta: 'Fakta', ljud: 'Ljud', bild: 'Bild', upphovsratt: 'Upphovsrätt' }[k] || k}</b><span>${esc(c.note)}</span></div>`)
            .join('')}</div>
          ${qc.issues.length ? `<p class="qc-label serious">Allvarligt</p><ul class="issues">${qc.issues.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
          ${qc.suggestions?.length ? `<p class="qc-label">Förslag från QC – skriv t.ex. "Fixa QC:s förslag" under Begär ändringar</p><ul class="suggestions">${qc.suggestions.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}` : ''}
        ${s ? `
          <h3>Manus</h3>
          <ol class="scenes">${s.scenes.map((sc) => `<li><p>${esc(sc.narration)}</p><small>🎨 ${esc(sc.visual)}</small></li>`).join('')}</ol>
          <p class="hint">Outro: ${esc(s.outro)}</p>` : ''}
        ${job.research ? `
          <details><summary>Research & källor</summary>
            <p><b>Vinkel:</b> ${esc(job.research.angle)}</p>
            <ul>${job.research.facts.map((f) => `<li>${esc(f.claim)} <small>– ${esc(f.source)}</small></li>`).join('')}</ul>
          </details>` : ''}
        ${job.video ? `<p class="files">Filer: ${['storyboard.json', 'clips.json', 'subtitles.srt', 'voiceover.txt', ...(job.video.audioFile ? [job.video.audioFile] : []), ...(job.publish ? ['youtube-metadata.json'] : [])]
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
    const stage = m.querySelector<HTMLCanvasElement>('#stage');
    if (stage && job.video) drawPoster(stage, job);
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
    const stage = this.els.modal.querySelector<HTMLCanvasElement>('#stage');
    if (!stage || !job.video) return;
    this.player = playScenes(
      stage,
      job,
      job.video.audioFile ? api.fileUrl(job.id, job.video.audioFile) : undefined,
      (file) => api.clipUrl(job.id, file),
    );
    const btn = this.els.modal.querySelector<HTMLButtonElement>('#play');
    if (btn) btn.textContent = '↻ Spela igen';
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
