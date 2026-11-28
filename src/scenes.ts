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


type Kind = 'robot' | 'octopus' | 'owl' | 'human' | 'cat' | 'dog' | 'bunny' | 'bear';
interface Look { kind: Kind; color?: string; accent?: string; glasses: boolean; scarf: boolean; coat: boolean; hood: boolean }

const COLOR_WORDS: [RegExp, string][] = [
  [/rosa|pink/, '#FF6FB5'], [/lila|violett|purple/, '#9B6BFF'], [/brun|brown/, '#9A6A44'],
  [/grön|green/, '#3DBE6A'], [/blå|blue/, '#4F8CFF'], [/gul|yellow|guld|gold/, '#FFC83D'],
  [/röd|red/, '#F0514B'], [/orange/, '#FF8A3D'], [/svart|black/, '#3A3F52'], [/vit|white/, '#EEF1F7'],
  [/grå|grey|gray|silver/, '#B7BDCC'], [/turkos|teal|cyan/, '#2EC4A6'],
];

/** Läser figurens beskrivning och väljer vilken sorts figur som ska ritas (robot, bläckfisk, uggla, människa …). */
export function lookFor(description = ''): Look {
  const d = description.toLowerCase();
  const kind: Kind =
    /bläckfisk|octopus/.test(d) ? 'octopus'
    : /uggla|owl/.test(d) ? 'owl'
    : /katt|kisse|cat|kitten/.test(d) ? 'cat'
    : /hund|valp|dog|puppy/.test(d) ? 'dog'
    : /kanin|hare|bunny|rabbit/.test(d) ? 'bunny'
    : /björn|nalle|bear/.test(d) ? 'bear'
    : /robot|android|droid/.test(d) ? 'robot'
    : /man\b|kvinna|flicka|pojke|tjej|kille|barn\b|person|forskare|lärare|doktor|människa|woman|girl|boy|scientist|teacher|human/.test(d) ? 'human'
    : 'robot';
  const found = [...d.matchAll(new RegExp(COLOR_WORDS.map(([r]) => r.source).join('|'), 'g'))]
    .map((m) => COLOR_WORDS.find(([r]) => r.test(m[0]))![1]);
  return {
    kind, color: found[0], accent: found[1],
    glasses: /glasögon|glasses/.test(d), scarf: /sjal|halsduk|scarf/.test(d),
    coat: /labbrock|rock\b|coat/.test(d), hood: /huvtröja|hoodie/.test(d),
  };
}


