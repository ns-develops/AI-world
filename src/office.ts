// Kontorslandskapet inne i skyskraporna: en egen liten 3D-scen med robotar som jobbar vid datorer.
import * as THREE from 'three';
import { makePdf } from './pdf';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05, ...extra });
function mesh(geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}

/** Skärm med "kod" som rullar */
function screenTexture(seed: number) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 80;
  const x = c.getContext('2d')!;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const colors = ['#7fd6c2', '#ff6fb5', '#ffd43b', '#9ec5ff', '#ffffff'];
  let offset = 0;
  const draw = () => {
    x.fillStyle = '#141a2e';
    x.fillRect(0, 0, 128, 80);
    for (let i = 0; i < 9; i++) {
      const r = (i * 7 + seed * 13 + offset) % 23;
      x.fillStyle = colors[(i + seed + offset) % colors.length];
      x.fillRect(8 + (r % 4) * 6, 6 + i * 8, 20 + ((r * 5) % 70), 4);
    }
    tex.needsUpdate = true;
  };
  draw();
  return { tex, tick: () => (offset++, draw()) };
}

function robot(color: number) {
  const body = new THREE.Group();
  const c = mat(color);
  const metal = mat(0x9aa1b5, { metalness: 0.6, roughness: 0.35 });
  const shell = mat(0xeef1f7, { metalness: 0.2, roughness: 0.4 });
  const glow = mat(0xffffff, { emissive: color, emissiveIntensity: 1.4 });
  for (const x of [-0.25, 0.25]) {
    const leg = new THREE.Group();
    leg.add(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.45, 10), metal, 0, 0.32, 0));
    leg.add(mesh(new THREE.BoxGeometry(0.3, 0.14, 0.42), c, 0, 0.07, 0.06));
    leg.position.x = x;
    leg.name = 'leg';
    body.add(leg);
  }
  body.add(mesh(new THREE.BoxGeometry(1.0, 0.95, 0.72), c, 0, 1.05, 0));
  body.add(mesh(new THREE.BoxGeometry(0.58, 0.42, 0.06), shell, 0, 1.1, 0.37));
  body.add(mesh(new THREE.SphereGeometry(0.08, 12, 10), glow, 0, 1.12, 0.41));
  for (const x of [-0.64, 0.64]) {
    const arm = new THREE.Group();
    arm.add(mesh(new THREE.SphereGeometry(0.15, 12, 10), metal));
    arm.add(mesh(new THREE.CapsuleGeometry(0.1, 0.45, 4, 8), metal, 0, -0.36, 0));
    arm.add(mesh(new THREE.SphereGeometry(0.14, 12, 10), c, 0, -0.72, 0));
    arm.position.set(x, 1.38, 0);
    arm.name = 'arm';
    body.add(arm);
  }
  const head = new THREE.Group();
  head.name = 'head';
  head.position.y = 2.05;
  head.add(mesh(new THREE.BoxGeometry(0.95, 0.7, 0.75), shell));
  head.add(mesh(new THREE.BoxGeometry(0.78, 0.38, 0.05), mat(0x1c2033, { roughness: 0.2 }), 0, 0.01, 0.38));
  for (const x of [-0.18, 0.18]) {
    const eye = mesh(new THREE.BoxGeometry(0.16, 0.12, 0.03), glow, x, 0.03, 0.41);
    eye.name = 'eye';
    head.add(eye);
  }
  head.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 6), metal, 0, 0.55, 0));
  head.add(mesh(new THREE.SphereGeometry(0.1, 10, 10), glow, 0, 0.8, 0));
  body.add(head);
  return body;
}

