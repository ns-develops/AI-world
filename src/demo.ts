// Demoläge: hela agentflödet körs i webbläsaren med påhittad data.
// Används automatiskt när backend saknas (t.ex. på Vercel), så inga API-nycklar
// behövs och ingen kan förbruka krediter via den publika länken.
import type { AgentId, AgentStatus, Job, ServerEvent, State } from './types';

type Emit = (e: ServerEvent) => void;
type Files = Record<string, string>;
interface DemoJob extends Job {
  files: Files;
  previousTitles: string[];
}

const HANDOFF_MS = 2600;
const MAX_QC_ROUNDS = 0; // QC skickar aldrig tillbaka automatiskt – anmärkningarna visas för CEO
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const pick = <T>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

const TOPICS = {
  barn: [
    { topic: 'Varför är himlen blå?', angle: 'Solljuset som studsar runt i luften', keywords: ['himmel', 'ljus', 'färger'] },
    { topic: 'Hur sover djuren?', angle: 'Delfiner som sover med halva hjärnan', keywords: ['djur', 'sömn', 'natur'] },
    { topic: 'Vart tar regnet vägen?', angle: 'Vattnets resa runt jorden', keywords: ['vatten', 'moln', 'regn'] },
  ],
  vuxna: [
    { topic: 'Varför glömmer vi drömmar?', angle: 'Hjärnans städpatrull under sömnen', keywords: ['hjärnan', 'sömn', 'minne'] },
    { topic: 'Hur fungerar ett svart hål?', angle: 'Platsen där tiden saktar ner', keywords: ['rymden', 'fysik', 'tid'] },
    { topic: 'Varför känns tiden snabbare när vi blir äldre?', angle: 'Nya minnen som saktar ner tiden', keywords: ['psykologi', 'tid', 'minne'] },
  ],
};

const KIDS_BLOCKLIST = ['döda', 'blod', 'vapen', 'skräck', 'läskig', 'köp nu', 'länk i bio'];
const IP_WORDS = ['disney', 'marvel', 'pokemon', 'pokémon', 'mario', 'elsa', 'spider-man', 'pixar', 'nintendo'];

function srtTime(sec: number) {
  const ms = Math.round(sec * 1000);
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
}

