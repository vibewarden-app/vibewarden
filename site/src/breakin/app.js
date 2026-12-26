import * as T from 'three';
import {man, keyman} from './man.js';
// The Break-in: the scan of an app as a house at night. Bundled into site/public/breakin/breakin.js (command in build.txt).
const $ = i => document.getElementById('bi-' + i);
const IT = document.documentElement.lang === 'it', L = (en, it) => IT ? it : en;
const phone = matchMedia('(max-width:700px)').matches;

/* ---------- report ---------- */
const PEN = {critical: 30, high: 12, medium: 4, low: 1}, RANK = {critical: 0, high: 1, medium: 2, low: 3};
// same formula as VibeWarden's own score
function scoreOf(fs) {
  const seen = new Set(); let p = 0;
  for (const f of [...fs].sort((a, b) => RANK[a.severity] - RANK[b.severity])) {
    let x = PEN[f.severity]; if (seen.has(f.ruleId)) x *= .5; else seen.add(f.ruleId); if (f.needsReview) x *= .5; p += x;
  }
  const s = Math.max(0, Math.round(100 - p));
  return fs.some(f => f.severity === 'critical') ? Math.min(s, 40) : s;
}
const GROUP = {supabase: 'wall', firebase: 'wall', api: 'wall', secrets: 'key', config: 'key', deps: 'old'};
const TEXT = {
  wall: [L('No back wall', 'Manca il muro dietro'), L('The back wall is up', 'Il muro dietro c’è'), ''],
  key: [L('The key is outside', 'La chiave è fuori casa'), L('The key is safe at home', 'La chiave è al sicuro'), ''],
  old: [L('Something lives in the old fridge', 'Qualcosa vive nel vecchio frigo'), L('The fridge is clean', 'Il frigo è pulito'), ''],
};
const EXAMPLE = {project: L('Example app', 'App di esempio'), findings: [
  {ruleId: 'SUP001', severity: 'critical', category: 'supabase', title: L('Supabase table without Row Level Security', 'Tabella Supabase senza Row Level Security')},
  {ruleId: 'SEC003', severity: 'critical', category: 'secrets', title: L('Stripe live secret key in the code', 'Chiave segreta Stripe nel codice')},
  {ruleId: 'DEP001', severity: 'high', category: 'deps', title: L('Package with a known vulnerability', 'Pacchetto con una vulnerabilità nota')}]};
let app = EXAMPLE, fixed = {}, busy = false;
const of = g => app.findings.filter(f => GROUP[f.category] === g).sort((a, b) => RANK[a.severity] - RANK[b.severity]);
const open = g => of(g).length > 0 && !fixed[g];
const rem = () => app.findings.filter(f => !fixed[GROUP[f.category]]);

/* ---------- scene helpers ---------- */
let seed = 7; const R = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * seed / 2147483647; };
const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t, sm = t => { t = cl(t); return t * t * (3 - 2 * t); };
const seg = (t, a, b) => sm((t - a) / (b - a)), back = t => { t = cl(t); return 1 + 2.9 * (t - 1) ** 3 + 1.9 * (t - 1) ** 2; };
const mat = (c, o = {}) => new T.MeshStandardMaterial({color: c, roughness: .85, ...o});
const cv = $('view'), ren = new T.WebGLRenderer({canvas: cv, antialias: true});
ren.shadowMap.enabled = true; ren.shadowMap.type = T.PCFSoftShadowMap; ren.toneMapping = T.ACESFilmicToneMapping; ren.toneMappingExposure = 1.2;
const S = new T.Scene(), cam = new T.PerspectiveCamera(42, 1, .1, 400);
const tex = (w, h, f) => { const c = document.createElement('canvas'); c.width = w; c.height = h; f(c.getContext('2d'), w, h); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t; };
const box = (w, h, d, m, x, y, z, p = S) => { const b = new T.Mesh(new T.BoxGeometry(w, h, d), typeof m === 'string' ? mat(m) : m); b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; p.add(b); return b; };
function sign(txt, w, h, bg, fg, p, x, y, z, ry = 0) {
  const t = tex(w * 200, h * 200, (q, a, b) => { q.fillStyle = bg; q.strokeStyle = '#15181c'; q.lineWidth = b * .06; q.beginPath(); q.roundRect(b * .04, b * .04, a - b * .08, b - b * .08, b * .14); q.fill(); q.stroke(); q.fillStyle = fg; q.textAlign = 'center'; q.textBaseline = 'middle'; let z = b * .62; q.font = `900 ${z}px Vw`; z *= Math.min(1, a * .86 / q.measureText(txt).width); q.font = `900 ${z}px Vw`; q.fillText(txt, a / 2, b / 2 + z * .05); });
  const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({map: t, transparent: true, toneMapped: false})); m.position.set(x, y, z); m.rotation.y = ry; p.add(m); return m;
}