/** Varje skyskrapa har ett eget kontor – samma möblering, egna färger. Namn läggs till senare. */
type OfficeTheme = {
  sky: number; // bakgrunden utanför
  floor: number;
  rug: number;
  wall: number;
  skyline: number;
  robots: number[];
  rows: number[];
  cols: number[];
  walker: number;
  title?: string; // eget namn på kontoret
  agreements?: boolean; // här skapar man avtal
  flip?: boolean; // spegelvänd planlösning: fönster och whiteboard på andra sidan
};
const OFFICES: OfficeTheme[] = [
  { sky: 0xdfe9f5, floor: 0xc9a27a, rug: 0x4f5d7a, wall: 0xf4f1ea, skyline: 0x7f9cc2,
    robots: [0x4f8cff, 0xff6fb5, 0x2ec4a6, 0xffa94d, 0xb07cff, 0xff4d5e], rows: [-2.6, 1.6], cols: [-3.6, 0, 3.6], walker: 0xffd43b },
  { sky: 0xffe3ec, floor: 0xead7c3, rug: 0xff8fb8, wall: 0xfff6f8, skyline: 0xd49ab4,
    robots: [0xff6fb5, 0xffa94d, 0xb07cff, 0xffd43b, 0x4f8cff, 0x2ec4a6], rows: [-2.6, 1.6], cols: [-3.6, 0, 3.6], walker: 0x2ec4a6, flip: true, title: 'Agreements', agreements: true },
  { sky: 0x1f2a44, floor: 0x5b4a3d, rug: 0x2e6b5a, wall: 0xd9dee8, skyline: 0x31466e,
    robots: [0x2ec4a6, 0x4f8cff, 0x7fd6c2, 0xff6fb5, 0xffa94d, 0xb07cff], rows: [-2.6, 1.6], cols: [-3.6, 0, 3.6], walker: 0xff6fb5 },
  { sky: 0xffe0b8, floor: 0xb98a5e, rug: 0xff8a3d, wall: 0xfff3e6, skyline: 0xc98a5a,
    robots: [0xff8a3d, 0xffd43b, 0xff4d5e, 0x4f8cff, 0x2ec4a6, 0xff6fb5], rows: [-2.6, 1.6], cols: [-3.6, 0, 3.6], walker: 0xb07cff, flip: true },
  { sky: 0xe6e0ff, floor: 0xa8a3c2, rug: 0x7a5cd6, wall: 0xf3f1fb, skyline: 0x8b7fc2,
    robots: [0xb07cff, 0x4f8cff, 0xff6fb5, 0x2ec4a6, 0xffa94d, 0xffd43b], rows: [-2.6, 1.6], cols: [-3.6, 0, 3.6], walker: 0xffa94d },
  { sky: 0xf6d9a8, floor: 0x6b4a32, rug: 0xc9a24a, wall: 0xf6efe2, skyline: 0xa9875a,
    robots: [0xffd43b, 0x4f8cff, 0xff6fb5, 0x2ec4a6, 0xffa94d, 0xb07cff], rows: [-2.6, 1.6], cols: [-3.6, 0, 3.6], walker: 0xff6fb5, flip: true },
];

export class OfficeView {
  private el: HTMLDivElement;
  private holder: HTMLDivElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private raf = 0;
  private cleanup: (() => void) | null = null;
  private theme: OfficeTheme = OFFICES[0];
  private form!: HTMLFormElement;
  private live = false; // Agreements visas bara i Live-läget