// Matchar bara hela ord (så att t.ex. "gun" inte hittas i "gunga" och "mario" inte i "Marion")
const hasWord = (text: string, word: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu').test(text);

export class DemoEngine {
  private jobs = new Map<string, DemoJob>();
  private status: Record<AgentId, AgentStatus> = { research: 'idle', script: 'idle', video: 'idle', qc: 'idle', ceo: 'idle', publisher: 'idle' };
  private line: Promise<void> = Promise.resolve();
  private urls = new Map<string, string>();

  constructor(private emit: Emit) {}

  start() {
    this.emit({ type: 'hello', state: this.state() });
  }

  state(): State {
    return {
      mode: 'demo',
      model: null,
      agentStatus: { ...this.status },
      jobs: [...this.jobs.values()].map((j) => this.pub(j)).sort((a, b) => b.createdAt - a.createdAt),
    };
  }

  // ---------- Publika åtgärder (samma som serverns API) ----------
  createJob(input: { series: string; audience: string; topic: string; language: string; format: string; clipSource?: string }): Job {
    const series = input.series.trim().slice(0, 80);
    if (!series) throw new Error('Ange ett serienamn');
    const job: DemoJob = {
      id: Math.random().toString(36).slice(2, 10),
      series,
      audience: input.audience === 'barn' ? 'barn' : 'vuxna',
      language: input.language === 'en' ? 'en' : 'sv',
      format: input.format === '10min' ? '10min' : input.format === '5min' || input.format === 'long' ? '5min' : 'short',
      topic: input.topic.trim().slice(0, 200),
      status: 'queued',
      revisions: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      research: null,
      script: null,
      video: null,
      qc: null,
      publish: null,
      ceoFeedback: null,
      error: null,
      files: {},
      previousTitles: [...this.jobs.values()].filter((j) => j.series === series && j.script).map((j) => j.script!.title),
    };
    this.jobs.set(job.id, job);
    this.update(job);
    this.enqueue(async () => {
      job.research = await this.step(job, 'research', () => this.research(job));
      await this.handoff('research', 'script', job, 'research');
      await this.produceFromScript(job);
    });
    return this.pub(job);
  }

  approve(id: string): Job {
    const job = this.awaiting(id);
    this.update(job, { status: 'publishing' });
    this.ceoIdleIfDone();
    void (async () => {
      this.say('ceo', `Godkänt: "${job.script!.title}" 👑`);
      await this.handoff('ceo', 'publisher', job, 'godkänd video');
      job.publish = await this.step(job, 'publisher', () => this.publisher(job));
      this.update(job, { status: 'published' });
    })();
    return this.pub(job);
  }

  requestChanges(id: string, feedback: string): Job {
    const job = this.awaiting(id);
    const text = feedback.trim().slice(0, 1000);
    if (!text) throw new Error('Skriv vad som ska ändras');
    job.ceoFeedback = text;
    job.qc = null;
    job.revisions = 0;
    this.update(job, { status: 'queued' });
    this.ceoIdleIfDone();
    this.enqueue(async () => {
      this.say('ceo', `Ändra: ${text}`);
      await this.handoff('ceo', 'script', job, 'CEO-feedback');
      await this.produceFromScript(job);
    });
    return this.pub(job);
  }

  deleteJob(id: string) {
    const job = this.jobs.get(id);
    if (!job) throw new Error('Avsnittet finns inte');
    if (!['awaiting_approval', 'failed', 'published'].includes(job.status)) {
      throw new Error('Avsnittet kan inte raderas medan agenterna jobbar med det');
    }
    this.jobs.delete(id);
    for (const [key, url] of this.urls) {
      if (key.startsWith(`${id}/`)) {
        URL.revokeObjectURL(url);
        this.urls.delete(key);
      }
    }
    this.emit({ type: 'job_deleted', id });
    this.ceoIdleIfDone();
    return { ok: true };
  }

  fileUrl(id: string, name: string) {
    const key = `${id}/${name}`;
    const content = this.jobs.get(id)?.files[name];
    if (content === undefined) return '#';
    if (!this.urls.has(key)) {
      const type = name.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8';
      this.urls.set(key, URL.createObjectURL(new Blob([content], { type })));
    }
    return this.urls.get(key)!;
  }

  // ---------- Flödet ----------
  private async produceFromScript(job: DemoJob) {
    for (;;) {
      job.script = await this.step(job, 'script', () => this.script(job));
      await this.handoff('script', 'video', job, 'manus');
      job.video = await this.step(job, 'video', () => this.video(job));
      await this.handoff('video', 'qc', job, 'videoutkast');
      job.qc = await this.step(job, 'qc', () => this.qc(job));
      this.update(job);
      if (job.qc.passed || job.revisions >= MAX_QC_ROUNDS) break;
      job.revisions += 1;
      await this.handoff('qc', 'script', job, 'QC-anmärkningar');
    }
    await this.handoff('qc', 'ceo', job, 'färdig video');
    job.ceoFeedback = null;
    this.setStatus('ceo', 'waiting', job.id);
    this.update(job, { status: 'awaiting_approval' });
  }

  private enqueue(fn: () => Promise<void>) {
    this.line = this.line.then(fn).catch((e) => console.error(e));
  }

  private async step<T>(job: DemoJob, agent: AgentId, fn: () => Promise<T>): Promise<T> {
    this.update(job, { status: agent });
    this.setStatus(agent, 'working', job.id);
    try {
      return await fn();
    } finally {
      this.setStatus(agent, 'idle', job.id);
    }
  }

  private async handoff(from: AgentId, to: AgentId, job: DemoJob, label: string) {
    this.emit({ type: 'handoff', from, to, jobId: job.id, label });
    await sleep(HANDOFF_MS);
  }

  private say(agent: AgentId, text: string, jobId = '') {
    this.emit({ type: 'say', agent, text, jobId });
  }

  private setStatus(agent: AgentId, status: AgentStatus, jobId: string | null) {
    this.status[agent] = status;
    this.emit({ type: 'agent_status', agent, status, jobId });
  }

  private update(job: DemoJob, patch: Partial<Job> = {}) {
    Object.assign(job, patch, { updatedAt: Date.now() });
    this.emit({ type: 'job', job: this.pub(job) });
  }

  private pub(job: DemoJob): Job {
    const { files, previousTitles, ...rest } = job;
    return typeof structuredClone === 'function' ? structuredClone(rest) : JSON.parse(JSON.stringify(rest));
  }

  private awaiting(id: string) {
    const job = this.jobs.get(id);
    if (!job) throw new Error('Jobbet finns inte');
    if (job.status !== 'awaiting_approval') throw new Error('Jobbet väntar inte på godkännande');
    return job;
  }

  private ceoIdleIfDone() {
    const waiting = [...this.jobs.values()].some((j) => j.status === 'awaiting_approval');
    this.setStatus('ceo', waiting ? 'waiting' : 'idle', null);
  }

  // ---------- Agenterna (simulerade) ----------
  private async research(job: DemoJob) {
    this.say('research', job.topic ? `Gräver i "${job.topic}"…` : 'Bläddrar bland trender och idéer…', job.id);
    await sleep(1800);
    const p = pick(TOPICS[job.audience].filter((t) => !job.previousTitles.some((x) => x.startsWith(t.topic)))) ?? pick(TOPICS[job.audience]);
    const topic = job.topic || p.topic;
    this.say('research', 'Samlar fakta och källor…', job.id);
    await sleep(1600);
    this.say('research', `Hittade 4 fakta om "${topic}".`, job.id);
    return {
      topic,
      angle: job.topic ? `En överraskande vinkel på ${job.topic.toLowerCase()}` : p.angle,
      facts: [
        { claim: `Grundfakta om ${topic.toLowerCase()}`, source: 'Demo-källa' },
        { claim: 'Ett överraskande exempel som publiken kan relatera till', source: 'Demo-källa' },
        { claim: 'En siffra eller jämförelse som gör det konkret', source: 'Demo-källa' },
        { claim: 'Ett avslutande "visste du att…"', source: 'Demo-källa' },
      ],
      keywords: p.keywords,
      risks: ['Demoläge: fakta är inte verifierade'],
    };
  }

  private async script(job: DemoJob) {
    const changes = (job.qc && !job.qc.passed ? job.qc.issues.length : 0) + (job.ceoFeedback ? 1 : 0);
    this.say('script', changes ? `Skriver om manuset (${changes} ändringar)…` : 'Skriver manus…', job.id);
    await sleep(2200);
    const t = job.research!.topic;
    const scenes =
      job.audience === 'barn'
        ? [
            { narration: `Hej kompis! Har du någonsin undrat… ${t.toLowerCase()}`, visual: 'Glad liten robot tittar upp mot en stor ljus himmel', onScreenText: t },
            { narration: 'Det är faktiskt en riktig liten gåta. Ska vi lösa den tillsammans?', visual: 'Roboten tar fram ett förstoringsglas', onScreenText: 'Gåtan!' },
            { narration: 'Först tittar vi på den allra viktigaste ledtråden.', visual: 'Mjuk animation av första ledtråden, pastellfärger', onScreenText: 'Ledtråd 1' },
            { narration: 'Och sen händer något riktigt häftigt!', visual: 'Färgglada former som snurrar och glittrar', onScreenText: 'Wow!' },
            { narration: 'Så nu vet du hemligheten. Berätta den för någon du tycker om!', visual: 'Roboten vinkar, stjärnor runt omkring', onScreenText: 'Nu vet du!' },
          ]
        : [
            { narration: `${t} Svaret är konstigare än du tror.`, visual: 'Långsam inzoomning, mörk filmisk bakgrund', onScreenText: t },
            { narration: 'Forskare har länge undrat över just det här.', visual: 'Animerat laboratorium, mjukt ljus', onScreenText: '' },
            { narration: 'Det visar sig att förklaringen ligger i något vi gör varje dag.', visual: 'Vardagsscen i slow motion', onScreenText: 'Varje dag' },
            { narration: 'Och när man väl ser det kan man inte sluta se det.', visual: 'Abstrakt animation som byggs upp lager för lager', onScreenText: '' },
            { narration: 'Följ serien för fler frågor du inte visste att du hade.', visual: 'Seriens egen skylt, lugn bakgrund', onScreenText: job.series },
          ];
    const title = `${t} | ${job.series}`;
    this.say('script', `Klart: "${title}" – ${scenes.length} scener.`, job.id);
    return {
      title,
      hook: scenes[0].narration,
      scenes,
      outro: job.audience === 'barn' ? 'Hej då, vi ses nästa gång!' : 'Vi ses i nästa avsnitt.',
      description: `${t} – ett avsnitt av ${job.series}.`,
      tags: [job.series, ...job.research!.keywords],
    };
  }

  private async video(job: DemoJob) {
    const kids = job.audience === 'barn';
    const wps = kids ? 2.1 : 2.6;
    const aspect = job.format === 'short' ? '9:16' : '16:9';
    this.say('video', 'Räknar ut timing för varje scen…', job.id);
    let t = 0;
    const scenes = job.script!.scenes.map((s, i) => {
      const duration = Math.max(2.5, wordCount(s.narration) / wps + 0.6);
      const scene = {
        ...s,
        index: i + 1,
        start: t,
        duration,
        asset: { source: kids ? 'Egen AI-animation' : 'Egen AI-animation (filmisk)' },
      };
      t += duration;
      return scene;
    });
    await sleep(1200);
    this.say('video', kids ? 'Väljer en varm, lugn berättarröst…' : 'Väljer en tydlig berättarröst…', job.id);
    await sleep(1200);

    let n = 0;
    const srt = scenes
      .flatMap((s) => {
        const words = s.narration.split(/\s+/);
        const lines: string[] = [];
        for (let i = 0; i < words.length; i += 8) lines.push(words.slice(i, i + 8).join(' '));
        const per = s.duration / lines.length;
        return lines.map((line, k) => `${++n}\n${srtTime(s.start + k * per)} --> ${srtTime(s.start + (k + 1) * per)}\n${line}\n`);
      })
      .join('\n');
    job.files['subtitles.srt'] = srt;
    job.files['voiceover.txt'] = scenes.map((s) => `[Scen ${s.index}] ${s.narration}`).join('\n\n');
    job.files['storyboard.json'] = JSON.stringify({ title: job.script!.title, aspect, durationSec: t, scenes }, null, 2);
    const style = kids
      ? 'Mjuk, färgglad 3D-tecknad stil, pastellfärger, seriens lilla robot som huvudfigur.'
      : 'Filmisk, stiliserad 3D-animation, dov färgskala, seriens robot som återkommande figur.';
    const clips = scenes.flatMap((s) => {
      const parts = Math.max(1, Math.ceil(s.duration / 10));
      return Array.from({ length: parts }, (_, k) => ({
        id: `s${s.index}-c${k + 1}`,
        scene: s.index,
        duration: Number((s.duration / parts).toFixed(2)),
        aspect,
        provider: 'animation',
        prompt: `${s.visual}. ${style}`,
      }));
    });
    job.files['clips.json'] = JSON.stringify({ provider: 'animation', aspect, style, clips }, null, 2);

    this.say('video', `Storyboard klar: ${scenes.length} scener, ${t.toFixed(0)} s, ${aspect}.`, job.id);
    return { aspect, durationSec: Math.round(t), voice: kids ? 'varm och lugn' : 'tydlig och engagerande', scenes };
  }

  private async qc(job: DemoJob) {
    this.say('qc', 'Kontrollerar ljud, bild och upphovsrätt…', job.id);
    await sleep(1800);
    const s = job.script!;
    const v = job.video!;
    const text = s.scenes.map((x) => `${x.narration} ${x.visual}`).join(' ').toLowerCase();
    const issues: string[] = [];
    const max = { short: 60, '5min': 330, '10min': 630 }[job.format];
    const audio = { ok: v.durationSec <= max, note: `${v.durationSec} s berättarröst, röst: ${v.voice}` };
    if (!audio.ok) issues.push(`Videon är ${v.durationSec} s – max ${max} s för formatet.`);
    const visual = { ok: true, note: `${v.scenes.length} scener, ${v.aspect}` };
    const ipHits = IP_WORDS.filter((w) => hasWord(text, w));
    const copyright = { ok: !ipHits.length, note: ipHits.length ? `Skyddade namn: ${ipHits.join(', ')}` : 'Bara egna animationer' };
    if (ipHits.length) issues.push(`Upphovsrättsrisk: ${ipHits.join(', ')}.`);
    if (job.audience === 'barn') {
      const hits = KIDS_BLOCKLIST.filter((w) => hasWord(text, w));
      if (hits.length) issues.push(`Olämpligt för barn: ${hits.join(', ')}.`);
    }
    const fakta = { ok: true, note: 'Demoläge: fakta inte verifierade mot riktiga källor' };
    const suggestions = Math.random() < 0.6 ? ['Hooken kan göras mer exakt.'] : [];
    const checks = { fakta, ljud: audio, bild: visual, upphovsratt: copyright };
    const passed = issues.length === 0;
    this.say('qc', issues.length ? `⚠ ${issues.length} allvarligt: ${issues[0]}` : suggestions.length ? `1 förslag till CEO: ${suggestions[0]}` : 'Allt ser bra ut! ✔', job.id);
    return { passed, score: Math.round((Object.values(checks).filter((c) => c.ok).length / 4) * 100), checks, issues, suggestions };
  }

  private async publisher(job: DemoJob) {
    this.say('publisher', 'Förbereder titel, beskrivning och taggar…', job.id);
    await sleep(1500);
    job.files['youtube-metadata.json'] = JSON.stringify(
      {
        snippet: { title: job.script!.title, description: job.script!.description, tags: job.script!.tags, categoryId: job.audience === 'barn' ? '27' : '28' },
        status: { privacyStatus: 'private', selfDeclaredMadeForKids: job.audience === 'barn', containsSyntheticMedia: true },
      },
      null,
      2,
    );
    this.say('publisher', job.audience === 'barn' ? 'Markerad som "Made for Kids".' : 'Metadata klar.', job.id);
    await sleep(1000);
    this.say('publisher', 'Redo för uppladdning (demo – inget laddades upp).', job.id);
    return { uploaded: false, mode: 'demo', privacyStatus: 'private' };
  }
}
