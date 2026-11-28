// Animerade scener för förhandsvisningen i CEO-vyn. Allt ritas i kod (canvas):
// seriens robot, bakgrund, effekter och undertexter. Inga API:er behövs.
import type { Job } from './types';

type Mode = 'look' | 'rainbow' | 'bounce' | 'wave' | 'night';
type Ctx = CanvasRenderingContext2D;

const KIDS_BG = ['#BFE6FF', '#FFE9A8', '#7FB8F0', '#FFD6E7', '#D4F7C5', '#FFE0C7'];
const KIDS_GROUND = ['#9AD46B', '#F2DFA6', '#9AD46B', '#F4B6D2', '#8CCB6A', '#E8C9A0'];
const ADULT_BG = ['#1B2238', '#25485A', '#43405E', '#2B1D2F', '#22202B', '#10272E'];
const ADULT_GROUND = ['#2A3352', '#1E3A48', '#2F2D45', '#3A2533', '#2F2D3A', '#173640'];
const RAINBOW = ['#FF6B6B', '#FFA94D', '#FFD43B', '#69DB7C', '#4DABF7', '#9775FA'];

/** Väljer animation utifrån bildbeskrivningen som Script Agent skrev. */
function pickMode(text: string, i: number, n: number): Mode {
  const s = text.toLowerCase();
  if (i === n - 1 || /vinka|hej då|följ|slut|bye|follow|wave/.test(s)) return 'wave';
  if (/natt|rymd|stjärn|mörk|svart hål|night|space|star|dark/.test(s)) return 'night';
  if (/regnbåg|färg|glitter|rainbow|colou?r/.test(s)) return 'rainbow';
  if (/studs|snurr|former|animation|lager|slow motion|bounce|spin|shape/.test(s)) return 'bounce';
  if (i === 0 || /tittar|upp mot|himmel|look|sky/.test(s)) return 'look';
  return (['bounce', 'rainbow', 'look'] as Mode[])[i % 3];
}

