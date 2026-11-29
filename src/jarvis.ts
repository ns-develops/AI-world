// Jarvis: en liten rosa ljuspunkt på sidan. Tryck på den så öppnas en större, levande ljuskälla
// som läser upp kanalens senaste YouTube-statistik på engelska. Bara i Live-läget (åtkomstkod).
import { api, type JarvisBrief } from './api';

// Rösten spelas in med mikrofonen (MediaRecorder) och görs om till text på servern med ElevenLabs.
// Det fungerar likadant i alla moderna webbläsare, även Safari på iPhone.
const canRecord = () => typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);
const recordType = () =>
  ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported?.(t)) || '';

/** 0,05 s tystnad som WAV – spelas i klicket för att låsa upp ljudet på iPhone. */
const SILENT_WAV = (() => {
  const n = 400;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o: number, t: string) => [...t].forEach((ch, i) => v.setUint8(o + i, ch.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 16000, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, n * 2, true);
  let bin = '';
  new Uint8Array(buf).forEach((b) => (bin += String.fromCharCode(b)));
  return `data:audio/wav;base64,${btoa(bin)}`;
})();

export class Jarvis {
  private dot: HTMLButtonElement;
  private overlay: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private textEl: HTMLParagraphElement;
  private statusEl: HTMLParagraphElement;
  private statsEl: HTMLDivElement;
  private audio: HTMLAudioElement | null = null;
  private actx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private level = 0;
  private speakingFake = false;
  private raf = 0;
  private open = false;
  private youEl!: HTMLParagraphElement;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private vadTimer = 0;
  private micLevel = 0;
  private listening = false;
  private thinking = false;
  private silentRounds = 0;
  private history: { role: 'user' | 'jarvis'; text: string }[] = [];
  private closeTimer = 0;
  private lastAudio = '';
  private speaking = false;
  private talkBtn!: HTMLButtonElement;

  constructor(root: HTMLElement) {
    this.dot = document.createElement('button');
    this.dot.className = 'jarvis-dot';
    this.dot.type = 'button';
    this.dot.hidden = true;
    this.dot.setAttribute('aria-label', 'Open Jarvis');
    this.dot.title = 'Jarvis';
    this.dot.addEventListener('click', () => this.show());

    this.overlay = document.createElement('div');
    this.overlay.className = 'jarvis-overlay';
    this.overlay.hidden = true;
    this.overlay.innerHTML = `
      <button type="button" class="jarvis-close" aria-label="Close">✕</button>
      <canvas class="jarvis-orb" width="520" height="520"></canvas>
      <p class="jarvis-status"></p>
      <p class="jarvis-you"></p>
      <p class="jarvis-text"></p>
      <button type="button" class="jarvis-talk" hidden>Tap to talk</button>
      <div class="jarvis-stats"></div>
      <button type="button" class="jarvis-replay" hidden>↻ Play again</button>`;
    this.canvas = this.overlay.querySelector('canvas')!;
    this.textEl = this.overlay.querySelector('.jarvis-text')!;
    this.statusEl = this.overlay.querySelector('.jarvis-status')!;
    this.statsEl = this.overlay.querySelector('.jarvis-stats')!;
    this.youEl = this.overlay.querySelector('.jarvis-you')!;
    // Tryck på ljuskällan för att prata igen (t.ex. om den slutat lyssna eller webbläsaren kräver ett klick)
    this.talkBtn = this.overlay.querySelector('.jarvis-talk')!;
    this.canvas.addEventListener('click', () => this.talkNow());
    this.talkBtn.addEventListener('click', () => this.talkNow());
    this.overlay.querySelector('.jarvis-close')!.addEventListener('click', () => this.hide());
    this.overlay.querySelector('.jarvis-replay')!.addEventListener('click', () => {
      this.stopListening();
      this.unlock();
      this.play(this.lastText, undefined, () => void this.listen());
    });
    this.overlay.addEventListener('click', (e) => e.target === this.overlay && this.hide());
    window.addEventListener('keydown', (e) => e.key === 'Escape' && this.open && this.hide());
    // Stängs skärmen, fliken eller appen slutar Jarvis lyssna och prata direkt
    document.addEventListener('visibilitychange', () => document.hidden && this.open && this.hide());
    window.addEventListener('pagehide', () => this.open && this.hide());

    root.append(this.dot, this.overlay);
  }

  /** Syns bara i Live-läget */
  setEnabled(on: boolean) {
    this.dot.hidden = !on;
    if (!on && this.open) this.hide();
  }