/* ---------- world ---------- */
S.fog = new T.Fog('#2a3d66', 34, 110);
S.add(new T.Mesh(new T.SphereGeometry(200, 32, 16), new T.MeshBasicMaterial({side: T.BackSide, fog: false, toneMapped: false, map: tex(2048, 1024, (g, w, h) => { const q = g.createLinearGradient(0, 0, 0, h); [['#0b1430', 0], ['#1c3163', .33], ['#5a70a6', .5]].forEach(([c, p]) => q.addColorStop(p, c)); g.fillStyle = q; g.fillRect(0, 0, w, h); for (let i = 0; i < 600; i++) { g.fillStyle = `rgba(255,255,255,${R(.2, .9)})`; g.beginPath(); g.arc(R(0, w), R(0, h * .44), R(.5, 1.4), 0, 7); g.fill(); } })})));
S.add(new T.HemisphereLight('#8fabec', '#33503c', 1.8));
const moon = new T.DirectionalLight('#a9c2ff', 1.8); moon.position.set(9, 16, -9); moon.castShadow = true; moon.shadow.mapSize.set(phone ? 1024 : 1536, phone ? 1024 : 1536); Object.assign(moon.shadow.camera, {left: -12, right: 12, top: 12, bottom: -12, far: 50}); moon.shadow.bias = -.0006; moon.shadow.normalBias = .04; S.add(moon);
const fill = new T.DirectionalLight('#c3d2ff', 1.6); fill.position.set(-5, 6, 12); S.add(fill);
const ground = new T.Mesh(new T.PlaneGeometry(300, 300), mat('#3d7443')); ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; S.add(ground);
let grass;
{ const N = phone ? 5000 : 9000, g = new T.InstancedMesh(new T.ConeGeometry(.04, .32, 3), mat('#fff'), N), m = new T.Object3D, c = new T.Color; for (let i = 0; i < N; i++) { const x = R(-13, 13), z = R(-13, 13), no = Math.abs(z) < 2.8 && Math.abs(x) < 3.5 || z > 2.6 && Math.abs(x) < 1.05; m.position.set(x, no ? -5 : .1, z); m.rotation.set(R(-.35, .35), R(0, 6), R(-.35, .35)); m.scale.setScalar(R(.6, 1.25)); m.updateMatrix(); g.setMatrixAt(i, m.matrix); g.setColorAt(i, c.setHSL(R(.24, .3), .36, R(.16, .25))); } S.add(g); grass = g; }
const path = new T.Mesh(new T.PlaneGeometry(2, 24), mat('#9a8b7a')); path.rotation.x = -Math.PI / 2; path.position.set(0, .02, 14.4); path.receiveShadow = true; S.add(path);
for (const [x, z, k] of [[-9, 5, 1], [14, 9, 1.2], [-14, -15, 1.8], [15, -9, 1.5], [3, -24, 1.9], [-7, -22, 1.8], [-13, 16, 1.5], [9, 21, 1.7], [-4, 25, 1.8], [17, 9, 1.6]]) { const t = new T.Group; const tr = new T.Mesh(new T.CylinderGeometry(.24, .42, 3.6, 9), mat('#7a5233')); tr.position.y = 1.8; t.add(tr); for (let i = 0; i < 8; i++) { const b = new T.Mesh(new T.IcosahedronGeometry(R(.95, 1.5), 1), mat(new T.Color().setHSL(R(.25, .31), .34, R(.17, .24)), {flatShading: true})); b.position.set(R(-1.3, 1.3), R(3.4, 5.4), R(-1.3, 1.3)); t.add(b); } t.scale.setScalar(k); t.position.set(x, 0, z); S.add(t); }
// house, open at the back
const wallM = mat('#f58f78'), cream = mat('#fff4e2');
box(6.6, 3.6, .24, wallM, 0, 1.8, 2.4); box(.24, 3.6, 4.8, wallM, -3.2, 1.8, 0); box(.24, 3.6, 4.8, wallM, 3.2, 1.8, 0); box(6.4, .1, 4.8, '#c98b4f', 0, .05, 0);
{ const r = new T.Mesh(new T.ExtrudeGeometry(new T.Shape([new T.Vector2(-4, 0), new T.Vector2(0, 1.9), new T.Vector2(4, 0)]), {depth: 5.7, bevelEnabled: false}), mat('#a94f48')); r.position.set(0, 3.55, -2.85); r.castShadow = true; S.add(r); box(.7, 1.3, .7, '#a5563f', 1.8, 4.9, -.4); }
for (const x of [-2.2, 2.2]) { box(1.3, 1.3, .12, cream, x, 2, 2.53); box(1.06, 1.06, .14, mat('#ffd884', {emissive: '#ffb84d', emissiveIntensity: .8}), x, 2, 2.54); box(.07, 1.06, .18, cream, x, 2, 2.55); box(1.06, .07, .18, cream, x, 2, 2.55); }
box(2.1, 2.8, .2, cream, 0, 1.4, 2.5); box(1.75, 2.55, .24, '#2f5fa8', 0, 1.3, 2.54);
const cols = ['#5fa8d3', '#ffffff', '#ff8d93', '#3ee6a3', '#ffd166'], goods = [];
for (let i = 0; i < 4; i++) { box(5.6, .1, .6, '#a8703f', 0, .55 + i * .75, 1.85); for (let j = 0; j < 11; j++) goods.push(box(R(.3, .4), R(.4, .55), .4, cols[(i * 3 + j) % 5], -2.5 + j * .5, .85 + i * .75, 1.85)); }
sign('CUSTOMERS', 3, .62, '#ffd166', '#15181c', S, 0, 3.3, -2.2, Math.PI);
const lamp = new T.PointLight('#ffc268', 46, 13, 1.5); lamp.position.set(0, 2.9, -.7); S.add(lamp);
const lock = new T.Group; lock.position.set(0, 1.35, 2.95); lock.scale.setScalar(1.7); S.add(lock);
{ box(1, .8, .36, mat('#ffbf3a', {roughness: .45}), 0, 0, 0, lock); const a = new T.Mesh(new T.TorusGeometry(.32, .09, 12, 30, Math.PI), mat('#dbe3ec')); a.position.y = .47; lock.add(a); for (const x of [-.32, .32]) box(.18, .14, .18, '#dbe3ec', x, .43, 0, lock); box(.12, .3, .05, '#5a3a06', 0, -.02, .18, lock); }
const bricks = []; for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) { const b = box(.68, .36, .3, mat(new T.Color('#3ee6a3').offsetHSL(R(-.015, .015), -.18, R(-.1, -.02))), -2.8 + x * .7, .24 + y * .39, -2.5); bricks.push({b, x: b.position.x, y: b.position.y, k: (y * 9 + x) / 81}); }
// fridge
const FX = 4.7, FZ = -4.1, fr = new T.Group; fr.position.set(FX, 0, FZ); S.add(fr);
const fBody = mat('#c9c3a4'), fDoorM = mat('#d6cfae'); box(1.2, 2.1, .1, fBody, 0, 1.05, .45, fr); for (const x of [-.56, .56]) box(.08, 2.1, .9, fBody, x, 1.05, 0, fr); box(1.2, .08, .95, fBody, 0, 2.1, 0, fr); box(1.2, .08, .95, fBody, 0, .04, 0, fr); box(1.04, .05, .8, '#eef2f5', 0, 1.1, .02, fr);
const hinge = new T.Group; hinge.position.set(.58, 0, -.48); fr.add(hinge); box(1.16, 2.04, .09, fDoorM, -.58, 1.05, 0, hinge); box(.07, .6, .1, '#6b7480', -1.02, 1.3, -.09, hinge);
const tagOld = sign('2019', .74, .34, '#fff', '#e2304a', hinge, -.55, 1.72, -.06, Math.PI), tagNew = sign('NEW', .74, .34, '#fff', '#0c7a50', hinge, -.55, 1.72, -.06, Math.PI);
const goo = new T.Group; fr.add(goo); const gM = mat('#7bd13f', {roughness: .3, emissive: '#2f6b10', emissiveIntensity: .5});
{ const m = (r, x, y, z, M = gM) => { const s = new T.Mesh(new T.SphereGeometry(r, 20, 16), M); s.position.set(x, y, z); goo.add(s); return s; }; m(.4, 0, .5, -.1).scale.y = 1.15; m(.2, -.26, .3, -.2); m(.22, .27, .28, -.2); for (const x of [-.15, .15]) { m(.12, x, .68, -.42, mat('#fff')); m(.055, x, .68, -.53, mat('#15181c')); } }
const pass = new T.Group; S.add(pass); box(.72, .46, .04, '#ffd166', 0, 0, 0, pass); sign('PASS', .66, .34, '#ffd166', '#15181c', pass, 0, 0, -.03, Math.PI); sign('PASS', .66, .34, '#ffd166', '#15181c', pass, 0, 0, .03);
const loot = new T.Group; S.add(loot); for (let i = 0; i < 2; i++) box(.44, .27, .3, cols[[0, 4][i]], 0, i * .28, 0, loot);