  constructor(root: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'ideas-overlay office-overlay';
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="office-card">
        <button type="button" class="ideas-close" aria-label="Stäng">✕</button>
        <div class="office-title"><h2>Kontoret i skyskrapan</h2><small>Dra för att titta runt · scrolla för att zooma</small></div>
        <div class="office-view"></div>
        <form class="agreement-form" hidden>
          <h3>Nytt avtal</h3>
          <label>Företagsnamn<input name="company" required autocomplete="off" /></label>
          <label>Organisationsnummer<input name="orgnr" placeholder="556677-8899" autocomplete="off" /></label>
          <label>Adress<textarea name="address" rows="2"></textarea></label>
          <button type="submit">Ladda ner PDF</button>
          <small class="agreement-msg"></small>
        </form>
      </div>`;
    this.form = this.el.querySelector('.agreement-form')!;
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.downloadAgreement();
    });
    this.holder = this.el.querySelector('.office-view')!;
    this.el.querySelector('.ideas-close')!.addEventListener('click', () => this.hide());
    this.el.addEventListener('click', (e) => e.target === this.el && this.hide());
    window.addEventListener('keydown', (e) => e.key === 'Escape' && !this.el.hidden && this.hide());
    root.append(this.el);
  }

  /** Öppnar kontoret i skyskrapa nummer `tower` */
  show(tower = 0) {
    if (!this.el.hidden) return;
    this.theme = OFFICES[((tower % OFFICES.length) + OFFICES.length) % OFFICES.length];
    const agreements = this.live && !!this.theme.agreements;
    this.el.querySelector('.office-title h2')!.textContent = this.theme.title ?? 'Kontoret i skyskrapan'; // namnet syns även i demon
    this.form.hidden = !agreements;
    this.el.hidden = false;
    requestAnimationFrame(() => this.start());
  }

  /** Live-läget (åtkomstkod) visar Agreements; i demon är det ett vanligt kontor */
  setLive(live: boolean) {
    this.live = live;
    if (!live) this.form.hidden = true;
  }

  /** Skapar avtalet som PDF och laddar ner det (allt sker i webbläsaren, inget sparas) */
  private downloadAgreement() {
    const data = new FormData(this.form);
    const company = String(data.get('company') || '').trim();
    const orgnr = String(data.get('orgnr') || '').trim();
    const address = String(data.get('address') || '').trim();
    const msg = this.form.querySelector('.agreement-msg')!;
    if (!company) {
      msg.textContent = 'Fyll i företagsnamn.';
      return;
    }
    if (orgnr && !/^\d{6}-?\d{4}$/.test(orgnr)) {
      msg.textContent = 'Organisationsnummer ska vara 10 siffror, t.ex. 556677-8899.';
      return;
    }
    msg.textContent = '';
    const today = new Date().toLocaleDateString('sv-SE');
    const blob = makePdf([
      { text: 'Avtal', size: 22, bold: true },
      { text: `Datum: ${today}`, size: 10, gap: 4 },
      { text: 'Part', size: 13, bold: true, gap: 24 },
      { text: `Företagsnamn: ${company}`, gap: 6 },
      { text: `Organisationsnummer: ${orgnr || '–'}` },
      { text: `Adress: ${address.replace(/\n+/g, ', ') || '–'}` },
    ]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `avtal-${company.toLowerCase().replace(/[^a-z0-9åäö]+/g, '-').replace(/^-|-$/g, '') || 'foretag'}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  hide() {
    this.el.hidden = true;
    cancelAnimationFrame(this.raf);
    this.cleanup?.();
    this.cleanup = null;
  }

  /** Bygger scenen när rummet öppnas och städar bort den när det stängs (sparar grafikminne). */
  private start() {
    const w = this.holder.clientWidth || 800;
    const h = this.holder.clientHeight || 500;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.holder.append(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    const T = this.theme;
    scene.background = new THREE.Color(T.sky);
    const camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 100);
    const F = T.flip ? -1 : 1;
    scene.scale.x = F; // spegelvänt rum
    camera.position.set(9 * F, 7.5, 11);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.2, 0);
    controls.enableDamping = true;
    controls.minDistance = 6;
    controls.maxDistance = 20;
    controls.maxPolarAngle = Math.PI / 2.15;
    controls.minAzimuthAngle = T.flip ? -Math.PI / 2 - 0.2 : -0.2;
    controls.maxAzimuthAngle = T.flip ? 0.2 : Math.PI / 2 + 0.2;

    scene.add(new THREE.HemisphereLight(0xffffff, 0xc8b89a, 1.6));
    const sun = new THREE.DirectionalLight(0xfff3dc, 2);
    sun.position.set(-6, 10, -4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -10;
    sun.shadow.camera.right = 10;
    sun.shadow.camera.top = 10;
    sun.shadow.camera.bottom = -10;
    scene.add(sun);

    // Golv och väggar
    const floor = mesh(new THREE.BoxGeometry(16, 0.2, 14), mat(T.floor), 0, -0.1, 0);
    scene.add(floor);
    const rug = mesh(new THREE.BoxGeometry(9, 0.02, 7), mat(T.rug), 0.5, 0.01, 0.5);
    scene.add(rug);
    const wallMat = mat(T.wall);
    scene.add(mesh(new THREE.BoxGeometry(16, 5, 0.2), wallMat, 0, 2.5, -7)); // bakvägg
    scene.add(mesh(new THREE.BoxGeometry(0.2, 5, 14), wallMat, -8, 2.5, 0)); // vänster vägg

    // Stora fönster med stadssiluett utanför
    const glass = mat(0xbfe3ff, { emissive: 0x8fc8ff, emissiveIntensity: 0.35, roughness: 0.1 });
    for (let i = 0; i < 4; i++) scene.add(mesh(new THREE.BoxGeometry(3.2, 2.8, 0.05), glass, -5.6 + i * 3.7, 2.7, -6.88));
    const skyline = mat(T.skyline, { emissive: 0x4f6c92, emissiveIntensity: 0.3 });
    for (let i = 0; i < 14; i++) {
      const hgt = 0.6 + ((i * 37) % 10) / 6;
      scene.add(mesh(new THREE.BoxGeometry(0.9, hgt, 0.1), skyline, -7.2 + i * 1.05, 1.3 + hgt / 2, -6.95));
    }
    for (const x of [-7.3, -3.6, 0.1, 3.8, 7.3]) scene.add(mesh(new THREE.BoxGeometry(0.15, 2.9, 0.12), mat(0x5a6478), x, 2.7, -6.85));

    // Taklampor
    for (const x of [-4, 0, 4])
      for (const z of [-3, 2]) {
        const lamp = mesh(new THREE.BoxGeometry(1.8, 0.06, 0.5), mat(0xffffff, { emissive: 0xfff6dc, emissiveIntensity: 1.5 }), x, 4.6, z);
        lamp.castShadow = false;
        scene.add(lamp);
      }
    const fill = new THREE.PointLight(0xfff6dc, 12, 18);
    fill.position.set(0, 4.2, 0);
    scene.add(fill);

    // Skrivbord, datorer och robotar som jobbar
    const screens: { tick: () => void }[] = [];
    const workers: { body: THREE.Group; phase: number }[] = [];
    const colors = T.robots;
    const desk = mat(0xfaf7f2);
    const deskLeg = mat(0x3a3f52);
    const chairMat = mat(0x2d3142);
    let n = 0;
    for (const row of T.rows)
      for (const col of T.cols) {
        const g = new THREE.Group();
        g.position.set(col, 0, row);
        scene.add(g);
        g.add(mesh(new THREE.BoxGeometry(2.6, 0.08, 1.2), desk, 0, 1.1, 0));
        for (const [x, z] of [[-1.2, -0.5], [1.2, -0.5], [-1.2, 0.5], [1.2, 0.5]]) g.add(mesh(new THREE.BoxGeometry(0.06, 1.1, 0.06), deskLeg, x, 0.55, z));
        // skärm
        g.add(mesh(new THREE.BoxGeometry(1.25, 0.8, 0.06), mat(0x1c2033), 0, 1.75, -0.35));
        g.add(mesh(new THREE.BoxGeometry(0.08, 0.35, 0.08), mat(0x1c2033), 0, 1.3, -0.35));
        const scr = screenTexture(n);
        screens.push(scr);
        const face = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.7), new THREE.MeshBasicMaterial({ map: scr.tex }));
        face.position.set(0, 1.75, -0.315);
        face.scale.x = F; // så att koden på skärmen inte blir spegelvänd
        g.add(face);
        g.add(mesh(new THREE.BoxGeometry(0.9, 0.04, 0.3), mat(0x9aa1b5), 0, 1.16, 0.1)); // tangentbord
        g.add(mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.18, 12), mat(colors[(n + 2) % colors.length]), 0.95, 1.23, 0.15)); // kaffekopp
        // stol
        g.add(mesh(new THREE.BoxGeometry(0.9, 0.12, 0.9), chairMat, 0, 0.62, 1.05));
        g.add(mesh(new THREE.BoxGeometry(0.9, 0.9, 0.12), chairMat, 0, 1.1, 1.5));
        g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.55, 8), deskLeg, 0, 0.3, 1.05));
        // robot som sitter och skriver
        const r = robot(colors[n % colors.length]);
        r.position.set(0, 0.2, 1.05);
        r.rotation.y = Math.PI; // vänd mot skärmen
        r.scale.setScalar(0.72);
        r.children.filter((c) => c.name === 'leg').forEach((l) => (l.visible = false)); // benen syns inte under bordet
        g.add(r);
        workers.push({ body: r, phase: n * 0.9 });
        n++;
      }

    // Växter, whiteboard och kaffemaskin
    for (const [x, z] of [[-7.2, -6.2], [7, -6.2], [-7.2, 5.8]]) {
      scene.add(mesh(new THREE.CylinderGeometry(0.35, 0.28, 0.6, 12), mat(0xc76b4a), x, 0.3, z));
      scene.add(mesh(new THREE.IcosahedronGeometry(0.6, 0), mat(0x4e9f55, { flatShading: true }), x, 1.05, z));
    }
    scene.add(mesh(new THREE.BoxGeometry(0.08, 1.6, 3), mat(0xffffff), -7.85, 2.4, 1.5)); // whiteboard
    [0xffd43b, 0xff6fb5, 0x7fd6c2, 0x9ec5ff, 0xffd43b].forEach((c, i) =>
      scene.add(mesh(new THREE.BoxGeometry(0.02, 0.3, 0.3), mat(c), -7.8, 2.8 - Math.floor(i / 3) * 0.5, 0.6 + (i % 3) * 0.6)),
    );
    scene.add(mesh(new THREE.BoxGeometry(0.8, 1.4, 0.6), mat(0x3a3f52), 6.8, 0.7, 5.5)); // kaffemaskin
    scene.add(mesh(new THREE.BoxGeometry(0.5, 0.25, 0.05), mat(0xff8a3d, { emissive: 0xff8a3d, emissiveIntensity: 0.6 }), 6.8, 1.15, 5.83));

    // En robot som går runt med kaffe
    const walker = robot(T.walker);
    walker.scale.setScalar(0.72);
    walker.add(mesh(new THREE.CylinderGeometry(0.1, 0.09, 0.22, 12), mat(0xffffff), 0.64, 0.65, 0.25));
    scene.add(walker);

    const clock = new THREE.Clock();
    let screenTimer = 0;
    const loop = () => {
      const dt = clock.getDelta();
      const t = clock.elapsedTime;
      controls.update();
      screenTimer += dt;
      if (screenTimer > 0.35) {
        screenTimer = 0;
        screens.forEach((s) => s.tick());
      }
      for (const wk of workers) {
        let i = 0;
        for (const c of wk.body.children) {
          if (c.name === 'arm') {
            c.rotation.x = -1.1 + Math.sin(t * 14 + wk.phase + i * Math.PI) * 0.12; // skriver på tangentbordet
            i++;
          } else if (c.name === 'head') {
            c.rotation.y = Math.sin(t * 0.7 + wk.phase) * 0.15;
            c.children.forEach((e) => e.name === 'eye' && (e.scale.y = (t + wk.phase) % 3.6 < 0.12 ? 0.1 : 1));
          }
        }
        wk.body.position.y = 0.2 + Math.abs(Math.sin(t * 2 + wk.phase)) * 0.02;
      }
      // kaffe-roboten går ett varv i gången mellan raderna
      const a = t * 0.35;
      const px = Math.sin(a) * 5.5;
      const pz = -0.5 + Math.sin(a * 2) * 0.5;
      const nx = Math.sin(a + 0.05) * 5.5;
      const nz = -0.5 + Math.sin((a + 0.05) * 2) * 0.5;
      walker.position.set(px, Math.abs(Math.sin(t * 8)) * 0.06, pz);
      walker.rotation.y = Math.atan2(nx - px, nz - pz);
      let k = 0;
      for (const c of walker.children) if (c.name === 'arm') c.rotation.x = k++ === 0 ? Math.sin(t * 8) * 0.5 : -0.9;
      walker.children.filter((c) => c.name === 'leg').forEach((l, j) => (l.rotation.x = Math.sin(t * 8 + j * Math.PI) * 0.5));
      renderer.render(scene, camera);
      this.raf = requestAnimationFrame(loop);
    };
    loop();

    const onResize = () => {
      const W = this.holder.clientWidth;
      const H = this.holder.clientHeight;
      if (!W || !H) return;
      renderer.setSize(W, H);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
    };
    window.addEventListener('resize', onResize);

    this.cleanup = () => {
      window.removeEventListener('resize', onResize);
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mt = m.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(mt) ? mt : mt ? [mt] : []).forEach((x) => {
          (x as THREE.MeshBasicMaterial).map?.dispose();
          x.dispose();
        });
      });
      renderer.dispose();
      renderer.domElement.remove();
      this.renderer = null;
    };
  }
}