type Theme = 'ocean' | 'space' | 'forest' | 'city' | 'winter' | 'lab' | 'dino' | 'farm' | 'rain';
const THEME_WORDS: [Theme, RegExp][] = [
  ['space', /rymd|planet|stjärn|måne|månen|raket|astronaut|galax|solsystem|space|rocket|moon|\bstars?\b|galaxy/],
  ['ocean', /\bhav\b|havet|under vattnet|fisk|valar\b|\bhaj|korall|sjöstjärn|strand|ocean|sea\b|underwater|fish|whale|shark|coral|beach/],
  ['dino', /dinosaur|dino|vulkan|urtid|fossil|volcano|prehistoric/],
  ['winter', /snö|vinter|isbjörn|pingvin|\bjul\b|kyla|snow|winter|\bice\b|penguin|christmas/],
  ['lab', /labb|experiment|kemi|forsk|vetenskap|teknik|dator|\blab\b|science|chemistry|computer|tech/],
  ['city', /stad|staden|hus|bil|buss|trafik|gata|city|town|car\b|bus\b|street|traffic|ekonomi|pengar|money|business/],
  ['farm', /bondgård|ko\b|kor\b|gris|häst|traktor|farm|cow|pig|horse|tractor/],
  ['rain', /regn|åska|moln|väder|storm|rain|thunder|weather|cloud/],
  ['forest', /skog|träd|svamp|natur|djur|insekt|blomm|forest|tree|nature|animal|bug|flower|garden|trädgård/],
];
/** Väljer bakgrund utifrån vad scenen (eller avsnittet) handlar om. */
export function themeFor(text = ''): Theme | null {
  const d = text.toLowerCase();
  for (const [theme, re] of THEME_WORDS) if (re.test(d)) return theme;
  return null;
}
const THEME_COLORS: Record<Theme, { sky: [string, string]; skyNight: [string, string]; ground: string; groundNight: string }> = {
  ocean: { sky: ['#5EC8F2', '#1E78C8'], skyNight: ['#123A66', '#061A33'], ground: '#F2D99A', groundNight: '#6B5E45' },
  space: { sky: ['#1B1446', '#3B2A7A'], skyNight: ['#05040F', '#1B1446'], ground: '#A6A9B8', groundNight: '#4A4C5A' },
  forest: { sky: ['#BDEBFF', '#E8F8D8'], skyNight: ['#1C2E3A', '#2A3F35'], ground: '#6FBF54', groundNight: '#2C4A2A' },
  city: { sky: ['#9ED8FF', '#FFE6C4'], skyNight: ['#1A1C3A', '#3A2D4F'], ground: '#8C92A3', groundNight: '#2C2F3D' },
  winter: { sky: ['#CFEAFF', '#F2F8FF'], skyNight: ['#1E2A48', '#3B4D70'], ground: '#FFFFFF', groundNight: '#C9D6EA' },
  lab: { sky: ['#E6F0FF', '#CFE0F5'], skyNight: ['#1D2433', '#2A3447'], ground: '#B9C3D6', groundNight: '#3A4356' },
  dino: { sky: ['#FFC98A', '#FF9E6B'], skyNight: ['#3A1E2A', '#5A2A2A'], ground: '#B9874F', groundNight: '#4A3320' },
  farm: { sky: ['#AEE2FF', '#FFF4C8'], skyNight: ['#1C2A40', '#33304A'], ground: '#8ED16A', groundNight: '#2F4A2A' },
  rain: { sky: ['#8FA3B8', '#C3CFDB'], skyNight: ['#1E2633', '#323D4D'], ground: '#6E9E5C', groundNight: '#2A3A2A' },
};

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
  const castLook = new Map((job.cast || []).map((c) => [c.name, lookFor(c.description)]));
  let robotColor = kids ? '#FF6FB5' : '#4F8CFF';
  const groundY = H * 0.8;
  const stars = Array.from({ length: 60 }, () => ({ x: Math.random() * W, y: Math.random() * groundY * 0.75, p: Math.random() * 6 }));

  /** Armar som rör sig likadant för alla figurer (vinkar, studsar, tittar upp). */
  function armAngles(t: number, mode: Mode): [number, number] {
    const right = mode === 'wave' ? -2.4 + Math.sin(t * 8) * 0.5 : mode === 'bounce' ? Math.sin(t * 6) * 0.6 : mode === 'look' ? -0.5 : 0.15;
    const left = mode === 'bounce' ? -Math.sin(t * 6) * 0.6 : mode === 'rainbow' ? 0.9 + Math.sin(t * 3) * 0.2 : -0.15;
    return [right, left];
  }
  function circle(x: number, y: number, r: number, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  function ellipse(x: number, y: number, rx: number, ry: number, color: string, rot = 0) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    c.fill();
  }
  function eyes(y: number, gap: number, r: number, t: number, mode: Mode, glasses: boolean) {
    const blink = t % 3.2 < 0.12;
    const look = mode === 'look' ? -r * 0.35 : 0;
    for (const ex of [-gap, gap]) {
      if (blink) {
        c.fillStyle = '#1C2033';
        c.fillRect(ex - r, y - 1, r * 2, 2.5);
      } else {
        circle(ex, y, r, '#ffffff');
        circle(ex, y + look, r * 0.5, '#1C2033');
        circle(ex + r * 0.2, y + look - r * 0.25, r * 0.18, '#ffffff');
      }
      if (glasses) {
        c.strokeStyle = '#1C2033';
        c.lineWidth = 2.5;
        c.beginPath();
        c.arc(ex, y, r + 3, 0, Math.PI * 2);
        c.stroke();
      }
    }
    if (glasses) {
      c.beginPath();
      c.moveTo(-gap + r + 3, y);
      c.lineTo(gap - r - 3, y);
      c.stroke();
    }
  }
  function mouth(y: number, w: number, t: number, talking: boolean) {
    c.fillStyle = '#1C2033';
    if (talking) {
      ellipse(0, y, w * 0.5, 2 + Math.abs(Math.sin(t * 14)) * 4, '#1C2033');
    } else {
      c.strokeStyle = '#1C2033';
      c.lineWidth = 2.5;
      c.beginPath();
      c.arc(0, y - 3, w * 0.5, 0.2 * Math.PI, 0.8 * Math.PI);
      c.stroke();
    }
  }

  /** Ritar rätt sorts figur utifrån beskrivningen i rollistan. Samma storlek och placering som roboten. */
  function figure(look: Look, x: number, y: number, t: number, mode: Mode, talking: boolean) {
    if (look.kind === 'robot') return robot(x, y, t, mode);
    const col = look.color || robotColor;
    const bob = Math.sin(t * 4) * 3;
    c.save();
    c.translate(x, y + bob * k);
    c.scale(k, k);
    const [right, left] = armAngles(t, mode);

    if (look.kind === 'octopus') {
      // åtta vickande armar under ett runt huvud
      c.strokeStyle = col;
      c.lineCap = 'round';
      c.lineWidth = 9;
      for (let n = 0; n < 6; n++) {
        const bx = -22 + n * 8.8;
        c.beginPath();
        c.moveTo(bx, 22);
        for (let s = 1; s <= 4; s++) {
          const yy = 22 + s * 11;
          c.lineTo(bx + (n - 2.5) * s * 2 + Math.sin(t * 5 + n + s) * 4, yy);
        }
        c.stroke();
      }
      ellipse(0, 0, 34, 36, col);
      ellipse(-12, -14, 8, 5, 'rgba(255,255,255,0.25)', -0.4);
      eyes(2, 12, 8, t, mode, look.glasses);
      mouth(22, 12, t, talking);
    } else if (look.kind === 'owl') {
      // vingar
      for (const [ax, rot] of [[30, right * 0.6], [-30, -left * 0.6]] as [number, number][]) {
        c.save();
        c.translate(ax, 10);
        c.rotate(rot);
        ellipse(0, 18, 10, 24, col);
        c.restore();
      }
      ellipse(0, 18, 32, 44, col);
      ellipse(0, 28, 21, 28, '#F4E6D0');
      // örontofsar
      c.fillStyle = col;
      for (const sx of [-1, 1]) {
        c.beginPath();
        c.moveTo(sx * 26, -16);
        c.lineTo(sx * 30, -38);
        c.lineTo(sx * 12, -24);
        c.fill();
      }
      eyes(-6, 12, 10, t, mode, look.glasses);
      c.fillStyle = '#FFB23D';
      c.beginPath();
      c.moveTo(-5, 6);
      c.lineTo(5, 6);
      c.lineTo(0, talking ? 16 + Math.abs(Math.sin(t * 14)) * 3 : 15);
      c.fill();
      if (look.scarf) {
        c.fillStyle = look.accent || '#3DBE6A';
        c.fillRect(-28, 18, 56, 9);
        c.fillRect(10, 22, 9, 22);
      }
      c.fillStyle = '#FFB23D';
      c.fillRect(-14, 60, 10, 6);
      c.fillRect(4, 60, 10, 6);
    } else if (look.kind === 'human') {
      const skin = '#F2C9A5';
      const top = look.coat ? '#F4F6FA' : look.color || (look.hood ? '#6C7A96' : robotColor);
      // ben
      c.fillStyle = '#3A3F52';
      c.fillRect(-15, 40, 12, 24);
      c.fillRect(3, 40, 12, 24);
      c.fillStyle = '#1C2033';
      c.fillRect(-18, 60, 15, 6);
      c.fillRect(3, 60, 15, 6);
      // armar
      for (const [ax, rot] of [[26, right], [-26, -left]] as [number, number][]) {
        c.save();
        c.translate(ax, 6);
        c.rotate(rot);
        c.fillStyle = top;
        c.fillRect(-5, 0, 10, 28);
        circle(0, 31, 5.5, skin);
        c.restore();
      }
      // kropp
      c.fillStyle = top;
      c.fillRect(-24, 0, 48, 44);
      if (look.coat) {
        c.fillStyle = '#4F8CFF';
        c.fillRect(-6, 0, 12, 30);
      }
      if (look.hood) {
        c.fillStyle = 'rgba(0,0,0,0.15)';
        c.fillRect(-12, 26, 24, 10);
      }
      // huvud och hår
      circle(0, -20, 22, skin);
      c.fillStyle = look.accent || '#5A3A28';
      c.beginPath();
      c.arc(0, -24, 23, Math.PI, Math.PI * 2);
      c.fill();
      eyes(-18, 9, 5, t, mode, look.glasses);
      mouth(-6, 10, t, talking);
    } else {
      // djur: katt, hund, kanin, björn
      const ears = look.kind;
      c.fillStyle = col;
      c.fillRect(-16, 40, 11, 24);
      c.fillRect(5, 40, 11, 24);
      for (const [ax, rot] of [[26, right], [-26, -left]] as [number, number][]) {
        c.save();
        c.translate(ax, 8);
        c.rotate(rot);
        ellipse(0, 14, 7, 16, col);
        c.restore();
      }
      ellipse(0, 22, 28, 26, col);
      ellipse(0, 26, 16, 16, 'rgba(255,255,255,0.35)');
      if (ears === 'cat') {
        c.fillStyle = col;
        for (const sx of [-1, 1]) {
          c.beginPath();
          c.moveTo(sx * 22, -30);
          c.lineTo(sx * 18, -54);
          c.lineTo(sx * 4, -40);
          c.fill();
        }
      } else if (ears === 'bunny') {
        for (const sx of [-1, 1]) ellipse(sx * 10, -58, 7, 22, col, sx * 0.15);
      } else if (ears === 'bear') {
        for (const sx of [-1, 1]) circle(sx * 20, -40, 9, col);
      } else {
        for (const sx of [-1, 1]) ellipse(sx * 24, -22, 8, 16, col, sx * -0.3);
      }
      circle(0, -20, 26, col);
      ellipse(0, -8, 12, 9, 'rgba(255,255,255,0.45)');
      eyes(-24, 10, 6, t, mode, look.glasses);
      circle(0, -13, 3.5, '#1C2033');
      mouth(-3, 9, t, talking);
    }
    c.restore();
  }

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


  // Bakgrund per scen: först vad scenen handlar om, annars avsnittets ämne. Inget ämne → de vanliga färgerna.
  const themes = scenes.map((sc) => themeFor(`${sc.visual} ${sc.narration}`) || themeFor(`${job.topic} ${job.series}`));
  const seeds = Array.from({ length: 12 }, (_, n) => ({ a: ((n * 73) % 100) / 100, b: ((n * 37 + 11) % 100) / 100 }));

  function sky(theme: Theme, dark: boolean, t: number) {
    const tc = THEME_COLORS[theme];
    const [top, bottom] = dark ? tc.skyNight : tc.sky;
    const g = c.createLinearGradient(0, 0, 0, groundY);
    g.addColorStop(0, top);
    g.addColorStop(1, bottom);
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);
    if (dark || theme === 'space') {
      for (const s of stars) {
        c.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(t * 2 + s.p));
        c.fillStyle = '#ffffff';
        c.fillRect(s.x, s.y, 2 * k, 2 * k);
      }
      c.globalAlpha = 1;
    }
    if (theme === 'space') {
      circle2(W * 0.22, groundY * 0.28, 26 * k, '#FF9E6B');
      c.strokeStyle = '#FFD9B8';
      c.lineWidth = 3 * k;
      c.beginPath();
      c.ellipse(W * 0.22, groundY * 0.28, 40 * k, 10 * k, -0.3, 0, Math.PI * 2);
      c.stroke();
      circle2(W * 0.8, groundY * 0.45, 14 * k, '#7FD6C2');
      // raket som flyger förbi
      const rx = ((t * 40 * k) % (W + 100 * k)) - 50 * k;
      const ry = groundY * 0.6 - Math.sin(t) * 10 * k;
      c.fillStyle = '#EEF1F7';
      c.fillRect(rx - 14 * k, ry - 5 * k, 28 * k, 10 * k);
      c.fillStyle = '#FF6B6B';
      c.beginPath();
      c.moveTo(rx + 14 * k, ry - 5 * k);
      c.lineTo(rx + 24 * k, ry);
      c.lineTo(rx + 14 * k, ry + 5 * k);
      c.fill();
      c.fillStyle = '#FFD43B';
      c.beginPath();
      c.moveTo(rx - 14 * k, ry - 4 * k);
      c.lineTo(rx - (22 + Math.sin(t * 20) * 4) * k, ry);
      c.lineTo(rx - 14 * k, ry + 4 * k);
      c.fill();
    } else if (theme === 'ocean') {
      // ljusstrålar och bubblor
      c.globalAlpha = 0.12;
      c.fillStyle = '#ffffff';
      for (let n = 0; n < 4; n++) {
        const x = W * (0.15 + n * 0.25) + Math.sin(t + n) * 10 * k;
        c.beginPath();
        c.moveTo(x - 10 * k, 0);
        c.lineTo(x + 10 * k, 0);
        c.lineTo(x + 50 * k, groundY);
        c.lineTo(x + 10 * k, groundY);
        c.fill();
      }
      c.globalAlpha = 1;
      c.strokeStyle = 'rgba(255,255,255,0.7)';
      c.lineWidth = 1.5 * k;
      for (const sd of seeds) {
        const y = groundY - ((t * 30 * k + sd.b * groundY) % groundY);
        c.beginPath();
        c.arc(sd.a * W + Math.sin(t * 2 + sd.b * 9) * 6 * k, y, (3 + sd.b * 4) * k, 0, Math.PI * 2);
        c.stroke();
      }
      // fiskar
      for (let n = 0; n < 3; n++) {
        const dir = n % 2 ? -1 : 1;
        const x = dir > 0 ? ((t * (25 + n * 8) * k + n * 120 * k) % (W + 60 * k)) - 30 * k : W - (((t * (20 + n * 6) * k + n * 90 * k) % (W + 60 * k)) - 30 * k);
        const y = groundY * (0.25 + n * 0.18);
        const col = ['#FFA94D', '#FFD43B', '#FF6FB5'][n];
        c.save();
        c.translate(x, y);
        c.scale(dir * k, k);
        ellipse2(0, 0, 12, 7, col);
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(-10, 0);
        c.lineTo(-20, -7);
        c.lineTo(-20, 7);
        c.fill();
        circle2(6, -2, 1.8, '#1C2033');
        c.restore();
      }
    } else if (theme === 'city') {
      const cols = dark ? ['#2A2D4A', '#34375A', '#3E4266'] : ['#C5CCE0', '#AEB7CF', '#D8DDEB'];
      seeds.slice(0, 8).forEach((sd, n) => {
        const bw = W / 7;
        const bh = groundY * (0.3 + sd.a * 0.35);
        const x = n * bw * 0.9 - 10 * k;
        c.fillStyle = cols[n % 3];
        c.fillRect(x, groundY - bh, bw * 0.85, bh);
        c.fillStyle = dark ? '#FFE08A' : 'rgba(255,255,255,0.7)';
        for (let wy = groundY - bh + 10 * k; wy < groundY - 14 * k; wy += 16 * k)
          for (let wx = x + 6 * k; wx < x + bw * 0.85 - 10 * k; wx += 12 * k)
            if (((wx + wy) / k) % 3 > 0.8) c.fillRect(wx, wy, 6 * k, 8 * k);
      });
      if (!dark) sunAndClouds(t);
    } else if (theme === 'lab') {
      // hyllor med kolvar och en skärm med kurva
      c.fillStyle = dark ? '#3A4356' : '#9AA6BD';
      for (const y of [0.35, 0.58]) c.fillRect(W * 0.06, groundY * y, W * 0.38, 4 * k);
      const flasks = ['#69DB7C', '#4DABF7', '#FF6FB5', '#FFD43B'];
      flasks.forEach((col, n) => {
        const x = W * 0.1 + n * W * 0.085;
        const y = groundY * (n % 2 ? 0.58 : 0.35);
        c.fillStyle = 'rgba(255,255,255,0.8)';
        c.fillRect(x - 3 * k, y - 24 * k, 6 * k, 10 * k);
        c.beginPath();
        c.moveTo(x - 3 * k, y - 14 * k);
        c.lineTo(x - 11 * k, y);
        c.lineTo(x + 11 * k, y);
        c.lineTo(x + 3 * k, y - 14 * k);
        c.fill();
        c.fillStyle = col;
        c.beginPath();
        c.moveTo(x - 7 * k, y - 6 * k);
        c.lineTo(x - 11 * k, y);
        c.lineTo(x + 11 * k, y);
        c.lineTo(x + 7 * k, y - 6 * k);
        c.fill();
        circle2(x + Math.sin(t * 3 + n) * 2 * k, y - 28 * k - ((t * 12 + n * 7) % 14) * k, 2 * k, col);
      });
      const sx = W * 0.56;
      const sy = groundY * 0.22;
      const sw = W * 0.36;
      const sh = groundY * 0.3;
      c.fillStyle = '#1C2033';
      c.fillRect(sx, sy, sw, sh);
      c.strokeStyle = '#2EC4A6';
      c.lineWidth = 2.5 * k;
      c.beginPath();
      for (let x = 0; x <= sw - 10 * k; x += 4 * k) {
        const y = sy + sh / 2 + Math.sin(x / (12 * k) + t * 3) * sh * 0.3;
        if (x === 0) c.moveTo(sx + 5 * k + x, y);
        else c.lineTo(sx + 5 * k + x, y);
      }
      c.stroke();
    } else if (theme === 'dino') {
      // vulkan med rök
      const vx = W * 0.75;
      c.fillStyle = dark ? '#3A2A2A' : '#8A5A3C';
      c.beginPath();
      c.moveTo(vx - 90 * k, groundY);
      c.lineTo(vx - 18 * k, groundY * 0.42);
      c.lineTo(vx + 18 * k, groundY * 0.42);
      c.lineTo(vx + 90 * k, groundY);
      c.fill();
      c.fillStyle = '#FF6B3D';
      c.fillRect(vx - 18 * k, groundY * 0.42, 36 * k, 6 * k);
      c.fillStyle = 'rgba(120,110,110,0.55)';
      for (let n = 0; n < 4; n++) {
        const p = (t * 0.5 + n / 4) % 1;
        circle2(vx + Math.sin(p * 6 + n) * 12 * k, groundY * 0.42 - p * groundY * 0.35, (8 + p * 18) * k, 'rgba(120,110,110,0.5)');
      }
      // ormbunkar
      c.fillStyle = dark ? '#2C4A2A' : '#4C9A3A';
      for (const fx of [0.08, 0.3]) {
        for (let n = -2; n <= 2; n++) ellipse2(W * fx + n * 8 * k, groundY - 24 * k, 5 * k, 26 * k, '#4C9A3A', n * 0.35);
      }
    } else {
      if (!dark && theme !== 'rain') sunAndClouds(t);
      if (theme === 'forest' || theme === 'farm') {
        // kullar i bakgrunden
        c.fillStyle = dark ? '#24402A' : '#A8DB8A';
        c.beginPath();
        c.ellipse(W * 0.25, groundY, W * 0.4, groundY * 0.22, 0, Math.PI, Math.PI * 2);
        c.ellipse(W * 0.8, groundY, W * 0.35, groundY * 0.17, 0, Math.PI, Math.PI * 2);
        c.fill();
      }
      if (theme === 'forest') {
        seeds.slice(0, 6).forEach((sd, n) => {
          const x = (n + 0.5) * (W / 6) + (sd.a - 0.5) * 20 * k;
          const h = (70 + sd.b * 50) * k;
          c.fillStyle = '#7A5236';
          c.fillRect(x - 5 * k, groundY - h * 0.4, 10 * k, h * 0.4);
          c.fillStyle = dark ? '#1F4A2A' : ['#3E9E4A', '#57B65A', '#2F8A42'][n % 3];
          c.beginPath();
          c.moveTo(x, groundY - h);
          c.lineTo(x - 26 * k, groundY - h * 0.35);
          c.lineTo(x + 26 * k, groundY - h * 0.35);
          c.fill();
        });
      } else if (theme === 'farm') {
        // röd lada och staket
        const bx = W * 0.72;
        c.fillStyle = '#D8463C';
        c.fillRect(bx, groundY - 70 * k, 60 * k, 70 * k);
        c.fillStyle = '#9E2F28';
        c.beginPath();
        c.moveTo(bx - 6 * k, groundY - 70 * k);
        c.lineTo(bx + 30 * k, groundY - 98 * k);
        c.lineTo(bx + 66 * k, groundY - 70 * k);
        c.fill();
        c.fillStyle = '#ffffff';
        c.fillRect(bx + 20 * k, groundY - 34 * k, 20 * k, 34 * k);
        c.fillStyle = '#E8D3A8';
        for (let x = 6 * k; x < W * 0.6; x += 18 * k) c.fillRect(x, groundY - 22 * k, 4 * k, 22 * k);
        c.fillRect(0, groundY - 16 * k, W * 0.6, 3 * k);
      } else if (theme === 'rain') {
        c.fillStyle = dark ? '#3A4556' : '#7C8A99';
        for (const [x, y] of [[0.2, 0.12], [0.6, 0.08], [0.85, 0.2]]) {
          circle2(W * x, groundY * y + 10 * k, 22 * k, c.fillStyle as string);
          circle2(W * x + 24 * k, groundY * y, 26 * k, c.fillStyle as string);
          circle2(W * x + 50 * k, groundY * y + 10 * k, 20 * k, c.fillStyle as string);
        }
        c.strokeStyle = 'rgba(200,225,255,0.8)';
        c.lineWidth = 2 * k;
        for (let n = 0; n < 40; n++) {
          const x = ((n * 37) % 100) / 100 * W;
          const y = ((t * 300 * k + n * 53 * k) % groundY);
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(x - 3 * k, y + 10 * k);
          c.stroke();
        }
      } else if (theme === 'winter') {
        c.fillStyle = dark ? '#8FA0C0' : '#E3EEF9';
        c.beginPath();
        c.moveTo(0, groundY);
        c.lineTo(W * 0.25, groundY * 0.5);
        c.lineTo(W * 0.5, groundY);
        c.lineTo(W * 0.72, groundY * 0.42);
        c.lineTo(W, groundY);
        c.fill();
      }
      if (theme === 'winter') {
        c.fillStyle = '#ffffff';
        for (let n = 0; n < 40; n++) {
          const x = (((n * 41) % 100) / 100) * W + Math.sin(t + n) * 8 * k;
          const y = (t * 25 * k + n * 47 * k) % groundY;
          c.beginPath();
          c.arc(x, y, (1.5 + (n % 3)) * k, 0, Math.PI * 2);
          c.fill();
        }
      }
    }
  }

  /** Detaljer på marken framför bakgrunden (sjögräs, snöhögar, kratrar …). */
  function groundDetails(theme: Theme, t: number) {
    if (theme === 'ocean') {
      for (const fx of [0.06, 0.16, 0.86, 0.94]) {
        c.strokeStyle = '#2FA65A';
        c.lineWidth = 5 * k;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(W * fx, groundY + 4 * k);
        for (let s = 1; s <= 5; s++) c.lineTo(W * fx + Math.sin(t * 2 + s + fx * 10) * 6 * k, groundY - s * 14 * k);
        c.stroke();
      }
      circle2(W * 0.75, groundY + 14 * k, 6 * k, '#FF8A9A');
    } else if (theme === 'space') {
      for (const [x, r] of [[0.15, 12], [0.6, 8], [0.88, 15]]) ellipse2(W * x, groundY + 16 * k, r * k, r * 0.35 * k, 'rgba(0,0,0,0.18)');
    } else if (theme === 'forest' || theme === 'farm') {
      for (const [x, col] of [[0.1, '#FF6B6B'], [0.22, '#FFD43B'], [0.82, '#FF6FB5'], [0.92, '#ffffff']] as [number, string][]) {
        c.fillStyle = '#3E8E3A';
        c.fillRect(W * x - 1 * k, groundY, 2 * k, 10 * k);
        circle2(W * x, groundY, 4 * k, col);
      }
    } else if (theme === 'city') {
      c.fillStyle = '#ffffff';
      for (let x = ((t * 20 * k) % (40 * k)) - 40 * k; x < W; x += 40 * k) c.fillRect(x, groundY + 30 * k, 20 * k, 3 * k);
    }
  }

  function sunAndClouds(t: number) {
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
  function circle2(x: number, y: number, r: number, color: string) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  function ellipse2(x: number, y: number, rx: number, ry: number, color: string, rot = 0) {
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
    c.fill();
  }

  /** Ritar en bildruta. t = total tid, lt = tid i scenen, reveal = andel av repliken som visas. */
  function draw(i: number, t: number, lt: number, reveal: number) {
    const sc = scenes[i];
    const mode = modes[i];
    const night = mode === 'night' || !kids;
    const theme = themes[i];
    if (theme) sky(theme, night, t);
    else {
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

    c.fillStyle = theme
      ? THEME_COLORS[theme][night ? 'groundNight' : 'ground']
      : mode === 'night' ? (kids ? '#3B4A7A' : '#1A2035') : (kids ? KIDS_GROUND : ADULT_GROUND)[i % 6];
    c.fillRect(0, groundY, W, H - groundY);
    if (theme) groundDetails(theme, t);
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
        figure(castLook.get(name)!, 0, -64 * k, t + n * 0.7, speaking === name ? 'bounce' : mode, speaking === name);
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
    c.fillText(job.language === 'en' ? 'The End' : 'Slut', W / 2, H / 2);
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
  /** Anropas precis innan ljudet startar (inspelningen startar då, så att videon inte börjar svart) */
  onStart?: () => void;
  /** Egen bildtakt (vid inspelning), så att videon inte fryser om fliken hamnar i bakgrunden */
  nextFrame?: (cb: () => void) => number;
  cancelFrame?: (id: number) => void;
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

/** Tickar ~fps gånger per sekund även när fliken ligger i bakgrunden (faller tillbaka på setInterval). */
function workerTicker(fps: number) {
  const waiting = new Map<number, () => void>();
  let id = 0;
  const tick = () => {
    const cbs = [...waiting.values()];
    waiting.clear();
    cbs.forEach((cb) => cb());
  };
  let worker: Worker | null = null;
  let url = '';
  let interval = 0;
  try {
    url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Math.round(1000 / fps)});`], { type: 'text/javascript' }));
    worker = new Worker(url);
    worker.onmessage = tick;
  } catch {
    interval = window.setInterval(tick, Math.round(1000 / fps));
  }
  return {
    next: (cb: () => void) => {
      waiting.set(++id, cb);
      return id;
    },
    cancel: (n: number) => void waiting.delete(n),
    stop: () => {
      worker?.terminate();
      if (url) URL.revokeObjectURL(url);
      clearInterval(interval);
      waiting.clear();
    },
  };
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
  // Bildtakt från en Web Worker: requestAnimationFrame stannar när fliken inte syns,
  // och då fryser bilden i videofilen medan ljudet fortsätter. En worker fortsätter ticka.
  const ticker = workerTicker(30);
  const timer = setInterval(() => audio.duration && onProgress(Math.min(1, audio.currentTime / audio.duration)), 500);
  const cleanup = () => {
    clearInterval(timer);
    player?.stop();
    ticker.stop();
    void actx.close();
    holder.remove();
  };
  let cancelled = false;
  let rejectDone: (err: Error) => void = () => {};
  const done = new Promise<Blob>((resolve, reject) => {
    rejectDone = reject;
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
  player = playScenes(canvas, job, audioUrl, clipUrl, {
    audio,
    crossOrigin: true,
    nextFrame: ticker.next,
    cancelFrame: ticker.cancel,
    // Inspelningen startar först när första bilden finns och ljudet börjar – annars blir början svart
    onStart: () => {
      if (rec.state === 'inactive' && !cancelled) rec.start(1000);
    },
    onEnded: () => setTimeout(() => rec.state !== 'inactive' && rec.stop(), 700),
  });
  return {
    done,
    cancel() {
      cancelled = true;
      if (rec.state !== 'inactive') rec.stop();
      else {
        // Avbrutet innan inspelningen hann börja
        cleanup();
        rejectDone(new Error('Inspelningen avbröts'));
      }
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
  const nextFrame = opts.nextFrame ?? ((cb: () => void) => requestAnimationFrame(cb));
  const cancelFrame = opts.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));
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
    // Har webbläsaren pausat klippet (t.ex. när fliken låg i bakgrunden) startas det igen
    if (covered && players[active].paused && !players[active].ended) void players[active].play().catch(() => {});
    // Är klippet inte inläst än visas animationen i stället för en svart bild
    const ready = players[active].readyState >= 2 && players[active].videoWidth > 0;
    if (covered && ready) r.drawVideo(players[active], si, lt, reveal);
    else r.draw(si, ct, lt, reveal);
    if (ended()) {
      r.end();
      if (!endedFired) {
        endedFired = true;
        opts.onEnded?.();
      }
    }
    raf = nextFrame(frame);
  };
  r.draw(0, 0, 0, 0); // visa animationen direkt medan första klippet laddas
  // Vänta (max 5 s) tills första klippet går att visa innan ljudet startar
  const first = players[0];
  const start = () => {
    if (stopped || started) return;
    started = true;
    opts.onStart?.();
    void audio?.play().catch(() => {});
  };
  let started = false;
  if (first.readyState >= 2) start();
  else {
    first.addEventListener('loadeddata', start, { once: true });
    first.addEventListener('error', start, { once: true });
    setTimeout(start, 5000);
  }
  raf = nextFrame(frame);
  return {
    stop() {
      stopped = true;
      cancelFrame(raf);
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
  const nextFrame = opts.nextFrame ?? ((cb: () => void) => requestAnimationFrame(cb));
  const cancelFrame = opts.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));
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
    raf = nextFrame(frame);
  };
  r.draw(0, 0, 0, 0); // första bilden finns innan inspelning och ljud startar
  opts.onStart?.();
  void audio.play().catch(() => r.end());
  raf = nextFrame(frame);
  return {
    stop() {
      stopped = true;
      cancelFrame(raf);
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