/* ---------- characters ---------- */
const A = (sx, x, y, b = 60) => [[sx, 560], [(sx + x) / 2 + Math.sign(sx) * b, (560 + y) / 2 + 25, x, y]];
const legs = ph => [0, Math.PI].map((o, i) => { const x = Math.sin(ph + o) * 92, l = Math.max(0, Math.cos(ph + o)) * 52, s = i ? 22 : -22; return [[s, 800], [x * .55 + 24, 915 - l * .6, x, 1040 - l], [x + 42, 1040 - l * .8]]; });
const sw = ph => [-110 - Math.sin(ph) * 70, 720, 110 + Math.sin(ph) * 70, 720], DN = [-112, 705, 112, 705], UP = [-215, 400, 215, 400], HOLD = [-90, 640, 90, 640];
const TH = {hat: 'beanie', shirt: '#3b4252', pocket: false, eye: 'sly', mouth: 'smile'}, GU = {hat: 'guard', shirt: '#12805a', badge: true, pocket: false};
const cast = {};
function act(id, pose, x, z, h, o = {}) {
  let a = cast[id];
  if (!a) { const p = new T.Mesh(new T.PlaneGeometry(700 / 1100, 1), new T.MeshStandardMaterial({transparent: true, alphaTest: .3, roughness: 1, emissive: '#fff', emissiveIntensity: .42, side: T.DoubleSide})); p.castShadow = true; p.customDepthMaterial = new T.MeshDepthMaterial({depthPacking: T.RGBADepthPacking, alphaTest: .4, side: T.DoubleSide}); S.add(p); a = cast[id] = {p, m: new Map}; }
  const {a: ar, ph, ...q} = pose; if (ar) q.arms = [A(-66, Math.round(ar[0] / 8) * 8, Math.round(ar[1] / 8) * 8), A(66, Math.round(ar[2] / 8) * 8, Math.round(ar[3] / 8) * 8)];
  if (ph !== undefined) { const r = Math.round(ph / 6.283 * 14) % 14 / 14 * 6.283; q.legs = legs(r); if (!ar) { const s = sw(r); q.arms = [A(-66, s[0], s[1]), A(66, s[2], s[3])]; } }
  q.look = Math.round((q.look || 0) / 4) * 4; const k = JSON.stringify(q);
  let t = a.m.get(k); if (!t) { if (a.m.size > 60) { for (const v of a.m.values()) v.dispose(); a.m.clear(); } t = new T.CanvasTexture((id === 'kevin' ? keyman : man)(q)); t.colorSpace = T.SRGBColorSpace; a.m.set(k, t); }
  const p = a.p; if (p.material.map !== t) { p.material.map = p.material.emissiveMap = p.customDepthMaterial.map = t; p.material.needsUpdate = p.customDepthMaterial.needsUpdate = true; }
  p.visible = true; p.scale.set(h, h, 1); p.position.set(x, h * .45 + (o.y || 0), z); p.rotation.set(0, Math.atan2(cam.position.x - x, cam.position.z - z), 0); if (o.rot) p.rotateZ(o.rot);
}
const hop = (t, s = 8, a = .12) => Math.abs(Math.sin(t * s)) * a;

