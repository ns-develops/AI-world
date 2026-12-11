// Panelen för ön No Website Finder: starta en sökning, granska företagen som CEO och se vad som skickats.
import { api, type NwfLead, type NwfState } from './api';

type Tab = 'search' | 'review' | 'sent' | 'declined';
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const date = (ts?: number) => (ts ? new Date(ts).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : '');
const TYPE: Record<string, string> = { ab: 'Aktiebolag', hb: 'Handelsbolag', enskild: 'Enskild firma', okänd: 'Okänd bolagsform' };
const NAMES: Record<string, string> = { finder: 'Lead Finder', researcher: 'Business Researcher', builder: 'Web Builder', ceo: 'CEO', mailer: 'Outreach Mailer' };
const WORKING: Record<string, string> = { researching: 'Business Researcher samlar info…', building: 'Web Builder bygger hemsidan…', drafting: 'Outreach Mailer skriver mejlet…', publishing: 'Skickar…' };

export class NwfPanel {
  private el: HTMLDivElement;
  private body: HTMLDivElement;
  private tabsEl: HTMLDivElement;
  private live = false;
  private open = false;
  private tab: Tab = 'search';
  private state: NwfState | null = null;
  private msg = '';
  private logs: { agent: string; text: string; ts: number }[] = [];

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'ideas-overlay nwf-overlay';
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="ideas-card nwf-card">
        <button type="button" class="ideas-close" aria-label="Stäng">✕</button>
        <h2>No Website Finder</h2>
        <div class="nwf-tabs"></div>
        <div class="nwf-body"></div>
      </div>`;
    this.body = this.el.querySelector('.nwf-body')!;
    this.tabsEl = this.el.querySelector('.nwf-tabs')!;
    this.el.querySelector('.ideas-close')!.addEventListener('click', () => this.hide());
    this.el.addEventListener('click', (e) => e.target === this.el && this.hide());
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.open && this.hide());
    root.append(this.el);
  }

  setLive(on: boolean) {
    this.live = on;
  }

  async show() {
    this.open = true;
    this.el.hidden = false;
    if (!this.live) {
      this.tabsEl.innerHTML = '';
      this.body.innerHTML = '<p class="ideas-muted">Logga in med din åtkomstkod uppe till höger för att låta agenterna jobba.</p>';
      return;
    }
    this.body.innerHTML = '<p class="ideas-muted">Hämtar…</p>';
    try {
      this.state = await api.nwfState();
      if (this.state.leads.some((l) => l.status === 'awaiting')) this.tab = 'review';
      this.render();
    } catch (err) {
      this.body.innerHTML = `<p class="ideas-muted">Kunde inte hämta: ${esc((err as Error).message)}</p>`;
    }
  }

  private hide() {
    this.open = false;
    this.el.hidden = true;
  }

  /** Uppdatering från servern (agenterna jobbar) */
  upsert(lead: NwfLead) {
    if (!this.state) return;
    const i = this.state.leads.findIndex((l) => l.id === lead.id);
    if (i >= 0) this.state.leads[i] = lead;
    else this.state.leads.unshift(lead);
    if (lead.status === 'declined' && !this.state.declined.some((d) => d.leadId === lead.id))
      this.state.declined.unshift({ leadId: lead.id, name: lead.name, email: lead.sentTo || lead.email || null, at: lead.declinedAt || Date.now(), via: '' });
    if (this.open && !this.editing()) this.render();
  }
  /** Agenternas meddelanden visas i en egen logg under Sök (inte i Animation Studios chatt) */
  log(agent: string, text: string) {
    this.logs.push({ agent, text, ts: Date.now() });
    this.logs = this.logs.slice(-40);
    if (this.open && this.tab === 'search' && !this.editing()) this.render();
  }
  remove(id: string) {
    if (!this.state) return;
    this.state.leads = this.state.leads.filter((l) => l.id !== id);
    if (this.open && !this.editing()) this.render();
  }
  /** Skriver man i ett fält ska listan inte ritas om under fingrarna */
  private editing() {
    const a = document.activeElement;
    return Boolean(a && this.el.contains(a) && /INPUT|TEXTAREA/.test(a.tagName));
  }

  private render() {
    const s = this.state!;
    const count = (f: (l: NwfLead) => boolean) => s.leads.filter(f).length;
    const tabs: [Tab, string][] = [
      ['search', 'Sök'],
      ['review', `Att godkänna${count((l) => l.status === 'awaiting') ? ` (${count((l) => l.status === 'awaiting')})` : ''}`],
      ['sent', 'Skickat'],
      ['declined', 'Tackat nej'],
    ];
    this.tabsEl.innerHTML = tabs.map(([t, label]) => `<button type="button" data-tab="${t}" class="${t === this.tab ? 'on' : ''}">${label}</button>`).join('');
    this.tabsEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab as Tab;
        this.msg = '';
        this.render();
      }),
    );
    const banner = s.testMode
      ? '<p class="nwf-banner">Testläge: påhittade företag och inga riktiga mejl. Lägg in GOOGLE_PLACES_API_KEY (och Resend) i Railway för att köra på riktigt.</p>'
      : !s.canSend
        ? '<p class="nwf-banner">Riktiga företag, men mejl skickas inte än – lägg in RESEND_API_KEY och NWF_MAIL_FROM i Railway.</p>'
        : '';
    const keyInfo = s.resendKey
      ? `<p class="ideas-muted">Resend-nyckel: ${s.resendKey.looksRight ? 'börjar med re_ ✓' : '<b>börjar inte med re_ – fel värde i RESEND_API_KEY</b>'} · ${s.resendKey.length} tecken</p>`
      : '<p class="ideas-muted">Ingen RESEND_API_KEY på servern.</p>';
    this.body.innerHTML = banner + (this.tab === 'search' ? keyInfo : '') + (this.msg ? `<p class="nwf-msg">${esc(this.msg)}</p>` : '') + this[this.tab]();
    this.bind();
  }

  private search() {
    const s = this.state!;
    const busy = s.leads.filter((l) => WORKING[l.status]);
    const failed = s.leads.filter((l) => l.status === 'failed').slice(0, 5);
    return `
      <form class="nwf-form">
        <label>Bransch<input name="category" required maxlength="60" placeholder="t.ex. frisör, bageri, rörmokare" /></label>
        <label>Stad<input name="city" required maxlength="60" placeholder="t.ex. Göteborg" /></label>
        <label>Max antal företag<input name="max" type="number" min="1" max="${s.limits.perRun}" value="${Math.min(5, s.limits.perRun)}" /></label>
        <button class="primary" type="submit"${busy.length ? ' disabled' : ''}>Hitta företag</button>
      </form>
      <p class="ideas-muted">Idag: ${s.usage.leads} av ${s.limits.leadsPerDay} företag · ${s.usage.mails} av ${s.limits.mailsPerDay} mejl</p>
      <p class="ideas-muted">Hemsidorna visas på ${esc(s.siteBase)}/företagsnamn${s.ftpReady ? ' · <button type="button" class="link" data-ftp="1">Testa FTP-anslutningen</button>' : ''}</p>
      ${busy.length ? `<h3>Agenterna jobbar</h3><ul class="nwf-list">${busy.map((l) => `<li><b>${esc(l.name)}</b><span>${WORKING[l.status]}</span></li>`).join('')}</ul>` : ''}
      ${this.logs.length ? `<h3>Agenterna</h3><ul class="nwf-log">${this.logs
        .slice()
        .reverse()
        .map((m) => `<li><b>${esc(NAMES[m.agent] || m.agent)}</b> ${esc(m.text)}</li>`)
        .join('')}</ul>` : ''}
      ${failed.length ? `<h3>Misslyckades</h3><ul class="nwf-list">${failed.map((l) => `<li><b>${esc(l.name)}</b><span>${esc(l.error)}</span> <button type="button" class="link" data-act="reject" data-id="${l.id}">Ta bort</button></li>`).join('')}</ul>` : ''}`;
  }

  private review() {
    const list = this.state!.leads.filter((l) => l.status === 'awaiting');
    if (!list.length) return '<p class="ideas-muted">Inget väntar på ditt godkännande. Starta en sökning under Sök.</p>';
    return list
      .map((l) => {
        const enskild = l.companyType === 'enskild';
        return `
        <article class="nwf-lead" data-id="${l.id}">
          <div class="nwf-head">
            <div><h3>${esc(l.name)}</h3><p class="ideas-muted">${esc(l.type || l.category)} · ${esc(l.address || l.city)}${l.phone ? ` · ${esc(l.phone)}` : ''}${l.rating ? ` · ⭐ ${l.rating} (${l.ratingCount})` : ''}</p></div>
            <span class="nwf-type ${enskild ? 'warn' : ''}">${TYPE[l.companyType || 'okänd']}</span>
          </div>
          ${l.summary ? `<p>${esc(l.summary)}</p>` : ''}
          ${l.error ? `<p class="error">${esc(l.error)}</p>` : ''}
          <div class="nwf-preview"><iframe src="${api.nwfPreviewUrl(l.id)}" title="Hemsida för ${esc(l.name)}" sandbox loading="lazy"></iframe></div>
          <p class="ideas-muted"><a href="${api.nwfPreviewUrl(l.id)}" target="_blank" rel="noopener">Öppna hemsidan i ny flik</a> · blir publik på ${esc(l.site?.url || '')} när du godkänner</p>
          <div class="nwf-rebuild"><input data-f="feedback" placeholder="Ändra hemsidan, t.ex. ”mörkare färger, lyft fram bokning”" /><button type="button" class="secondary" data-act="rebuild" data-id="${l.id}">Ändra hemsidan</button></div>
          <h4>Mejl</h4>
          <label>Till${l.emailSource ? ` <small>(hittad: ${esc(l.emailSource)})</small>` : ' <small>(ingen publicerad adress hittades – fyll i själv eller ring)</small>'}<input data-f="to" type="email" value="${esc(l.draft?.to || l.email || '')}" placeholder="namn@foretag.se" /></label>
          <label>Ämne<input data-f="subject" value="${esc(l.draft?.subject || '')}" /></label>
          <label>Text<textarea data-f="body" rows="7">${esc(l.draft?.body || '')}</textarea></label>
          <p class="ideas-muted">En länk för att tacka nej läggs till automatiskt sist i mejlet.</p>
          ${enskild ? '<label class="nwf-consent"><input type="checkbox" data-f="consent" /> Enskild firma: jag har fått samtycke att mejla dem</label>' : ''}
          <div class="nwf-actions">
            <button type="button" class="secondary" data-act="reject" data-id="${l.id}">Stryk</button>
            <button type="button" class="primary gold" data-act="approve" data-id="${l.id}">${this.state!.canSend && !l.test ? 'Godkänn & skicka' : 'Godkänn (testläge – skickas inte)'}</button>
          </div>
        </article>`;
      })
      .join('');
  }

  private sent() {
    const list = this.state!.leads.filter((l) => l.status === 'sent' || l.status === 'declined');
    if (!list.length) return '<p class="ideas-muted">Inga mejl skickade än.</p>';
    return `<ul class="nwf-list">${list
      .map((l) => {
        const chips = [
          `<span class="chip">${l.sentVia === 'resend' ? 'Skickat' : 'Test – ej skickat'} ${date(l.sentAt)}</span>`,
          l.clickedAt ? `<span class="chip ok">Klickat ${date(l.clickedAt)}</span>` : '',
          l.status === 'declined' ? `<span class="chip no">Tackat nej ${date(l.declinedAt)}</span>` : '',
        ].join('');
        return `<li><div><b>${esc(l.name)}</b><span>${esc(l.sentTo || '')} · <a href="${esc(l.site?.url || '')}" target="_blank" rel="noopener">hemsidan</a></span><div>${chips}</div></div>
          ${l.status !== 'declined' ? `<button type="button" class="link" data-act="decline" data-id="${l.id}">Markera som tackat nej</button>` : ''}</li>`;
      })
      .join('')}</ul>`;
  }

  private declined() {
    const list = this.state!.declined;
    if (!list.length) return '<p class="ideas-muted">Ingen har tackat nej.</p>';
    return `<p class="ideas-muted">De här kontaktas aldrig igen.</p><ul class="nwf-list">${list
      .map((d) => `<li><div><b>${esc(d.name)}</b><span>${esc(d.email || '')} · ${date(d.at)}${d.via ? ` · ${esc(d.via)}` : ''}</span></div></li>`)
      .join('')}</ul>`;
  }

  private bind() {
    const form = this.body.querySelector<HTMLFormElement>('.nwf-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form)) as Record<string, string>;
      const btn = form.querySelector('button')!;
      btn.disabled = true;
      try {
        const r = await api.nwfSearch(d.category, d.city, Number(d.max) || 5);
        this.msg = `Agenterna letar efter upp till ${r.max} företag – titta på ön! Företagen dyker upp under Att godkänna.`;
        this.state = await api.nwfState();
      } catch (err) {
        this.msg = (err as Error).message;
      }
      this.render();
    });
    this.body.querySelector<HTMLButtonElement>('[data-ftp]')?.addEventListener('click', async (e) => {
      const b = e.currentTarget as HTMLButtonElement;
      b.disabled = true;
      b.textContent = 'Testar…';
      try {
        const r = await api.nwfFtpTest();
        this.msg = `FTP fungerar! En testfil laddades upp${r.url ? `: ${r.url}` : ''}.`;
      } catch (err) {
        this.msg = `FTP fungerade inte: ${(err as Error).message}`;
      }
      this.render();
    });
    this.body.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = b.dataset.id!;
        const act = b.dataset.act as 'approve' | 'reject' | 'rebuild' | 'decline';
        const card = b.closest('.nwf-lead');
        const f = (n: string) => card?.querySelector<HTMLInputElement>(`[data-f="${n}"]`);
        if (act === 'reject' && b.dataset.confirm !== '1') {
          b.dataset.confirm = '1';
          b.textContent = 'Säker? Klicka igen';
          return;
        }
        const body =
          act === 'approve'
            ? { to: f('to')?.value, subject: f('subject')?.value, body: (card?.querySelector('[data-f="body"]') as HTMLTextAreaElement | null)?.value, consent: f('consent')?.checked }
            : act === 'rebuild'
              ? { feedback: f('feedback')?.value }
              : {};
        b.disabled = true;
        try {
          await api.nwfAction(id, act, body);
          this.msg = { approve: 'Godkänt!', reject: 'Företaget är struket.', rebuild: 'Hemsidan är uppdaterad.', decline: 'Markerat som tackat nej.' }[act];
          this.state = await api.nwfState();
          if (act === 'approve' && !this.state.leads.some((l) => l.status === 'awaiting')) this.tab = 'sent';
        } catch (err) {
          this.msg = (err as Error).message;
        }
        (document.activeElement as HTMLElement | null)?.blur();
        this.render();
      }),
    );
  }
}
