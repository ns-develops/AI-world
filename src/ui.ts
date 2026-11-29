import { AGENTS, FORMAT_LABEL, STATUS_LABEL } from './agents';
import { access, api } from './api';
import { drawPoster, playScenes, recordScenes } from './scenes';
import type { AgentId, Job, State, YoutubeStatus } from './types';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Standardfigurer när man väljer dialog utan egen rollista (rösterna tas från de röst-ID som redan finns på servern) */
const DEFAULT_CAST = {
  barn: [
    { name: 'Pixel', description: 'liten rund rosa robot med hjärta på bröstet, stora lysande ögon och en kort antenn' },
    { name: 'Bolt', description: 'nyfiken lila bläckfisk med runda glasögon som ställer många frågor' },
    { name: 'Bippi', description: 'klok gammal brun uggla med grön sjal som förklarar saker lugnt' },
  ],
  vuxna: [
    { name: 'Nova', description: 'smart silverfärgad robotguide med blått visir och lugn röst' },
    { name: 'Max', description: 'skeptisk och rolig ung man i huvtröja som ifrågasätter allt' },
    { name: 'Dr. Lind', description: 'erfaren forskare med glasögon och labbrock som förklarar fakta' },
  ],
};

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
  private youtube: YoutubeStatus | null = null;
  private recording: { cancel: () => void } | null = null;

  constructor(root: HTMLElement) {
    root.innerHTML = `
      <header class="topbar">
        <div class="brand">🌍 <b>AI-World</b></div>
        <div class="pill" id="mode">ansluter…</div>
        <button class="pill approve-pill" id="pending" hidden><span></span> väntar på dig</button>
        <form class="access" id="access" hidden autocomplete="off">
          <input type="password" name="code" placeholder="Åtkomstkod" aria-label="Åtkomstkod" autocomplete="off" />
          <button type="submit">Lås upp</button>
          <span class="access-error" id="access-error"></span>
        </form>
        <button class="pill lock-pill" id="lock" hidden>🔓 Live · Lås</button>
        <button class="pill yt-pill" id="yt" hidden></button>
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
              <input type="hidden" name="audience" value="barn" />
              <label>Format
                <select name="format"><option value="short">Shorts</option></select>
              </label>
              <label>Språk
                <select name="language"><option value="sv">Svenska</option><option value="en">English</option></select>
              </label>
            </div>
            <details class="real-only cast" hidden>
              <summary>Rollista <small>(1–3 figurer som pratar med varandra – sparas per serie)</small></summary>
              ${[1, 2, 3]
                .map(
                  (n) => `<div class="cast-row">
                <input name="castName${n}" maxlength="30" placeholder="Namn, t.ex. ${['Pixel', 'Bolt', 'Bippi'][n - 1]}" />
                <input name="castDesc${n}" maxlength="200" placeholder="${['liten rosa robot med hjärta på bröstet', 'nyfiken bläckfisk med runda glasögon', 'klok gammal uggla med sjal'][n - 1]}" />
                <input name="castVoice${n}" maxlength="40" placeholder="Röst-ID (tomt = dina röster)" />
              </div>`,
                )
                .join('')}
              <p class="hint">Figurerna pratar med varandra. Lämnar du rollistan tom används standardfigurerna.</p>
            </details>
            <label class="real-only" hidden>Bild
              <select name="clipSource">
                <option value="animation">Animation i kod</option>
                <option value="runway">AI-klipp</option>
              </select>
            </label>
            <label>Ämne <small>(valfritt – annars hittar Research Agent ett)</small>
              <input name="topic" maxlength="200" placeholder="t.ex. Varför har zebror ränder?" />
            </label>
            <button class="primary" type="submit">▶ Starta produktion</button>
            <p class="error" id="form-error"></p>
            <p class="legal"><a href="/privacy.html" target="_blank">Integritet</a> · <a href="/terms.html" target="_blank">Villkor</a></p>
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
          // Bara ett läge: figurerna pratar med varandra. Tom rollista = standardfigurerna.
          ...(this.real ? { clipSource: data.clipSource, voiceMode: 'dialog' as const, cast: this.readCast(data).length ? this.readCast(data) : DEFAULT_CAST[data.audience === 'barn' ? 'barn' : 'vuxna'] } : {}),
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
    const seriesInput = form.elements.namedItem('series') as HTMLInputElement;
    const fillCast = () => this.prefillCast(form, seriesInput.value);
    seriesInput.addEventListener('change', fillCast);
    fillCast(); // standardfigurerna från början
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
    this.els.yt = root.querySelector<HTMLElement>('#yt')!;
    this.els.yt.addEventListener('click', async () => {
      if (!this.youtube?.configured) {
        this.toast('YouTube är inte inställt på servern än (YOUTUBE_CLIENT_ID och YOUTUBE_CLIENT_SECRET)');
        return;
      }
      if (!this.youtube.connected) {
        location.href = api.youtubeConnectUrl();
        return;
      }
      if (this.els.yt.dataset.confirm !== '1') {
        this.els.yt.dataset.confirm = '1';
        this.els.yt.textContent = 'Koppla från YouTube?';
        setTimeout(() => {
          this.els.yt.dataset.confirm = '';
          this.setYoutube(this.youtube ?? undefined);
        }, 3500);
        return;
      }
      await api.youtubeDisconnect().catch((e) => this.toast((e as Error).message));
    });
  }

  renderAccess() {
    this.els.access.hidden = !(access.canUnlock && !access.unlocked);
    this.els.lock.hidden = !access.unlocked;
  }

  setYoutube(status?: YoutubeStatus) {
    this.youtube = status ?? null;
    const el = this.els.yt;
    el.hidden = !this.real || !status;
    if (!status) return;
    el.dataset.confirm = '';
    el.classList.toggle('connected', status.connected);
    el.textContent = status.connected ? `▶ YouTube: ${status.channelTitle || 'ansluten'}` : '▶ Anslut YouTube';
    if (this.openJobId) this.openJob(this.openJobId);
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
      this.setYoutube(state.youtube);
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
    if (job.status === 'awaiting_approval' && prev?.status !== 'awaiting_approval') this.toast(`"${job.script?.title}" väntar på ditt godkännande`);
  }

  private readCast(data: Record<string, string>) {
    return [1, 2, 3]
      .map((n) => ({ name: (data[`castName${n}`] || '').trim(), description: (data[`castDesc${n}`] || '').trim(), voiceId: (data[`castVoice${n}`] || '').trim() }))
      .filter((c) => c.name);
  }

  /** Samma serie = samma rollista: fyll i figurerna från seriens senaste avsnitt. */
  private prefillCast(form: HTMLFormElement, series: string) {
    const audience = (form.elements.namedItem('audience') as HTMLInputElement).value;
    const last = [...this.jobs.values()]
      .filter((j) => j.series.toLowerCase() === series.trim().toLowerCase() && j.audience === audience && j.cast?.length)
      .sort((a, b) => b.createdAt - a.createdAt)[0];
    const field = (n: number, f: string) => form.elements.namedItem(`cast${f}${n}`) as HTMLInputElement;
    if (!last?.cast) {
      // Ingen tidigare rollista för serien: visa standardfigurerna – men skriv inte över egna figurer
      const defaults = [...DEFAULT_CAST.barn, ...DEFAULT_CAST.vuxna].map((c) => c.name);
      const own = [1, 2, 3].some((n) => field(n, 'Name').value.trim() && !defaults.includes(field(n, 'Name').value.trim()));
      if (own) return;
      [1, 2, 3].forEach((n) => {
        const c = DEFAULT_CAST[audience === 'barn' ? 'barn' : 'vuxna'][n - 1];
        field(n, 'Name').value = c?.name || '';
        field(n, 'Desc').value = c?.description || '';
        field(n, 'Voice').value = '';
      });
      return;
    }
    [1, 2, 3].forEach((n) => {
      const c = last.cast![n - 1];
      (form.elements.namedItem(`castName${n}`) as HTMLInputElement).value = c?.name || '';
      (form.elements.namedItem(`castDesc${n}`) as HTMLInputElement).value = c?.description || '';
      (form.elements.namedItem(`castVoice${n}`) as HTMLInputElement).value = c?.voiceId || '';
    });
    this.toast(`Rollistan för "${last.series}" är ifylld`);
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
    if (job && !['awaiting_approval', 'failed', 'published'].includes(job.status)) return;
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.textContent = 'Radera?';
      btn.classList.add('confirm');
      setTimeout(() => {
        if (btn.isConnected && btn.dataset.confirm === '1') {
          btn.dataset.confirm = '';
          btn.textContent = '✕';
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
          ${['awaiting_approval', 'failed', 'published'].includes(j.status) ? `<button type="button" class="delete-job" data-id="${j.id}" aria-label="Radera avsnittet" title="Radera">✕</button>` : ''}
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
        <p class="eyebrow">${esc(job.series)} · ${job.audience === 'barn' ? 'Barn' : 'Vuxna'} · ${esc(FORMAT_LABEL[job.format] || job.format)}${job.clipSource === 'runway' ? ' · <span class="runway-tag">Runway AI-klipp</span>' : ''}${job.voiceMode === 'dialog' ? ' · Dialog' : ''}${job.cast?.length ? ` · ${esc(job.cast.map((c) => c.name).join(', '))}` : ''} · ${esc(STATUS_LABEL[job.status] || job.status)}</p>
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
          <ol class="scenes">${s.scenes
            .map(
              (sc) => `<li>${sc.lines?.length ? sc.lines.map((l) => `<p><b>${esc(l.speaker)}:</b> ${esc(l.text)}</p>`).join('') : `<p>${esc(sc.narration)}</p>`}
              <small>${sc.characters?.length ? `👥 ${esc(sc.characters.join(', '))} · ` : ''}${esc(sc.visual)}</small></li>`,
            )
            .join('')}</ol>
          <p class="hint">Outro: ${esc(s.outro)}</p>` : ''}
        ${job.research ? `
          <details><summary>Research & källor</summary>
            <p><b>Vinkel:</b> ${esc(job.research.angle)}</p>
            <ul>${job.research.facts.map((f) => `<li>${esc(f.claim)} <small>– ${esc(f.source)}</small></li>`).join('')}</ul>
          </details>` : ''}
        ${job.videoFile && !awaiting ? `<p class="files">🎞 Videofil: <a href="${api.fileUrl(job.id, job.videoFile)}">Ladda ner</a> (${((job.videoBytes || 0) / 1024 / 1024).toFixed(1)} MB)</p>` : ''}
        ${job.video ? `<p class="files">Filer: ${['storyboard.json', 'clips.json', 'subtitles.srt', 'voiceover.txt', ...(job.video.audioFile ? [job.video.audioFile] : []), ...(job.publish ? ['youtube-metadata.json'] : [])]
          .map((f) => `<a href="${api.fileUrl(job.id, f)}" target="_blank">${f}</a>`).join(' · ')}</p>` : ''}
        ${job.publish ? (job.publish.uploaded
          ? `<p class="done">📡 Uppladdad till YouTube som <b>${job.publish.privacyStatus === 'public' ? 'offentlig' : 'privat'}</b> video${job.publish.channelTitle ? ` på ${esc(job.publish.channelTitle)}` : ''}. <a href="${esc(job.publish.url)}" target="_blank" rel="noopener">Öppna videon</a>${job.publish.privacyStatus === 'public' ? '' : ' – gör den publik i YouTube Studio när du vill.'}${job.audience === 'barn' ? ' Markerad som Made for Kids.' : ''}</p>`
          : `<p class="done">📡 Metadata klar, men inget laddades upp: ${esc(job.publish.reason || 'YouTube är inte anslutet')}.</p>
            ${this.real && job.status === 'published' ? (this.willUpload(job)
              ? `<div class="decision"><p class="hint" id="record-status"></p><select id="retry-privacy" class="privacy" aria-label="Synlighet på YouTube"><option value="private">Privat</option><option value="public">Offentlig</option></select> <button class="primary gold" id="retry-upload">📡 Ladda upp till YouTube nu</button><p class="error" id="retry-error"></p></div>`
              : `<p class="hint">${!this.youtube?.connected ? 'Anslut YouTube uppe till höger, öppna avsnittet igen och ladda upp därifrån.' : 'Uppladdning kräver ElevenLabs-röst.'}</p>`) : ''}`) : ''}
        ${awaiting && this.real && job.video ? `
          <div class="videofile">
            <h3>Videofil för YouTube</h3>
            ${!this.youtube?.connected
              ? '<p class="hint">Anslut YouTube uppe till höger, så laddar YouTube Publisher upp videon automatiskt när du godkänner.</p>'
              : !job.video.audioFile
                ? '<p class="hint">Uppladdning kräver ElevenLabs-röst (ELEVENLABS_API_KEY och röst-ID).</p>'
                : `<p class="hint">När du klickar Godkänn skapas videofilen automatiskt (tar ca ${job.video.durationSec} s – låt fliken vara öppen) och laddas upp som privat eller offentlig video – välj nedan${this.youtube.channelTitle ? ` till ${esc(this.youtube.channelTitle)}` : ''}.</p>`}
            ${job.videoFile ? `<p>✓ Videofil klar (${((job.videoBytes || 0) / 1024 / 1024).toFixed(1)} MB) · <a href="${api.fileUrl(job.id, job.videoFile)}">Ladda ner</a></p>` : ''}
            <p class="hint" id="record-status"></p>
          </div>` : ''}
        ${awaiting ? `
          <div class="decision">
            <textarea id="feedback" rows="2" placeholder="Vad ska ändras? (krävs för att begära ändringar)"></textarea>
            <div class="row">
              <button class="secondary" id="changes">↩ Begär ändringar</button>
              ${this.willUpload(job) ? `<select id="privacy" class="privacy" aria-label="Synlighet på YouTube"><option value="private">Privat</option><option value="public">Offentlig</option></select>` : ''}
              <button class="primary gold" id="approve">${this.willUpload(job) ? 'Godkänn & ladda upp till YouTube' : 'Godkänn'}</button>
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
      const buttons = m.querySelectorAll<HTMLButtonElement>('.decision button');
      try {
        // Ska videon till YouTube och videofilen saknas? Då skapas den automatiskt först.
        if (this.willUpload(job) && !job.videoFile) {
          buttons.forEach((b) => (b.disabled = true));
          await this.record(job);
        }
        const privacy = (m.querySelector<HTMLSelectElement>('#privacy')?.value === 'public' ? 'public' : 'private') as 'private' | 'public';
        await api.approve(job.id, privacy);
        const uploading = this.willUpload(job);
        this.closeModal();
        if (uploading) this.toast(`YouTube Publisher laddar upp videon som ${privacy === 'public' ? 'offentlig' : 'privat'} 📡`);
      } catch (e) {
        err!.textContent = (e as Error).message;
        buttons.forEach((b) => (b.disabled = false));
      }
    });
    m.querySelector('#retry-upload')?.addEventListener('click', async (ev) => {
      const btn = ev.currentTarget as HTMLButtonElement;
      const rerr = m.querySelector<HTMLElement>('#retry-error');
      btn.disabled = true;
      try {
        if (!job.videoFile) await this.record(job);
        const privacy = (m.querySelector<HTMLSelectElement>('#retry-privacy')?.value === 'public' ? 'public' : 'private') as 'private' | 'public';
        await api.retryUpload(job.id, privacy);
        this.closeModal();
        this.toast(`YouTube Publisher laddar upp videon som ${privacy === 'public' ? 'offentlig' : 'privat'} 📡`);
      } catch (e) {
        rerr!.textContent = (e as Error).message;
        btn.disabled = false;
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

  /** Laddas videon upp till YouTube när man godkänner? */
  private willUpload(job: Job) {
    return this.real && Boolean(this.youtube?.connected) && Boolean(job.video?.audioFile);
  }

  /** Skapar videofilen i webbläsaren och sparar den på servern. */
  private async record(job: Job) {
    if (!job.video?.audioFile) throw new Error('Videon saknar röst');
    this.player?.stop();
    const statusEl = this.els.modal.querySelector<HTMLElement>('#record-status');
    let rec: ReturnType<typeof recordScenes>;
    try {
      rec = recordScenes(job, api.fileUrl(job.id, job.video.audioFile), (file) => api.clipUrl(job.id, file), (f) => {
        if (statusEl) statusEl.textContent = `Skapar videofilen… ${Math.round(f * 100)} %`;
      });
    } catch (err) {
      throw new Error(`Webbläsaren kunde inte skapa videofilen: ${(err as Error).message}`);
    }
    this.recording = rec;
    try {
      const blob = await rec.done;
      if (statusEl) statusEl.textContent = `Sparar videofilen (${(blob.size / 1024 / 1024).toFixed(1)} MB)…`;
      job.videoFile = (await api.uploadVideo(job.id, blob)).videoFile;
      if (statusEl) statusEl.textContent = 'Videofilen är klar ✓';
    } finally {
      this.recording = null;
    }
  }

  private closeModal() {
    this.recording?.cancel();
    this.recording = null;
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