/* ---------- sound ---------- */
let ac = null, given = null, sound = true; const buf = {}, NAMES = ['front', 'round', 'wall1', 'wall0', 'key1', 'old1', 'bad', 'good', 'lock', 'bonk', 'brick', 'door', 'ok', 'boing', 'sw'];
const raw = Object.fromEntries(NAMES.map(n => [n, fetch(new URL(`a/${n}.mp3`, import.meta.url)).then(r => r.arrayBuffer()).catch(() => null)]));
function unlock() { if (!ac) { try { ac = given || new (window.AudioContext || window.webkitAudioContext)(); for (const n of NAMES) raw[n].then(b => b && ac.decodeAudioData(b, d => { buf[n] = d; }, () => {})); } catch { ac = null; } } ac?.resume?.(); }
let playing = []; const say = (n, v = 1) => { if (!sound || !ac || !buf[n]) return; const s = ac.createBufferSource(), g = ac.createGain(); g.gain.value = v; s.buffer = buf[n]; s.connect(g).connect(ac.destination); s.start(); playing.push(s); };
const hush = () => { playing.forEach(s => { try { s.stop(); } catch {} }); playing = []; };

/* ---------- camera ---------- */
const want = {p: new T.Vector3, l: new T.Vector3}, now = {p: new T.Vector3(-7, 5, -15), l: new T.Vector3(0, 1.4, -2)}; let orbit = -.45, drag = 0, lastDrag = -9;
function shot(look, off, cut) { const k = Math.max(1, 1.12 / cam.aspect); want.l.set(...look); want.p.set(look[0] + off[0] * k, Math.max(.8, look[1] + off[1] * k), look[2] + off[2] * k); if (cut) { now.p.copy(want.p); now.l.copy(want.l); } }
cv.addEventListener('pointerdown', e => { drag = e.clientX || 1; cv.setPointerCapture(e.pointerId); });
cv.addEventListener('pointermove', e => { if (drag && !busy) { orbit -= (e.clientX - drag) * .007; drag = e.clientX || 1; lastDrag = clock; } });
for (const n of ['pointerup', 'pointercancel']) cv.addEventListener(n, () => { drag = 0; });

