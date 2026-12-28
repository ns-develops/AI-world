import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { AGENTS, ORDER } from './agents';
import type { AgentId, AgentStatus } from './types';

const STATION_RADIUS = 15;
const ROAD_RADIUS = 10.5;
const WALK_TIME = 2.2;
const ISLAND2: [number, number, number] = [60, 0, -42]; // ön "Commercial Content Creator"
const BEACH: [number, number, number] = [-6, 0, -54]; // liten strand med skyskrapor
const ISLAND3: [number, number, number] = [56, 0, 36]; // ön "Website Promoter"
const ISLAND4: [number, number, number] = [-62, 0, -6]; // ön "New Ideas" – natur och en sten med idéer
const ISLAND5: [number, number, number] = [-48, 0, 48]; // ön "Outreach and Campaigns" – kampanjer via mejl
/** Riktningen från New Ideas till strandön (där bron går) */
const BRIDGE_ANGLE = Math.atan2(BEACH[2] - ISLAND4[2], BEACH[0] - ISLAND4[0]);
const DOCK_ANGLE = Math.PI / 2; // bryggan ligger mellan Script- och Video-stationen, närmast kameran // sekunder för att gå till nästa station

interface CccMember {
  kind: 'writer' | 'clips' | 'producer' | 'ceo' | 'publisher' | 'finder' | 'researcher' | 'builder' | 'mailer';
  name: string;
  role: string;
  color: number;
  css: string;
  angle: number;
  team?: 'nwf' | 'promo';
}

/** Robotarna på Website Promoter kan prata och jobba när agenterna kör. */
interface TeamRobot {
  body: THREE.Group;
  phase: number;
  working?: boolean;
  bubble?: CSS2DObject;
  bubbleUntil?: number;
}

type Task =
  | { kind: 'walk'; points: THREE.Vector3[]; speed: number }
  | { kind: 'call'; fn: () => void }
  | { kind: 'wait'; time: number };

interface Agent {
  id: AgentId;
  angle: number;
  home: THREE.Vector3;
  body: THREE.Group;
  bubble: CSS2DObject;
  bubbleTimer: number;
  status: AgentStatus;
  queue: Task[];
  carrying: THREE.Mesh | null;
  walkPhase: number;
}

interface Station {
  group: THREE.Group;
  ring: THREE.Mesh;
  light: THREE.PointLight;
  label: HTMLDivElement;
  beacon?: THREE.Mesh;
}

const mat = (color: number, extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.05, ...extra });

function mesh(geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}

export class World {
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private labels: CSS2DRenderer;
  private controls: OrbitControls;
  private clock = new THREE.Clock();
  private agents = new Map<AgentId, Agent>();
  private stations = new Map<AgentId, Station>();
  private clouds: THREE.Group[] = [];
  private keys = new Set<string>();
  // Dag/natt: 0 = dag, 1 = natt. Följer klockan på besökarens enhet.
  private night = 0;
  private nightTarget = 0;
  private nightCheck = 0;
  private hemi!: THREE.HemisphereLight;
  private sun!: THREE.DirectionalLight;
  private waterMat!: THREE.MeshStandardMaterial;
  private cloudMat!: THREE.MeshStandardMaterial;
  private stars!: THREE.Points;
  private moon!: THREE.Mesh;
  private boat!: THREE.Group;
  private cityLights: THREE.MeshStandardMaterial[] = [];
  private beachTip?: THREE.Mesh;
  private courier?: { robot: THREE.Group; point: (u: number) => THREE.Vector3; landing: THREE.Vector3; door: THREE.Vector3; t0: number };
  private dolphins: { body: THREE.Group; splashes: THREE.Mesh[]; center: THREE.Vector3; phase: number; period: number }[] = [];
  private trip?: { boat: THREE.Group; robot: THREE.Group; from: THREE.Vector3; to: THREE.Vector3; shore: THREE.Vector3; seat: THREE.Vector3; seatYaw: number; t0: number };
  private cccRobots: TeamRobot[] = [];
  private teamRobots = new Map<string, TeamRobot>(); // nyckel: "nwf:finder", "promo:mailer" …
  private promoCore?: THREE.Object3D;
  private nwfCore?: THREE.Object3D;
  private flights: { obj: THREE.Mesh; from: THREE.Vector3; to: THREE.Vector3; t0: number }[] = [];
  private cccAnimated: { obj: THREE.Object3D; kind: 'float' | 'orbit' | 'glow' | 'bob' | 'spin' | 'rise' | 'search' | 'build' | 'fly' | 'pulse' | 'ringspin' | 'spark' | 'wave'; base?: number; center?: THREE.Vector3 }[] = [];
  private readonly sky = { day: new THREE.Color(0xbfe6ff), night: new THREE.Color(0x0b1030) };
  private readonly water = { day: new THREE.Color(0x6cc4f0), night: new THREE.Color(0x173458) };
  private readonly sunColor = { day: new THREE.Color(0xfff3dc), night: new THREE.Color(0x8fa6ff) };
  private readonly hemiSky = { day: new THREE.Color(0xffffff), night: new THREE.Color(0x6f7fc0) };
  private raycaster = new THREE.Raycaster();
  onSelect: (id: AgentId) => void = () => {};
  /** Anropas när man klickar på stenen på ön New Ideas */
  onIdeas: () => void = () => {};
  /** Anropas när man klickar på kristallen i mitten av Website Promoter */
  onNwf: () => void = () => {};
  /** Anropas när man klickar på mitten av Outreach and Campaigns */
  onPromo: () => void = () => {};
  /** Anropas när man klickar på en skyskrapa på strandön */
  onTower: (index: number) => void = () => {};
  private towers: THREE.Mesh[] = [];
  private ideaStone?: THREE.Object3D;

  constructor(private container: HTMLElement) {
    const { clientWidth: w, clientHeight: h } = container;
    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 500);
    this.camera.position.set(0, 26, 36);
    if (w / h < 0.8) this.camera.position.set(0, 44, 62); // stående mobil: längre bort så hela ön syns

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    container.appendChild(this.renderer.domElement);