function createRenderer(canvas: HTMLCanvasElement, job: Job) {
  const c = canvas.getContext('2d') as Ctx;
  const W = canvas.width;
  const H = canvas.height;
  const k = Math.min(W, H) / 270; // skala, så samma ritning funkar för 9:16 och 16:9
  const kids = job.audience === 'barn';
  const scenes = job.video!.scenes;
  const modes = scenes.map((sc, i) => pickMode(`${sc.visual} ${sc.narration}`, i, scenes.length));
  const CAST_COLORS = ['#FF6FB5', '#4F8CFF', '#2EC4A6'];
  const castIndex = new Map((job.cast || []).map((c, i) => [c.name, i]));
  let robotColor = kids ? '#FF6FB5' : '#4F8CFF';
  const groundY = H * 0.8;
  const stars = Array.from({ length: 60 }, () => ({ x: Math.random() * W, y: Math.random() * groundY * 0.75, p: Math.random() * 6 }));

  function robot(x: number, y: number, t: number, mode: Mode) {
    const bob = Math.sin(t * 4) * 3;
    c.save();
    c.translate(x, y + bob * k);
    c.scale(k, k);
    // ben och fötter
    c.fillStyle = '#9AA1B5';
    c.fillRect(-16, 40, 10, 22);
    c.fillRect(6, 40, 10, 22);
    c.fillStyle = robotColor;
    c.fillRect(-20, 58, 16, 8);
    c.fillRect(4, 58, 16, 8);
    // kropp
    c.fillRect(-26, 0, 52, 44);
    c.fillStyle = '#EEF1F7';
    c.fillRect(-12, 10, 24, 16);
    c.fillStyle = robotColor;
    c.beginPath();
    c.arc(0, 18, 3 + Math.abs(Math.sin(t * 5)) * 1.5, 0, Math.PI * 2);
    c.fill();
    // armar
    const right = mode === 'wave' ? -2.4 + Math.sin(t * 8) * 0.5 : mode === 'bounce' ? Math.sin(t * 6) * 0.6 : mode === 'look' ? -0.5 : 0.15;
    const left = mode === 'bounce' ? -Math.sin(t * 6) * 0.6 : mode === 'rainbow' ? 0.9 + Math.sin(t * 3) * 0.2 : -0.15;
    for (const [ax, rot] of [[30, right], [-30, -left]] as [number, number][]) {
      c.save();
      c.translate(ax, 6);
      c.rotate(rot);
      c.fillStyle = '#9AA1B5';
      c.fillRect(-4, 0, 8, 30);
      c.fillStyle = robotColor;
      c.beginPath();
      c.arc(0, 32, 7, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
    // huvud, visir, ögon
    c.fillStyle = '#EEF1F7';
    c.fillRect(-26, -40, 52, 36);
    c.fillStyle = '#1C2033';
    c.fillRect(-20, -32, 40, 18);
    const blink = t % 3.2 < 0.12 ? 1 : 7;
    const look = mode === 'look' ? -3 : 0;
    c.fillStyle = robotColor;
    c.fillRect(-13, -26 + look, 9, blink);
    c.fillRect(4, -26 + look, 9, blink);
    // antenn
    c.fillStyle = '#9AA1B5';
    c.fillRect(-1, -54, 2, 14);
    c.fillStyle = robotColor;
    c.beginPath();
    c.arc(0, -56, 5 + Math.abs(Math.sin(t * 5)) * 2, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function wrap(text: string, maxWidth: number) {
    const lines: string[] = [];
    let cur = '';
    for (const w of text.split(/\s+/)) {
      const test = cur ? `${cur} ${w}` : w;
      if (c.measureText(test).width > maxWidth && cur) {
        lines.push(cur);
        cur = w;
      } else cur = test;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  /** Ritar en bildruta. t = total tid, lt = tid i scenen, reveal = andel av repliken som visas. */
  function draw(i: number, t: number, lt: number, reveal: number) {
    const sc = scenes[i];
    const mode = modes[i];
    const night = mode === 'night' || !kids;
    c.fillStyle = mode === 'night' ? (kids ? '#2B2F5C' : '#0E1224') : (kids ? KIDS_BG : ADULT_BG)[i % 6];
    c.fillRect(0, 0, W, H);

    if (night) {
      for (const s of stars) {
        c.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(t * 2 + s.p));
        c.fillStyle = '#ffffff';
        c.fillRect(s.x, s.y, 2 * k, 2 * k);
      }
      c.globalAlpha = 1;
      if (mode === 'night') {
        c.fillStyle = '#FFF4C2';
        c.beginPath();
        c.arc(W - 55 * k, 65 * k, 22 * k, 0, Math.PI * 2);
        c.fill();
      }
    } else {
      c.fillStyle = '#FFD45E';
      c.beginPath();
      c.arc(W - 55 * k, 70 * k, (24 + Math.sin(t * 2) * 2) * k, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#ffffff';
      for (const [speed, y, off] of [[12, 95, 0], [8, 145, 160]]) {
        const x = ((t * speed * k + off * k) % (W + 80 * k)) - 60 * k;
        c.beginPath();
        c.arc(x, y * k, 14 * k, 0, Math.PI * 2);
        c.arc(x + 16 * k, (y - 6) * k, 16 * k, 0, Math.PI * 2);
        c.arc(x + 32 * k, y * k, 13 * k, 0, Math.PI * 2);
        c.fill();
      }
    }

    if (mode === 'rainbow') {
      const r = Math.min(W / 2 - 12, 150 * k);
      RAINBOW.forEach((col, n) => {
        c.strokeStyle = col;
        c.lineWidth = 7 * k;
        c.beginPath();
        c.arc(W / 2, groundY - 20 * k, r - n * 8 * k, Math.PI, Math.PI + Math.PI * Math.min(1, lt / 1.5));
        c.stroke();
      });
    }
    if (mode === 'bounce') {
      for (let n = 0; n < 8; n++) {
        const x = (n * 47 * k + t * 60 * k) % W;
        const y = groundY * 0.35 + Math.abs(Math.sin(t * 3 + n)) * groundY * 0.22;
        c.fillStyle = kids ? RAINBOW[n % RAINBOW.length] : '#7FD6C2';
        c.beginPath();
        c.arc(x, y, 6 * k, 0, Math.PI * 2);
        c.fill();
      }
    }

    c.fillStyle = mode === 'night' ? (kids ? '#3B4A7A' : '#1A2035') : (kids ? KIDS_GROUND : ADULT_GROUND)[i % 6];
    c.fillRect(0, groundY, W, H - groundY);
    // Figurerna i scenen (från rollistan) står bredvid varandra; den som pratar rör sig mest
    const chars = (sc.characters || []).filter((n) => castIndex.has(n));
    if (chars.length) {
      const speaking = currentLine(sc, lt)?.speaker;
      const scale = chars.length === 3 ? 0.78 : chars.length === 2 ? 0.9 : 1;
      chars.forEach((name, n) => {
        robotColor = CAST_COLORS[castIndex.get(name)! % CAST_COLORS.length];
        const x = (W * (n + 1)) / (chars.length + 1);
        c.save();
        c.translate(x, groundY);
        c.scale(scale, scale);
        robot(0, -64 * k, t + n * 0.7, speaking === name ? 'bounce' : mode);
        c.restore();
        c.fillStyle = 'rgba(0,0,0,0.45)';
        c.font = `600 ${Math.round(11 * k)}px Fredoka, system-ui, sans-serif`;
        c.textAlign = 'center';
        const tw = c.measureText(name).width + 12 * k;
        c.fillRect(x - tw / 2, groundY + 6 * k, tw, 16 * k);
        c.fillStyle = '#ffffff';
        c.fillText(name, x, groundY + 18 * k);
      });
      robotColor = kids ? '#FF6FB5' : '#4F8CFF';
    } else {
      robot(W / 2, groundY - 64 * k, t, mode);
    }

    overlay(sc, lt, reveal);
  }

  /** Rubrik och undertexter ovanpå bilden (används både för kod-animationer och Runway-klipp). */
  function overlay(sc: (typeof scenes)[number], lt: number, reveal: number) {
    // rubriktext som tonar in
    const title = sc.onScreenText || '';
    if (title) {
      const a = Math.min(1, lt * 3);
      c.globalAlpha = a;
      c.fillStyle = '#ffffff';
      c.strokeStyle = 'rgba(0,0,0,0.35)';
      c.lineWidth = 4 * k;
      c.font = `600 ${Math.round(20 * k)}px Fredoka, system-ui, sans-serif`;
      c.textAlign = 'center';
      const lines = wrap(title, W - 40 * k);
      lines.forEach((l, n) => {
        const y = (46 + n * 24 + (1 - a) * 10) * k;
        c.strokeText(l, W / 2, y);
        c.fillText(l, W / 2, y);
      });
      c.globalAlpha = 1;
    }

    // undertexter som skrivs fram i takt med rösten (dialog: en replik i taget, med namn)
    let shown: string;
    const line = currentLine(sc, lt);
    if (line && 'start' in line) {
      const words = line.text.split(/\s+/);
      const f = Math.min(1, (lt - line.start) / Math.max(0.4, (line.end - line.start) * 0.85));
      const part = words.slice(0, Math.max(1, Math.ceil(words.length * f))).join(' ');
      shown = line.speaker && line.speaker !== 'Berättare' ? `${line.speaker}: ${part}` : part;
    } else {
      const words = sc.narration.split(/\s+/);
      shown = words.slice(0, Math.max(0, Math.ceil(words.length * reveal))).join(' ');
    }
    if (shown) {
      c.font = `${Math.round(14 * k)}px Fredoka, system-ui, sans-serif`;
      c.textAlign = 'center';
      const lines = wrap(shown, W - 56 * k);
      const lh = 20 * k;
      const bh = lines.length * lh + 14 * k;
      const by = H - bh - 18 * k;
      c.fillStyle = 'rgba(0,0,0,0.6)';
      c.fillRect(16 * k, by, W - 32 * k, bh);
      c.fillStyle = '#ffffff';
      lines.forEach((l, n) => c.fillText(l, W / 2, by + 22 * k + n * lh));
    }
    }

  /** Repliken som hörs just nu (bara när den riktiga rösten har tider per replik). */
  function currentLine(sc: (typeof scenes)[number], lt: number) {
    const timings = sc.lineTimings;
    if (!timings?.length) return null;
    return timings.find((l) => lt >= l.start && lt < l.end) || (lt >= timings[timings.length - 1].end ? timings[timings.length - 1] : timings[0]);
  }

  /** Ritar en bildruta från ett Runway-klipp (beskuren så att den fyller rutan) och lägger på text. */
  function drawVideo(video: HTMLVideoElement, i: number, lt: number, reveal: number) {
    c.fillStyle = '#000';
    c.fillRect(0, 0, W, H);
    if (video.readyState >= 2 && video.videoWidth) {
      const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
      const vw = video.videoWidth * scale;
      const vh = video.videoHeight * scale;
      c.drawImage(video, (W - vw) / 2, (H - vh) / 2, vw, vh);
    }
    overlay(scenes[i], lt, reveal);
  }

  function end() {
    c.fillStyle = 'rgba(0,0,0,0.55)';
    c.fillRect(0, 0, W, H);
    c.fillStyle = '#ffffff';
    c.textAlign = 'center';
    c.font = `600 ${Math.round(22 * k)}px Fredoka, system-ui, sans-serif`;
    c.fillText('Slut', W / 2, H / 2);
  }

  return { draw, drawVideo, end, count: scenes.length };
}

/** Visar första bilden innan man trycker på play. */
export function drawPoster(canvas: HTMLCanvasElement, job: Job) {
  createRenderer(canvas, job).draw(0, 0, 1, 0);
}

/** Spelar upp alla scener. Med audioUrl används den riktiga rösten (ElevenLabs), annars webbläsarens röst. */
interface PlayOpts {
  /** Färdigt ljudelement (används vid inspelning, så att ljudet kan fångas) */
  audio?: HTMLAudioElement;
  /** Hämta klippen med CORS – krävs för att canvasen ska kunna spelas in */
  crossOrigin?: boolean;
  onEnded?: () => void;
}

export function playScenes(
  canvas: HTMLCanvasElement,
  job: Job,
  audioUrl?: string,
  clipUrl?: (file: string) => string,
  opts: PlayOpts = {},
) {
  const clips = job.video?.runwayClips;
  if (clips?.length && clipUrl) return playWithClips(canvas, job, clips, clipUrl, audioUrl, opts);
  if (audioUrl) return playWithAudio(canvas, job, audioUrl, opts);
  return playWithSpeech(canvas, job);
}

/**
 * Spelar in hela videon i webbläsaren: samma bild som förhandsvisningen (Runway-klipp eller
 * animationer, rubriker och undertexter) plus ElevenLabs-rösten. Tar lika lång tid som videon.
 */
export function recordScenes(
  job: Job,
  audioUrl: string,
  clipUrl: (file: string) => string,
  onProgress: (fraction: number) => void,
): { done: Promise<Blob>; cancel: () => void } {
  const portrait = job.video!.aspect === '9:16';
  const holder = document.createElement('div');
  Object.assign(holder.style, { position: 'fixed', left: '-10000px', top: '0', width: '1px', height: '1px', overflow: 'hidden' });
  const canvas = document.createElement('canvas');
  canvas.width = portrait ? 720 : 1280;
  canvas.height = portrait ? 1280 : 720;
  holder.appendChild(canvas);
  document.body.appendChild(holder);

  const audio = new Audio();
  audio.crossOrigin = 'anonymous';
  audio.src = audioUrl;
  const actx = new AudioContext();
  const dest = actx.createMediaStreamDestination();
  actx.createMediaElementSource(audio).connect(dest);
  void actx.resume();

  const stream = new MediaStream([...canvas.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]);
  const types = ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 6_000_000 });
  const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);

  let player: { stop: () => void } | null = null;
  const timer = setInterval(() => audio.duration && onProgress(Math.min(1, audio.currentTime / audio.duration)), 500);
  const cleanup = () => {
    clearInterval(timer);
    player?.stop();
    void actx.close();
    holder.remove();
  };
  let cancelled = false;
  const done = new Promise<Blob>((resolve, reject) => {
    rec.onstop = () => {
      cleanup();
      if (cancelled) reject(new Error('Inspelningen avbröts'));
      else resolve(new Blob(chunks, { type: (rec.mimeType || mimeType || 'video/webm').split(';')[0] }));
    };
    rec.onerror = () => {
      cleanup();
      reject(new Error('Inspelningen misslyckades'));
    };
  });
  rec.start(1000);
  player = playScenes(canvas, job, audioUrl, clipUrl, {
    audio,
    crossOrigin: true,
    onEnded: () => setTimeout(() => rec.state !== 'inactive' && rec.stop(), 700),
  });
  return {
    done,
    cancel() {
      cancelled = true;
      if (rec.state !== 'inactive') rec.stop();
    },
  };
}

/** Runway AI-klipp i rätt ordning, synkade med rösten (eller en klocka om rösten saknas). */
function playWithClips(
  canvas: HTMLCanvasElement,
  job: Job,
  clips: NonNullable<NonNullable<Job['video']>['runwayClips']>,
  clipUrl: (file: string) => string,
  audioUrl?: string,
  opts: PlayOpts = {},
) {
  const r = createRenderer(canvas, job);
  const scenes = job.video!.scenes;
  const sceneStarts = scenes.map((sc, i) => sc.start ?? scenes.slice(0, i).reduce((s, x) => s + x.duration, 0));
  const total = sceneStarts[scenes.length - 1] + scenes[scenes.length - 1].duration;

  // Två videoelement som turas om, så att nästa klipp hinner laddas
  const players = [0, 1].map(() => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    if (opts.crossOrigin) v.crossOrigin = 'anonymous';
    Object.assign(v.style, { position: 'absolute', width: '1px', height: '1px', opacity: '0', pointerEvents: 'none' });
    canvas.parentElement?.appendChild(v);
    return v;
  });
  let current = -1;
  let active = 0;
  const load = (idx: number, el: HTMLVideoElement) => {
    if (idx < clips.length && el.dataset.clip !== String(idx)) {
      el.dataset.clip = String(idx);
      el.src = clipUrl(clips[idx].file);
    }
  };
  load(0, players[0]);
  load(1, players[1]);

  const audio = opts.audio ?? (audioUrl ? new Audio(audioUrl) : null);
  const t0 = performance.now();
  let endedFired = false;
  const now = () => (audio ? audio.currentTime : (performance.now() - t0) / 1000);
  const ended = () => (audio ? audio.ended : now() >= total);
  let stopped = false;
  let raf = 0;

  const frame = () => {
    if (stopped) return;
    const ct = now();
    let ci = 0;
    while (ci < clips.length - 1 && ct >= clips[ci + 1].start) ci++;
    // Saknas klipp för den här delen (Runway strulade) visas animationen i stället
    const covered = ct >= clips[ci].start && ct < clips[ci].start + clips[ci].duration + 0.25;
    if (covered && ci !== current) {
      current = ci;
      active = players.findIndex((p) => p.dataset.clip === String(ci));
      if (active < 0) {
        active = 0;
        load(ci, players[0]);
      }
      const v = players[active];
      v.currentTime = 0;
      void v.play().catch(() => {});
      load(ci + 1, players[1 - active]); // ladda nästa i det andra elementet
    }
    let si = 0;
    while (si < scenes.length - 1 && ct >= sceneStarts[si + 1]) si++;
    const lt = ct - sceneStarts[si];
    const reveal = ended() ? 1 : Math.min(1, lt / Math.max(0.5, scenes[si].duration * 0.85));
    if (covered) r.drawVideo(players[active], si, lt, reveal);
    else r.draw(si, ct, lt, reveal);
    if (ended()) {
      r.end();
      if (!endedFired) {
        endedFired = true;
        opts.onEnded?.();
      }
    }
    raf = requestAnimationFrame(frame);
  };
  void audio?.play().catch(() => {});
  raf = requestAnimationFrame(frame);
  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
      audio?.pause();
      players.forEach((p) => {
        p.pause();
        p.remove();
      });
    },
  };
}