/* ---------- state drawn every frame ---------- */
let clock = 0; const amt = {wall: 0, key: 0, old: 0}, focus = {g: null, until: 0};
let st = null; // running break-in: {steps, i, t, fired}
function props(dt) {
  for (const g of ['wall', 'key', 'old']) { const goal = open(g) ? 0 : 1, v = g === 'wall' ? .55 : .8; amt[g] = goal ? Math.min(1, amt[g] + dt * v) : Math.max(0, amt[g] - dt * 1.6); }
  bricks.forEach(o => { const k = cl((amt.wall * 1.12 - o.k) / .1); o.b.visible = k > 0; o.b.position.set(o.x, o.y + (1 - back(k)) * 2.4, -2.5 - (1 - k) * 1.4); });
  const old = amt.old < .5; tagOld.visible = old; tagNew.visible = !old; goo.visible = old; fBody.color.set(old ? '#c9c3a4' : '#f2f6fa'); fDoorM.color.set(old ? '#d6cfae' : '#ffffff'); fr.position.y = old ? 0 : Math.sin(cl((amt.old - .5) * 2) * Math.PI) * .25;
  hinge.rotation.y = old ? -.12 - Math.abs(Math.sin(clock * 1.7)) * .1 : 0; goo.position.set(0, .06 + Math.sin(clock * 3) * .03, 0); goo.scale.setScalar(1);
  pass.visible = loot.visible = false; goods.forEach(b => { b.visible = !(st && st.goods); }); lock.rotation.z = 0;
  for (const c of Object.values(cast)) c.p.visible = false;
}
const KX = -4.5, KZ = -4.3;
function kevin(t) { const k = amt.key; if (k >= 1) return; if (k === 0) act('kevin', {look: Math.sin(t * 1.3) * 14, mouth: 'grin', tag: 'KEY', arms: []}, KX, KZ, 1.9, {y: hop(t, 3, .08)}); else act('kevin', {look: 10, mouth: 'o', tag: 'KEY', legs: legs(Math.round(t * 16) % 14 / 14 * 6.283), arms: []}, mix(KX, -1.6, seg(k, 0, 1)), mix(KZ, amt.wall > .5 ? -2.2 : -.5, seg(k, .3, 1)), 1.9 * (1 - seg(k, .85, 1) * .9), {y: hop(t, 14, .12)}); }

