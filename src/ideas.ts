// Panelen som öppnas när man klickar på stenen på ön New Ideas: dagens förslag på sätt att tjäna pengar.
import { api, type IdeasResponse } from './api';

const CAT: Record<string, string> = { app: 'App', hemsida: 'Hemsida', 'ai-agent': 'AI-agent', annat: 'Annat' };
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class IdeasPanel {
  private el: HTMLDivElement;
  private body: HTMLDivElement;
  private live = false;

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'ideas-overlay';
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="ideas-card">
        <button type="button" class="ideas-close" aria-label="Stäng">✕</button>
        <h2>New Ideas</h2>
        <div class="ideas-body"></div>
      </div>`;
    this.body = this.el.querySelector('.ideas-body')!;
    this.el.querySelector('.ideas-close')!.addEventListener('click', () => this.hide());
    this.el.addEventListener('click', (e) => e.target === this.el && this.hide());
    window.addEventListener('keydown', (e) => e.key === 'Escape' && !this.el.hidden && this.hide());
    root.append(this.el);
  }

  /** Idéerna finns bara i Live-läget (åtkomstkod) */
  setLive(on: boolean) {
    this.live = on;
  }

  async show() {
    this.el.hidden = false;
    if (!this.live) {
      this.body.innerHTML = '<p class="ideas-muted">Logga in med din åtkomstkod uppe till höger för att se dagens idéer.</p>';
      return;
    }
    this.body.innerHTML = '<p class="ideas-muted">Hämtar dagens idéer… (första gången varje dag tar det en liten stund)</p>';
    try {
      this.render(await api.ideas());
    } catch (err) {
      this.body.innerHTML = `<p class="ideas-muted">Kunde inte hämta idéerna: ${esc((err as Error).message)}</p>`;
    }
  }

  private hide() {
    this.el.hidden = true;
  }

  private list(ideas: IdeasResponse['ideas']) {
    return ideas
      .map(
        (i) => `
        <article class="idea">
          <div class="idea-top"><span class="idea-cat cat-${esc(i.category)}">${CAT[i.category] || 'Annat'}</span><span class="idea-effort">Insats: ${esc(i.effort)}</span></div>
          <h3>${esc(i.title)}</h3>
          <p>${esc(i.pitch)}</p>
          <p class="idea-money"><b>Så tjänar den pengar:</b> ${esc(i.money)}</p>
          ${i.scale ? `<p class="idea-money"><b>Därför kan den bli stor:</b> ${esc(i.scale)}</p>` : ''}
          ${i.risk ? `<p class="idea-risk"><b>Största risken:</b> ${esc(i.risk)}</p>` : ''}
          ${i.firstSteps.length ? `<ol>${i.firstSteps.map((st) => `<li>${esc(st)}</li>`).join('')}</ol>` : ''}
        </article>`,
      )
      .join('');
  }

  private render(r: IdeasResponse) {
    const pretty = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('sv-SE', { weekday: 'long', day: 'numeric', month: 'long' });
    this.body.innerHTML = `
      <p class="ideas-muted">${r.example ? 'Exempelidéer – riktiga idéer kräver Claude API på servern.' : `Dagens idéer · ${pretty(r.date)}`}</p>
      ${r.ideas.length ? this.list(r.ideas) : '<p class="ideas-muted">Inga idéer idag än.</p>'}
      ${r.history.length ? `<details class="ideas-history"><summary>Tidigare dagar</summary>${r.history
        .map((h) => `<h4>${pretty(h.date)}</h4>${this.list(h.ideas)}`)
        .join('')}</details>` : ''}`;
  }
}