function playWithAudio(canvas: HTMLCanvasElement, job: Job, audioUrl: string, opts: PlayOpts = {}) {
  const r = createRenderer(canvas, job);
  const scenes = job.video!.scenes;
  const starts: number[] = [];
  let acc = 0;
  for (const sc of scenes) {
    starts.push(sc.start ?? acc);
    acc = (sc.start ?? acc) + sc.duration;
  }
  const audio = opts.audio ?? new Audio(audioUrl);
  let stopped = false;
  let raf = 0;
  let endedFired = false;
  const frame = () => {
    if (stopped) return;
    const ct = audio.currentTime;
    let i = 0;
    while (i < scenes.length - 1 && ct >= starts[i + 1]) i++;
    const lt = ct - starts[i];
    r.draw(i, ct, lt, audio.ended ? 1 : Math.min(1, lt / Math.max(0.5, scenes[i].duration * 0.85)));
    if (audio.ended) {
      r.end();
      if (!endedFired) {
        endedFired = true;
        opts.onEnded?.();
      }
    }
    raf = requestAnimationFrame(frame);
  };
  void audio.play().catch(() => r.end());
  raf = requestAnimationFrame(frame);
  return {
    stop() {
      stopped = true;
      cancelAnimationFrame(raf);
      audio.pause();
    },
  };
}