/* ---------- the break-in ---------- */
// The page counts these, as anonymous daily totals.
const tell = what => document.dispatchEvent(new CustomEvent('breakin', {detail: what}));
const once = (k, f) => { if (!st.fired.has(k)) { st.fired.add(k); f(); } };
const TXT = IT ? {front: 'Il ladro prova la porta davanti.', round: 'Bel lucchetto. Allora gira dietro.', wall1: 'Il muro non c’è. Entra e si prende tutti i clienti.', wall0: 'Il muro c’è. Da qui non si passa.', key1: 'Guarda chi c’è fuori: la tua chiave segreta. Vieni qui, piccolina.', old1: 'Quel pacchetto del 2019? Qualcosa lì dentro lo fa entrare.', bad: 'Torna a casa felice. È la sua casa preferita.', good: 'Le prova tutte. Niente. Torna a casa a mani vuote.'} : {front: 'The thief tries the front door.', round: 'Good lock. So he walks around the back.', wall1: 'There is no wall. He walks right in, and takes every customer.', wall0: "The wall is there. He can't get in this way.", key1: "Look who's outside. It's your secret key. Come here, little guy.", old1: 'That old package from 2019? Something inside lets him in.', bad: 'He goes home happy. This is his favourite house.', good: 'He tries everything. Nothing. He goes home with empty hands.'};
const STEP = {
  front: [3.1, (t, d) => { shot([.4, 1.5, 3], [mix(1.6, .8, t / d), .5, 10], t === 0); const on = t > 1.05, k = on ? Math.sin(t * 26) : 0; lock.rotation.z = k * .05; if (on) once('l1', () => say('lock', .4)); if (t > 1.7) once('l2', () => say('lock', .4)); act('t', {...TH, look: -16, eye: t > 2.3 ? 'normal' : 'sly', mouth: t > 2.3 ? 'o' : 'grin', ...(on ? {a: [-222 + k * 12, 560, -190 + k * 12, 600]} : {ph: t * 12})}, mix(4, 1.5, seg(t, 0, 1)), 4.1, 2.4, {rot: on ? -.08 + k * .03 : 0}); }],
  round: [2.6, (t, d) => { shot([3.2, .4, -.6], [5.5, 9.5, 9], t === 0); const k = t / d, x = k < .3 ? mix(1.5, 5.4, k / .3) : k < .8 ? 5.6 : mix(5.6, 2, (k - .8) / .2), z = k < .3 ? 4.1 : k < .8 ? mix(4.1, -5.6, (k - .3) / .5) : -5.6; act('t', {...TH, look: 8, ph: t * 15}, x, z, 2.3, {y: hop(t, 15, .05)}); }],
  wall1: [4.6, (t, d) => { shot([0, 1.35, -2.4], [mix(-1.6, .6, t / d), .55, -10], t === 0); const inn = seg(t, .5, 1.8), out = seg(t, 2.7, 4); if (t > 2.1) { goods.forEach(b => { b.visible = false; }); once('t', () => say('sw', .6)); } act('t', {...TH, eye: t < .5 ? 'shock' : 'sly', mouth: t < .5 ? 'o' : 'grin', look: 0, ...(t > .5 && t < 1.8 || t > 2.7 && t < 4 ? {ph: t * 13} : {}), ...(t > 2.1 ? {a: HOLD, armFront: true} : t < .5 ? {a: [-160, 520, 160, 520]} : {})}, mix(mix(2, .3, inn), .4, out), mix(mix(-5.6, -.3, inn), -5.4, out), 2.4, {y: t < .3 ? Math.sin(t / .3 * 3.14) * .25 : 0}); if (t > 2.1) carry(1); }],
  wall0: [3.2, (t, d) => { shot([.4, 1.35, -3.4], [mix(-2.2, -.8, t / d), .55, -9.6], t === 0); const hit = 1.05, f = seg(t, hit, hit + .3); if (t > hit) once('b', () => { say('bonk', .8); say('boing', .4); }); act('t', {...TH, look: t < hit ? 0 : 4, eye: t < hit ? 'sly' : 'shock', mouth: t < hit ? 'smile' : 'o', ...(t < hit ? {ph: t * 14} : {a: [-190, 470, 190, 470]})}, .5, t < hit ? mix(-6.6, -3.1, t / hit) : mix(-3.1, -4.6, f), 2.4, {rot: f * (t > 2.4 ? 1.3 * (1 - seg(t, 2.4, 2.8)) : 1.3), y: Math.sin(f * 3.14) * .3 - (t > 2.4 ? 0 : f * .3)}); }],
  key1: [4.6, (t, d) => { shot([-3.8, 1.2, -4.5], [mix(-1.8, -.4, t / d), .5, -7.6], t === 0); const g = t > 3; act('t', {...TH, look: -14, mouth: 'grin', eye: g ? 'happy' : 'sly', ...(t < 1.2 ? {ph: t * 12} : {a: g ? UP : [-200, 640, 112, 705]})}, mix(-1.2, -2.9, seg(t, 0, 1.2)), -4.7, 2.4, {y: g ? hop(t, 8, .12) : 0}); act('kevin', {look: 12, mouth: g ? 'o' : t > 1.2 ? 'smile' : 'grin', tag: 'KEY', arms: []}, mix(KX, -3.6, seg(t, 2.4, 3)), KZ - .5, 1.9, {y: g ? .55 + hop(t, 8, .12) : hop(t, 4, .06), rot: g ? .2 : 0}); if (g) once('k', () => say('sw', .6)); st.key = true; if (st.goods) carry(1); }],
  old1: [5.2, (t, d) => { shot([3.7, 1.2, -4.6], [mix(1.6, .2, t / d), .5, -7.6], t === 0); const o = seg(t, 1.9, 2.5), p = seg(t, 3, 3.6); if (t > 1.9) once('d', () => say('door', .6)); if (t > 2.6) once('g', () => say('boing', .5)); hinge.rotation.y = -mix(.12, 1.9, o); goo.position.set(0, .06 + o * .35 + hop(t, 6, .05), -o * .28); goo.scale.setScalar(1 + o * .3); act('t', {...TH, look: 14, eye: t > 3.4 ? 'happy' : t > 2 ? 'shock' : 'normal', mouth: t > 3.4 ? 'grin' : 'o', ...(t < 1.1 ? {ph: t * 12} : {a: t > 3.4 ? [-112, 705, 200, 430] : DN, armFront: true})}, mix(.8, 2.6, seg(t, 0, 1.1)), -4.9, 2.4, {y: t > 3.5 ? hop(t, 8, .1) : 0}); if (t > 2.6) { pass.visible = true; pass.position.set(mix(FX, 3.2, p), mix(1.3, 1.75, p) + Math.sin(p * 3.14) * .5, mix(-4.8, -5.1, p)); pass.rotation.y = Math.sin(t * 4) * .3; once('p', () => { st.pass = true; }); } }],
  bad: [4, (t, d) => { shot([0, 1.5, 5], [mix(-.8, .5, t / d), .5, 9.5], t === 0); act('t', {...TH, look: 0, eye: 'happy', mouth: 'grin', ph: t * 10, ...(st.goods ? {a: HOLD, armFront: true} : {})}, mix(-1.4, .2, seg(t, 0, 2.2)), mix(4, 7.2, seg(t, 0, 2.4)), 2.4, {y: hop(t, 10, .07)}); if (st.goods) carry(1); if (st.key) act('kevin', {look: 0, mouth: 'o', tag: 'KEY', legs: legs(Math.round(t * 14) % 14 / 14 * 6.283), arms: []}, mix(-2.8, -1.3, seg(t, 0, 2.2)), mix(3.8, 6.9, seg(t, 0, 2.4)), 1.7, {y: hop(t, 12, .1)}); if (st.pass) { pass.visible = true; pass.position.set(1.5, 1.7 + hop(t, 4, .1), 7); pass.rotation.y = Math.sin(t * 2) * .4; } }],
  good: [4.4, (t, d) => { shot([0, 1.5, 5], [mix(.8, -.5, t / d), .5, 9.5], t === 0); if (t > 1.6) once('o', () => say('ok', .5)); act('t', {...TH, look: -8, eye: 'normal', mouth: 'o', ph: t * 7}, mix(.4, -3.4, seg(t, 0, d)), 5.4, 2.3); act('g', {...GU, look: -8, eye: t > 1.6 ? 'happy' : 'normal', mouth: 'grin', a: t > 1.6 ? [-112, 705, 200, 430] : DN, armFront: true}, 1.3, 4.6, 2.5, {y: t > 1.6 ? hop(t, 7, .08) : 0}); }],
};
function carry() { const p = cast.t.p.position; st.goods = true; loot.visible = true; const dx = cam.position.x - p.x, dz = cam.position.z - p.z, n = Math.hypot(dx, dz); loot.position.set(p.x + dx / n * .3, .74, p.z + dz / n * .3); loot.rotation.y = cast.t.p.rotation.y; }
function start() {
  unlock(); hush(); const any = ['wall', 'key', 'old'].some(open);
  const ids = ['front', 'round', open('wall') ? 'wall1' : 'wall0', ...(open('key') ? ['key1'] : []), ...(open('old') ? ['old1'] : []), any ? 'bad' : 'good'];
  st = {ids, i: 0, t: 0, fired: new Set}; busy = true; for (const g of ['wall', 'key', 'old']) amt[g] = open(g) ? 0 : 1; line(); draw();
}
function line() { const id = st.ids[st.i]; $('cap').textContent = TXT[id]; st.t = 0; st.fired = new Set; say(id); }
function stop() { hush(); st = null; busy = false; $('cap').textContent = ''; orbit = -.45; lastDrag = -9; tried = true; draw(); shotIdle(true); }
let tried = false;
const shotIdle = cut => { const a = Math.PI + orbit; shot([0, 1.35, -1.6], [Math.sin(a) * 13.5, 3.2, Math.cos(a) * 13.5], cut); };

