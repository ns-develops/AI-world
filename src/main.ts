import './style.css';
import { World } from './world';
import { UI } from './ui';
import { api } from './api';
import { AGENTS } from './agents';
import type { AgentId } from './types';

const world = new World(document.getElementById('world')!);
const ui = new UI(document.getElementById('ui')!);

world.onSelect = (id: AgentId) => {
  ui.setFilter(id);
  world.say(id, `Hej! Jag är ${AGENTS[id].name}.`, 2.5);
};

void api.connect(
  (e) => {
    switch (e.type) {
      case 'hello':
        ui.setConnection(true, e.state);
        ui.setJobs(e.state.jobs);
        if (e.state.log) ui.setLogs(e.state.log);
        for (const [id, status] of Object.entries(e.state.agentStatus)) world.setStatus(id as AgentId, status);
        break;
      case 'job':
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