function playWithSpeech(canvas: HTMLCanvasElement, job: Job) {
  const r = createRenderer(canvas, job);
  const scenes = job.video!.scenes;
  const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
  const start = performance.now();
  let index = 0;
  let sceneStart = start;
  let stopped = false;
  let finished = false;
  let timer = 0;
  let raf = 0;

  const next = () => {
    if (stopped) return;
    index += 1;
    if (index >= scenes.length) {
      finished = true;
      return;
    }
    playScene();
  };

  const playScene = () => {
    sceneStart = performance.now();
    const sc = scenes[index];
    const fallback = () => (timer = window.setTimeout(next, sc.duration * 1000));
    if (!synth) return fallback();
    const u = new SpeechSynthesisUtterance(sc.narration);
    u.lang = job.language === 'en' ? 'en-US' : 'sv-SE';
    u.rate = job.audience === 'barn' ? 0.95 : 1.05;
    u.pitch = job.audience === 'barn' ? 1.2 : 1;
    u.onend = () => !stopped && (timer = window.setTimeout(next, 300));
    u.onerror = fallback;
    synth.speak(u);
  };

  const frame = (now: number) => {
    if (stopped) return;
    const i = Math.min(index, scenes.length - 1);
    const lt = (now - sceneStart) / 1000;
    r.draw(i, (now - start) / 1000, lt, finished ? 1 : Math.min(1, lt / Math.max(1, scenes[i].duration * 0.85)));
    if (finished) r.end();
    raf = requestAnimationFrame(frame);
  };

  synth?.cancel();
  playScene();
  raf = requestAnimationFrame(frame);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      synth?.cancel();
    },
  };
}