/* ---------- panel ---------- */
let shown = null;
function draw() {
  const s = scoreOf(rem()), inn = ['wall', 'key', 'old'].filter(open);
  shown ??= s; if (matchMedia('(prefers-reduced-motion:reduce)').matches) shown = s;
  $('name').textContent = app.project;
  $('verdict').textContent = inn.length ? L(`${inn.length} ${inn.length === 1 ? 'way' : 'ways'} in for a thief`, `${inn.length} ${inn.length === 1 ? 'modo' : 'modi'} per entrare`) : L('No way in for the thief', 'Il ladro non può entrare');
  $('list').replaceChildren(...['wall', 'key', 'old'].map(g => {
    const fs = of(g), li = document.createElement('li'), d = document.createElement('div'), b = document.createElement('b'), sp = document.createElement('span'), on = open(g);
    li.className = on ? 'no' : 'ok'; b.textContent = TEXT[g][on ? 0 : 1]; sp.textContent = fs.length ? fs[0].title + (fs.length > 1 ? L(`, and ${fs.length - 1} more`, ` e ${fs.length === 2 ? 'un altro' : `altri ${fs.length - 1}`}`) : '') : L('No problem found', 'Nessun problema trovato'); d.append(b, sp); li.append(d);
    if (fs.length) { const u = document.createElement('button'); u.type = 'button'; u.id = 'bi-fix-' + g; u.textContent = on ? L('Fix it', 'Correggi') : L('Undo', 'Annulla'); u.setAttribute('aria-label', `${u.textContent}: ${TEXT[g][0]}`); u.disabled = busy; u.onclick = () => { unlock(); fixed[g] = !fixed[g]; if (rem().length === 0) tell('fixed'); focus.g = g; focus.until = clock + (g === 'wall' ? 2.9 : 2.4); if (fixed[g]) { say('brick', .5); setTimeout(() => say('ok', .5), g === 'wall' ? 1700 : 1100); } draw(); $('fix-' + g).focus({preventScroll: true}); }; li.append(u); }
    return li;
  }));
  const go = $('go'); go.disabled = busy; go.textContent = busy ? L('He is on his way…', 'Sta arrivando…') : tried ? L('Send him again', 'Rimandalo') : L('Send the thief', 'Manda il ladro'); go.classList.toggle('safe', !inn.length); $('skip').hidden = !busy; $('f').disabled = busy; $('ex').disabled = busy;
  const rest = app.findings.filter(f => !GROUP[f.category]).length;
  $('info').textContent = app === EXAMPLE ? L('“Fix it” is a preview. Already scanned? Open your report: it is read on this device, not uploaded.', '“Correggi” è un’anteprima. Hai già fatto una scansione? Apri il tuo report: si legge su questo dispositivo, non viene caricato.')
    : L('Your report, read on this device only. “Fix it” is a preview: fix the code and scan again.', 'Il tuo report, letto solo su questo dispositivo. “Correggi” è un’anteprima: correggi il codice e rifai la scansione.') + (rest ? L(` ${rest} more in the score, not drawn.`, ` Altri ${rest} contano nel punteggio ma non sono disegnati.`) : ''); $('ex').hidden = app === EXAMPLE;
}
$('go').onclick = start; $('skip').onclick = stop;
$('snd').onclick = e => { sound = !sound; if (!sound) hush(); e.target.textContent = sound ? L('Sound on', 'Audio sì') : L('Sound off', 'Audio no'); e.target.setAttribute('aria-pressed', sound); };
const load = a => { app = a; fixed = {}; tried = false; focus.g = null; draw(); };
$('ex').onclick = () => load(EXAMPLE);
async function read(file) {
  try {
    if (!file || file.size > 2e7) throw 0; const j = JSON.parse(await file.text()); if (!Array.isArray(j.findings)) throw 0;
    load({project: String(j.project || L('Your app', 'La tua app')).slice(0, 60), findings: j.findings.filter(f => f && PEN[f.severity]).map(f => ({ruleId: String(f.ruleId), severity: f.severity, category: String(f.category), title: String(f.title).slice(0, 120), needsReview: f.needsReview === true}))}); tell('report');
  } catch { $('info').textContent = L('That file is not a VibeWarden report. Choose the vibewarden-report.json made by a scan.', 'Quel file non è un report di VibeWarden. Scegli il vibewarden-report.json creato da una scansione.'); }
}
$('f').onchange = e => { read(e.target.files[0]); e.target.value = ''; };
$('stage').addEventListener('dragover', e => e.preventDefault()); $('stage').addEventListener('drop', e => { e.preventDefault(); if (!busy) read(e.dataTransfer.files[0]); });

