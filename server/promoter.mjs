// Outreach and Campaigns: kampanjer där agenterna hittar mottagare (t.ex. bostadsrättsföreningar),
// tar fram en publicerad kontaktadress, fyller i kampanjens mejlmall – och du godkänner varje mejl.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.mjs';
import { emit } from './bus.mjs';
import { toHtml } from './mailhtml.mjs';
import { askClaudeJson } from './claude.mjs';

const dir = () => path.join(config.outputDir, 'promoter');
const dbFile = () => path.join(dir(), 'promoter.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });

const resendKey = () => (process.env.RESEND_API_KEY || '').trim().replace(/^["']|["']$/g, '');
const defaultFrom = () => process.env.PROMO_MAIL_FROM || process.env.NWF_MAIL_FROM || '';
const mailBcc = () => process.env.NWF_MAIL_BCC || '';
const serverBase = () => (process.env.PUBLIC_URL || `http://localhost:${config.port}`).replace(/\/$/, '');
const maxPerRun = () => Math.min(10, Math.max(1, Number(process.env.PROMO_MAX_PER_RUN || 5)));
const maxLeadsPerDay = () => Number(process.env.PROMO_DAILY_LEADS || 20);
const maxMailsPerDay = () => Number(process.env.PROMO_DAILY_EMAILS || 20);
/** Testläge: påhittade mottagare och inga riktiga mejl (utan Claude, eller PROMO_TEST_MODE=true) */
export const testMode = () => process.env.PROMO_TEST_MODE === 'true' || !config.useClaude;
const canSend = () => Boolean(resendKey() && defaultFrom()) && !testMode();

const BRF_TEMPLATE = `Hej!

Jag undersöker just nu möjligheten att utveckla ett enkelt och modernt bokningssystem för bostadsrättsföreningar, med målet att förenkla vardagen för både styrelsen och de boende.

Tanken är att samla flera funktioner på ett och samma ställe, exempelvis:

• Bokning av tvättstuga direkt via mobilen.
• Översikt över lediga tider och kommande bokningar.
• Enkel avbokning och ombokning.
• Aviseringar och påminnelser inför bokade tvättpass.
• Möjlighet att på sikt lägga till felanmälan och bokning av gästlägenhet.

Målet är att minska administrationen, slippa papperslappar och göra det enklare för medlemmarna att hantera sina bokningar digitalt.

Jag tänker mig ett enkelt och prisvärt abonnemang där bokningssystemet endast skulle kosta 199 kr per månad och bostadsrättsförening, exklusive moms.

Innan jag går vidare med utvecklingen vill jag gärna prata med några bostadsrättsföreningar för att förstå vilka behov och utmaningar ni har idag.

Jag skulle därför uppskatta möjligheten att boka ett kort samtal på cirka 10–15 minuter där jag får ställa några frågor om hur ni arbetar idag och vilka funktioner ni skulle ha störst nytta av.

Om det finns intresse skulle jag även gärna erbjuda er möjligheten att testa en första version av systemet kostnadsfritt under en pilotperiod.

Skulle detta vara intressant för er?

Tack på förhand!

Med vänliga hälsningar,
Natalie
Creative Tech`;

const DEFAULT_CAMPAIGN = {
  id: 'brf-bokning',
  name: 'Bokningssystem för BRF',
  target: 'bostadsrättsförening',
  targetDescription: 'Bostadsrättsföreningar (BRF) – helst styrelsens e-post',
  subject: 'Enklare tvättstugebokning för er förening – 10 min samtal?',
  body: BRF_TEMPLATE,
  from: '',
  replyTo: '',
};

// ---------- Lagring ----------
let db = null;
async function load() {
  if (db) return db;
  try {
    db = JSON.parse(await readFile(dbFile(), 'utf8'));
  } catch {
    db = {};
  }
  db.campaigns ??= [DEFAULT_CAMPAIGN];
  db.leads ??= [];
  db.declined ??= [];
  db.usage ??= {};
  for (const l of db.leads) {
    if (['researching', 'drafting'].includes(l.status)) Object.assign(l, { status: 'failed', error: 'Avbröts när servern startades om' });
    if (l.status === 'sending') l.status = 'awaiting';
  }
  return db;
}
let saving = Promise.resolve();
function save() {
  saving = saving.then(async () => {
    await mkdir(dir(), { recursive: true });
    await writeFile(dbFile(), JSON.stringify(db, null, 2));
  });
  return saving;
}
function usage() {
  const d = today();
  db.usage[d] ??= { leads: 0, mails: 0 };
  for (const k of Object.keys(db.usage)) if (k < d) delete db.usage[k];
  return db.usage[d];
}

const publicLead = (l) => {
  const { optoutToken, ...rest } = l;
  return rest;
};
const say = (agent, text) => emit({ type: 'promo_say', agent, text });
const status = (agent, s) => emit({ type: 'promo_status', agent, status: s });
const handoff = async (from, to) => {
  emit({ type: 'promo_handoff', from, to });
  await sleep(1300);
};
function update(lead, patch = {}) {
  Object.assign(lead, patch, { updatedAt: Date.now() });
  emit({ type: 'promo_lead', lead: publicLead(lead) });
  void save();
}
const norm = (s) => String(s || '').trim().toLowerCase();
const isDeclined = (c) => db.declined.some((d) => (c.email && d.email && norm(d.email) === norm(c.email)) || (d.name && norm(d.name) === norm(c.name) && norm(d.city) === norm(c.city)));
const alreadyKnown = (c, campaignId) =>
  db.leads.some((l) => l.campaignId === campaignId && ((c.email && norm(l.email) === norm(c.email)) || (norm(l.name) === norm(c.name) && norm(l.city) === norm(c.city))));

// ---------- Publikt API ----------
export async function state() {
  await load();
  return {
    testMode: testMode(),
    canSend: canSend(),
    defaultFrom: defaultFrom(),
    senders: senders(),
    limits: { perRun: maxPerRun(), leadsPerDay: maxLeadsPerDay(), mailsPerDay: maxMailsPerDay() },
    usage: usage(),
    campaigns: db.campaigns,
    leads: db.leads.map(publicLead).sort((a, b) => b.createdAt - a.createdAt),
    declined: db.declined.slice().reverse(),
  };
}

export async function saveCampaign(input) {
  await load();
  const c = {
    id: input.id && db.campaigns.some((x) => x.id === input.id) ? input.id : randomBytes(5).toString('hex'),
    name: String(input.name || '').trim().slice(0, 80),
    target: String(input.target || '').trim().slice(0, 80),
    targetDescription: String(input.targetDescription || '').trim().slice(0, 200),
    subject: String(input.subject || '').trim().slice(0, 150),
    body: String(input.body || '').slice(0, 6000),
    from: String(input.from || '').trim().slice(0, 120),
    replyTo: String(input.replyTo || '').trim().slice(0, 120),
  };
  if (!c.name || !c.target || !c.subject || !c.body.trim()) throw new Error('Fyll i namn, målgrupp, ämne och mejltext');
  if (c.replyTo && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.replyTo)) throw new Error('Svarsadressen är inte en giltig e-postadress');
  const i = db.campaigns.findIndex((x) => x.id === c.id);
  if (i >= 0) db.campaigns[i] = c;
  else db.campaigns.push(c);
  await save();
  return c;
}

export async function deleteCampaign(id) {
  await load();
  if (db.leads.some((l) => l.campaignId === id && l.status === 'awaiting')) throw new Error('Kampanjen har mejl som väntar på godkännande – godkänn eller stryk dem först');
  db.campaigns = db.campaigns.filter((c) => c.id !== id);
  await save();
  return { ok: true };
}

let running = false;
let queue = Promise.resolve();

/** Startar en sökning: Prospect Finder → Contact Researcher → Copywriter → CEO */
export async function search({ campaignId, city, type, max }) {
  await load();
  const campaign = db.campaigns.find((c) => c.id === campaignId);
  if (!campaign) throw new Error('Välj en kampanj');
  city = String(city || '').trim().slice(0, 60) || 'Sverige'; // tomt = hela Sverige
  // Typ av företag (t.ex. hotell, restaurang) – tomt = kampanjens målgrupp
  type = String(type || '').trim().slice(0, 60);
  const target = type ? { ...campaign, target: type, targetDescription: `${type} – företagets egen e-post (info@, kontakt@ o.d.)` } : campaign;
  if (running) throw new Error('Agenterna jobbar redan – vänta tills sökningen är klar');
  const left = maxLeadsPerDay() - usage().leads;
  if (left <= 0) throw new Error(`Dagens gräns är nådd (${maxLeadsPerDay()} mottagare per dag, PROMO_DAILY_LEADS)`);
  const n = Math.min(Number(max) || maxPerRun(), maxPerRun(), left);
  running = true;
  queue = queue.then(() => run(target, city, n)).finally(() => (running = false));
  return { ok: true, max: n, testMode: testMode() };
}

async function run(campaign, city, n) {
  try {
    status('finder', 'working');
    say('finder', `Letar efter ${campaign.target} i ${city}${testMode() ? ' (testläge)' : ''}…`);
    let found = [];
    try {
      found = testMode() ? fakeProspects(campaign, city, n + 1) : await findProspects(campaign, city, n + 4);
    } catch (err) {
      say('finder', `Sökningen misslyckades: ${err.message}`);
      return;
    }
    const fresh = found.filter((c) => !isDeclined({ ...c, city }) && !alreadyKnown({ ...c, city }, campaign.id)).slice(0, n);
    say('finder', fresh.length ? `Hittade ${fresh.length} nya mottagare.` : 'Hittade inga nya mottagare. Prova en annan stad eller ett område.');
    status('finder', 'idle');
    if (!fresh.length) return;

    const leads = fresh.map((c) => {
      const lead = {
        id: randomBytes(6).toString('hex'),
        optoutToken: randomBytes(16).toString('hex'),
        test: testMode(),
        campaignId: campaign.id,
        campaignName: campaign.name,
        city,
        status: 'researching',
        createdAt: Date.now(),
        name: c.name,
        address: c.address || '',
        website: c.website || '',
        email: c.email || null,
        emailSource: c.emailSource || null,
        note: c.note || '',
      };
      db.leads.push(lead);
      usage().leads++;
      update(lead);
      return lead;
    });
    await handoff('finder', 'researcher');

    for (const lead of leads) {
      try {
        status('researcher', 'working');
        say('researcher', `Kontrollerar kontaktuppgifterna för ${lead.name}…`);
        const ok = lead.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email);
        if (!ok) update(lead, { email: null });
        if (!lead.email) say('researcher', `Hittade ingen publicerad e-post för ${lead.name} – du kan fylla i den själv.`);
        status('researcher', 'idle');
        await handoff('researcher', 'writer');

        status('writer', 'working');
        update(lead, { status: 'drafting' });
        say('writer', `Fyller i kampanjmejlet till ${lead.name}…`);
        const fill = (t) => t.replaceAll('{namn}', lead.name).replaceAll('{stad}', city);
        update(lead, { draft: { to: lead.email || '', subject: fill(campaign.subject), body: fill(campaign.body) } });
        await sleep(500);
        status('writer', 'idle');
        await handoff('writer', 'ceo');
        update(lead, { status: 'awaiting' });
        status('ceo', 'waiting');
        say('ceo', `Mejlet till ${lead.name} väntar på mitt godkännande.`);
      } catch (err) {
        update(lead, { status: 'failed', error: err.message });
      }
    }
  } finally {
    for (const a of ['finder', 'researcher', 'writer', 'mailer']) status(a, 'idle');
  }
}

async function findProspects(campaign, city, n) {
  const out = await askClaudeJson({
    system:
      'Du är en noggrann researcher som söker på webben efter företag och organisationer i Sverige. ' +
      'Ta bara med e-postadresser som organisationen själv har publicerat (egen hemsida, kontaktsida, styrelsesida) och ange sidan som källa. Gissa ALDRIG en adress. ' +
      'Hoppa över privatpersoner – ta bara med organisationens egna adresser (t.ex. styrelsen@, info@, kontakt@).',
    prompt:
      `Hitta upp till ${n} företag eller organisationer av typen "${campaign.target}" (${campaign.targetDescription || campaign.target}) i ${city}.\n` +
      'Returnera { "prospects": [{ "name": string, "email": string|null, "emailSource": url|null, "website": url|null, "address": string|null, "note": "kort om dem, max 1 mening" }] }',
    maxTokens: 4000,
    webSearch: true,
  });
  return (Array.isArray(out.prospects) ? out.prospects : [])
    .filter((p) => p && p.name)
    .map((p) => ({
      name: String(p.name).slice(0, 120),
      email: typeof p.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()) ? p.email.trim() : null,
      emailSource: p.emailSource ? String(p.emailSource).slice(0, 300) : null,
      website: p.website ? String(p.website).slice(0, 300) : '',
      address: p.address ? String(p.address).slice(0, 200) : '',
      note: p.note ? String(p.note).slice(0, 300) : '',
    }));
}

