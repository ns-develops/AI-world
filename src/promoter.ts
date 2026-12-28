// Panelen för Outreach and Campaigns: kampanjer, sökning efter mottagare, godkännande och skickade mejl.
import { api, type PromoCampaign, type PromoLead, type PromoState } from './api';

type Tab = 'search' | 'review' | 'sent' | 'campaigns' | 'declined';
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const date = (ts?: number) => (ts ? new Date(ts).toLocaleString('sv-SE', { dateStyle: 'short', timeStyle: 'short' }) : '');
const NAMES: Record<string, string> = { finder: 'Prospect Finder', researcher: 'Contact Researcher', writer: 'Copywriter', ceo: 'CEO', mailer: 'Campaign Mailer' };
const WORKING: Record<string, string> = { researching: 'Contact Researcher kontrollerar…', drafting: 'Copywriter fyller i mejlet…', sending: 'Skickar…' };

export class PromoterPanel {
  private el: HTMLDivElement;
  private body: HTMLDivElement;
  private tabsEl: HTMLDivElement;
  private live = false;
  private open = false;
  private tab: Tab = 'search';
  private state: PromoState | null = null;
  private msg = '';
  private editing: PromoCampaign | null = null;
  private logs: { agent: string; text: string }[] = [];

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'ideas-overlay nwf-overlay';
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="ideas-card nwf-card promo-card">
        <button type="button" class="ideas-close" aria-label="Stäng">✕</button>
        <h2>Outreach and Campaigns</h2>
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
      this.body.innerHTML = '<p class="ideas-muted">Logga in med din åtkomstkod uppe till höger för att köra kampanjer.</p>';
      return;
    }
    this.body.innerHTML = '<p class="ideas-muted">Hämtar…</p>';
    try {
      const st = await api.promoState();
      if (!st || !Array.isArray(st.leads) || !Array.isArray(st.campaigns))
        throw new Error('Servern svarade inte som väntat. Kontrollera att Railway är igång och har deployat klart, och försök igen.');
      this.state = { ...st, declined: st.declined || [], senders: st.senders || [] };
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

  upsert(lead: PromoLead) {
    if (!this.state) return;
    const i = this.state.leads.findIndex((l) => l.id === lead.id);
    if (i >= 0) this.state.leads[i] = lead;
    else this.state.leads.unshift(lead);
    if (this.open && !this.typing()) this.render();
  }
  remove(id: string) {
    if (!this.state) return;
    this.state.leads = this.state.leads.filter((l) => l.id !== id);
    if (this.open && !this.typing()) this.render();
  }
  log(agent: string, text: string) {
    this.logs = [...this.logs, { agent, text }].slice(-40);
    if (this.open && this.tab === 'search' && !this.typing()) this.render();
  }
  private typing() {
    const a = document.activeElement;
    return Boolean(a && this.el.contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName));
  }

  private render() {
    const s = this.state!;
    const waiting = s.leads.filter((l) => l.status === 'awaiting').length;
    const tabs: [Tab, string][] = [
      ['search', 'Sök'],
      ['review', `Att godkänna${waiting ? ` (${waiting})` : ''}`],
      ['sent', 'Skickat'],
      ['campaigns', 'Kampanjer'],
      ['declined', 'Tackat nej'],
    ];
    this.tabsEl.innerHTML = tabs.map(([t, l]) => `<button type="button" data-tab="${t}" class="${t === this.tab ? 'on' : ''}">${l}</button>`).join('');
    this.tabsEl.querySelectorAll<HTMLButtonElement>('button').forEach((b) =>
      b.addEventListener('click', () => {
        this.tab = b.dataset.tab as Tab;
        this.msg = '';
        this.editing = null;
        this.render();
      }),
    );
    const banner = s.testMode
      ? '<p class="nwf-banner">Testläge: påhittade mottagare och inga riktiga mejl.</p>'
      : !s.canSend
        ? '<p class="nwf-banner">Riktiga mottagare, men mejl skickas inte än – lägg in RESEND_API_KEY och NWF_MAIL_FROM i Railway.</p>'
        : '';
    this.body.innerHTML = banner + (this.msg ? `<p class="nwf-msg">${esc(this.msg)}</p>` : '') + this[this.tab]();
    this.bind();
  }

  private search() {
    const s = this.state!;
    const busy = s.leads.filter((l) => WORKING[l.status]);
    return `
      <form class="nwf-form promo-form">
        <label>Kampanj<select name="campaign">${s.campaigns.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
        <label>Typ av företag <small>(tomt = kampanjens målgrupp)</small><input name="type" maxlength="60" placeholder="t.ex. hotell, restaurang, frisör" /></label>
        <label>Stad eller område <small>(tomt = hela Sverige)</small><input name="city" maxlength="60" placeholder="t.ex. Göteborg eller Majorna" /></label>
        <label>Max antal<input name="max" type="number" min="1" max="${s.limits.perRun}" value="${Math.min(5, s.limits.perRun)}" /></label>
        <button class="primary" type="submit"${busy.length ? ' disabled' : ''}>Hitta mottagare</button>
      </form>
      <p class="ideas-muted">Idag: ${s.usage.leads} av ${s.limits.leadsPerDay} mottagare · ${s.usage.mails} av ${s.limits.mailsPerDay} mejl. Agenterna tar bara med e-postadresser som organisationen själv har publicerat.</p>
      ${busy.length ? `<h3>Agenterna jobbar</h3><ul class="nwf-list">${busy.map((l) => `<li><b>${esc(l.name)}</b><span>${WORKING[l.status]}</span></li>`).join('')}</ul>` : ''}
      ${this.logs.length ? `<h3>Agenterna</h3><ul class="nwf-log">${this.logs.slice().reverse().map((m) => `<li><b>${esc(NAMES[m.agent] || m.agent)}</b> ${esc(m.text)}</li>`).join('')}</ul>` : ''}`;
  }

  private review() {
    const list = this.state!.leads.filter((l) => l.status === 'awaiting');
    if (!list.length) return '<p class="ideas-muted">Inget väntar på ditt godkännande. Starta en sökning under Sök.</p>';
    return list
      .map(
        (l) => `
        <article class="nwf-lead" data-id="${l.id}">
          <div class="nwf-head">
            <div><h3>${esc(l.name)}</h3><p class="ideas-muted">${esc(l.address || l.city)}${l.website ? ` · <a href="${esc(l.website)}" target="_blank" rel="noopener">hemsida</a>` : ''}</p></div>
            <span class="nwf-type">${esc(l.campaignName)}</span>
          </div>
          ${l.note ? `<p>${esc(l.note)}</p>` : ''}
          ${l.error ? `<p class="error">${esc(l.error)}</p>` : ''}
          <label>Till${l.emailSource ? ` <small>(hittad: ${esc(l.emailSource)})</small>` : ' <small>(ingen publicerad adress hittades – fyll i själv)</small>'}<input data-f="to" type="email" value="${esc(l.draft?.to || l.email || '')}" placeholder="styrelsen@brf.se" /></label>
          <label>Ämne<input data-f="subject" value="${esc(l.draft?.subject || '')}" /></label>
          <label>Text<textarea data-f="body" rows="12">${esc(l.draft?.body || '')}</textarea></label>
          <p class="ideas-muted">En länk för att tacka nej läggs till automatiskt sist i mejlet.</p>
          <div class="nwf-actions">
            <button type="button" class="secondary" data-act="reject" data-id="${l.id}">Stryk</button>
            <button type="button" class="primary gold" data-act="approve" data-id="${l.id}">${this.state!.canSend && !l.test ? 'Godkänn & skicka' : 'Godkänn (testläge – skickas inte)'}</button>
          </div>
        </article>`,
      )
      .join('');
  }

  private sent() {
    const list = this.state!.leads.filter((l) => l.status === 'sent' || l.status === 'declined');
    if (!list.length) return '<p class="ideas-muted">Inga mejl skickade än.</p>';
    return `<ul class="nwf-list">${list
      .map((l) => {
        const chips = [
          `<span class="chip">${l.sentVia === 'resend' ? 'Skickat' : 'Test – ej skickat'} ${date(l.sentAt)}</span>`,
          `<span class="chip">${esc(l.campaignName)}</span>`,
          l.status === 'declined' ? `<span class="chip no">Tackat nej ${date(l.declinedAt)}</span>` : '',
        ].join('');
        return `<li><div><b>${esc(l.name)}</b><span>${esc(l.sentTo || '')}</span><div>${chips}</div></div>
          ${l.status !== 'declined' ? `<button type="button" class="link" data-act="decline" data-id="${l.id}">Markera som tackat nej</button>` : ''}</li>`;
      })
      .join('')}</ul>`;
  }

  /** Valen i Avsändare – avregistreringslänken i mejlet följer avsändarens domän */
  private senderOptions(current: string) {
    const s = this.state!;
    const list = (s.senders || []).filter((x) => x.from !== s.defaultFrom);
    if (current && current !== s.defaultFrom && !list.some((x) => x.from === current)) list.push({ from: current, optout: '' });
    const def = (s.senders || []).find((x) => x.from === s.defaultFrom);
    const opt = (value: string, label: string) => `<option value="${esc(value)}"${value === (current === s.defaultFrom ? '' : current || '') ? ' selected' : ''}>${esc(label)}</option>`;
    return [
      opt('', `${s.defaultFrom || 'Standard'}${def ? ` · avregistrering: ${def.optout}` : ''}`),
      ...list.map((x) => opt(x.from, x.optout ? `${x.from} · avregistrering: ${x.optout}` : x.from)),
    ].join('');
  }

  private campaigns() {
    const s = this.state!;
    if (this.editing) {
      const c = this.editing;
      return `
        <form class="promo-edit">
          <label>Namn<input name="name" required maxlength="80" value="${esc(c.name)}" placeholder="t.ex. Bokningssystem för BRF" /></label>
          <label>Målgrupp (vad agenten letar efter)<input name="target" required maxlength="80" value="${esc(c.target)}" placeholder="t.ex. bostadsrättsförening" /></label>
          <label>Beskrivning av målgruppen<input name="targetDescription" maxlength="200" value="${esc(c.targetDescription)}" placeholder="t.ex. BRF – helst styrelsens e-post" /></label>
          <label>Ämnesrad<input name="subject" required maxlength="150" value="${esc(c.subject)}" /></label>
          <label>Mejltext <small>({namn} och {stad} fylls i automatiskt)</small><textarea name="body" rows="14" required>${esc(c.body)}</textarea></label>
          <label>Avsändare <small>(domänen måste vara verifierad i Resend)</small><select name="from">${this.senderOptions(c.from)}</select></label>
          <label>Svarsadress <small>(valfri)</small><input name="replyTo" type="email" maxlength="120" value="${esc(c.replyTo)}" placeholder="natalie@creativetech.se" /></label>
          <div class="nwf-actions">
            <button type="button" class="secondary" data-cancel="1">Avbryt</button>
            <button type="submit" class="primary">Spara kampanj</button>
          </div>
        </form>`;
    }
    return `
      <ul class="nwf-list">${s.campaigns
        .map(
          (c) => `<li><div><b>${esc(c.name)}</b><span>Målgrupp: ${esc(c.target)} · Ämne: ${esc(c.subject)}${c.from ? ` · Från: ${esc(c.from)}` : ''}</span></div>
          <div><button type="button" class="link" data-edit="${esc(c.id)}">Redigera</button> <button type="button" class="link" data-del="${esc(c.id)}">Ta bort</button></div></li>`,
        )
        .join('')}</ul>
      <button type="button" class="primary" data-new="1">+ Ny kampanj</button>`;
  }

  private declined() {
    const list = this.state!.declined;
    if (!list.length) return '<p class="ideas-muted">Ingen har tackat nej.</p>';
    return `<p class="ideas-muted">De här kontaktas aldrig igen, i någon kampanj.</p><ul class="nwf-list">${list
      .map((d) => `<li><div><b>${esc(d.name)}</b><span>${esc(d.email || '')} · ${date(d.at)}${d.campaign ? ` · ${esc(d.campaign)}` : ''}${d.via ? ` · ${esc(d.via)}` : ''}</span></div></li>`)
      .join('')}</ul>`;
  }

  private async refresh(msg: string) {
    this.msg = msg;
    this.state = await api.promoState();
    (document.activeElement as HTMLElement | null)?.blur();
    this.render();
  }

  private bind() {
    const form = this.body.querySelector<HTMLFormElement>('.promo-form');
    form?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(form)) as Record<string, string>;
      form.querySelector('button')!.disabled = true;
      try {
        const r = await api.promoSearch(d.campaign, d.city, Number(d.max) || 5, d.type);
        await this.refresh(`Agenterna letar efter upp till ${r.max} mottagare – titta på ön! Mejlen dyker upp under Att godkänna.`);
      } catch (err) {
        await this.refresh((err as Error).message);
      }
    });

    const edit = this.body.querySelector<HTMLFormElement>('.promo-edit');
    edit?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(edit)) as Record<string, string>;
      try {
        await api.promoSaveCampaign({ ...d, id: this.editing?.id || undefined });
        this.editing = null;
        await this.refresh('Kampanjen är sparad.');
      } catch (err) {
        this.msg = (err as Error).message;
        this.render();
      }
    });
    this.body.querySelector('[data-cancel]')?.addEventListener('click', () => {
      this.editing = null;
      this.render();
    });
    this.body.querySelector('[data-new]')?.addEventListener('click', () => {
      this.editing = { id: '', name: '', target: '', targetDescription: '', subject: '', body: 'Hej!\n\n\n\nMed vänliga hälsningar,\nNatalie\nCreative Tech', from: '', replyTo: '' };
      this.render();
    });
    this.body.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => {
        this.editing = { ...this.state!.campaigns.find((c) => c.id === b.dataset.edit)! };
        this.render();
      }),
    );
    this.body.querySelectorAll<HTMLButtonElement>('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (b.dataset.confirm !== '1') {
          b.dataset.confirm = '1';
          b.textContent = 'Säker? Klicka igen';
          return;
        }
        try {
          await api.promoDeleteCampaign(b.dataset.del!);
          await this.refresh('Kampanjen är borttagen.');
        } catch (err) {
          await this.refresh((err as Error).message);
        }
      }),
    );

    this.body.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((b) =>
      b.addEventListener('click', async () => {
        const id = b.dataset.id!;
        const act = b.dataset.act as 'approve' | 'reject' | 'decline';
        const card = b.closest('.nwf-lead');
        if (act === 'reject' && b.dataset.confirm !== '1') {
          b.dataset.confirm = '1';
          b.textContent = 'Säker? Klicka igen';
          return;
        }
        const val = (n: string) => card?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-f="${n}"]`)?.value;
        const body = act === 'approve' ? { to: val('to'), subject: val('subject'), body: val('body') } : {};
        b.disabled = true;
        try {
          await api.promoAction(id, act, body);
          if (act === 'approve' && !this.state!.leads.some((l) => l.id !== id && l.status === 'awaiting')) this.tab = 'sent';
          await this.refresh({ approve: 'Godkänt!', reject: 'Mottagaren är struken.', decline: 'Markerat som tackat nej.' }[act]);
        } catch (err) {
          await this.refresh((err as Error).message);
        }
      }),
    );
  }
}