/* ---------- loop ---------- */
// Weak computers: fewer pixels first, then no grass and no shadows. The story keeps its speed.
// Never below the screen's own sharpness: weak computers lose the shadows and some grass, not the resolution.
// It looks at the typical frame, not the average: loading makes a few long frames on fast computers too.
let slow = 0, skip = 6, spent = 0; const took = [];
function ease(ms) {
  if (slow > 1 || skip-- > 0) return;
  took.push(ms); spent += ms; if (took.length < 5 || spent < 1500) return;
  const mid = took.sort((a, b) => a - b)[took.length >> 1]; took.length = 0; spent = 0;
  if (mid > 45) { slow++; moon.castShadow = false; if (slow > 1) grass.count = 2500; size(); }
}
const size = () => { const w = $('stage').clientWidth, h = $('stage').clientHeight; if (!w || !h) return; ren.setPixelRatio(slow ? Math.max(1, Math.min(devicePixelRatio || 1, 1.25)) : Math.min(2, Math.max(1.75, devicePixelRatio || 1))); ren.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
const ro = new ResizeObserver(size); ro.observe($('stage')); size();
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
function tick(dt) {
  clock += dt; props(dt);
  if (st) { const s = STEP[st.ids[st.i]]; s[1](st.t, s[0]); st.t += dt; if (st.t >= s[0]) { if (++st.i >= st.ids.length) { tell('end'); stop(); } else line(); } if (st && open('key') && !st.key && st.ids[st.i] !== 'front') kevin(clock); }
  else {
    if (focus.g && clock < focus.until) { ({wall: () => shot([0, 1.4, -2.5], [-2, 1, -10.5]), key: () => shot([-3.2, 1.2, -3.6], [-1.5, .8, -8.5]), old: () => shot([4, 1.2, -4], [.6, .6, -7.5])})[focus.g](); }
    else { if (!calm && !drag && clock - lastDrag > 4) orbit = -.1 + Math.sin(clock * .16 - .6) * .55; shotIdle(); }
    kevin(clock);
  }
  const k = 1 - Math.exp(-dt * (st ? 7 : 3.2)); now.p.lerp(want.p, k); now.l.lerp(want.l, k); cam.position.copy(now.p); cam.lookAt(now.l);
  const s = scoreOf(rem()); if (shown !== s) { shown = Math.abs(shown - s) < 1 ? s : shown + Math.sign(s - shown) * Math.min(Math.abs(s - shown), dt * 34); } const n = Math.round(shown), e = $('score'); if (e.dataset.n !== String(n)) { e.dataset.n = n; e.firstChild.data = n; e.style.color = n < 50 ? '#ff7a8a' : n < 80 ? '#ffc05c' : '#3ee6a3'; }
  ren.render(S, cam);
}
// Runs only while the house is on the screen and the tab is visible.
let raf = 0, last = 0, seen = true;
const loop = n => { raf = requestAnimationFrame(loop); const ms = Math.max(0, n - last); last = n; ease(ms); tick(Math.min(.25, ms / 1000)); };
const run = () => { const on = seen && !document.hidden; if (on && !raf) { last = performance.now(); raf = requestAnimationFrame(loop); } else if (!on && raf) { cancelAnimationFrame(raf); raf = 0; hush(); } };
export function open3d(audio) {
  given = audio; unlock(); size(); draw(); shotIdle(true); tick(.001);
  new IntersectionObserver(e => { seen = e[e.length - 1].isIntersecting; run(); }).observe($('stage')); document.addEventListener('visibilitychange', run);
  if (DEBUG) window.__bi = {tick, act, shot, TH, ren, S, cam, now, want, start, stop, props}; else run();
  // The first voice lines have to be decoded before he starts talking.
  Promise.race([Promise.all(NAMES.map(n => raw[n])).then(() => new Promise(r => setTimeout(r, 250))), new Promise(r => setTimeout(r, 2500))]).then(start);
}
