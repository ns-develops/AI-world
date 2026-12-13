// No Website Finder: hittar företag utan hemsida, samlar info, bygger en hemsida och skriver ett mejl.
// Inget publiceras eller skickas förrän du (CEO) har godkänt. Utan nycklar körs allt i testläge
// med påhittade företag – då skickas inga mejl.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.mjs';
import { emit } from './bus.mjs';
import { toHtml } from './mailhtml.mjs';
import { askClaude, askClaudeJson } from './claude.mjs';
import { upload as ftpsUpload } from './ftps.mjs';

const dir = () => path.join(config.outputDir, 'nwf');
const dbFile = () => path.join(dir(), 'leads.json');
const siteFile = (slug) => path.join(dir(), 'sites', slug, 'index.html');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });

// Inställningar (Railway Variables)
const placesKey = () => process.env.GOOGLE_PLACES_API_KEY || '';
const resendKey = () => (process.env.RESEND_API_KEY || '').trim().replace(/^["']|["']$/g, '');
const mailFrom = () => process.env.NWF_MAIL_FROM || ''; // t.ex. "Natalie <hello@creativetech.se>"
const mailBcc = () => process.env.NWF_MAIL_BCC || '';
const serverBase = () => (process.env.PUBLIC_URL || `http://localhost:${config.port}`).replace(/\/$/, '');
// Webbhotellet (Loopia): sidorna laddas upp med FTPS och visas på t.ex. creativetech.se/foretagsnamn
const ftp = () => ({
  host: process.env.NWF_FTP_HOST || 'ftpcluster.loopia.se',
  port: Number(process.env.NWF_FTP_PORT || 21),
  user: process.env.NWF_FTP_USER || '',
  password: process.env.NWF_FTP_PASSWORD || '',
  baseDir: process.env.NWF_FTP_DIR || '/creativetech.se/public_html',
});
const ftpReady = () => Boolean(ftp().user && ftp().password && process.env.NWF_SITE_BASE);
// NWF_SITE_BASE (t.ex. https://creativetech.se) används både med FTP-uppladdning och när domänen
// pekar på Netlify/Vercel som hämtar sidorna härifrån (creativetech.se/x → servern /sites/x)
const siteBase = () => (process.env.NWF_SITE_BASE || `${serverBase()}/sites`).replace(/\/$/, '');
const siteUrl = (slug) => `${siteBase()}/${slug}`;
const maxPerRun = () => Math.min(10, Math.max(1, Number(process.env.NWF_MAX_PER_RUN || 5)));
const maxLeadsPerDay = () => Number(process.env.NWF_DAILY_LEADS || 20);
const maxMailsPerDay = () => Number(process.env.NWF_DAILY_EMAILS || 20);
/** Testläge tills både Google Places och e-post är inställt (eller NWF_TEST_MODE=true) */
export const testMode = () => process.env.NWF_TEST_MODE === 'true' || !placesKey();
const canSend = () => Boolean(resendKey() && mailFrom()) && !testMode();

// ---------- Lagring ----------
let db = null;
async function load() {
  if (db) return db;
  try {
    db = JSON.parse(await readFile(dbFile(), 'utf8'));
  } catch {
    db = { leads: [], declined: [], usage: {} };
  }
  db.leads ??= [];
  db.declined ??= [];
  db.usage ??= {};
  // Körningar som avbröts av en omstart kan inte fortsätta
  for (const l of db.leads) {
    if (['finding', 'researching', 'building', 'drafting', 'queued'].includes(l.status)) Object.assign(l, { status: 'failed', error: 'Avbröts när servern startades om' });
    if (l.status === 'publishing') l.status = 'awaiting';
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
const say = (agent, text) => emit({ type: 'nwf_say', agent, text });
const status = (agent, s) => emit({ type: 'nwf_status', agent, status: s });
const handoff = async (from, to) => {
  emit({ type: 'nwf_handoff', from, to });
  await sleep(1300);
};
function update(lead, patch = {}) {
  Object.assign(lead, patch, { updatedAt: Date.now() });
  emit({ type: 'nwf_lead', lead: publicLead(lead) });
  void save();
}

const slugify = (s) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'foretag';
function uniqueSlug(name) {
  const base = slugify(name);
  let s = base;
  for (let i = 2; db.leads.some((l) => l.slug === s); i++) s = `${base}-${i}`;
  return s;
}
const isDeclined = (c) =>
  db.declined.some((d) => (c.placeId && d.placeId === c.placeId) || (c.email && d.email && d.email.toLowerCase() === c.email.toLowerCase()));
const alreadyKnown = (c) => db.leads.some((l) => (c.placeId && l.placeId === c.placeId) || l.name.toLowerCase() === c.name.toLowerCase() && l.city.toLowerCase() === c.city.toLowerCase());

// ---------- Publikt API ----------
export async function state() {
  await load();
  return {
    testMode: testMode(),
    canSend: canSend(),
    siteBase: siteBase(),
    ftpReady: ftpReady(),
    // Felsökning utan att visa nyckeln: bara om den ser rätt ut och hur lång den är
    resendKey: resendKey() ? { looksRight: resendKey().startsWith('re_'), length: resendKey().length } : null,
    limits: { perRun: maxPerRun(), leadsPerDay: maxLeadsPerDay(), mailsPerDay: maxMailsPerDay() },
    usage: usage(),
    leads: db.leads.map(publicLead).sort((a, b) => b.createdAt - a.createdAt),
    declined: db.declined.slice().reverse(),
  };
}

let queue = Promise.resolve();
let running = false;

/** Startar en sökning: Lead Finder → Business Researcher → Web Builder → Outreach Mailer → CEO */
export async function search({ category, city, max }) {
  await load();
  category = String(category || '').trim().slice(0, 60);
  city = String(city || '').trim().slice(0, 60);
  if (!category || !city) throw new Error('Fyll i bransch och stad');
  if (running) throw new Error('Agenterna jobbar redan – vänta tills sökningen är klar');
  const left = maxLeadsPerDay() - usage().leads;
  if (left <= 0) throw new Error(`Dagens gräns är nådd (${maxLeadsPerDay()} företag per dag, NWF_DAILY_LEADS)`);
  const n = Math.min(Number(max) || maxPerRun(), maxPerRun(), left);
  running = true;
  queue = queue.then(() => run(category, city, n)).finally(() => (running = false));
  return { ok: true, max: n, testMode: testMode() };
}

async function run(category, city, n) {
  try {
    // 1. Lead Finder
    status('finder', 'working');
    say('finder', `Letar efter ${category} i ${city} utan hemsida${testMode() ? ' (testläge)' : ''}…`);
    let found = [];
    try {
      found = testMode() ? fakeCompanies(category, city, n + 2) : await placesSearch(category, city);
    } catch (err) {
      say('finder', `Sökningen misslyckades: ${err.message}`);
      return;
    }
    const fresh = found.filter((c) => !c.hasWebsite && !isDeclined(c) && !alreadyKnown(c)).slice(0, n);
    const skipped = found.length - fresh.length;
    say('finder', fresh.length ? `Hittade ${fresh.length} företag utan hemsida${skipped ? ` (${skipped} hoppades över – har hemsida, redan kontaktade eller tackat nej)` : ''}.` : 'Hittade inga nya företag utan hemsida. Prova en annan bransch eller stad.');
    status('finder', 'idle');
    if (!fresh.length) return;

    const leads = fresh.map((c) => {
      const lead = {
        id: randomBytes(6).toString('hex'),
        slug: uniqueSlug(c.name),
        optoutToken: randomBytes(16).toString('hex'),
        test: testMode(),
        category,
        city,
        status: 'researching',
        createdAt: Date.now(),
        ...c,
      };
      db.leads.push(lead);
      usage().leads++;
      update(lead);
      return lead;
    });
    await handoff('finder', 'researcher');

    // 2–4 per företag
    for (const lead of leads) {
      try {
        status('researcher', 'working');
        say('researcher', `Samlar info om ${lead.name}…`);
        await research(lead);
        status('researcher', 'idle');
        await handoff('researcher', 'builder');

        status('builder', 'working');
        update(lead, { status: 'building' });
        say('builder', `Bygger en hemsida åt ${lead.name}…`);
        await buildSite(lead);
        status('builder', 'idle');
        await handoff('builder', 'mailer');

        status('mailer', 'working');
        update(lead, { status: 'drafting' });
        say('mailer', `Skriver ett mejlutkast till ${lead.name}…`);
        await draftEmail(lead);
        status('mailer', 'idle');
        await handoff('mailer', 'ceo');
        update(lead, { status: 'awaiting' });
        status('ceo', 'waiting');
        say('ceo', `${lead.name} väntar på mitt godkännande.`);
      } catch (err) {
        update(lead, { status: 'failed', error: err.message });
        say('researcher', `Något gick fel med ${lead.name}: ${err.message}`);
      }
    }
  } finally {
    for (const a of ['finder', 'researcher', 'builder', 'mailer']) status(a, 'idle');
  }
}

// ---------- Lead Finder ----------
async function placesSearch(category, city) {
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'X-Goog-Api-Key': placesKey(),
      'X-Goog-FieldMask':
        'places.id,places.displayName,places.formattedAddress,places.websiteUri,places.nationalPhoneNumber,places.rating,places.userRatingCount,places.regularOpeningHours,places.reviews,places.primaryTypeDisplayName,places.googleMapsUri,places.businessStatus',
    },
    body: JSON.stringify({ textQuery: `${category} ${city}`, languageCode: 'sv', regionCode: 'SE', pageSize: 20 }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Google Places ${res.status}: ${data.error?.message || 'okänt fel'}`);
  return (data.places || [])
    .filter((p) => p.businessStatus !== 'CLOSED_PERMANENTLY')
    .map((p) => ({
      placeId: p.id,
      name: p.displayName?.text || 'Okänt företag',
      hasWebsite: Boolean(p.websiteUri),
      address: p.formattedAddress || '',
      phone: p.nationalPhoneNumber || '',
      rating: p.rating ?? null,
      ratingCount: p.userRatingCount ?? 0,
      hours: p.regularOpeningHours?.weekdayDescriptions || [],
      reviews: (p.reviews || []).slice(0, 3).map((r) => ({ text: (r.text?.text || '').slice(0, 300), rating: r.rating })),
      type: p.primaryTypeDisplayName?.text || '',
      mapsUrl: p.googleMapsUri || '',
    }));
}

const FIRST = ['Lisas', 'Ahmeds', 'Annas', 'Mikaels', 'Saras', 'Omars', 'Evas', 'Johans', 'Leilas', 'Peters'];
function fakeCompanies(category, city, n) {
  const cap = category.charAt(0).toUpperCase() + category.slice(1);
  return Array.from({ length: n }, (_, i) => {
    const name = `${FIRST[(Date.now() / 1000 + i) % FIRST.length | 0]} ${cap} (test)`;
    return {
      placeId: `test-${Date.now()}-${i}`,
      name,
      hasWebsite: i === 1, // en av dem "har" hemsida, så att man ser att den sorteras bort
      address: `Testgatan ${10 + i}, ${city}`,
      phone: `070-000 00 ${String(10 + i).padStart(2, '0')}`,
      rating: [4.8, 4.5, 4.2, 4.9, 4.6][i % 5],
      ratingCount: 12 + i * 7,
      hours: ['Måndag–fredag: 09–18', 'Lördag: 10–15', 'Söndag: Stängt'],
      reviews: [{ text: 'Supertrevlig personal och bra service!', rating: 5 }],
      type: cap,
      mapsUrl: '',
    };
  });
}

// ---------- Business Researcher ----------
async function research(lead) {
  let info = null;
  if (config.useClaude && !lead.test) {
    try {
      info = await askClaudeJson({
        system:
          'Du är en noggrann researcher. Sök på webben efter offentlig information om ett svenskt företag. ' +
          'Hitta bara e-postadresser som företaget självt har publicerat (egen Facebook-sida, Instagram, katalog som Hitta/Eniro). Gissa aldrig en adress. ' +
          'Ta reda på bolagsform om det går (aktiebolag, handelsbolag, enskild firma).',
        prompt:
          `Företag: ${lead.name}\nAdress: ${lead.address}\nTelefon: ${lead.phone}\nBransch: ${lead.type || lead.category}\n` +
          'Returnera { "email": string|null, "emailSource": url|null, "companyType": "ab"|"hb"|"enskild"|"okänd", "services": [3–6 korta tjänster], "summary": "2–3 meningar om företaget", "socials": [urls] }',
        maxTokens: 3000,
        webSearch: true,
      });
    } catch {
      info = null;
    }
  }
  if (!info) {
    info = {
      email: lead.test ? `${lead.slug}@example.com` : null,
      emailSource: lead.test ? 'testläge' : null,
      companyType: lead.test ? ['ab', 'enskild', 'ab', 'hb', 'okänd'][db.leads.indexOf(lead) % 5] : 'okänd',
      services: [`${lead.type || lead.category}`, 'Rådgivning', 'Bokning via telefon'],
      summary: `${lead.name} är ett lokalt företag i ${lead.city} inom ${lead.category}${lead.rating ? ` med betyget ${lead.rating} på Google` : ''}.`,
      socials: [],
    };
  }
  const email = typeof info.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email) ? info.email.trim() : null;
  update(lead, {
    email,
    emailSource: email ? info.emailSource || null : null,
    companyType: ['ab', 'hb', 'enskild', 'okänd'].includes(info.companyType) ? info.companyType : 'okänd',
    services: (Array.isArray(info.services) ? info.services : []).map(String).slice(0, 6),
    summary: String(info.summary || '').slice(0, 600),
    socials: (Array.isArray(info.socials) ? info.socials : []).map(String).slice(0, 4),
  });
  if (!email) say('researcher', `Hittade ingen publicerad e-post för ${lead.name} – du kan fylla i den själv eller ringa.`);
  if (lead.companyType === 'enskild') say('researcher', `${lead.name} är en enskild firma – mejlreklam kräver i regel samtycke.`);
}

// ---------- Web Builder ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function templateSite(lead) {
  return `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(lead.name)} – ${esc(lead.city)}</title>
<style>body{margin:0;font-family:system-ui,sans-serif;color:#23263a;background:#fffdf8}header{padding:64px 24px;text-align:center;background:linear-gradient(135deg,#2ec4a6,#4f8cff);color:#fff}h1{margin:0 0 8px;font-size:40px}section{max-width:760px;margin:0 auto;padding:32px 24px}ul{padding-left:20px}.card{background:#fff;border-radius:16px;padding:20px;box-shadow:0 6px 24px #0001;margin-bottom:16px}a.btn{display:inline-block;background:#fff;color:#2ec4a6;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:600;margin-top:12px}footer{text-align:center;color:#888;font-size:12px;padding:24px}</style></head>
<body><header><h1>${esc(lead.name)}</h1><p>${esc(lead.summary || `${lead.category} i ${lead.city}`)}</p>${lead.phone ? `<a class="btn" href="tel:${esc(lead.phone.replace(/\s/g, ''))}">Ring ${esc(lead.phone)}</a>` : ''}</header>
<section><div class="card"><h2>Det här gör vi</h2><ul>${(lead.services || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
<div class="card"><h2>Öppettider</h2><ul>${(lead.hours || []).map((h) => `<li>${esc(h)}</li>`).join('') || '<li>Ring för att boka tid</li>'}</ul></div>
<div class="card"><h2>Hitta hit</h2><p>${esc(lead.address)}</p>${lead.rating ? `<p>⭐ ${esc(lead.rating)} på Google (${esc(lead.ratingCount)} omdömen)</p>` : ''}</div></section>
<footer>Förslag på hemsida – skapad av Creative Tech</footer></body></html>`;
}

async function buildSite(lead, feedback = '') {
  let html = '';
  if (config.useClaude) {
    try {
      const out = await askClaude({
        system:
          'Du är en skicklig webbdesigner. Skriv en komplett, modern och mobilvänlig hemsida som EN html-fil med all CSS inbäddad (inga externa bilder, skript eller typsnitt). ' +
          'Språk: svenska. Sektioner: hero med namn och kort säljande text, tjänster, öppettider, omdömen (bara de som ges), kontakt med telefon och adress. ' +
          'Välj färger som passar branschen. Hitta inte på fakta, priser eller omdömen. Längst ner: "Förslag på hemsida – skapad av Creative Tech". Svara bara med html-koden.',
        prompt: JSON.stringify({
          name: lead.name,
          category: lead.type || lead.category,
          city: lead.city,
          address: lead.address,
          phone: lead.phone,
          hours: lead.hours,
          rating: lead.rating,
          ratingCount: lead.ratingCount,
          reviews: lead.reviews,
          services: lead.services,
          summary: lead.summary,
          ...(feedback ? { changesRequested: feedback } : {}),
        }),
        maxTokens: 12000,
      });
      const m = out.match(/<!doctype html[\s\S]*<\/html>/i) || out.match(/<html[\s\S]*<\/html>/i);
      html = m ? m[0] : '';
    } catch {
      html = '';
    }
  }
  if (!html) html = templateSite(lead);
  // Säkerhet: inga skript i de genererade sidorna
  html = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  await mkdir(path.dirname(siteFile(lead.slug)), { recursive: true });
  await writeFile(siteFile(lead.slug), html);
  update(lead, { site: { builtAt: Date.now(), url: siteUrl(lead.slug) } });
}

// ---------- Outreach Mailer ----------
async function draftEmail(lead) {
  const link = siteUrl(lead.slug);
  let subject = `Ett förslag på hemsida till ${lead.name}`;
  let body =
    `Hej!\n\nJag såg att ${lead.name} inte har någon hemsida, så jag har gjort ett förslag åt er:\n${link}\n\n` +
    `Sidan visar era tjänster, öppettider och hur kunder hittar till er. Vill ni ha den på riktigt, med egen adress, hjälper jag gärna till.\n\nVänliga hälsningar\nNatalie\nCreative Tech`;
  if (config.useClaude) {
    try {
      const out = await askClaudeJson({
        system:
          'Du skriver korta, vänliga och personliga säljmejl på svenska till småföretag. Max 120 ord, ingen överdriven säljton, inga påhittade fakta eller priser. ' +
          'Avsändare: Natalie på Creative Tech. Länken till hemsideförslaget ska stå med exakt som den ges.',
        prompt: `Företag: ${lead.name} (${lead.type || lead.category}, ${lead.city}). Om företaget: ${lead.summary}\nLänk: ${link}\nReturnera { "subject": string, "body": string }`,
        maxTokens: 1500,
      });
      if (out.subject && out.body && out.body.includes(link)) {
        subject = String(out.subject).slice(0, 150);
        body = String(out.body).slice(0, 3000);
      }
    } catch {
      /* mallen används */
    }
  }
  update(lead, { draft: { subject, body, to: lead.email || '' } });
}

// Avregistreringslänken visas på din domän (t.ex. creativetech.se/avregistrera/…) om NWF_SITE_BASE är satt.
// Netlify skickar den vidare till servern – se raden för /avregistrera/* i _redirects.
const linkBase = () => (process.env.NWF_SITE_BASE || serverBase()).replace(/\/$/, '');
const optoutUrl = (lead) => `${linkBase()}/avregistrera/${lead.optoutToken}`;
const footer = (lead) => `\n\n—\nVill du inte få fler mejl från oss? Klicka här så hör vi inte av oss igen: ${optoutUrl(lead)}`;

// ---------- CEO ----------
export async function approve(id, { subject, body, to, consent } = {}) {
  await load();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) throw new Error('Företaget finns inte');
  if (lead.status !== 'awaiting') throw new Error('Företaget väntar inte på godkännande');
  const email = String(to ?? lead.draft?.to ?? '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Fyll i en giltig e-postadress');
  if (lead.companyType === 'enskild' && !consent) throw new Error('Enskild firma: kryssa i att du har samtycke, eller stryk företaget');
  if (isDeclined({ ...lead, email })) throw new Error('Den här adressen har tackat nej – den kontaktas aldrig igen');
  if (db.leads.some((l) => l.id !== lead.id && l.status === 'sent' && l.sentTo?.toLowerCase() === email.toLowerCase()))
    throw new Error('Den här adressen har redan fått ett mejl');
  if (usage().mails >= maxMailsPerDay()) throw new Error(`Dagens gräns för mejl är nådd (${maxMailsPerDay()}, NWF_DAILY_EMAILS)`);

  const draft = { subject: String(subject ?? lead.draft?.subject ?? '').slice(0, 150), body: String(body ?? lead.draft?.body ?? '').slice(0, 3000), to: email };
  update(lead, { draft, status: 'publishing' });
  status('ceo', 'idle');
  say('ceo', `Godkänt: ${lead.name}`);
  await handoff('ceo', 'mailer');
  status('mailer', 'working');
  try {
    // Hemsidan läggs upp på webbhotellet först – går det inte skickas inget mejl
    if (ftpReady() && !lead.test) {
      say('mailer', `Laddar upp hemsidan till ${siteUrl(lead.slug)}…`);
      const html = await readFile(siteFile(lead.slug), 'utf8');
      await ftpsUpload(ftp(), [{ path: `${lead.slug}/index.html`, content: html }]);
      update(lead, { site: { ...lead.site, url: siteUrl(lead.slug), uploadedAt: Date.now() } });
    }
    let sentVia = 'test';
    if (canSend() && !lead.test) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${resendKey()}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: mailFrom(),
          to: [email],
          ...(mailBcc() ? { bcc: [mailBcc()] } : {}),
          subject: draft.subject,
          text: draft.body + footer(lead),
          html: toHtml(draft.body, optoutUrl(lead)),
          headers: { 'List-Unsubscribe': `<${optoutUrl(lead)}>` },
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
    update(lead, { status: 'sent', sentAt: Date.now(), sentTo: email, sentVia, published: true });
  } catch (err) {
    update(lead, { status: 'awaiting', error: err.message });
    status('ceo', 'waiting');
    throw err;
  } finally {
    status('mailer', 'idle');
  }
  return publicLead(lead);
}

/** Testar FTP-uppgifterna genom att ladda upp en liten fil (aiworld-test/ok.txt). */
export async function ftpTest() {
  if (!ftp().user || !ftp().password) throw new Error('Lägg in NWF_FTP_USER och NWF_FTP_PASSWORD i Railway först');
  await ftpsUpload(ftp(), [{ path: 'aiworld-test/ok.txt', content: `AI-World FTP-test ${new Date().toISOString()}\n` }]);
  const base = (process.env.NWF_SITE_BASE || '').replace(/\/$/, '');
  return { ok: true, url: base ? `${base}/aiworld-test/ok.txt` : null };
}

export async function reject(id) {
  await load();
  const i = db.leads.findIndex((l) => l.id === id);
  if (i < 0) throw new Error('Företaget finns inte');
  const [lead] = db.leads.splice(i, 1);
  if (lead.status === 'sent') {
    db.leads.splice(i, 0, lead);
    throw new Error('Mejlet är redan skickat – markera som tackat nej i stället');
  }
  await rm(path.dirname(siteFile(lead.slug)), { recursive: true, force: true });
  emit({ type: 'nwf_removed', id });
  if (!db.leads.some((l) => l.status === 'awaiting')) status('ceo', 'idle');
  await save();
  return { ok: true };
}

export async function rebuild(id, feedback) {
  await load();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead || lead.status !== 'awaiting') throw new Error('Företaget väntar inte på godkännande');
  const fb = String(feedback || '').trim().slice(0, 1000);
  if (!fb) throw new Error('Skriv vad som ska ändras');
  update(lead, { status: 'building' });
  status('builder', 'working');
  say('builder', `Ändrar hemsidan för ${lead.name}: ${fb}`);
  try {
    await buildSite(lead, fb);
  } finally {
    status('builder', 'idle');
    update(lead, { status: 'awaiting' });
  }
  return publicLead(lead);
}

/** Markera att företaget tackat nej (t.ex. svarade "nej tack" på mejlet). */
export async function decline(id, via = 'manuellt') {
  await load();
  const lead = db.leads.find((l) => l.id === id);
  if (!lead) throw new Error('Företaget finns inte');
  markDeclined(lead, via);
  await save();
  return publicLead(lead);
}

function markDeclined(lead, via) {
  if (!db.declined.some((d) => d.leadId === lead.id))
    db.declined.push({ leadId: lead.id, name: lead.name, email: lead.sentTo || lead.email || null, placeId: lead.placeId || null, at: Date.now(), via });
  update(lead, { status: 'declined', declinedAt: Date.now() });
  say('mailer', `${lead.name} har tackat nej – de kontaktas aldrig igen.`);
}

// ---------- Publika sidor (utan inloggning) ----------
/** Hemsideförslaget. Publikt först när du godkänt; innan dess bara via förhandsvisningen. */
export async function publicSite(slug, { preview = false } = {}) {
  await load();
  const lead = db.leads.find((l) => l.slug === slug);
  if (!lead || (!preview && !lead.published)) return null;
  if (!preview && !lead.clickedAt) update(lead, { clickedAt: Date.now() });
  try {
    return await readFile(siteFile(slug), 'utf8');
  } catch {
    return null;
  }
}
export async function previewSite(id) {
  await load();
  const lead = db.leads.find((l) => l.id === id);
  return lead ? publicSite(lead.slug, { preview: true }) : null;
}

export async function optout(token) {
  await load();
  const lead = db.leads.find((l) => l.optoutToken === token);
  if (lead && lead.status !== 'declined') {
    markDeclined(lead, 'länk i mejlet');
    await save();
  }
  return `<!doctype html><html lang="sv"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Avregistrerad</title>
<style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;background:#fffdf8;color:#23263a;margin:0}div{text-align:center;padding:24px}</style></head>
<body><div><h1>Klart!</h1><p>Du kommer inte att få fler mejl från oss.</p></div></body></html>`;
}