  private lastText = '';

  private async show() {
    this.open = true;
    this.overlay.hidden = false;
    this.dot.classList.add('active');
    this.textEl.textContent = 'Good Morning Sunshine!';
    this.youEl.textContent = '';
    this.talkBtn.hidden = true;
    this.history = [];
    this.silentRounds = 0;
    clearTimeout(this.closeTimer);
    this.statusEl.textContent = 'Reading your latest statistics…';
    this.statsEl.innerHTML = '';
    (this.overlay.querySelector('.jarvis-replay') as HTMLElement).hidden = true;
    this.loop();
    // Ljud och mikrofon måste låsas upp direkt i klicket, annars blockerar webbläsaren (särskilt på iPhone)
    this.unlock();
    try {
      const brief = await api.jarvis();
      if (!this.open) return;
      this.lastText = brief.text;
      this.textEl.textContent = brief.text;
      this.statusEl.textContent = '';
      this.renderStats(brief);
      this.history.push({ role: 'jarvis', text: brief.text });
      this.play(brief.text, brief.audio, () => void this.listen());
    } catch (err) {
      if (!this.open) return;
      this.statusEl.textContent = `Sorry, I couldn't read your statistics: ${(err as Error).message}`;
    }
  }

  private renderStats(b: JarvisBrief) {
    if (!b.stats) return;
    const f = (n: number) => n.toLocaleString('en-US');
    const money = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n).toLocaleString('en-US')}`;
    const tiles = [
      ['Subscribers', b.stats.subscribers == null ? 'Hidden' : f(b.stats.subscribers)],
      ['Total views', f(b.stats.totalViews)],
      ['Est. revenue', b.estimate ? `${money(b.estimate.low)}–${money(b.estimate.high)}` : '–'],
    ];
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    this.statsEl.innerHTML = `
      <div class="jarvis-tiles">${tiles.map(([l, v]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</div>
      ${b.stats.videos.length ? `<ul>${b.stats.videos
        .slice(0, 5)
        .map((v) => `<li><span>${esc(v.title)}</span><b>${f(v.views)} views</b></li>`)
        .join('')}</ul>` : ''}
      ${b.estimate ? `<small>Revenue is my own estimate: ${money(b.estimate.rpmLow)}–${money(b.estimate.rpmHigh)} per 1,000 views${b.estimate.monetizable ? '' : ', once the channel is monetized'}.</small>` : ''}`;
  }

  private play(text: string, audioB64?: string | null, onDone?: () => void) {
    this.stopAudio();
    const done = () => {
      replay.hidden = false;
      if (this.open) onDone?.();
    };
    const replay = this.overlay.querySelector('.jarvis-replay') as HTMLElement;
    if (audioB64) this.lastAudio = `data:audio/mpeg;base64,${audioB64}`;
    else if (audioB64 === null) this.lastAudio = '';
    if (this.lastAudio) {
      // Samma ljudelement hela tiden: det låstes upp när du tryckte på ljuspunkten (krävs på iPhone)
      const a = this.player();
      a.src = this.lastAudio;
      this.speaking = true;
      replay.hidden = true;
      a.onended = () => {
        this.speaking = false;
        done();
      };
      void a.play().catch(() => {
        this.speaking = false;
        // Blockerat av webbläsaren: prova webbläsarens egen röst i stället
        this.lastAudio = '';
        this.play(text, undefined, onDone);
      });
      return;
    }
    // Ingen ElevenLabs-röst: webbläsarens engelska röst
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'en-US';
      u.rate = 1;
      u.onstart = () => (this.speakingFake = true);
      u.onend = () => {
        this.speakingFake = false;
        done();
      };
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    } else done();
  }

  // ---------- Lyssna: du pratar, Jarvis svarar ----------
  /** Tryck på knappen eller ljuskällan: avbryt det som pågår och börja lyssna direkt (räknas som tillåtelse på iPhone). */
  private talkNow() {
    if (this.thinking) return;
    this.stopAudio();
    this.stopListening();
    this.silentRounds = 0;
    void this.listen();
  }

  /** Visar knappen "Tap to talk" när Jarvis inte lyssnar av sig själv. */
  private showTalk(msg: string) {
    this.statusEl.textContent = msg;
    this.talkBtn.hidden = false;
  }

  /** Lyssnar tills du har pratat klart (en kort tystnad), skickar ljudet till servern och svarar. */
  private async listen() {
    if (!this.open || this.listening || this.thinking) return;
    if (!canRecord()) {
      this.statusEl.textContent = "Voice input isn't supported in this browser – try Safari or Chrome.";
      this.talkBtn.hidden = true;
      return;
    }
    this.listening = true;
    this.talkBtn.hidden = true;
    this.statusEl.textContent = 'Listening…';
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      this.listening = false;
      this.silentRounds = 99;
      this.showTalk('Allow the microphone in your browser settings, then tap the button.');
      return;
    }
    if (!this.open || !this.listening) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;
    const type = recordType();
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    this.recorder = rec;
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

    // Märker när du pratar och när du har slutat (ljudnivån från mikrofonen)
    let heard = false;
    let lastSound = performance.now();
    const started = performance.now();
    let analyser: AnalyserNode | null = null;
    try {
      this.actx ??= new AudioContext();
      void this.actx.resume();
      analyser = this.actx.createAnalyser();
      analyser.fftSize = 512;
      this.actx.createMediaStreamSource(stream).connect(analyser);
    } catch {
      analyser = null;
    }
    const buf = new Float32Array(512);
    this.vadTimer = window.setInterval(() => {
      const now = performance.now();
      if (analyser) {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += v * v;
        const rms = Math.sqrt(sum / buf.length);
        this.micLevel = Math.min(1, rms * 8);
        if (rms > 0.02) {
          if (!heard) this.youEl.textContent = 'You: …';
          heard = true;
          lastSound = now;
        }
      } else if (now - started > 6000) heard = true; // utan nivåmätning: spela in 6 s
      if ((heard && now - lastSound > 1300) || now - started > (heard ? 20000 : 8000)) rec.stop();
    }, 100);

    rec.onstop = () => {
      clearInterval(this.vadTimer);
      this.micLevel = 0;
      stream.getTracks().forEach((t) => t.stop()); // mikrofonen av direkt
      this.stream = null;
      this.recorder = null;
      const wasListening = this.listening;
      this.listening = false;
      if (!this.open || !wasListening) return;
      if (heard && chunks.length) {
        this.silentRounds = 0;
        void this.answer(new Blob(chunks, { type: rec.mimeType || type || 'audio/webm' }));
      } else if (++this.silentRounds < 2) {
        void this.listen(); // tyst – lyssna en stund till
      } else {
        this.showTalk('Tap the button whenever you want to talk.');
      }
    };
    rec.start(250);
  }

  private stopListening() {
    clearInterval(this.vadTimer);
    this.listening = false; // onstop ser att lyssnandet avbröts och skickar inget
    if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.micLevel = 0;
  }

  private async answer(audio: Blob) {
    this.thinking = true;
    this.talkBtn.hidden = true;
    this.statusEl.textContent = 'Thinking…';
    try {
      const res = await api.jarvisVoice(audio, this.history);
      if (!this.open) return;
      if (!res.question) {
        this.thinking = false;
        this.youEl.textContent = '';
        this.statusEl.textContent = "I didn't catch that.";
        void this.listen();
        return;
      }
      this.youEl.textContent = `You: ${res.question}`;
      this.history.push({ role: 'user', text: res.question }, { role: 'jarvis', text: res.text });
      this.lastText = res.text;
      this.textEl.textContent = res.text;
      this.statusEl.textContent = '';
      this.thinking = false;
      this.play(res.text, res.audio, () => {
        if (res.end) {
          this.showTalk('Tap the button whenever you want to talk.');
          this.closeTimer = window.setTimeout(() => this.open && !this.listening && this.hide(), 2500);
        } else void this.listen();
      });
    } catch (err) {
      this.thinking = false;
      if (!this.open) return;
      this.statusEl.textContent = `Sorry, something went wrong: ${(err as Error).message}`;
    }
  }

  /** Ett enda ljudelement, kopplat till analysatorn så att ljuskällan rör sig i takt med rösten. */
  private player() {
    if (!this.audio) {
      const a = new Audio();
      a.setAttribute('playsinline', '');
      this.audio = a;
      if (this.actx) {
        try {
          const src = this.actx.createMediaElementSource(a);
          this.analyser = this.actx.createAnalyser();
          this.analyser.fftSize = 256;
          src.connect(this.analyser);
          this.analyser.connect(this.actx.destination);
        } catch {
          this.analyser = null;
        }
      }
    }
    return this.audio;
  }

  /** Körs direkt när du trycker på ljuspunkten: låser upp ljud, röst och mikrofon (iPhone kräver ett tryck). */
  private unlock() {
    try {
      this.actx ??= new AudioContext();
      void this.actx.resume();
    } catch {
      /* inget WebAudio */
    }
    const a = this.player();
    a.src = SILENT_WAV;
    void a.play().then(() => a.pause()).catch(() => {});
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
    }
  }

  private stopAudio() {
    this.audio?.pause();
    this.speaking = false;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    this.speakingFake = false;
  }

  private hide() {
    this.open = false;
    this.overlay.hidden = true;
    this.dot.classList.remove('active');
    clearTimeout(this.closeTimer);
    this.stopListening();
    this.thinking = false;
    this.stopAudio();
    cancelAnimationFrame(this.raf);
  }

  /** Den stora ljuskällan: rosa kärna, glöd och ringar som rör sig mer när Jarvis pratar. */
  private loop() {
    const c = this.canvas.getContext('2d')!;
    const W = this.canvas.width;
    const data = new Uint8Array(128);
    const draw = (now: number) => {
      if (!this.open) return;
      const t = now / 1000;
      let target = 0;
      if (this.analyser && this.speaking) {
        this.analyser.getByteFrequencyData(data);
        target = data.reduce((s, v) => s + v, 0) / data.length / 140;
      } else if (this.speakingFake) target = 0.35 + Math.abs(Math.sin(t * 9)) * 0.4;
      if (this.listening && !target) target = 0.12 + Math.abs(Math.sin(t * 2.2)) * 0.1 + this.micLevel * 0.6; // lyssnar: lugn puls + din röst
      if (this.thinking) target = 0.1 + Math.abs(Math.sin(t * 6)) * 0.08;
      this.level += (Math.min(1, target) - this.level) * 0.2;
      const lv = this.level;

      c.clearRect(0, 0, W, W);
      const cx = W / 2;
      const r = W * (0.16 + lv * 0.05 + Math.sin(t * 2) * 0.008);
      // yttre glöd
      const glow = c.createRadialGradient(cx, cx, r * 0.2, cx, cx, r * 3);
      glow.addColorStop(0, `rgba(255,111,181,${0.55 + lv * 0.3})`);
      glow.addColorStop(0.4, 'rgba(255,111,181,0.18)');
      glow.addColorStop(1, 'rgba(255,111,181,0)');
      c.fillStyle = glow;
      c.fillRect(0, 0, W, W);
      // roterande ringar
      c.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const rr = r * (1.45 + i * 0.32) + lv * 18 * (i + 1);
        // lila ton när Jarvis lyssnar, rosa annars
        c.strokeStyle = this.listening
          ? `rgba(${200 - i * 20},${150 - i * 20},255,${0.6 - i * 0.13})`
          : `rgba(255,${170 - i * 30},${215 - i * 15},${0.55 - i * 0.13})`;
        c.lineWidth = 3 - i * 0.6;
        const start = t * (0.6 + i * 0.35) * (i % 2 ? -1 : 1);
        for (let k = 0; k < 3; k++) {
          c.beginPath();
          c.arc(cx, cx, rr, start + (k * Math.PI * 2) / 3, start + (k * Math.PI * 2) / 3 + 1.2 + lv * 0.8);
          c.stroke();
        }
      }
      // små gnistor som kretsar
      for (let i = 0; i < 24; i++) {
        const a = t * (0.4 + (i % 5) * 0.12) + i * 2.4;
        const d = r * (1.3 + ((i * 37) % 10) / 10) + lv * 30;
        c.fillStyle = `rgba(255,200,230,${0.4 + 0.5 * Math.abs(Math.sin(t * 2 + i))})`;
        c.beginPath();
        c.arc(cx + Math.cos(a) * d, cx + Math.sin(a) * d, 2 + (i % 3), 0, Math.PI * 2);
        c.fill();
      }
      // kärnan
      const core = c.createRadialGradient(cx - r * 0.3, cx - r * 0.3, r * 0.1, cx, cx, r);
      core.addColorStop(0, '#ffffff');
      core.addColorStop(0.35, '#ffd0e8');
      core.addColorStop(1, '#ff6fb5');
      c.fillStyle = core;
      c.beginPath();
      c.arc(cx, cx, r, 0, Math.PI * 2);
      c.fill();
      this.raf = requestAnimationFrame(draw);
    };
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(draw);
  }
}