    this.labels = new CSS2DRenderer();
    this.labels.setSize(w, h);
    Object.assign(this.labels.domElement.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
    container.appendChild(this.labels.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.maxPolarAngle = Math.PI / 2.25;
    this.controls.minDistance = 14;
    this.controls.maxDistance = 160;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.25;
    this.renderer.domElement.addEventListener('pointerdown', () => (this.controls.autoRotate = false));
    // Panorering längs marken (inte upp/ner på skärmen), så man kan "gå" mellan öarna
    this.controls.screenSpacePanning = false;
    // Mobil: ett finger flyttar runt, två fingrar zoomar och snurrar
    this.controls.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };

    // Dator: piltangenter (eller WASD) flyttar kameran
    window.addEventListener('keydown', (e) => {
      if (isTyping(e) || !MOVE_KEYS.has(e.key)) return;
      this.keys.add(e.key.toLowerCase());
      this.controls.autoRotate = false;
      e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());

    this.fitCamera();
    this.buildEnvironment();
    ORDER.forEach((id, i) => this.buildStation(id, (i / ORDER.length) * Math.PI * 2));

    window.addEventListener('resize', () => this.resize());
    this.renderer.domElement.addEventListener('click', (e) => this.pick(e));
    // text när man hovrar över skyskraporna
    const tip = document.createElement('div');
    tip.className = 'tower-tip';
    tip.textContent = 'Tryck på skyskraporna';
    document.body.appendChild(tip);
    const hideTip = () => {
      tip.style.display = 'none';
      this.renderer.domElement.style.cursor = '';
    };
    this.renderer.domElement.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || e.buttons || !this.towers.length) return hideTip();
      const rect = this.renderer.domElement.getBoundingClientRect();
      const p = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.raycaster.setFromCamera(p, this.camera);
      if (!this.raycaster.intersectObjects(this.towers, false).length) return hideTip();
      tip.style.display = 'block';
      tip.style.left = `${e.clientX + 14}px`;
      tip.style.top = `${e.clientY + 16}px`;
      this.renderer.domElement.style.cursor = 'pointer';
    });
    this.renderer.domElement.addEventListener('pointerleave', hideTip);
    this.renderer.setAnimationLoop(() => this.tick());
  }

  // ---------- Miljö ----------
  private buildEnvironment() {
    const s = this.scene;
    s.background = new THREE.Color(0xbfe6ff);
    s.fog = new THREE.Fog(0xbfe6ff, 90, 210);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x8fbf7a, 1.4);
    s.add(this.hemi);
    const sun = new THREE.DirectionalLight(0xfff3dc, 2.2);
    this.sun = sun;
    sun.position.set(20, 35, 15);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35 });
    sun.shadow.camera.updateProjectionMatrix();
    s.add(sun);

    this.waterMat = mat(0x6cc4f0, { roughness: 0.25 });
    const water = new THREE.Mesh(new THREE.CircleGeometry(200, 64), this.waterMat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = -1.2;
    s.add(water);

    const island = mesh(new THREE.CylinderGeometry(24, 22, 2.4, 64), mat(0x9ad46b), 0, -1.2, 0);
    s.add(island);
    const sand = mesh(new THREE.CylinderGeometry(25.5, 25.5, 0.6, 64), mat(0xf2dfa6), 0, -1.9, 0);
    s.add(sand);

    const road = new THREE.Mesh(new THREE.RingGeometry(ROAD_RADIUS - 1.1, ROAD_RADIUS + 1.1, 96), mat(0xe9dcc0));
    road.rotation.x = -Math.PI / 2;
    road.position.y = 0.02;
    road.receiveShadow = true;
    s.add(road);

    // Torget i mitten: produktionslinans "hjärta"
    const plaza = mesh(new THREE.CylinderGeometry(4.2, 4.6, 0.4, 48), mat(0xfaf6ee), 0, 0.2, 0);
    s.add(plaza);
    const core = mesh(new THREE.IcosahedronGeometry(1.3, 1), mat(0xffffff, { emissive: 0x7aa8ff, emissiveIntensity: 0.6, flatShading: true }), 0, 3.2, 0);
    core.name = 'core';
    s.add(core);
    s.add(mesh(new THREE.CylinderGeometry(0.25, 0.4, 2.4, 12), mat(0xd7d2c8), 0, 1.4, 0));
    const centerLabel = this.makeLabel('Animation Studio', 'world-title');
    centerLabel.position.set(0, 5.2, 0);
    s.add(centerLabel);

    // Träd
    const trunk = mat(0x8a5a3b);
    const leaves = [mat(0x5fb25a, { flatShading: true }), mat(0x4e9f55, { flatShading: true }), mat(0x77c26a, { flatShading: true })];
    for (let i = 0; i < 46; i++) {
      let a = Math.random() * Math.PI * 2;
      while (Math.abs(Math.atan2(Math.sin(a - DOCK_ANGLE), Math.cos(a - DOCK_ANGLE))) < 0.28) a = Math.random() * Math.PI * 2;
      const r = 19 + Math.random() * 4;
      const tree = new THREE.Group();
      const sc = 0.7 + Math.random() * 0.6;
      tree.add(mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.2, 6), trunk, 0, 0.6, 0));
      tree.add(mesh(new THREE.ConeGeometry(1, 2.2, 7), leaves[i % 3], 0, 2.1, 0));
      tree.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      tree.scale.setScalar(sc);
      s.add(tree);
    }

    this.buildDock(s);
    this.buildSecondIsland(s, new THREE.Vector3(...ISLAND2));
    this.buildBeach(s, new THREE.Vector3(...BEACH));
    this.buildBeachTrip(s);
    this.buildDolphins(s);
    this.buildBridge(s);
    this.buildThirdIsland(s, new THREE.Vector3(...ISLAND3));
    this.buildIdeasIsland(s, new THREE.Vector3(...ISLAND4));
    this.buildPromoterIsland(s, new THREE.Vector3(...ISLAND5));

    // Moln
    const cloudMat = mat(0xffffff, { roughness: 1, transparent: true });
    this.cloudMat = cloudMat;

    // Stjärnhimmel och måne (syns bara på kvällen)
    const starPos: number[] = [];
    for (let i = 0; i < 700; i++) {
      const a = Math.random() * Math.PI * 2;
      const e = 0.12 + Math.random() * 1.3;
      const r = 130;
      starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.9, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.stars.visible = false;
    s.add(this.stars);
    this.moon = new THREE.Mesh(
      new THREE.SphereGeometry(4, 32, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff4c2, transparent: true, opacity: 0, fog: false }),
    );
    this.moon.position.set(-45, 55, -70);
    this.moon.visible = false;
    s.add(this.moon);
    for (let i = 0; i < 7; i++) {
      const c = new THREE.Group();
      for (let k = 0; k < 4; k++) {
        const puff = new THREE.Mesh(new THREE.SphereGeometry(1.4 + Math.random(), 12, 10), cloudMat);
        puff.position.set(k * 1.6 - 2.4, Math.random() * 0.6, Math.random() * 1.2);
        c.add(puff);
      }
      c.position.set(-60 + Math.random() * 120, 18 + Math.random() * 8, -50 + Math.random() * 100);
      this.clouds.push(c);
      s.add(c);
    }
  }

  // ---------- Ö 2: Commercial Content Creator (agenterna byggs senare) ----------
  private buildSecondIsland(s: THREE.Scene, center: THREE.Vector3) {
    const g = new THREE.Group();
    g.position.copy(center);
    s.add(g);

    g.add(mesh(new THREE.CylinderGeometry(22, 20, 2.4, 64), mat(0x9ad46b), 0, -1.2, 0));
    const road = new THREE.Mesh(new THREE.RingGeometry(ROAD_RADIUS - 1.1, ROAD_RADIUS + 1.1, 96), mat(0xe9dcc0));
    road.rotation.x = -Math.PI / 2;
    road.position.y = 0.02;
    road.receiveShadow = true;
    g.add(road);

    // Torget i mitten
    g.add(mesh(new THREE.CylinderGeometry(4.2, 4.6, 0.4, 48), mat(0xfaf6ee), 0, 0.2, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.25, 0.4, 2.4, 12), mat(0xd7d2c8), 0, 1.4, 0));
    const core = mesh(new THREE.OctahedronGeometry(1.3, 0), mat(0xffffff, { emissive: 0xff6fb5, emissiveIntensity: 0.6, flatShading: true }), 0, 3.2, 0);
    core.name = 'core2';
    g.add(core);
    const label = this.makeLabel('Commercial Content Creator', 'world-title');
    label.position.set(0, 5.2, 0);
    g.add(label);

    // Fem stationer med var sin robot: manus → AI-klipp → färdig reklam → CEO godkänner → sociala medier
    const step = (Math.PI * 2) / 5;
    const team: CccMember[] = [
      { kind: 'writer', name: 'Ad Writer', role: 'Skriver reklammanus', color: 0xffa94d, css: '#ffa94d', angle: Math.PI / 2 + step },
      { kind: 'clips', name: 'Clip Creator', role: 'Skapar AI-klipp', color: 0x6c8cff, css: '#6c8cff', angle: Math.PI / 2 },
      { kind: 'producer', name: 'Ad Producer', role: 'Sätter ihop & färdigställer reklamen', color: 0x2ec4a6, css: '#2ec4a6', angle: Math.PI / 2 - step },
      { kind: 'ceo', name: 'CEO – Du', role: 'Godkänner varje reklam', color: 0xff6fb5, css: '#ff6fb5', angle: Math.PI / 2 - step * 2 },
      { kind: 'publisher', name: 'Social Media Publisher', role: 'Publicerar på TikTok & Instagram', color: 0xb07cff, css: '#b07cff', angle: Math.PI / 2 + step * 2 },
    ];
    for (const m of team) this.buildCccStation(g, m);

    // Träd
    const trunk = mat(0x8a5a3b);
    const leaves = [mat(0x5fb25a, { flatShading: true }), mat(0x4e9f55, { flatShading: true }), mat(0x77c26a, { flatShading: true })];
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 17.5 + Math.random() * 3.5;
      const tree = new THREE.Group();
      tree.add(mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.2, 6), trunk, 0, 0.6, 0));
      tree.add(mesh(new THREE.ConeGeometry(1, 2.2, 7), leaves[i % 3], 0, 2.1, 0));
      tree.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      tree.scale.setScalar(0.7 + Math.random() * 0.6);
      g.add(tree);
    }
    // Några runda buskar på torget-sidan av vägen
    const bush = mat(0x6dbb5e, { flatShading: true });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3;
      g.add(mesh(new THREE.IcosahedronGeometry(0.6, 0), bush, Math.cos(a) * 6.5, 0.4, Math.sin(a) * 6.5));
    }
  }

  // ---------- Ön "New Ideas": bara natur, och en sten i mitten med dagens idéer ----------
  private buildIdeasIsland(s: THREE.Scene, center: THREE.Vector3) {
    const g = new THREE.Group();
    g.position.copy(center);
    s.add(g);

    g.add(mesh(new THREE.CylinderGeometry(18, 16.5, 2.4, 64), mat(0x9ad46b), 0, -1.2, 0));
    g.add(mesh(new THREE.CylinderGeometry(19, 19, 0.6, 64), mat(0xf2dfa6), 0, -1.9, 0));

    // Stigar av stenplattor in mot stenen
    const slab = mat(0xd9d4c7);
    const PATHS = [Math.PI / 2, Math.PI / 2 + 2.1, BRIDGE_ANGLE]; // den tredje stigen leder till bron
    for (const a of PATHS)
      for (let i = 0; i < 6; i++) {
        const r = 4.5 + i * 1.6;
        const p = mesh(new THREE.CylinderGeometry(0.55, 0.6, 0.12, 10), slab, Math.cos(a) * r + Math.sin(i) * 0.2, 0.06, Math.sin(a) * r);
        g.add(p);
      }

    // I mitten: en stor gul ljuskälla – klicka på den för dagens idéer
    const orb = new THREE.Group();
    orb.position.set(0, 3.2, 0);
    const core = mesh(new THREE.SphereGeometry(1.6, 32, 24), mat(0xfff1a8, { emissive: 0xffc83d, emissiveIntensity: 1.8, roughness: 0.3 }));
    core.castShadow = false;
    orb.add(core);
    this.cccAnimated.push({ obj: core, kind: 'pulse' });
    // mjuk glöd runt kärnan
    const gc = document.createElement('canvas');
    gc.width = gc.height = 128;
    const gx = gc.getContext('2d')!;
    const grad = gx.createRadialGradient(64, 64, 8, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,220,110,0.9)');
    grad.addColorStop(0.4, 'rgba(255,200,60,0.35)');
    grad.addColorStop(1, 'rgba(255,200,60,0)');
    gx.fillStyle = grad;
    gx.fillRect(0, 0, 128, 128);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(gc), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.scale.setScalar(9);
    orb.add(glow);
    this.cccAnimated.push({ obj: glow, kind: 'pulse', base: 9 });
    // ringar som snurrar runt ljuset
    for (let i = 0; i < 3; i++) {
      const ring = mesh(new THREE.TorusGeometry(2.3 + i * 0.45, 0.05, 8, 64), mat(0xffe08a, { emissive: 0xffc83d, emissiveIntensity: 1.2, transparent: true, opacity: 0.8 - i * 0.2 }));
      ring.castShadow = false;
      ring.rotation.set(Math.PI / 2 + i * 0.5, i * 0.8, 0);
      ring.userData.offset = i;
      orb.add(ring);
      this.cccAnimated.push({ obj: ring, kind: 'ringspin' });
    }
    // små gnistor som kretsar
    for (let i = 0; i < 10; i++) {
      const spark = mesh(new THREE.SphereGeometry(0.09, 8, 6), mat(0xffffff, { emissive: 0xffe08a, emissiveIntensity: 2 }));
      spark.castShadow = false;
      spark.userData.offset = i * 0.63;
      orb.add(spark);
      this.cccAnimated.push({ obj: spark, kind: 'spark' });
    }
    const orbLight = new THREE.PointLight(0xffd45e, 18, 18);
    orb.add(orbLight);
    g.add(orb);
    this.cccAnimated.push({ obj: orb, kind: 'bob', base: 3.2 });
    this.ideaStone = orb;
    const title = this.makeLabel('New Ideas', 'world-title');
    title.position.set(0, 7.4, 0);
    g.add(title);
    const hint = this.makeLabel('Klicka på ljuset för dagens idéer', 'idea-hint');
    hint.position.set(0, 0.6, 2.6);
    g.add(hint);

    // Natur: träd, blommor, buskar och några stenar
    const trunk = mat(0x8a5a3b);
    const leaves = [mat(0x5fb25a, { flatShading: true }), mat(0x4e9f55, { flatShading: true }), mat(0x77c26a, { flatShading: true })];
    const round = [mat(0x6dbb5e, { flatShading: true }), mat(0x83c96b, { flatShading: true })];
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 7 + Math.random() * 9.5;
      // håll stigarna fria
      if (PATHS.some((p) => Math.abs(Math.atan2(Math.sin(a - p), Math.cos(a - p))) < 0.22)) continue;
      const tree = new THREE.Group();
      if (i % 3 === 0) {
        tree.add(mesh(new THREE.CylinderGeometry(0.2, 0.28, 1.4, 6), trunk, 0, 0.7, 0));
        tree.add(mesh(new THREE.IcosahedronGeometry(1.1, 0), round[i % 2], 0, 2.1, 0));
      } else {
        tree.add(mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.2, 6), trunk, 0, 0.6, 0));
        tree.add(mesh(new THREE.ConeGeometry(1, 2.2, 7), leaves[i % 3], 0, 2.1, 0));
      }
      tree.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      tree.scale.setScalar(0.7 + Math.random() * 0.7);
      g.add(tree);
    }
    const flowerColors = [0xff6b6b, 0xffd43b, 0xff6fb5, 0xffffff, 0xb07cff];
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 3.6 + Math.random() * 12;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.35, 4), mat(0x3e8e3a), x, 0.17, z));
      g.add(mesh(new THREE.SphereGeometry(0.12, 8, 6), mat(flowerColors[i % flowerColors.length]), x, 0.38, z));
    }
    const pebble = mat(0xb5b9c0, { flatShading: true });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.4;
      g.add(mesh(new THREE.DodecahedronGeometry(0.3 + (i % 3) * 0.15, 0), pebble, Math.cos(a) * 15.5, 0.15, Math.sin(a) * 15.5));
    }
  }

  // ---------- Outreach and Campaigns: kampanjer via mejl (t.ex. bokningssystem för BRF) ----------
  private buildPromoterIsland(s: THREE.Scene, center: THREE.Vector3) {
    const g = new THREE.Group();
    g.position.copy(center);
    s.add(g);

    g.add(mesh(new THREE.CylinderGeometry(22, 20, 2.4, 64), mat(0x9ad46b), 0, -1.2, 0));
    const road = new THREE.Mesh(new THREE.RingGeometry(ROAD_RADIUS - 1.1, ROAD_RADIUS + 1.1, 96), mat(0xe9dcc0));
    road.rotation.x = -Math.PI / 2;
    road.position.y = 0.02;
    road.receiveShadow = true;
    g.add(road);

    // Torget med en megafon som snurrar långsamt – klicka på den för att öppna panelen
    g.add(mesh(new THREE.CylinderGeometry(4.2, 4.6, 0.4, 48), mat(0xfaf6ee), 0, 0.2, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.25, 0.4, 2.4, 12), mat(0xd7d2c8), 0, 1.4, 0));
    const horn = new THREE.Group();
    const orange = mat(0xff8a3d, { emissive: 0xff8a3d, emissiveIntensity: 0.35 });
    const cone = mesh(new THREE.CylinderGeometry(1.1, 0.35, 1.8, 24, 1, true), mat(0xff8a3d, { emissive: 0xff8a3d, emissiveIntensity: 0.35, side: THREE.DoubleSide }));
    cone.rotation.z = Math.PI / 2;
    horn.add(cone);
    horn.add(mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.6, 16).rotateZ(Math.PI / 2), mat(0xfaf7f2), -1.15, 0, 0));
    horn.add(mesh(new THREE.TorusGeometry(1.1, 0.08, 8, 32).rotateY(Math.PI / 2), orange, 0.9, 0, 0));
    horn.position.set(0, 3.3, 0);
    g.add(horn);
    this.cccAnimated.push({ obj: horn, kind: 'bob', base: 3.3 });
    this.promoCore = horn;
    // ljudvågor som pulserar ut från megafonen
    for (let i = 0; i < 3; i++) {
      const wave = mesh(new THREE.TorusGeometry(0.9, 0.05, 6, 32, Math.PI * 0.9), mat(0xffd45e, { emissive: 0xffd45e, emissiveIntensity: 1, transparent: true }));
      wave.castShadow = false;
      wave.userData.offset = i * 0.5;
      horn.add(wave);
      this.cccAnimated.push({ obj: wave, kind: 'wave' });
    }
    const label = this.makeLabel('Outreach and Campaigns', 'world-title');
    label.position.set(0, 5.6, 0);
    g.add(label);
    const hint = this.makeLabel('Klicka på megafonen för kampanjerna', 'idea-hint');
    hint.position.set(0, 1.2, 2.4);
    g.add(hint);

    const step = (Math.PI * 2) / 5;
    const team: CccMember[] = [
      { kind: 'finder', team: 'promo', name: 'Prospect Finder', role: 'Hittar mottagare, t.ex. BRF', color: 0xffa94d, css: '#ffa94d', angle: Math.PI / 2 + step },
      { kind: 'researcher', team: 'promo', name: 'Contact Researcher', role: 'Tar fram publicerad kontakt-e-post', color: 0x4f8cff, css: '#4f8cff', angle: Math.PI / 2 },
      { kind: 'writer', team: 'promo', name: 'Copywriter', role: 'Fyller i kampanjens mejl', color: 0x2ec4a6, css: '#2ec4a6', angle: Math.PI / 2 - step },
      { kind: 'ceo', team: 'promo', name: 'CEO – Du', role: 'Godkänner varje mejl', color: 0xff6fb5, css: '#ff6fb5', angle: Math.PI / 2 - step * 2 },
      { kind: 'mailer', team: 'promo', name: 'Campaign Mailer', role: 'Skickar mejlet', color: 0xb07cff, css: '#b07cff', angle: Math.PI / 2 + step * 2 },
    ];
    for (const m of team) this.buildCccStation(g, m);

    const trunk = mat(0x8a5a3b);
    const leaves = [mat(0x5fb25a, { flatShading: true }), mat(0x4e9f55, { flatShading: true }), mat(0x77c26a, { flatShading: true })];
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 17.5 + Math.random() * 3.5;
      const tree = new THREE.Group();
      tree.add(mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.2, 6), trunk, 0, 0.6, 0));
      tree.add(mesh(new THREE.ConeGeometry(1, 2.2, 7), leaves[i % 3], 0, 2.1, 0));
      tree.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      tree.scale.setScalar(0.7 + Math.random() * 0.6);
      g.add(tree);
    }
  }

  // ---------- Ön "Website Promoter": hittar företag utan hemsida, bygger en och mejlar dem ----------
  private buildThirdIsland(s: THREE.Scene, center: THREE.Vector3) {
    const g = new THREE.Group();
    g.position.copy(center);
    s.add(g);

    g.add(mesh(new THREE.CylinderGeometry(22, 20, 2.4, 64), mat(0x9ad46b), 0, -1.2, 0));
    const road = new THREE.Mesh(new THREE.RingGeometry(ROAD_RADIUS - 1.1, ROAD_RADIUS + 1.1, 96), mat(0xe9dcc0));
    road.rotation.x = -Math.PI / 2;
    road.position.y = 0.02;
    road.receiveShadow = true;
    g.add(road);

    g.add(mesh(new THREE.CylinderGeometry(4.2, 4.6, 0.4, 48), mat(0xfaf6ee), 0, 0.2, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.25, 0.4, 2.4, 12), mat(0xd7d2c8), 0, 1.4, 0));
    const core = mesh(new THREE.DodecahedronGeometry(1.2, 0), mat(0xffffff, { emissive: 0x2ec4a6, emissiveIntensity: 0.6, flatShading: true }), 0, 3.2, 0);
    g.add(core);
    this.nwfCore = core;
    const coreHint = this.makeLabel('Klicka på kristallen för att starta', 'idea-hint');
    coreHint.position.set(0, 1.2, 2.4);
    g.add(coreHint);
    this.cccAnimated.push({ obj: core, kind: 'bob', base: 3.2 });
    const label = this.makeLabel('Website Promoter', 'world-title');
    label.position.set(0, 5.2, 0);
    g.add(label);

    // Fem stationer: hitta företag → samla info → bygg hemsida → CEO godkänner → skicka mejl
    const step = (Math.PI * 2) / 5;
    const team: CccMember[] = [
      { kind: 'finder', team: 'nwf', name: 'Lead Finder', role: 'Hittar företag utan hemsida', color: 0xffa94d, css: '#ffa94d', angle: Math.PI / 2 + step },
      { kind: 'researcher', team: 'nwf', name: 'Business Researcher', role: 'Samlar info om företaget', color: 0x4f8cff, css: '#4f8cff', angle: Math.PI / 2 },
      { kind: 'builder', team: 'nwf', name: 'Web Builder', role: 'Bygger hemsidan', color: 0x2ec4a6, css: '#2ec4a6', angle: Math.PI / 2 - step },
      { kind: 'ceo', team: 'nwf', name: 'CEO – Du', role: 'Godkänner hemsida & mejl', color: 0xff6fb5, css: '#ff6fb5', angle: Math.PI / 2 - step * 2 },
      { kind: 'mailer', team: 'nwf', name: 'Outreach Mailer', role: 'Mejlar företaget om hemsidan', color: 0xb07cff, css: '#b07cff', angle: Math.PI / 2 + step * 2 },
    ];
    for (const m of team) this.buildCccStation(g, m);

    const trunk = mat(0x8a5a3b);
    const leaves = [mat(0x5fb25a, { flatShading: true }), mat(0x4e9f55, { flatShading: true }), mat(0x77c26a, { flatShading: true })];
    for (let i = 0; i < 40; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 17.5 + Math.random() * 3.5;
      const tree = new THREE.Group();
      tree.add(mesh(new THREE.CylinderGeometry(0.18, 0.25, 1.2, 6), trunk, 0, 0.6, 0));
      tree.add(mesh(new THREE.ConeGeometry(1, 2.2, 7), leaves[i % 3], 0, 2.1, 0));
      tree.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      tree.scale.setScalar(0.7 + Math.random() * 0.6);
      g.add(tree);
    }
    const bush = mat(0x6dbb5e, { flatShading: true });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + 0.3;
      g.add(mesh(new THREE.IcosahedronGeometry(0.6, 0), bush, Math.cos(a) * 6.5, 0.4, Math.sin(a) * 6.5));
    }
  }

  // ---------- Commercial Content Creator: stationer och robotar ----------
  private buildCccStation(island: THREE.Group, m: CccMember) {
    const R = 14;
    const g = new THREE.Group();
    g.position.set(Math.cos(m.angle) * R, 0, Math.sin(m.angle) * R);
    island.add(g);
    g.lookAt(island.position.x, 0, island.position.z); // lokal +z pekar in mot torget

    const accent = mat(m.color);
    const white = mat(0xfaf7f2);
    const dark = mat(0x2d3142);
    g.add(mesh(new THREE.CylinderGeometry(3.4, 3.7, 0.5, 40), white, 0, 0.25, 0));
    g.add(mesh(new THREE.TorusGeometry(3.5, 0.12, 8, 48).rotateX(Math.PI / 2), accent, 0, 0.5, 0));

    if (m.kind === 'writer') {
      // skrivbord med dator och papper som svävar
      g.add(mesh(new THREE.BoxGeometry(3, 0.2, 1.5), mat(0xc79a6a), 0, 1.4, -0.7));
      for (const x of [-1.3, 1.3]) g.add(mesh(new THREE.BoxGeometry(0.2, 0.9, 1.3), mat(0xa07850), x, 0.95, -0.7));
      g.add(mesh(new THREE.BoxGeometry(1.2, 0.08, 0.8), dark, 0, 1.55, -0.6));
      const screen = mesh(new THREE.PlaneGeometry(1.1, 0.7), mat(m.color, { emissive: m.color, emissiveIntensity: 0.6 }), 0, 1.95, -1.05);
      screen.rotation.x = -0.25;
      g.add(screen);
      this.cccAnimated.push({ obj: screen, kind: 'glow' });
      for (let i = 0; i < 3; i++) {
        const paper = mesh(new THREE.PlaneGeometry(0.55, 0.75), mat(0xffffff, { side: THREE.DoubleSide }), -0.9 + i * 0.9, 2.9, -1.2);
        paper.userData.offset = i;
        g.add(paper);
        this.cccAnimated.push({ obj: paper, kind: 'float', base: 2.9 });
      }
    } else if (m.kind === 'clips') {
      // filmkamera på stativ och lysande klipp som svävar runt
      const cam = new THREE.Group();
      cam.add(mesh(new THREE.BoxGeometry(1, 0.75, 1.3), dark));
      cam.add(mesh(new THREE.CylinderGeometry(0.32, 0.38, 0.55, 16).rotateX(Math.PI / 2), mat(0x555a6e), 0, 0, -0.9));
      for (const z of [-0.2, 0.35]) cam.add(mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.12, 16).rotateZ(Math.PI / 2), accent, 0, 0.6, z));
      cam.position.set(-1.2, 2, -0.6);
      g.add(cam);
      for (const [x, z] of [[-1.5, -0.3], [-0.9, -0.3], [-1.2, -1]])
        g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.8, 6), dark, x, 0.9, z));
      const colors = [0x6c8cff, 0xff6fb5, 0x2ec4a6];
      for (let i = 0; i < 3; i++) {
        const clip = mesh(new THREE.PlaneGeometry(0.9, 0.55), mat(colors[i], { emissive: colors[i], emissiveIntensity: 0.7, side: THREE.DoubleSide }), 0, 2.6, 0);
        clip.userData.offset = (i / 3) * Math.PI * 2;
        g.add(clip);
        this.cccAnimated.push({ obj: clip, kind: 'orbit', base: 2.6, center: new THREE.Vector3(1.1, 0, -0.8) });
      }
    } else if (m.kind === 'finder') {
      // karta på ett bord med nålar, och ett förstoringsglas som svävar och letar
      g.add(mesh(new THREE.BoxGeometry(3, 0.2, 1.8), mat(0xc79a6a), 0, 1.2, -0.6));
      for (const [x, z] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 0.1], [1.3, 0.1]]) g.add(mesh(new THREE.BoxGeometry(0.15, 1.1, 0.15), mat(0xa07850), x, 0.6, z));
      g.add(mesh(new THREE.BoxGeometry(2.7, 0.02, 1.5), mat(0xd8f0c8), 0, 1.31, -0.6));
      [0xff4d5e, 0xffc83d, 0x4f8cff, 0xff4d5e].forEach((c, i) => {
        g.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.35, 6), mat(0x3a3f52), -0.9 + i * 0.6, 1.5, -0.9 + (i % 2) * 0.5));
        g.add(mesh(new THREE.SphereGeometry(0.1, 10, 8), mat(c), -0.9 + i * 0.6, 1.7, -0.9 + (i % 2) * 0.5));
      });
      const lens = new THREE.Group();
      lens.add(mesh(new THREE.TorusGeometry(0.55, 0.09, 10, 28), mat(m.color)));
      lens.add(mesh(new THREE.CircleGeometry(0.5, 24), mat(0xbfe6ff, { transparent: true, opacity: 0.55, side: THREE.DoubleSide })));
      lens.add(mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.8, 8), mat(0x3a3f52), 0.55, -0.55, 0).rotateZ(Math.PI / 4));
      lens.rotation.x = -Math.PI / 2.6;
      lens.position.set(0, 2.6, -0.6);
      g.add(lens);
      this.cccAnimated.push({ obj: lens, kind: 'search', base: 2.6, center: new THREE.Vector3(0, 0, -0.6) });
    } else if (m.kind === 'researcher') {
      // arkivskåp, en anslagstavla och infokort som svävar
      g.add(mesh(new THREE.BoxGeometry(1, 1.9, 0.8), mat(0x9aa1b5, { metalness: 0.4, roughness: 0.4 }), -1.5, 0.95 + 0.25, -0.9));
      for (let i = 0; i < 3; i++) g.add(mesh(new THREE.BoxGeometry(0.8, 0.05, 0.02), dark, -1.5, 0.75 + i * 0.55, -0.49));
      g.add(mesh(new THREE.BoxGeometry(2, 1.4, 0.1), mat(0xc79a6a), 0.7, 2.1, -1.4));
      [0xffffff, 0xfff3b0, 0xd6ecff, 0xffd6e8].forEach((c, i) => g.add(mesh(new THREE.BoxGeometry(0.45, 0.35, 0.02), mat(c), 0.25 + (i % 2) * 0.9, 2.35 - Math.floor(i / 2) * 0.55, -1.34)));
      for (let i = 0; i < 3; i++) {
        const card = mesh(new THREE.PlaneGeometry(0.6, 0.4), mat(0xffffff, { emissive: m.color, emissiveIntensity: 0.15, side: THREE.DoubleSide }), -0.6 + i * 0.6, 3.2, -0.6);
        card.userData.offset = i * 1.3;
        g.add(card);
        this.cccAnimated.push({ obj: card, kind: 'float', base: 3.2 });
      }
    } else if (m.kind === 'builder') {
      // stor webbläsare där hemsidan byggs, block för block
      g.add(mesh(new THREE.BoxGeometry(3.4, 2.4, 0.15), dark, 0, 2.4, -1.4));
      g.add(mesh(new THREE.PlaneGeometry(3.2, 2.2), mat(0xffffff), 0, 2.4, -1.32));
      g.add(mesh(new THREE.PlaneGeometry(3.2, 0.25), mat(0xe3e7ef), 0, 3.38, -1.31));
      [0xff5f57, 0xffbd2e, 0x28c840].forEach((c, i) => g.add(mesh(new THREE.CircleGeometry(0.06, 12), mat(c), -1.45 + i * 0.18, 3.38, -1.3)));
      const blocks: [number, number, number, number, number][] = [
        [0, 2.95, 2.9, 0.5, m.color],
        [-0.75, 2.2, 1.4, 0.8, 0xd6ecff],
        [0.75, 2.35, 1.4, 0.5, 0xfff3b0],
        [0.75, 1.9, 1.4, 0.3, 0xffd6e8],
        [0, 1.5, 2.9, 0.3, 0xe3e7ef],
      ];
      blocks.forEach(([x, y, w, h, c], i) => {
        const b = mesh(new THREE.PlaneGeometry(w, h), mat(c, { emissive: c, emissiveIntensity: 0.15 }), x, y, -1.29);
        b.userData.offset = i;
        g.add(b);
        this.cccAnimated.push({ obj: b, kind: 'build' });
      });
      for (const x of [-1.4, 1.4]) g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.2, 6), dark, x, 0.75, -1.4));
    } else if (m.kind === 'mailer') {
      // brevlåda och kuvert som flyger iväg
      g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.4, 8), mat(0x3a3f52), -0.8, 0.95, -0.9));
      const box = new THREE.Group();
      box.add(mesh(new THREE.BoxGeometry(0.9, 0.7, 1.2), mat(m.color)));
      box.add(mesh(new THREE.CylinderGeometry(0.45, 0.45, 1.2, 16, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateX(Math.PI / 2), mat(m.color), 0, 0.35, 0));
      box.add(mesh(new THREE.BoxGeometry(0.05, 0.5, 0.1), mat(0xff4d5e), 0.48, 0.5, 0.3));
      box.position.set(-0.8, 2, -0.9);
      g.add(box);
      g.add(mesh(new THREE.BoxGeometry(1.6, 1, 0.9), mat(0x3a3f52), 1, 0.75, -1));
      g.add(mesh(new THREE.BoxGeometry(1, 0.08, 0.6), dark, 1, 1.32, -0.9));
      for (let i = 0; i < 3; i++) {
        const env = new THREE.Group();
        env.add(mesh(new THREE.BoxGeometry(0.5, 0.32, 0.02), mat(0xffffff)));
        env.add(mesh(new THREE.ConeGeometry(0.2, 0.18, 4).rotateZ(Math.PI).rotateY(Math.PI / 4), mat(0xe3e7ef), 0, 0.06, 0.02));
        env.position.set(1, 1.6, -0.9);
        env.userData.offset = i * 0.55;
        env.userData.x = 1;
        g.add(env);
        this.cccAnimated.push({ obj: env, kind: 'fly', base: 1.6 });
      }
    } else if (m.kind === 'ceo') {
      // guldigt skrivbord, stol och en lampa som visar att något väntar på godkännande
      const gold = mat(0xf5c33b, { metalness: 0.5, roughness: 0.35 });
      g.add(mesh(new THREE.BoxGeometry(3, 0.25, 1.4), gold, 0, 1.4, -0.5));
      g.add(mesh(new THREE.BoxGeometry(2.8, 1.1, 1.2), mat(0x6b3e26), 0, 0.8, -0.5));
      g.add(mesh(new THREE.BoxGeometry(1.4, 2.6, 0.3), mat(0x7a1f3d), 0, 1.8, -1.7));
      const scr = mesh(new THREE.PlaneGeometry(1, 0.6), mat(m.color, { emissive: m.color, emissiveIntensity: 0.5 }), 0.6, 1.9, -0.7);
      scr.rotation.x = -0.3;
      g.add(scr);
      this.cccAnimated.push({ obj: scr, kind: 'glow' });
      const beacon = mesh(new THREE.ConeGeometry(0.45, 0.8, 5), mat(0xf5c33b, { emissive: 0xf5a700, emissiveIntensity: 0.4 }), 0, 4, -1.7);
      beacon.rotation.x = Math.PI;
      g.add(beacon);
      this.cccAnimated.push({ obj: beacon, kind: 'bob', base: 4 });
    } else if (m.kind === 'publisher') {
      // mast med sändare och tre skärmar för TikTok, Instagram och YouTube Shorts
      for (let i = 0; i < 3; i++)
        g.add(mesh(new THREE.CylinderGeometry(0.4 - i * 0.08, 0.5 - i * 0.08, 1.2, 8), i % 2 ? white : accent, -1.6, 1.1 + i * 1.2, -1.2));
      const dish = mesh(new THREE.SphereGeometry(0.8, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.4), white, -1.6, 4.4, -1.2);
      dish.rotation.x = -0.6;
      g.add(dish);
      this.cccAnimated.push({ obj: dish, kind: 'spin' });
      const socials = [0x25f4ee, 0xe1306c, 0xff0000];
      socials.forEach((c, i) => {
        g.add(mesh(new THREE.BoxGeometry(0.7, 1.2, 0.1), dark, 0.2 + i * 0.85, 1.9, -1));
        const s2 = mesh(new THREE.PlaneGeometry(0.6, 1.05), mat(c, { emissive: c, emissiveIntensity: 0.55 }), 0.2 + i * 0.85, 1.9, -0.94);
        g.add(s2);
        this.cccAnimated.push({ obj: s2, kind: 'glow' });
      });
      g.add(mesh(new THREE.BoxGeometry(2.8, 0.9, 0.9), mat(0x3a3f52), 1, 0.7, -1));
      // små hjärtan (likes) som stiger
      for (let i = 0; i < 4; i++) {
        const heart = mesh(new THREE.SphereGeometry(0.14, 10, 8), mat(0xff4d6d, { emissive: 0xff4d6d, emissiveIntensity: 0.8 }), 0.2 + (i % 3) * 0.85, 2.6, -0.9);
        heart.userData.offset = i * 0.8;
        heart.userData.x = heart.position.x;
        g.add(heart);
        this.cccAnimated.push({ obj: heart, kind: 'rise', base: 2.6 });
      }
    } else {
      // klippbord med två skärmar (tidslinje) och en skylt som visar den färdiga reklamen
      g.add(mesh(new THREE.BoxGeometry(3.2, 0.2, 1.3), dark, 0, 1.3, -0.4));
      g.add(mesh(new THREE.BoxGeometry(3, 1, 1.1), mat(0x3a3f52), 0, 0.75, -0.4));
      for (const x of [-0.8, 0.8]) {
        g.add(mesh(new THREE.BoxGeometry(1.4, 0.9, 0.08), dark, x, 2, -0.9));
        const scr = mesh(new THREE.PlaneGeometry(1.25, 0.75), mat(0x1c2033, { emissive: m.color, emissiveIntensity: 0.25 }), x, 2, -0.85);
        g.add(scr);
        // tidslinje-staplar
        for (let k = 0; k < 4; k++) {
          const bar = mesh(new THREE.BoxGeometry(0.22 + (k % 2) * 0.12, 0.08, 0.02), mat([0xffa94d, 0x6c8cff, 0xff6fb5, 0x2ec4a6][k], { emissive: [0xffa94d, 0x6c8cff, 0xff6fb5, 0x2ec4a6][k], emissiveIntensity: 0.6 }), x - 0.45 + k * 0.3, 1.8 + (k % 2) * 0.15, -0.83);
          g.add(bar);
        }
      }
      // skylt på stolpe
      g.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 3, 8), dark, 2.2, 1.5, -1.2));
      g.add(mesh(new THREE.BoxGeometry(1.8, 1.1, 0.12), white, 2.2, 3.5, -1.2));
      const sign = mesh(new THREE.PlaneGeometry(1.6, 0.9), mat(m.color, { emissive: m.color, emissiveIntensity: 0.5 }), 2.2, 3.5, -1.13);
      g.add(sign);
      this.cccAnimated.push({ obj: sign, kind: 'glow' });
    }

    const el = document.createElement('div');
    el.className = 'station-label';
    el.style.setProperty('--c', m.css);
    el.innerHTML = `<span><b>${m.name}</b><small>${m.role}</small></span>`;
    const label = new CSS2DObject(el);
    label.position.set(0, m.kind === 'producer' || m.kind === 'publisher' ? 5.8 : 5, 0);
    g.add(label);

    // Roboten står framför sin station och jobbar
    const robot = this.makeRobot(m.color, m.kind === 'ceo');
    robot.position.set(Math.cos(m.angle) * (R - 3.3), 0, Math.sin(m.angle) * (R - 3.3));
    island.add(robot);
    robot.lookAt(island.position.x + g.position.x, 0, island.position.z + g.position.z);
    const entry: TeamRobot = { body: robot, phase: Math.random() * 6 };
    this.cccRobots.push(entry);
    if (m.team) {
      const el = document.createElement('div');
      el.className = 'bubble';
      el.style.setProperty('--c', m.css);
      const bubble = new CSS2DObject(el);
      bubble.position.set(0, 3.6, 0);
      bubble.visible = false;
      robot.add(bubble);
      entry.bubble = bubble;
      this.teamRobots.set(`${m.team}:${m.kind}`, entry);
    }
  }

  /** Samma robotmodell som på huvudön, men utan koppling till agentflödet. */
  private makeRobot(colorHex: number, crown = false) {
    const body = new THREE.Group();
    const color = mat(colorHex);
    const metal = mat(0x9aa1b5, { metalness: 0.6, roughness: 0.35 });
    const shell = mat(0xeef1f7, { metalness: 0.2, roughness: 0.4 });
    const visor = mat(0x1c2033, { roughness: 0.2 });
    const glow = mat(0xffffff, { emissive: colorHex, emissiveIntensity: 1.4 });
    for (const x of [-0.25, 0.25]) {
      body.add(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.45, 10), metal, x, 0.32, 0));
      body.add(mesh(new THREE.BoxGeometry(0.3, 0.14, 0.42), color, x, 0.07, 0.06));
    }
    body.add(mesh(new THREE.BoxGeometry(1.0, 0.95, 0.72), color, 0, 1.05, 0));
    body.add(mesh(new THREE.BoxGeometry(0.58, 0.42, 0.06), shell, 0, 1.1, 0.37));
    body.add(mesh(new THREE.SphereGeometry(0.08, 12, 10), glow, 0, 1.12, 0.41));
    body.add(mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.18, 12), metal, 0, 1.6, 0));
    for (const x of [-0.64, 0.64]) {
      const arm = new THREE.Group();
      arm.add(mesh(new THREE.SphereGeometry(0.15, 12, 10), metal));
      arm.add(mesh(new THREE.CapsuleGeometry(0.1, 0.45, 4, 8), metal, 0, -0.36, 0));
      arm.add(mesh(new THREE.SphereGeometry(0.14, 12, 10), color, 0, -0.72, 0));
      arm.position.set(x, 1.38, 0);
      arm.name = 'arm';
      body.add(arm);
    }
    body.add(mesh(new THREE.BoxGeometry(0.95, 0.7, 0.75), shell, 0, 2.05, 0));
    body.add(mesh(new THREE.BoxGeometry(0.78, 0.38, 0.05), visor, 0, 2.06, 0.38));
    for (const x of [-0.18, 0.18]) {
      const eye = mesh(new THREE.BoxGeometry(0.16, 0.12, 0.03), glow, x, 2.08, 0.41);
      eye.name = 'eye';
      body.add(eye);
    }
    for (const x of [-0.5, 0.5]) body.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 12).rotateZ(Math.PI / 2), color, x, 2.05, 0));
    if (crown) {
      body.add(mesh(new THREE.CylinderGeometry(0.4, 0.36, 0.32, 5, 1, true), mat(0xf5c33b, { metalness: 0.7, roughness: 0.25, side: THREE.DoubleSide }), 0, 2.56, 0));
    } else {
      body.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 6), metal, 0, 2.6, 0));
      body.add(mesh(new THREE.SphereGeometry(0.1, 10, 10), glow, 0, 2.85, 0));
    }
    return body;
  }

  /** Robotarna på Commercial Content Creator jobbar lugnt vid sina stationer. */
  private updateCcc(t: number) {
    for (const r of this.cccRobots) {
      const busy = r.working ? 2.2 : 1;
      r.body.position.y = Math.abs(Math.sin(t * 3 * busy + r.phase)) * 0.06 * busy;
      if (r.bubble && r.bubbleUntil && t > r.bubbleUntil) {
        r.bubble.visible = false;
        r.bubbleUntil = 0;
      }
      let i = 0;
      for (const child of r.body.children) {
        if (child.name === 'arm') {
          child.rotation.x = -0.8 + Math.sin(t * 5 * busy + r.phase + i * Math.PI) * 0.3 * busy;
          i++;
        } else if (child.name === 'eye') child.scale.y = (t + r.phase) % 3.4 < 0.12 ? 0.1 : 1;
      }
    }
    // Paket som flyger mellan robotarna när de lämnar över
    for (const f of [...this.flights]) {
      const p = Math.min(1, (t - f.t0) / 1.2);
      f.obj.position.lerpVectors(f.from, f.to, p);
      f.obj.position.y += Math.sin(p * Math.PI) * 4;
      f.obj.rotation.y = t * 4;
      if (p >= 1) {
        this.scene.remove(f.obj);
        this.flights.splice(this.flights.indexOf(f), 1);
      }
    }
    for (const a of this.cccAnimated) {
      const o = a.obj;
      if (a.kind === 'float') o.position.y = (a.base ?? 2.8) + Math.sin(t * 1.4 + o.userData.offset) * 0.25;
      else if (a.kind === 'orbit') {
        const ang = t * 0.8 + o.userData.offset;
        o.position.set(a.center!.x + Math.cos(ang) * 0.9, (a.base ?? 2.6) + Math.sin(t * 2 + o.userData.offset) * 0.2, a.center!.z + Math.sin(ang) * 0.9);
        o.rotation.y = -ang;
      } else if (a.kind === 'bob') {
        o.position.y = (a.base ?? 4) + Math.sin(t * 2) * 0.2;
        o.rotation.y = t;
      } else if (a.kind === 'pulse') {
        o.scale.setScalar((a.base ?? 1) * (1 + Math.sin(t * 2.2) * 0.06));
      } else if (a.kind === 'wave') {
        const p = (t * 0.8 + o.userData.offset) % 1.5;
        o.position.set(1.2 + p * 1.6, 0, 0);
        o.rotation.set(0, Math.PI / 2, Math.PI * 0.55);
        o.scale.setScalar(0.7 + p * 0.9);
        ((o as THREE.Mesh).material as THREE.MeshStandardMaterial).opacity = Math.max(0, 1 - p / 1.5);
      } else if (a.kind === 'ringspin') {
        o.rotation.z = t * (0.5 + o.userData.offset * 0.25) * (o.userData.offset % 2 ? -1 : 1);
      } else if (a.kind === 'spark') {
        const ang = t * 0.7 + o.userData.offset * 2.4;
        const rr = 2.6 + Math.sin(t + o.userData.offset) * 0.5;
        o.position.set(Math.cos(ang) * rr, Math.sin(t * 1.3 + o.userData.offset * 3) * 1.6, Math.sin(ang) * rr);
      } else if (a.kind === 'spin') {
        o.rotation.y = t * 0.6;
      } else if (a.kind === 'search') {
        // förstoringsglaset sveper över kartan
        o.position.set(a.center!.x + Math.sin(t * 0.9) * 1, (a.base ?? 2.6) + Math.sin(t * 2) * 0.1, a.center!.z + Math.sin(t * 1.3) * 0.4);
      } else if (a.kind === 'build') {
        // hemsidans block dyker upp ett i taget och börjar om
        const p = (t * 0.6) % 6;
        const on = p > o.userData.offset;
        const sc = on ? Math.min(1, (p - o.userData.offset) * 3) : 0.001;
        o.scale.set(sc, sc, 1);
      } else if (a.kind === 'fly') {
        // kuverten flyger upp och iväg
        const p = (t * 0.45 + o.userData.offset) % 1.6;
        o.position.y = (a.base ?? 1.6) + p * 2;
        o.position.x = o.userData.x + p * 0.8;
        o.rotation.z = Math.sin(t * 4 + o.userData.offset) * 0.2;
        o.scale.setScalar(Math.max(0.001, 1 - p / 1.8));
      } else if (a.kind === 'rise') {
        const p = (t * 0.5 + o.userData.offset) % 1.6;
        o.position.y = (a.base ?? 2.6) + p * 1.2;
        o.position.x = o.userData.x + Math.sin(t * 3 + o.userData.offset) * 0.1;
        o.scale.setScalar(1 - p / 2);
      } else {
        const mm = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
        mm.emissiveIntensity = 0.45 + Math.abs(Math.sin(t * 2)) * 0.4;
      }
    }
  }

  // ---------- Bro mellan New Ideas och strandön, med en robot som bär paket ----------
  private buildBridge(s: THREE.Scene) {
    const a = new THREE.Vector3(...ISLAND4);
    const b = new THREE.Vector3(...BEACH);
    const dir = b.clone().sub(a).setY(0).normalize();
    const start = a.clone().addScaledVector(dir, 17); // på gräset vid New Ideas
    const end = b.clone().addScaledVector(dir, -12); // vid strandkanten
    const len = start.distanceTo(end);
    const ARCH = 0; // rak bro
    const point = (u: number) => {
      const p = start.clone().lerp(end, u);
      p.y = 0.14 + Math.sin(Math.PI * u) * ARCH;
      return p;
    };
    const yaw = Math.atan2(dir.x, dir.z);
    const wood = mat(0xb07a4f);
    const wood2 = mat(0xbd8758);
    const dark = mat(0x7a5235);
    const segs = Math.ceil(len / 0.7);
    for (let i = 0; i < segs; i++) {
      const u = (i + 0.5) / segs;
      const p = point(u);
      const slope = Math.atan2(Math.cos(Math.PI * u) * Math.PI * ARCH, len);
      const plank = mesh(new THREE.BoxGeometry(2.2, 0.12, 0.6), i % 2 ? wood : wood2, p.x, p.y - 0.06, p.z);
      plank.rotation.order = 'YXZ';
      plank.rotation.set(-slope, yaw, 0);
      s.add(plank);
      // räcke
      if (i % 3 === 0)
        for (const side of [-1, 1]) {
          const off = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(side * 1.05);
          s.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.9, 6), dark, p.x + off.x, p.y + 0.45, p.z + off.z));
        }
    }
    // räckets överliggare och pelare ner i vattnet
    for (const side of [-1, 1]) {
      const off = new THREE.Vector3(dir.z, 0, -dir.x).multiplyScalar(side * 1.05);
      const pts = Array.from({ length: 21 }, (_, i) => point(i / 20).add(off).add(new THREE.Vector3(0, 0.9, 0)));
      const rail = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 60, 0.05, 6), dark);
      rail.castShadow = true;
      s.add(rail);
    }
    for (let i = 1; i < 7; i++) {
      const p = point(i / 7);
      s.add(mesh(new THREE.CylinderGeometry(0.22, 0.26, p.y + 1.4, 8), dark, p.x, (p.y - 1.4) / 2, p.z));
    }

    // Kuriren: robot med ett paket
    const robot = this.makeRobot(0x2ec4a6);
    const pkg = mesh(new THREE.BoxGeometry(0.7, 0.55, 0.55), mat(0xc79a6a), 0, 1.25, 0.6);
    robot.add(pkg);
    robot.add(mesh(new THREE.BoxGeometry(0.72, 0.08, 0.57), mat(0xff6fb5), 0, 1.25, 0.6)); // band runt paketet
    robot.scale.setScalar(0.8);
    s.add(robot);
    const landing = b.clone().add(new THREE.Vector3(-dir.x * 10.5, 0, -dir.z * 10.5));
    const door = b.clone().add(new THREE.Vector3(-6, 0, 0.2));
    this.courier = { robot, point, landing, door, t0: -1 };
  }

  /** Roboten går över bron, fram till skyskrapan och in genom dörren – sedan börjar den om med ett nytt paket. */
  private updateCourier(t: number) {
    const c = this.courier;
    if (!c) return;
    if (c.t0 < 0) c.t0 = t;
    const BRIDGE = 20;
    const BEACH_WALK = 4;
    const INSIDE = 3;
    const e = (t - c.t0) % (BRIDGE + BEACH_WALK + INSIDE);
    const r = c.robot;
    let pos: THREE.Vector3;
    let ahead: THREE.Vector3;
    if (e < BRIDGE) {
      const u = e / BRIDGE;
      pos = c.point(u);
      ahead = c.point(Math.min(1, u + 0.01));
      if (u > 0.99) ahead = c.landing;
      r.visible = true;
    } else if (e < BRIDGE + BEACH_WALK) {
      const w = (e - BRIDGE) / BEACH_WALK;
      const from = c.point(1);
      const p1 = from.clone().lerp(c.landing, Math.min(1, w / 0.3));
      pos = w < 0.3 ? p1 : c.landing.clone().lerp(c.door, (w - 0.3) / 0.7);
      ahead = w < 0.3 ? c.landing : c.door;
      pos.y = w < 0.3 ? from.y * (1 - w / 0.3) : 0;
      r.visible = true;
    } else {
      r.visible = false; // inne i skyskrapan
      return;
    }
    r.position.set(pos.x, pos.y + Math.abs(Math.sin(t * 8)) * 0.06, pos.z);
    r.rotation.y = Math.atan2(ahead.x - pos.x, ahead.z - pos.z);
    // armarna håller paketet
    for (const ch of r.children) if (ch.name === 'arm') ch.rotation.x = -1.25 + Math.sin(t * 8) * 0.05;
  }

  // ---------- Delfiner som hoppar mellan New Ideas och strandön ----------
  private buildDolphins(s: THREE.Scene) {
    const skin = mat(0x6f8fae, { roughness: 0.35, metalness: 0.1 });
    const belly = mat(0xdfe8f0, { roughness: 0.4 });
    const splashMat = () => new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const d = new THREE.Group();
      const body = mesh(new THREE.SphereGeometry(0.5, 16, 12), skin);
      body.scale.set(0.75, 0.7, 2.2);
      d.add(body);
      const tummy = mesh(new THREE.SphereGeometry(0.46, 14, 10), belly, 0, -0.12, 0.1);
      tummy.scale.set(0.65, 0.55, 1.9);
      d.add(tummy);
      d.add(mesh(new THREE.ConeGeometry(0.12, 0.6, 10).rotateX(Math.PI / 2), skin, 0, -0.05, 1.3)); // nos
      const fin = mesh(new THREE.ConeGeometry(0.18, 0.55, 4), skin, 0, 0.45, -0.1);
      fin.rotation.x = -0.5;
      fin.scale.set(0.35, 1, 1);
      d.add(fin); // ryggfena
      for (const sx of [-1, 1]) {
        const side = mesh(new THREE.BoxGeometry(0.45, 0.04, 0.22), skin, sx * 0.38, -0.18, 0.35);
        side.rotation.z = sx * -0.5;
        d.add(side); // bröstfenor
      }
      const tail = mesh(new THREE.BoxGeometry(0.9, 0.05, 0.3), skin, 0, 0, -1.25);
      d.add(tail); // stjärtfena
      for (const sx of [-0.17, 0.17]) d.add(mesh(new THREE.SphereGeometry(0.035, 8, 6), mat(0x1c2033), sx, 0.06, 0.85)); // ögon
      d.rotation.order = 'YXZ';
      d.visible = false;
      s.add(d);
      // plask när delfinen hoppar upp och dyker ner
      const splashes = [0, 1].map(() => {
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.55, 24), splashMat());
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = -1.15;
        s.add(ring);
        return ring;
      });
      // i vattnet mellan Animation Studio och Commercial Content Creator
      const spots: [number, number][] = [[28, -17.5], [31, -24], [38, -24], [41, -31]];
      const center = new THREE.Vector3(spots[i][0], 0, spots[i][1]);
      this.dolphins.push({ body: d, splashes, center, phase: i * 1.7, period: 5 + i * 0.9 });
    }
  }

  private updateDolphins(t: number) {
    const JUMP = 1.5;
    for (const d of this.dolphins) {
      const cyc = (t + d.phase) % d.period;
      const n = Math.floor((t + d.phase) / d.period); // vilket hopp i ordningen – riktningen ändras varje gång
      const heading = n * 1.9 + d.phase;
      const dir = new THREE.Vector3(Math.sin(heading), 0, Math.cos(heading));
      const start = d.center.clone().addScaledVector(dir, -2.6);
      const end = d.center.clone().addScaledVector(dir, 2.6);
      if (cyc < JUMP) {
        const u = cyc / JUMP;
        d.body.visible = true;
        d.body.position.lerpVectors(start, end, u);
        d.body.position.y = -1.6 + Math.sin(Math.PI * u) * 2.6;
        // nosen följer bågen: uppåt i början, nedåt i slutet
        d.body.rotation.set(-Math.cos(Math.PI * u) * 0.9, heading, Math.sin(t * 3) * 0.08);
      } else {
        d.body.visible = false;
      }
      // plaskringar vid start och landning
      d.splashes.forEach((ring, k) => {
        const at = k === 0 ? 0 : JUMP;
        const age = cyc - at;
        const m = ring.material as THREE.MeshBasicMaterial;
        if (age >= 0 && age < 1.2) {
          ring.position.x = (k === 0 ? start : end).x;
          ring.position.z = (k === 0 ? start : end).z;
          ring.scale.setScalar(1 + age * 2.5);
          m.opacity = 0.75 * (1 - age / 1.2);
        } else m.opacity = 0;
      });
    }
  }

  // ---------- En robot från Commercial Content Creator åker båt till stranden och solar ----------
  private buildBeachTrip(s: THREE.Scene) {
    const c2 = new THREE.Vector3(...ISLAND2);
    const beach = new THREE.Vector3(...BEACH);
    const dir = beach.clone().sub(c2).setY(0).normalize();
    const from = c2.clone().addScaledVector(dir, 23.5); // vid kanten av Commercial Content Creator
    const to = beach.clone().addScaledVector(dir, -14.2); // vid strandkanten
    const shore = beach.clone().addScaledVector(dir, -11.5);

    // Solplats: solstol, parasoll och ett litet bord med en drink
    const spot = new THREE.Group();
    const seatLocal = new THREE.Vector3(7.4, 0, 1.2);
    spot.position.copy(beach).add(seatLocal);
    const seatYaw = Math.atan2(-dir.x, -dir.z); // fotändan mot vattnet och båten
    spot.rotation.y = seatYaw;
    s.add(spot);
    const white = mat(0xffffff);
    const stripe = mat(0x4f8cff);
    spot.add(mesh(new THREE.BoxGeometry(0.9, 0.12, 2.1), white, 0, 0.35, 0)); // liggdel
    const back = mesh(new THREE.BoxGeometry(0.9, 0.1, 0.9), stripe, 0, 0.7, -1.15);
    back.rotation.x = -0.9;
    spot.add(back);
    for (const [x, z] of [[-0.38, -0.9], [0.38, -0.9], [-0.38, 0.9], [0.38, 0.9]]) spot.add(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.35, 6), mat(0xc0c4cc), x, 0.17, z));
    spot.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 8), white, -1, 1.3, -0.4));
    const shade = mesh(new THREE.ConeGeometry(1.7, 0.6, 12), mat(0xff6fb5), -1, 2.75, -0.4);
    spot.add(shade);
    spot.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 16), mat(0xc79a6a), 1, 0.55, -0.6)); // bord
    spot.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 6), mat(0xa07850), 1, 0.27, -0.6));
    const glass = mesh(new THREE.CylinderGeometry(0.1, 0.07, 0.28, 12), mat(0xffa94d, { transparent: true, opacity: 0.85 }), 1, 0.72, -0.6);
    spot.add(glass);
    spot.add(mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.32, 6), mat(0xff4d6d), 1.04, 0.86, -0.6).rotateZ(0.3)); // sugrör
    spot.add(mesh(new THREE.TorusGeometry(0.06, 0.02, 6, 12), mat(0xffd43b), 0.92, 0.84, -0.6)); // citronskiva
    spot.updateMatrixWorld(true);
    const seat = spot.localToWorld(new THREE.Vector3(0, 0.42, 0.95)); // fötterna vid fotändan, huvudet mot ryggstödet

    // Båten
    const boat = new THREE.Group();
    boat.add(mesh(new THREE.BoxGeometry(1.6, 0.6, 3.2), white, 0, -0.9, 0));
    const bow = mesh(new THREE.ConeGeometry(0.8, 1.2, 4).rotateX(Math.PI / 2).rotateZ(Math.PI / 4), white, 0, -0.9, 2.2);
    bow.scale.set(1, 0.42, 1);
    boat.add(bow); // fören
    boat.add(mesh(new THREE.BoxGeometry(1.0, 0.5, 0.9), mat(0xfaf7f2), 0, -0.35, -0.9)); // hytt
    boat.add(mesh(new THREE.BoxGeometry(1.62, 0.12, 3.22), mat(0xff8a3d), 0, -0.62, 0));
    boat.add(mesh(new THREE.BoxGeometry(1.3, 0.06, 2.8), mat(0xc79a6a), 0, -0.58, 0)); // däck
    const flag = mesh(new THREE.PlaneGeometry(0.5, 0.32), mat(0xff6fb5, { side: THREE.DoubleSide }), 0.25, 0.75, -1.2);
    boat.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.4, 6), mat(0x7a5235), 0, 0.15, -1.2));
    boat.add(flag);
    boat.position.copy(from);
    boat.lookAt(to.x, 0, to.z);
    s.add(boat);

    // Roboten (med solglasögon)
    const robot = this.makeRobot(0xffa94d);
    robot.rotation.order = 'YXZ';
    const shades = mat(0x111111, { roughness: 0.2, metalness: 0.4 });
    for (const x of [-0.19, 0.19]) robot.add(mesh(new THREE.BoxGeometry(0.28, 0.16, 0.04), shades, x, 2.1, 0.43));
    robot.add(mesh(new THREE.BoxGeometry(0.12, 0.04, 0.04), shades, 0, 2.12, 0.43));
    robot.scale.setScalar(0.8);
    s.add(robot);

    this.trip = { boat, robot, from, to, shore, seat, seatYaw, t0: -1 };
  }

  /** Väntar en stund, åker över till stranden, går iland och lägger sig i solstolen (och stannar där). */
  private updateBeachTrip(t: number) {
    const tr = this.trip;
    if (!tr) return;
    if (tr.t0 < 0) tr.t0 = t;
    const e = t - tr.t0;
    const WAIT = 6;
    const SAIL = 16;
    const WALK = 3.5;
    const sailP = THREE.MathUtils.clamp((e - WAIT) / SAIL, 0, 1);
    const ease = sailP * sailP * (3 - 2 * sailP);
    tr.boat.position.lerpVectors(tr.from, tr.to, ease);
    tr.boat.position.y = Math.sin(t * 1.3) * 0.08;
    tr.boat.rotation.z = Math.sin(t * 1.1) * 0.04;

    if (e < WAIT + SAIL) {
      // står på däck
      const onDeck = tr.boat.localToWorld(new THREE.Vector3(0, -0.55, 0.6));
      tr.robot.position.copy(onDeck);
      tr.robot.rotation.set(0, tr.boat.rotation.y, 0);
      return;
    }
    const w = (e - WAIT - SAIL) / WALK;
    if (w < 1) {
      // går iland och fram till solstolen
      const a = tr.boat.localToWorld(new THREE.Vector3(0, -0.55, 0.6));
      const p = w < 0.4 ? a.clone().lerp(tr.shore, w / 0.4) : tr.shore.clone().lerp(new THREE.Vector3(tr.seat.x, 0, tr.seat.z), (w - 0.4) / 0.6);
      const target = w < 0.4 ? tr.shore : tr.seat;
      tr.robot.position.set(p.x, Math.abs(Math.sin(t * 9)) * 0.08, p.z);
      tr.robot.rotation.set(0, Math.atan2(target.x - p.x, target.z - p.z), 0);
      for (const c of tr.robot.children) if (c.name === 'arm') c.rotation.x = Math.sin(t * 9 + (c.position.x > 0 ? 0 : Math.PI)) * 0.6;
      return;
    }
    // ligger i solstolen, tar en klunk då och då
    tr.robot.position.copy(tr.seat);
    tr.robot.rotation.set(-1.15, tr.seatYaw, 0);
    const sip = Math.sin(t * 0.6) > 0.85;
    for (const c of tr.robot.children) {
      if (c.name !== 'arm') continue;
      c.rotation.x = c.position.x > 0 ? (sip ? -2.4 : -0.3) : 0.2;
    }
  }

  // ---------- Liten strand med skyskrapor ----------
  private buildBeach(s: THREE.Scene, center: THREE.Vector3) {
    const g = new THREE.Group();
    g.position.copy(center);
    s.add(g);

    // Sandön med en grön fläck där husen står
    g.add(mesh(new THREE.CylinderGeometry(12, 13, 2.2, 48), mat(0xf2dfa6), 0, -1.1, 0));
    g.add(mesh(new THREE.CylinderGeometry(6.5, 7, 0.3, 40), mat(0x9ad46b), -1.5, 0.05, -2.5));

    // Fönster som en textur – lyser på kvällen
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 128;
    const cx = canvas.getContext('2d')!;
    cx.fillStyle = '#000';
    cx.fillRect(0, 0, 64, 128);
    for (let y = 6; y < 124; y += 12)
      for (let x = 6; x < 60; x += 14) {
        cx.fillStyle = Math.random() < 0.7 ? '#ffe9a8' : '#2a2a2a';
        cx.fillRect(x, y, 8, 6);
      }
    const windows = new THREE.CanvasTexture(canvas);
    windows.colorSpace = THREE.SRGBColorSpace;

    const towers: [number, number, number, number, number][] = [
      // x, z, bredd, höjd, färg
      [-3.5, -4, 2.6, 14, 0x9fb8d8],
      [0, -5, 2.2, 18, 0x7f9cc2],
      [-6, -1.5, 2.2, 10, 0xc9d3e3], // tornet närmast bron – roboten med paketet går in här
      [2.5, -2.2, 2, 11, 0xa7c4d9],
      [-1.5, -1, 1.8, 7.5, 0xdfe6f0],
      [-4.5, -6.5, 2, 9, 0xb6c6dc],
    ];
    for (const [x, z, w, h, color] of towers) {
      const tex = windows.clone();
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(Math.max(1, Math.round(w / 1.2)), Math.max(1, Math.round(h / 3)));
      tex.needsUpdate = true;
      const m = mat(color, { roughness: 0.35, metalness: 0.3, emissive: 0xffd27a, emissiveMap: tex, emissiveIntensity: 0.15 });
      this.cityLights.push(m);
      const tower = mesh(new THREE.BoxGeometry(w, h, w), m, x, h / 2, z);
      g.add(tower);
      this.towers.push(tower); // klicka på ett torn för att se kontoret inuti
      g.add(mesh(new THREE.BoxGeometry(w * 0.6, 0.6, w * 0.6), mat(0x5a6478), x, h + 0.3, z)); // tak
    }
    // dörr på tornet närmast bron
    g.add(mesh(new THREE.BoxGeometry(0.8, 1.1, 0.06), mat(0x2d3142), -6, 0.55, -0.37));
    g.add(mesh(new THREE.BoxGeometry(1.0, 0.08, 0.3), mat(0x5a6478), -6, 1.15, -0.3));
    // antenn med blinkande lampa på det högsta huset
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.4, 6), mat(0x5a6478), 0, 19.8, -5));
    const tip = mesh(new THREE.SphereGeometry(0.18, 10, 10), mat(0xff4d5e, { emissive: 0xff4d5e, emissiveIntensity: 1.5 }), 0, 21, -5);
    this.beachTip = tip;
    g.add(tip);

    // Palmer och parasoller längs stranden mot kameran
    const trunk = mat(0x9a6a44);
    const leaf = mat(0x4fae52, { flatShading: true, side: THREE.DoubleSide });
    for (const a of [0.5, 1.1, 2.2, 2.8, -0.3]) {
      const palm = new THREE.Group();
      const r = 9.5;
      palm.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
      palm.add(mesh(new THREE.CylinderGeometry(0.14, 0.22, 3.2, 6), trunk, 0, 1.6, 0));
      for (let i = 0; i < 6; i++) {
        const l = mesh(new THREE.ConeGeometry(0.35, 2.2, 4), leaf, 0, 3.2, 0);
        l.rotation.set(Math.PI / 2.6, (i / 6) * Math.PI * 2, 0, 'YXZ');
        l.translateY(1);
        palm.add(l);
      }
      palm.rotation.z = (Math.random() - 0.5) * 0.25;
      g.add(palm);
    }
    const colors = [0xff6b6b, 0xffd43b, 0x4dabf7, 0xff6fb5];
    [1.4, 1.75, 0.85, 2.05].forEach((a, i) => {
      const x = Math.cos(a) * 7.5;
      const z = Math.sin(a) * 7.5;
      g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.8, 6), mat(0xffffff), x, 0.9, z));
      g.add(mesh(new THREE.ConeGeometry(1.1, 0.5, 10), mat(colors[i]), x, 1.95, z));
      g.add(mesh(new THREE.BoxGeometry(0.7, 0.05, 1.4), mat(0xffffff), x + 0.9, 0.08, z)); // handduk/solstol
    });
  }

  // ---------- Brygga och båt ----------
  private buildDock(s: THREE.Scene) {
    const dock = new THREE.Group();
    dock.position.set(Math.cos(DOCK_ANGLE) * 25, 0, Math.sin(DOCK_ANGLE) * 25);
    dock.lookAt(0, 0, 0); // lokal +z pekar in mot ön
    s.add(dock);

    const wood = mat(0xb07a4f);
    const darkWood = mat(0x7a5235);
    // Bryggan: plankor från strandkanten ut i vattnet
    for (let i = 0; i < 9; i++) dock.add(mesh(new THREE.BoxGeometry(1.8, 0.12, 0.5), i % 2 ? wood : mat(0xbd8758), 0, 0.05, 2.6 - i * 0.6));
    for (const x of [-0.85, 0.85]) for (const z of [-2.4, -0.4]) dock.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 1.6, 8), darkWood, x, -0.8, z));

    // Båten, förtöjd längs bryggan
    const boat = new THREE.Group();
    const hullShape = new THREE.Shape();
    hullShape.moveTo(-0.8, -1.7);
    hullShape.lineTo(0.8, -1.7);
    hullShape.lineTo(0.8, 0.7);
    hullShape.quadraticCurveTo(0.8, 1.6, 0, 2.3);
    hullShape.quadraticCurveTo(-0.8, 1.6, -0.8, 0.7);
    hullShape.closePath();
    const hullGeo = new THREE.ExtrudeGeometry(hullShape, { depth: 0.75, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.08, bevelSegments: 2 });
    hullGeo.rotateX(-Math.PI / 2);
    boat.add(mesh(hullGeo, mat(0xffffff), 0, -1.35, 0));
    const stripe = new THREE.ExtrudeGeometry(hullShape, { depth: 0.18, bevelEnabled: false });
    stripe.rotateX(-Math.PI / 2);
    stripe.scale(1.04, 1, 1.02);
    boat.add(mesh(stripe, mat(0xff4d5e), 0, -0.82, 0));
    boat.add(mesh(new THREE.BoxGeometry(1.2, 0.08, 2.6), mat(0xc79a6a), 0, -0.58, -0.2)); // däck
    boat.add(mesh(new THREE.BoxGeometry(1.0, 0.7, 1.0), mat(0xfaf7f2), 0, -0.2, 0.6)); // hytt
    boat.add(mesh(new THREE.BoxGeometry(1.04, 0.22, 0.9), mat(0x4f8cff, { emissive: 0x4f8cff, emissiveIntensity: 0.2 }), 0, -0.05, 0.6));
    boat.add(mesh(new THREE.BoxGeometry(1.15, 0.1, 1.15), mat(0xff4d5e), 0, 0.2, 0.6));
    boat.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 8), darkWood, 0, 1.2, -0.6)); // mast
    const flag = new THREE.Shape();
    flag.moveTo(0, 0);
    flag.lineTo(0.7, 0.22);
    flag.lineTo(0, 0.44);
    flag.closePath();
    const flagMesh = mesh(new THREE.ShapeGeometry(flag), mat(0xf5c33b, { side: THREE.DoubleSide }), 0.03, 1.85, -0.6);
    flagMesh.rotation.y = Math.PI / 2;
    flagMesh.name = 'flag';
    boat.add(flagMesh);
    const lamp = mesh(new THREE.SphereGeometry(0.09, 10, 10), mat(0xffffff, { emissive: 0xffd27a, emissiveIntensity: 1.5 }), 0, 2.35, -0.6);
    boat.add(lamp);
    // Livboj
    boat.add(mesh(new THREE.TorusGeometry(0.22, 0.07, 8, 16).rotateY(Math.PI / 2), mat(0xff8a3d), 0.62, -0.3, 0.6));

    boat.position.set(2.1, 0, -1.3);
    dock.add(boat);
    this.boat = boat;
  }

  // ---------- Stationer ----------
  private buildStation(id: AgentId, angle: number) {
    const info = AGENTS[id];
    const g = new THREE.Group();
    g.position.set(Math.cos(angle) * STATION_RADIUS, 0, Math.sin(angle) * STATION_RADIUS);
    g.lookAt(0, 0, 0);
    this.scene.add(g);

    const accent = mat(info.color);
    const white = mat(0xfaf7f2);
    const dark = mat(0x2d3142);
    g.add(mesh(new THREE.CylinderGeometry(3.6, 3.9, 0.5, 40), white, 0, 0.25, 0));
    g.add(mesh(new THREE.TorusGeometry(3.7, 0.12, 8, 48).rotateX(Math.PI / 2), accent, 0, 0.5, 0));

    let beacon: THREE.Mesh | undefined;
    switch (id) {
      case 'research': {
        for (let i = 0; i < 3; i++) {
          g.add(mesh(new THREE.BoxGeometry(1.2, 2.6, 0.6), mat(0x8a5a3b), -1.5 + i * 1.5, 1.8, -1.6));
          for (let b = 0; b < 3; b++)
            g.add(mesh(new THREE.BoxGeometry(1, 0.55, 0.5), mat([0x4f8cff, 0xffc857, 0xff6b6b][(i + b) % 3]), -1.5 + i * 1.5, 0.95 + b * 0.75, -1.35));
        }
        const globe = mesh(new THREE.SphereGeometry(0.7, 24, 16), mat(0x4f8cff, { emissive: 0x1d3f8a, emissiveIntensity: 0.3 }), 1.6, 1.9, 0.6);
        globe.name = 'spin';
        g.add(globe);
        g.add(mesh(new THREE.CylinderGeometry(0.1, 0.4, 1.2, 10), dark, 1.6, 0.95, 0.6));
        break;
      }
      case 'script': {
        g.add(mesh(new THREE.BoxGeometry(3, 0.2, 1.6), mat(0xc79a6a), 0, 1.4, -0.6));
        for (const x of [-1.3, 1.3]) g.add(mesh(new THREE.BoxGeometry(0.2, 0.9, 1.4), mat(0xa07850), x, 0.95, -0.6));
        g.add(mesh(new THREE.BoxGeometry(1.1, 0.4, 0.8), dark, 0, 1.7, -0.7));
        for (let i = 0; i < 4; i++) {
          const paper = mesh(new THREE.PlaneGeometry(0.6, 0.8), mat(0xffffff, { side: THREE.DoubleSide }), -1 + i * 0.6, 2.6 + (i % 2) * 0.5, -1);
          paper.name = 'float';
          paper.userData.offset = i;
          g.add(paper);
        }
        break;
      }
      case 'video': {
        g.add(mesh(new THREE.BoxGeometry(3.6, 2.2, 0.2), dark, 0, 2.4, -1.8));
        const screen = mesh(new THREE.PlaneGeometry(3.3, 1.9), mat(0xff8a3d, { emissive: 0xff8a3d, emissiveIntensity: 0.5 }), 0, 2.4, -1.68);
        screen.name = 'screen';
        g.add(screen);
        const cam = new THREE.Group();
        cam.add(mesh(new THREE.BoxGeometry(0.9, 0.7, 1.2), dark));
        cam.add(mesh(new THREE.CylinderGeometry(0.3, 0.35, 0.5, 16).rotateX(Math.PI / 2), mat(0x555a6e), 0, 0, -0.8));
        cam.position.set(1.6, 1.9, 0.8);
        g.add(cam);
        for (const [x, z] of [[1.3, 1.1], [1.9, 1.1], [1.6, 0.5]])
          g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), dark, x, 0.9, z));
        break;
      }
      case 'qc': {
        const lens = mesh(new THREE.TorusGeometry(0.9, 0.16, 12, 32), mat(0x2ec4a6), 0, 2.6, -1.2);
        lens.name = 'spin';
        g.add(lens);
        g.add(mesh(new THREE.CircleGeometry(0.85, 32), mat(0xbff3ea, { transparent: true, opacity: 0.6 }), 0, 2.6, -1.2));
        g.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.6, 8), dark, 0, 1.1, -1.2));
        g.add(mesh(new THREE.BoxGeometry(1.4, 1.8, 0.1), white, -1.8, 1.6, -0.6));
        for (let i = 0; i < 3; i++) g.add(mesh(new THREE.BoxGeometry(0.25, 0.25, 0.05), mat(0x2ec4a6), -2.2, 2.1 - i * 0.5, -0.53));
        break;
      }
      case 'ceo': {
        const gold = mat(0xf5c33b, { metalness: 0.5, roughness: 0.35 });
        g.add(mesh(new THREE.BoxGeometry(3, 0.25, 1.4), gold, 0, 1.4, -0.4));
        g.add(mesh(new THREE.BoxGeometry(2.8, 1.1, 1.2), mat(0x6b3e26), 0, 0.8, -0.4));
        g.add(mesh(new THREE.BoxGeometry(1.4, 2.6, 0.3), mat(0x7a1f3d), 0, 1.8, -1.6));
        g.add(mesh(new THREE.BoxGeometry(1.1, 0.7, 0.08), dark, 0.6, 1.9, -0.6));
        beacon = mesh(new THREE.ConeGeometry(0.5, 0.9, 5), mat(0xf5c33b, { emissive: 0xf5a700, emissiveIntensity: 0.2 }), 0, 4.2, -1.6);
        beacon.rotation.x = Math.PI;
        g.add(beacon);
        break;
      }
      case 'publisher': {
        for (let i = 0; i < 4; i++)
          g.add(mesh(new THREE.CylinderGeometry(0.5 - i * 0.1, 0.6 - i * 0.1, 1.2, 8), i % 2 ? white : accent, 0, 1.1 + i * 1.2, -1.2));
        const dish = mesh(new THREE.SphereGeometry(0.9, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2.4), white, 0, 5.6, -1.2);
        dish.rotation.x = -0.6;
        dish.name = 'spinY';
        g.add(dish);
        g.add(mesh(new THREE.BoxGeometry(1.6, 1.1, 0.25), accent, 1.9, 1.4, 0));
        g.add(mesh(new THREE.ConeGeometry(0.3, 0.5, 3).rotateZ(-Math.PI / 2), white, 1.95, 1.4, 0.14));
        break;
      }
    }

    const ring = mesh(new THREE.TorusGeometry(4.3, 0.08, 8, 64).rotateX(Math.PI / 2), mat(info.color, { emissive: info.color, emissiveIntensity: 1 }), 0, 0.6, 0);
    ring.visible = false;
    g.add(ring);
    const light = new THREE.PointLight(info.color, 0, 10);
    light.position.set(0, 3, 0);
    g.add(light);

    const el = document.createElement('div');
    el.className = 'station-label';
    el.style.setProperty('--c', info.css);
    el.innerHTML = `<span><b>${info.name}</b><small>${info.role}</small></span><i class="dot"></i>`;
    el.addEventListener('click', () => this.onSelect(id));
    const label = new CSS2DObject(el);
    label.position.set(0, id === 'publisher' ? 7.2 : 5.4, 0);
    g.add(label);

    this.stations.set(id, { group: g, ring, light, label: el, beacon });
    this.buildAgent(id, angle);
  }

  // ---------- Agenter ----------
  private buildAgent(id: AgentId, angle: number) {
    const info = AGENTS[id];
    const body = new THREE.Group();
    const color = mat(info.color);
    const metal = mat(0x9aa1b5, { metalness: 0.6, roughness: 0.35 });
    const shell = mat(0xeef1f7, { metalness: 0.2, roughness: 0.4 });
    const visor = mat(0x1c2033, { roughness: 0.2 });
    const glow = mat(0xffffff, { emissive: info.color, emissiveIntensity: 1.4 });

    // Ben och fötter
    for (const x of [-0.25, 0.25]) {
      const leg = new THREE.Group();
      leg.add(mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.45, 10), metal, 0, 0.32, 0));
      leg.add(mesh(new THREE.BoxGeometry(0.3, 0.14, 0.42), color, 0, 0.07, 0.06));
      leg.position.x = x;
      leg.name = 'leg';
      body.add(leg);
    }

    // Kropp med bröstpanel och lampa
    body.add(mesh(new THREE.BoxGeometry(1.0, 0.95, 0.72), color, 0, 1.05, 0));
    body.add(mesh(new THREE.BoxGeometry(0.58, 0.42, 0.06), shell, 0, 1.1, 0.37));
    const chest = mesh(new THREE.SphereGeometry(0.08, 12, 10), glow, 0, 1.12, 0.41);
    chest.name = 'chest';
    body.add(chest);
    body.add(mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.18, 12), metal, 0, 1.6, 0));

    // Armar (vrids runt axeln när roboten går eller jobbar)
    for (const x of [-0.64, 0.64]) {
      const arm = new THREE.Group();
      arm.add(mesh(new THREE.SphereGeometry(0.15, 12, 10), metal));
      arm.add(mesh(new THREE.CapsuleGeometry(0.1, 0.45, 4, 8), metal, 0, -0.36, 0));
      arm.add(mesh(new THREE.SphereGeometry(0.14, 12, 10), color, 0, -0.72, 0));
      arm.position.set(x, 1.38, 0);
      arm.name = 'arm';
      body.add(arm);
    }

    // Huvud med visir och lysande ögon
    body.add(mesh(new THREE.BoxGeometry(0.95, 0.7, 0.75), shell, 0, 2.05, 0));
    body.add(mesh(new THREE.BoxGeometry(0.78, 0.38, 0.05), visor, 0, 2.06, 0.38));
    for (const x of [-0.18, 0.18]) {
      const eye = mesh(new THREE.BoxGeometry(0.16, 0.12, 0.03), glow, x, 2.08, 0.41);
      eye.name = 'eye';
      body.add(eye);
    }
    for (const x of [-0.5, 0.5]) body.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.1, 12).rotateZ(Math.PI / 2), color, x, 2.05, 0));

    if (id === 'ceo') {
      body.add(mesh(new THREE.CylinderGeometry(0.4, 0.36, 0.32, 5, 1, true), mat(0xf5c33b, { metalness: 0.7, roughness: 0.25, side: THREE.DoubleSide }), 0, 2.56, 0));
    } else {
      body.add(mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.4, 6), metal, 0, 2.6, 0));
      const tip = mesh(new THREE.SphereGeometry(0.1, 10, 10), glow, 0, 2.85, 0);
      tip.name = 'tip';
      body.add(tip);
    }
    body.traverse((o) => (o.userData.agent = id));

    const home = new THREE.Vector3(Math.cos(angle) * (ROAD_RADIUS + 1.5), 0, Math.sin(angle) * (ROAD_RADIUS + 1.5));
    body.position.copy(home);
    body.lookAt(0, 0, 0);
    this.scene.add(body);

    const bubbleEl = document.createElement('div');
    bubbleEl.className = 'bubble';
    bubbleEl.style.setProperty('--c', info.css);
    const bubble = new CSS2DObject(bubbleEl);
    bubble.position.set(0, 3.6, 0);
    bubble.visible = false;
    body.add(bubble);

    this.agents.set(id, { id, angle, home, body, bubble, bubbleTimer: 0, status: 'idle', queue: [], carrying: null, walkPhase: 0 });
  }

  private makeLabel(text: string, cls: string) {
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    return new CSS2DObject(el);
  }

  // ---------- Publikt API ----------
  /** En robot på en ö med agentflöde (Website Promoter, Outreach and Campaigns) säger något */
  teamSay(team: string, kind: string, text: string, seconds = 4.5) {
    const r = this.teamRobots.get(`${team}:${kind}`);
    if (!r?.bubble) return;
    (r.bubble.element as HTMLDivElement).textContent = text;
    r.bubble.visible = true;
    r.bubbleUntil = this.clock.elapsedTime + seconds;
  }
  /** En robot börjar eller slutar jobba */
  teamStatus(team: string, kind: string, status: string) {
    const r = this.teamRobots.get(`${team}:${kind}`);
    if (r) r.working = status === 'working' || status === 'waiting';
  }
  /** Ett paket flyger från en robot till nästa */
  teamHandoff(team: string, from: string, to: string) {
    const a = this.teamRobots.get(`${team}:${from}`);
    const b = this.teamRobots.get(`${team}:${to}`);
    if (!a || !b) return;
    const color = team === 'promo' ? 0xff8a3d : 0x2ec4a6;
    const pkg = mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), mat(color, { emissive: color, emissiveIntensity: 0.7 }));
    const from3 = a.body.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 2, 0));
    const to3 = b.body.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 2, 0));
    pkg.position.copy(from3);
    this.scene.add(pkg);
    this.flights.push({ obj: pkg, from: from3, to: to3, t0: this.clock.elapsedTime });
  }
  nwfSay(kind: string, text: string) {
    this.teamSay('nwf', kind, text);
  }
  nwfStatus(kind: string, status: string) {
    this.teamStatus('nwf', kind, status);
  }
  nwfHandoff(from: string, to: string) {
    this.teamHandoff('nwf', from, to);
  }

  say(id: AgentId, text: string, seconds = 4.5) {
    const a = this.agents.get(id);
    if (!a) return;
    (a.bubble.element as HTMLDivElement).textContent = text;
    a.bubble.visible = true;
    a.bubbleTimer = seconds;
  }

  setStatus(id: AgentId, status: AgentStatus) {
    const a = this.agents.get(id);
    const st = this.stations.get(id);
    if (!a || !st) return;
    a.status = status;
    st.ring.visible = status !== 'idle';
    st.light.intensity = status === 'idle' ? 0 : 18;
    st.label.dataset.status = status;
  }

  handoff(from: AgentId, to: AgentId, label: string) {
    const a = this.agents.get(from);
    const b = this.agents.get(to);
    if (!a || !b) return;

    const pkg = mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), mat(AGENTS[from].color, { emissive: AGENTS[from].color, emissiveIntensity: 0.6 }));
    const there = this.arcPath(a.angle, b.angle, 1.4);
    const back = [...there].reverse();
    const dist = pathLength([a.body.position.clone(), ...there]);

    a.queue.push(
      { kind: 'call', fn: () => { a.body.add(pkg); pkg.position.set(0, 1.4, 0.75); a.carrying = pkg; this.say(from, `Tar ${label} till ${AGENTS[to].name.split(' ')[0]}…`, 2.5); } },
      { kind: 'walk', points: there, speed: dist / WALK_TIME },
      { kind: 'call', fn: () => {
          a.body.lookAt(b.body.position.x, 0, b.body.position.z);
          this.say(from, `Här är ${label}!`, 2.5);
          a.body.remove(pkg);
          a.carrying = null;
          b.body.add(pkg);
          pkg.position.set(0, 1.4, 0.75);
          b.carrying = pkg;
          setTimeout(() => { b.body.remove(pkg); if (b.carrying === pkg) b.carrying = null; }, 1800);
        } },
      { kind: 'wait', time: 0.8 },
      { kind: 'walk', points: [...back.slice(1), a.home.clone()], speed: dist / (WALK_TIME * 1.6) },
      { kind: 'call', fn: () => a.body.lookAt(0, 0, 0) },
    );
  }

  /** Punkter längs vägen runt torget från en station till en annan. */
  private arcPath(fromAngle: number, toAngle: number, stopShort: number) {
    let delta = toAngle - fromAngle;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    const end = toAngle - Math.sign(delta) * (stopShort / ROAD_RADIUS);
    const steps = Math.max(3, Math.ceil(Math.abs(delta) / 0.12));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = fromAngle + ((end - fromAngle) * i) / steps;
      pts.push(new THREE.Vector3(Math.cos(t) * ROAD_RADIUS, 0, Math.sin(t) * ROAD_RADIUS));
    }
    return pts;
  }

  // ---------- Loop ----------
  private tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    for (const a of this.agents.values()) this.updateAgent(a, dt, t);
    this.updateCcc(t);
    this.updateBeachTrip(t);
    this.updateDolphins(t);
    this.updateCourier(t);

    for (const [id, st] of this.stations) {
      const working = this.agents.get(id)!.status !== 'idle';
      st.ring.rotation.y += dt * (working ? 1.5 : 0);
      st.ring.scale.setScalar(1 + Math.sin(t * 4) * 0.02);
      st.group.traverse((o) => {
        if (o.name === 'spin') o.rotation.y += dt * (working ? 2.5 : 0.3);
        if (o.name === 'spinY') o.rotation.y += dt * (working ? 1.5 : 0.2);
        if (o.name === 'float') o.position.y = 2.8 + Math.sin(t * (working ? 4 : 1.2) + o.userData.offset) * 0.3;
        if (o.name === 'screen') {
          const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial;
          m.emissiveIntensity = working ? 0.5 + Math.abs(Math.sin(t * 6)) * 0.8 : 0.35;
        }
      });
      if (st.beacon) {
        const waiting = this.agents.get('ceo')!.status === 'waiting';
        const m = st.beacon.material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = waiting ? 0.6 + Math.abs(Math.sin(t * 3)) * 1.6 : 0.2;
        st.beacon.position.y = 4.2 + (waiting ? Math.sin(t * 3) * 0.25 : 0);
        st.beacon.rotation.y += dt;
      }
    }

    const core = this.scene.getObjectByName('core');
    if (this.boat) {
      this.boat.position.y = Math.sin(t * 1.2) * 0.07;
      this.boat.rotation.z = Math.sin(t * 0.9) * 0.03;
      this.boat.rotation.x = Math.sin(t * 0.7 + 1) * 0.02;
      const flag = this.boat.getObjectByName('flag');
      if (flag) flag.rotation.y = Math.PI / 2 + Math.sin(t * 3) * 0.25;
    }
    if (core) {
      core.rotation.y += dt * 0.6;
      core.position.y = 3.2 + Math.sin(t * 1.5) * 0.2;
    }
    const core2 = this.scene.getObjectByName('core2');
    if (core2) {
      core2.rotation.y -= dt * 0.6;
      core2.position.y = 3.2 + Math.sin(t * 1.5 + 1) * 0.2;
    }
    for (const c of this.clouds) {
      c.position.x += dt * 0.8;
      if (c.position.x > 70) c.position.x = -70;
    }

    this.updateDayNight(dt, t);
    this.moveWithKeys(dt);
    this.controls.update();
    this.clampTarget();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  /** Flyttar kameran framåt/bakåt/åt sidan i den riktning man tittar. */
  private moveWithKeys(dt: number) {
    if (!this.keys.size) return;
    const k = this.keys;
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, this.camera.up).normalize();
    const move = new THREE.Vector3();
    if (k.has('arrowup') || k.has('w')) move.add(forward);
    if (k.has('arrowdown') || k.has('s')) move.sub(forward);
    if (k.has('arrowright') || k.has('d')) move.add(right);
    if (k.has('arrowleft') || k.has('a')) move.sub(right);
    if (!move.lengthSq()) return;
    move.normalize().multiplyScalar(30 * dt);
    this.camera.position.add(move);
    this.controls.target.add(move);
  }

  /** Håller kameran inom området runt de två öarna. */
  private clampTarget() {
    const t = this.controls.target;
    const x = THREE.MathUtils.clamp(t.x, ISLAND4[0] - 10, ISLAND2[0] + 40);
    const z = THREE.MathUtils.clamp(t.z, ISLAND2[2] - 40, Math.max(ISLAND3[2], ISLAND5[2]) + 10);
    const dx = x - t.x;
    const dz = z - t.z;
    if (dx || dz) {
      t.x = x;
      t.z = z;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
    }
  }

  /** Hur mycket natt det är just nu: helt natt 20–06, skymning 18–20 och gryning 06–08. */
  private nightFactor() {
    const q = new URLSearchParams(location.search);
    if (q.has('night')) return 1;
    if (q.has('day')) return 0;
    const now = new Date();
    const h = now.getHours() + now.getMinutes() / 60;
    if (h >= 20 || h < 6) return 1;
    if (h >= 18) return (h - 18) / 2;
    if (h < 8) return 1 - (h - 6) / 2;
    return 0;
  }

  private updateDayNight(dt: number, t: number) {
    this.nightCheck -= dt;
    if (this.nightCheck <= 0) {
      this.nightTarget = this.nightFactor();
      this.nightCheck = 30;
      if (t < 1) this.night = this.nightTarget; // ingen övergång vid start
    }
    this.night += (this.nightTarget - this.night) * Math.min(1, dt * 0.5);
    const n = this.night;

    const bg = this.scene.background as THREE.Color;
    bg.copy(this.sky.day).lerp(this.sky.night, n);
    (this.scene.fog as THREE.Fog).color.copy(bg);
    this.waterMat.color.copy(this.water.day).lerp(this.water.night, n);
    this.sun.color.copy(this.sunColor.day).lerp(this.sunColor.night, n);
    this.sun.intensity = 2.2 - 1.85 * n;
    this.hemi.color.copy(this.hemiSky.day).lerp(this.hemiSky.night, n);
    this.hemi.intensity = 1.4 - 0.95 * n;
    this.cloudMat.opacity = 1 - 0.75 * n;

    const starMat = this.stars.material as THREE.PointsMaterial;
    starMat.opacity = n * (0.85 + Math.sin(t * 1.7) * 0.15);
    this.stars.visible = n > 0.01;
    this.stars.rotation.y += dt * 0.004;
    (this.moon.material as THREE.MeshBasicMaterial).opacity = n;
    this.moon.visible = n > 0.01;

    // Skyskraporna på stranden tänder fönstren på kvällen
    for (const m of this.cityLights) m.emissiveIntensity = 0.15 + n * 1.6;
    if (this.beachTip) (this.beachTip.material as THREE.MeshStandardMaterial).emissiveIntensity = Math.sin(t * 3) > 0 ? 2 : 0.2;

    // Stationerna lyser svagt på kvällen så att de syns i mörkret
    for (const [id, st] of this.stations) {
      if (this.agents.get(id)!.status === 'idle') st.light.intensity = n * 6;
    }
  }

  private updateAgent(a: Agent, dt: number, t: number) {
    if (a.bubble.visible) {
      a.bubbleTimer -= dt;
      if (a.bubbleTimer <= 0) a.bubble.visible = false;
    }

    let walking = false;
    let budget = dt;
    while (a.queue.length && budget > 0) {
      const task = a.queue[0];
      if (task.kind === 'call') {
        task.fn();
        a.queue.shift();
      } else if (task.kind === 'wait') {
        task.time -= budget;
        budget = 0;
        if (task.time <= 0) a.queue.shift();
      } else {
        walking = true;
        const target = task.points[0];
        if (!target) {
          a.queue.shift();
          continue;
        }
        const pos = a.body.position;
        const d = pos.distanceTo(target);
        const step = task.speed * budget;
        if (step >= d) {
          pos.copy(target);
          budget -= d / task.speed;
          task.points.shift();
          if (!task.points.length) a.queue.shift();
        } else {
          pos.lerp(target, step / d);
          a.body.lookAt(target.x, 0, target.z);
          budget = 0;
        }
      }
    }

    // Gång-, arbets- och vilo-animation
    a.walkPhase += dt * (walking ? 14 : 0);
    let legIndex = 0;
    let armIndex = 0;
    const working = a.status === 'working' && !walking;
    const blink = Math.sin(t * 0.9 + a.angle * 3) > 0.985 ? 0.15 : 1;
    for (const child of a.body.children) {
      if (child.name === 'leg') {
        child.position.z = walking ? Math.sin(a.walkPhase + legIndex * Math.PI) * 0.22 : 0;
        legIndex++;
      } else if (child.name === 'arm') {
        child.rotation.x = walking
          ? -Math.sin(a.walkPhase + armIndex * Math.PI) * 0.6
          : working
            ? -0.9 + Math.sin(t * 9 + armIndex * Math.PI) * 0.35
            : Math.sin(t * 1.4 + armIndex) * 0.05;
        armIndex++;
      } else if (child.name === 'eye') {
        child.scale.y = blink;
      } else if (child.name === 'tip' || child.name === 'chest') {
        const m = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = working ? 1 + Math.abs(Math.sin(t * 8)) * 2 : 1.2;
      }
    }
    const bob = walking
      ? Math.abs(Math.sin(a.walkPhase)) * 0.15
      : a.status === 'working'
        ? Math.abs(Math.sin(t * 7)) * 0.18
        : Math.sin(t * 1.6 + a.angle) * 0.04;
    a.body.position.y = bob;
    if (!walking && a.status === 'working' && !a.queue.length) a.body.rotation.z = Math.sin(t * 5) * 0.05;
    else a.body.rotation.z = 0;
  }

  private pick(e: MouseEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const p = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(p, this.camera);
    if (this.nwfCore && this.raycaster.intersectObject(this.nwfCore, true).length) return this.onNwf();
    if (this.promoCore && this.raycaster.intersectObject(this.promoCore, true).length) return this.onPromo();
    const towerHit = this.towers.length ? this.raycaster.intersectObjects(this.towers, false)[0] : undefined;
    if (towerHit) return this.onTower(this.towers.indexOf(towerHit.object as THREE.Mesh));
    if (this.ideaStone && this.raycaster.intersectObject(this.ideaStone, true).length) return this.onIdeas();
    const hit = this.raycaster.intersectObjects([...this.agents.values()].map((a) => a.body), true)[0];
    const id = hit?.object.userData.agent as AgentId | undefined;
    if (id) this.onSelect(id);
  }

  /** På stående skärmar flyttas bilden uppåt så att ön inte hamnar bakom panelen. */
  private fitCamera() {
    const { clientWidth: w, clientHeight: h } = this.container;
    this.camera.aspect = w / h;
    // Panelen ligger längst ner, så bilden flyttas upp för att ön ska synas ovanför den
    const offset = w / h < 0.8 ? h * 0.2 : Math.min(h * 0.18, 150);
    this.camera.setViewOffset(w, h, 0, offset, w, h);
    this.camera.updateProjectionMatrix();
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    this.fitCamera();
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
  }
}

function pathLength(pts: THREE.Vector3[]) {
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += pts[i - 1].distanceTo(pts[i]);
  return d;
}

const MOVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'w', 'a', 's', 'd', 'W', 'A', 'S', 'D']);

function isTyping(e: KeyboardEvent) {
  const el = e.target as HTMLElement | null;
  return !!el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}
