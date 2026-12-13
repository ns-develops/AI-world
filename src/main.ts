import './style.css';
import { World } from './world';
import { UI } from './ui';
import { Jarvis } from './jarvis';
import { IdeasPanel } from './ideas';
import { NwfPanel } from './nwf';
import { PromoterPanel } from './promoter';
import { OfficeView } from './office';
import { api } from './api';
import { AGENTS } from './agents';
import type { AgentId } from './types';

const world = new World(document.getElementById('world')!);
const ui = new UI(document.getElementById('ui')!);
const jarvis = new Jarvis(document.body);
const ideas = new IdeasPanel(document.body);
world.onIdeas = () => void ideas.show();
const nwf = new NwfPanel(document.body);
world.onNwf = () => void nwf.show();
const promo = new PromoterPanel(document.body);
world.onPromo = () => void promo.show();
const office = new OfficeView(document.body);
world.onTower = (i) => office.show(i);

// Demon: CEO och Quality Control pratar med varandra tills man startar sin första produktion
const DEMO_CHAT: [AgentId, string][] = [
  ['qc', 'Hej CEO! Jag har granskat det nya avsnittet.'],
  ['ceo', 'Toppen! Stämmer alla fakta?'],
  ['qc', 'Ja, alla källor är kontrollerade ✓'],
  ['ceo', 'Hur låter rösten och undertexterna?'],
  ['qc', 'Tydligt ljud och undertexterna är i synk.'],
  ['ceo', 'Perfekt, då godkänner jag det!'],
  ['qc', 'Jag lämnar över till YouTube Publisher.'],
  ['ceo', 'Vill du se oss jobba? Starta en serie i panelen!'],
];
let demoChatTimer = 0;
function startDemoChat() {
  if (demoChatTimer) return;
  let i = 0;
  const next = () => {
    const [agent, text] = DEMO_CHAT[i % DEMO_CHAT.length];
    world.say(agent, text, 4);
    i++;
    // kort paus mellan replikerna, lite längre innan samtalet börjar om
    demoChatTimer = window.setTimeout(next, i % DEMO_CHAT.length === 0 ? 9000 : 4600);
  };
  demoChatTimer = window.setTimeout(next, 2500);
}
function stopDemoChat() {
  clearTimeout(demoChatTimer);
  demoChatTimer = -1; // startas inte igen
}

world.onSelect = (id: AgentId) => {
  ui.setFilter(id);
  world.say(id, `Hej! Jag är ${AGENTS[id].name}.`, 2.5);
};

void api.connect(
  (e) => {
    switch (e.type) {
      case 'hello':
        ui.setConnection(true, e.state);
        jarvis.setEnabled(e.state.mode !== 'demo'); // bara i Live-läget (åtkomstkod)
        ideas.setLive(e.state.mode !== 'demo');
        nwf.setLive(e.state.mode !== 'demo');
        promo.setLive(e.state.mode !== 'demo');
        office.setLive(e.state.mode !== 'demo'); // Agreements bara i Live-läget
        if (e.state.mode === 'demo' && !e.state.jobs.length) startDemoChat();
        ui.setJobs(e.state.jobs);
        ui.setYoutube(e.state.youtube);
        for (const [id, status] of Object.entries(e.state.agentStatus)) world.setStatus(id as AgentId, status);
        break;
      case 'job':
        stopDemoChat(); // man har börjat använda demot – agenterna pratar om sitt riktiga jobb i stället
        ui.upsertJob(e.job);
        break;
      case 'agent_status':
        world.setStatus(e.agent, e.status);
        if (e.agent === 'ceo' && e.status === 'waiting') world.say('ceo', 'En video väntar på mig!', 4);
        break;
      case 'say':
        world.say(e.agent, e.text);
        ui.addLog(e.agent, e.text);
        break;
      case 'youtube':
        ui.setYoutube(e.status);
        break;
      case 'nwf_lead':
        nwf.upsert(e.lead);
        break;
      case 'nwf_removed':
        nwf.remove(e.id);
        break;
      case 'nwf_say':
        world.nwfSay(e.agent, e.text);
        nwf.log(e.agent, e.text);
        break;
      case 'nwf_status':
        world.nwfStatus(e.agent, e.status);
        break;
      case 'nwf_handoff':
        world.nwfHandoff(e.from, e.to);
        break;
      case 'promo_lead':
        promo.upsert(e.lead);
        break;
      case 'promo_removed':
        promo.remove(e.id);
        break;
      case 'promo_say':
        world.teamSay('promo', e.agent, e.text);
        promo.log(e.agent, e.text);
        break;
      case 'promo_status':
        world.teamStatus('promo', e.agent, e.status);
        break;
      case 'promo_handoff':
        world.teamHandoff('promo', e.from, e.to);
        break;
      case 'job_deleted':
        ui.removeJob(e.id);
        break;
      case 'handoff':
        world.handoff(e.from, e.to, e.label);
        ui.addLog(e.from, `→ lämnar ${e.label} till ${AGENTS[e.to].name}`);
        break;
    }
  },
  (online) => !online && ui.setConnection(false),
)
  .catch((err) => console.error(err))
  .finally(() => ui.renderAccess());

// Tillbaka från Googles inloggning
const yt = new URLSearchParams(location.search).get('youtube');
if (yt) {
  const msg: Record<string, string> = {
    connected: 'YouTube är anslutet ✓',
    denied: 'Du avbröt YouTube-inloggningen',
    expired: 'Inloggningen tog för lång tid – försök igen',
    norefresh: 'Google gav ingen varaktig behörighet – ta bort AI-World under Googles tredjepartsappar och anslut igen',
    error: 'Något gick fel med YouTube-inloggningen',
  };
  setTimeout(() => ui.toast(msg[yt] || msg.error), 800);
  history.replaceState(null, '', location.pathname);
}