const STREETS = ['Björken', 'Solgläntan', 'Hamnen', 'Lärkan', 'Ekbacken', 'Sjöutsikten', 'Kastanjen', 'Vårdträdet'];
function fakeProspects(campaign, city, n) {
  return Array.from({ length: n }, (_, i) => {
    const name = `${/förening/i.test(campaign.target) ? 'BRF ' : ''}${STREETS[(Math.floor(Date.now() / 1000) + i) % STREETS.length]} (test)`;
    return {
      name,
      email: `styrelsen-${name.toLowerCase().replace(/[^a-z]+/g, '')}@example.com`,
      emailSource: 'testläge',
      website: '',
      address: `Testvägen ${i + 1}, ${city}`,
      note: 'Påhittad mottagare för att testa flödet.',
    };
  });
}

// ---------- CEO ----------
// Avregistreringslänken visas på din domän (t.ex. creativetech.se/avregistrera/…) om NWF_SITE_BASE är satt.
// Netlify skickar den vidare till servern – se raden för /avregistrera/* i _redirects.
const linkBase = () => (process.env.NWF_SITE_BASE || serverBase()).replace(/\/$/, '');
const domainOf = (from) => (String(from || '').match(/@([^\s>]+)/)?.[1] || '').toLowerCase();
/** Domän → adress för avregistreringslänken, t.ex. PROMO_LINK_BASES="stafflyai.se=https://stafflyai.se" */
function linkBases() {
  const map = {};
  for (const part of String(process.env.PROMO_LINK_BASES || '').split(',')) {
    const [d, url] = part.split('=').map((x) => x?.trim());
    if (d && /^https?:\/\//.test(url || '')) map[d.toLowerCase().replace(/^www\./, '')] = url.replace(/\/$/, '');
  }
  return map;
}
/** Avregistreringslänken följer avsändarens domän; saknas en adress för domänen används standardlänken (som alltid fungerar). */
const linkBaseFor = (from) => linkBases()[domainOf(from).replace(/^www\./, '')] || linkBase();
const optoutUrl = (lead, from) => `${linkBaseFor(from)}/avregistrera/${lead.optoutToken}`;
const footer = (lead, from) => `\n\n—\nVill ni inte få fler mejl från oss? Klicka här så hör vi inte av oss igen: ${optoutUrl(lead, from)}`;
/** Avsändarna man kan välja mellan i kampanjen: PROMO_SENDERS="Natalie <app@creativetech.se>,Staffly AI <hello@stafflyai.se>" */
const senders = () =>
  [...new Set([defaultFrom(), ...String(process.env.PROMO_SENDERS || '').split(',')].map((x) => x.trim()).filter((x) => /@/.test(x)))].map((from) => ({
    from,
    optout: `${linkBaseFor(from).replace(/^https?:\/\//, '')}/avregistrera/…`,
  }));

export async function approve(id, { subject, body, to } = {}) {
  await load();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) throw new Error('Mottagaren finns inte');
  if (lead.status !== 'awaiting') throw new Error('Mejlet väntar inte på godkännande');
  const email = String(to ?? lead.draft?.to ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Fyll i en giltig e-postadress');
  if (isDeclined({ ...lead, email })) throw new Error('Den här mottagaren har tackat nej – den kontaktas aldrig igen');
  if (db.leads.some((l) => l.id !== lead.id && l.campaignId === lead.campaignId && l.status === 'sent' && norm(l.sentTo) === norm(email)))
    throw new Error('Den här adressen har redan fått mejlet från kampanjen');
  if (usage().mails >= maxMailsPerDay()) throw new Error(`Dagens gräns för mejl är nådd (${maxMailsPerDay()}, PROMO_DAILY_EMAILS)`);
  const campaign = db.campaigns.find((c) => c.id === lead.campaignId) || {};
  const draft = { to: email, subject: String(subject ?? lead.draft?.subject ?? '').slice(0, 150), body: String(body ?? lead.draft?.body ?? '').slice(0, 6000) };
  update(lead, { draft, status: 'sending', error: null });
  status('ceo', 'idle');
  say('ceo', `Godkänt: ${lead.name}`);
  await handoff('ceo', 'mailer');
  status('mailer', 'working');
  try {
    let sentVia = 'test';
    const sender = campaign.from || defaultFrom();
    if (canSend() && !lead.test) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${resendKey()}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: sender,
          to: [email],
          ...(campaign.replyTo ? { reply_to: campaign.replyTo } : {}),
          ...(mailBcc() ? { bcc: [mailBcc()] } : {}),
          subject: draft.subject,
          text: draft.body + footer(lead, sender),
          html: toHtml(draft.body, optoutUrl(lead, sender)),
          headers: { 'List-Unsubscribe': `<${optoutUrl(lead, sender)}>` },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Resend ${res.status}: ${data.message || 'kunde inte skicka'}`);
      sentVia = 'resend';
      say('mailer', `Mejlet till ${lead.name} är skickat.`);
    } else {
      say('mailer', `Testläge: mejlet till ${lead.name} skickades inte på riktigt.`);
    }
    usage().mails++;
    update(lead, { status: 'sent', sentAt: Date.now(), sentTo: email, sentVia });
  } catch (err) {
    update(lead, { status: 'awaiting', error: err.message });
    status('ceo', 'waiting');
    throw err;
  } finally {
    status('mailer', 'idle');
  }
  return publicLead(lead);
}

export async function reject(id) {
  await load();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) throw new Error('Mottagaren finns inte');
  if (lead.status === 'sent') throw new Error('Mejlet är redan skickat – markera som tackat nej i stället');
  db.leads = db.leads.filter((l) => l.id !== id);
  emit({ type: 'promo_removed', id });
  if (!db.leads.some((l) => l.status === 'awaiting')) status('ceo', 'idle');
  await save();
  return { ok: true };
}

export async function decline(id, via = 'manuellt') {
  await load();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) throw new Error('Mottagaren finns inte');
  markDeclined(lead, via);
  await save();
  return publicLead(lead);
}

function markDeclined(lead, via) {
  if (!db.declined.some((d) => d.leadId === lead.id))
    db.declined.push({ leadId: lead.id, name: lead.name, city: lead.city, email: lead.sentTo || lead.email || null, campaign: lead.campaignName, at: Date.now(), via });
  update(lead, { status: 'declined', declinedAt: Date.now() });
  say('mailer', `${lead.name} har tackat nej – de kontaktas aldrig igen.`);
}

/** Avregistreringslänken (delas med Website Promoter). Returnerar true om länken hörde till Outreach and Campaigns. */
export async function optout(token) {
  await load();
  const lead = db.leads.find((l) => l.optoutToken === token);
  if (!lead) return false;
  if (lead.status !== 'declined') {
    markDeclined(lead, 'länk i mejlet');
    await save();
  }
  return true;
}
