<script id="vfx3d-js">
/* ============================================================
   VFX3D — THE 22-RANK SLAYER STAR + RANK-UP CINEMATIC
   WHERE: paste immediately before </body>, AFTER the existing
   <script id="vfx-js"> block. Requires the three FIND/REPLACE
   edits listed in vfx3d-edits (they expose the ARENA internals
   and drive VFX3D.tick from ARENA's own frame loop).
   Hooks used (read-only): #hud-rank text, html classes fx-webgl /
   fx-2d / fx-none / calm, --rkg / --rk2, window.VXSPIN, ARENA.hit,
   ARENA.rest. Fallback chain: WebGL 3D star -> Canvas2D (existing
   flat sigil + the CSS flash/shockwaves added here) -> CSS only.
   No storage, no layout shifts, no pointer events, nothing touches
   workout logic, storage or timers.
   ============================================================ */
(function(){
"use strict";

/* ==================== QUALITY DIAL ====================
   0 = LITE       few particles, no shards/rays — weak phones
   1 = BALANCED
   2 = RICH       (default)
   3 = MAX        everything, +25% particles
   The layer ALSO auto-drops one step if frames run slower than
   ~26ms and recovers when they speed back up. Lower this number
   first if your phone struggles. */
var VFX3D_DIAL = 2;

var QLV = [0.45, 0.7, 1, 1.25];
var autoQ = VFX3D_DIAL;
try {
  var hc = navigator.hardwareConcurrency || 8;
  var dm = navigator.deviceMemory || 4;
  if (hc <= 4 || dm <= 3) autoQ = Math.min(VFX3D_DIAL, 1);
} catch(e){}

var root = document.documentElement;
var ARENA = window.ARENA;
var THREE = null, S = null, scene = null, cam = null;
var glOn = false, broken = false, errs = 0;
var cur = null, rank = 0, T3 = 0;
var calm = root.classList.contains("calm");
var A = { flare: 0, gold: 0, surge: 0, kick: 0, restT: 0 };
var cin = { on: false, t: 0, mode: "", target: 0, built: false, f1: 0, f2: 0 };
var tex = {}, burst = null, shocks = [];
var stash = [], myS = null;
var GOLD = null;
var st = { hits: {}, builds: 0, disposed: 0, cinN: 0, shockN: 0, qDrops: 0, qUps: 0 };
var ftE = 16.7, lastQ = 0;

/* ---------- rank + color hooks ---------- */
function rankFromText(el){
  var m = /RANK\s+(\d+)/.exec((el && el.textContent) || "");
  return m ? Math.max(1, Math.min(22, +m[1])) : (rank || 1);
}
function cssVar(name){ return getComputedStyle(root).getPropertyValue(name); }
function parseTri(s){
  var m = /(\d+)\D+(\d+)\D+(\d+)/.exec(String(s || ""));
  return m ? [+m[1], +m[2], +m[3]] : null;
}
function rgb2hsl(r, g, b){
  r /= 255; g /= 255; b /= 255;
  var mx = Math.max(r, g, b), mn = Math.min(r, g, b), h = 0, s = 0, l = (mx + mn) / 2;
  if (mx !== mn){
    var d = mx - mn;
    s = l > .5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (mx === g) h = ((b - r) / d + 2);
    else h = ((r - g) / d + 4);
    h /= 6;
  }
  return [h, s, l];
}
function hsl2rgb(h, s, l){
  function f(n){
    var k = (n + h * 12) % 12;
    var a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))));
  }
  return [f(0), f(8), f(4)];
}
/* DOOM family base palettes (gunmetal / blood / hellfire / amber / bone / gold) */
var FAMCOL = [
  [168, 26, 26],    /* F0 ironbound — blood on rough steel   */
  [255, 106, 26],   /* F1 hellfire — molten orange           */
  [245, 196, 120],  /* F2 sentinel bone — warm amber         */
  [212, 164, 66],   /* F3 obsidian & gold                    */
  [220, 58, 44],    /* F4 crimson holo — gunmetal + crimson  */
  [252, 166, 58]    /* F5 ember amber                        */
];
/* Energy color: the live rank tint (--rkg, set by vfx-js) re-hued into
   DOOM-appropriate saturation/lightness so the star follows the aura
   without drifting into generic neon. */
function energyRGB(n){
  var base = FAMCOL[(n - 1) % 6];
  var rk = parseTri(cssVar("--rkg"));
  if (!rk) return base;
  var h = rgb2hsl(rk[0], rk[1], rk[2]);
  if (h[1] < 0.08) return base;
  return hsl2rgb(h[0], Math.min(0.78, Math.max(0.45, h[1])), Math.min(0.62, Math.max(0.48, h[2])));
}
function lift(c, k){ return [0, 1, 2].map(function(i){ return Math.round(c[i] + (255 - c[i]) * k); }); }
function col(T, c){ return new T.Color("rgb(" + c.join(",") + ")"); }

/* ---------- textures (shared, disposed only on teardown) ---------- */
function makeTex(){
  if (tex.glow) return;
  var c = document.createElement("canvas"); c.width = c.height = 128;
  var g = c.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.28, "rgba(255,255,255,.6)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  tex.glow = new THREE.CanvasTexture(c); tex.glow.colorSpace = THREE.SRGBColorSpace;
  /* god-rays: 12 soft sectors */
  var c2 = document.createElement("canvas"); c2.width = c2.height = 256;
  var g2 = c2.getContext("2d"), i, a;
  g2.translate(128, 128);
  for (i = 0; i < 12; i++){
    a = i * Math.PI / 6;
    var rg = g2.createRadialGradient(0, 0, 18, 0, 0, 128);
    rg.addColorStop(0, "rgba(255,255,255,.85)"); rg.addColorStop(1, "rgba(255,255,255,0)");
    g2.fillStyle = rg;
    g2.beginPath(); g2.moveTo(0, 0); g2.arc(0, 0, 128, a - 0.055, a + 0.055); g2.closePath(); g2.fill();
  }
  tex.rays = new THREE.CanvasTexture(c2); tex.rays.colorSpace = THREE.SRGBColorSpace;
}

/* ---------- geometry helpers (same star language as the arena) ---------- */
function starGeo3(o){
  var s = new THREE.Shape(), d = Math.PI * 2 / 5, k, j, a, x, y, pts;
  for (k = 0; k < 5; k++){
    a = -Math.PI / 2 + k * d;
    pts = [[a - d / 2, o.waist], [a - 0.26, o.notch], [a, 1], [a + 0.26, o.notch]];
    for (j = 0; j < 4; j++){
      x = Math.cos(pts[j][0]) * pts[j][1]; y = Math.sin(pts[j][0]) * pts[j][1];
      if (k === 0 && j === 0) s.moveTo(x, y); else s.lineTo(x, y);
    }
  }
  s.closePath();
  var hole = new THREE.Path();
  if (o.hole === "c") hole.absarc(0, 0, o.holeR, 0, Math.PI * 2, true);
  else {
    for (k = 0; k < 5; k++){
      a = -Math.PI / 2 + k * d; x = Math.cos(a) * o.holeR; y = Math.sin(a) * o.holeR;
      if (k) hole.lineTo(x, y); else hole.moveTo(x, y);
    }
    hole.closePath();
  }
  s.holes.push(hole);
  var g = new THREE.ExtrudeGeometry(s, { depth: o.depth, bevelEnabled: true, bevelThickness: o.bevel, bevelSize: o.bevel * 0.8, bevelSegments: o.bevelSeg, curveSegments: 1 });
  g.center();
  return g;
}
function coreGeo3(r, depth){
  var s = new THREE.Shape(), d = Math.PI * 2 / 5, k, a;
  for (k = 0; k < 5; k++){
    a = -Math.PI / 2 + d / 2 + k * d;
    var x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (k) s.lineTo(x, y); else s.moveTo(x, y);
  }
  s.closePath();
  var g = new THREE.ExtrudeGeometry(s, { depth: depth, bevelEnabled: true, bevelThickness: 0.028, bevelSize: 0.024, bevelSegments: 1, curveSegments: 1 });
  g.center();
  return g;
}

/* ---------- DOM half of the cinematic (works in every mode) ---------- */
function sigilCenter(){
  var v = document.getElementById("victory");
  var vis = v && !v.classList.contains("hidden");
  var t = document.getElementById(vis ? "vic-sigil" : "sigil-stage");
  var r = t && t.getBoundingClientRect();
  if (r && r.width) return { x: r.left + r.width / 2, y: r.top + r.height / 2, vis: !!vis };
  return { x: innerWidth / 2, y: innerHeight / 3, vis: !!vis };
}
function cssShock(count, n){
  if (calm || document.hidden) return;
  var c = sigilCenter(), i;
  for (i = 0; i < count; i++){
    var s = document.createElement("i");
    s.className = "vfx3d-shock" + (i ? " red" : "");
    s.style.setProperty("--x", c.x.toFixed(1) + "px");
    s.style.setProperty("--y", c.y.toFixed(1) + "px");
    s.style.animationDelay = (i * 120) + "ms";
    if (c.vis) s.style.zIndex = 95;
    document.body.appendChild(s);
    (function(el, d){ setTimeout(function(){ if (el.parentNode) el.parentNode.removeChild(el); }, 780 + d); })(s, i * 120);
  }
  var f = document.getElementById("vfx3d-flash");
  if (f){
    f.style.setProperty("--vx3-fx", (c.x / Math.max(1, innerWidth) * 100).toFixed(1) + "%");
    f.style.setProperty("--vx3-fy", (c.y / Math.max(1, innerHeight) * 100).toFixed(1) + "%");
    f.classList.remove("go", "god");
    void f.offsetWidth;
    f.classList.add(n >= 22 ? "god" : "go");
  }
}

/* ============================================================
   THE 22-RANK STAR — one build per rank, disposed on change.
   fam = (n-1)%6 material family, tier = ceil(n/6) detail level,
   energy color per rank. Rank 22 overrides to the gold sovereign.
   ============================================================ */
function buildRank(n){
  var T = THREE, fam = (n - 1) % 6, tier = Math.ceil(n / 6);
  var E = energyRGB(n), E2 = lift(E, 0.3);
  var Ec = col(T, E), E2c = col(T, E2);
  var bev = [1, 1, 2, 3][tier - 1], seg = [8, 12, 16, 24][tier - 1];
  var g = new T.Group();
  g.userData.vx3d = 1;
  var a = { rings: [], arcs: [], shardGs: [], motes: null, meshes: 0 };
  var cfg = {};
  var i, upd = null;

  var std = function(o){ return new T.MeshStandardMaterial(o); };
  var bas = function(o){ return new T.MeshBasicMaterial(o); };
  var glowSprite = function(s, o, color){
    var m = new T.SpriteMaterial({ map: tex.glow, color: color, transparent: true, opacity: o, blending: T.AdditiveBlending, depthWrite: false, depthTest: false });
    var sp = new T.Sprite(m);
    sp.scale.set(s, s, 1); sp.position.z = -0.5; sp.renderOrder = -3;
    g.add(sp); return sp;
  };
  var mote = function(count, mode, size, color){
    var nn = Math.max(6, Math.round(count * QLV[autoQ]));
    var pos = new Float32Array(nn * 3), sd = [], i2;
    for (i2 = 0; i2 < nn; i2++) sd.push({ a: Math.random() * 6.283, r: 1.3 + Math.random() * 0.55, sp: (0.12 + Math.random() * 0.3) * (Math.random() < 0.5 ? -1 : 1), ph: Math.random() * 6.283, z: (Math.random() - 0.5) * 0.6 });
    var geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.BufferAttribute(pos, 3));
    var m = new T.PointsMaterial({ size: size, map: tex.glow, color: color, transparent: true, opacity: 0.8, blending: T.AdditiveBlending, depthWrite: false });
    var p = new T.Points(geo, m);
    p.frustumCulled = false; p.renderOrder = -1;
    g.add(p);
    a.motes = { p: p, pos: pos, sd: sd, n: nn, mode: mode };
    return a.motes;
  };
  /* shards orbit on a tilted plane: holder carries the tilt, inner spins */
  var shardRing = function(count, radius, tilt, mat, size){
    var holder = new T.Group(); holder.rotation.x = tilt; g.add(holder);
    var inner = new T.Group(); holder.add(inner);
    var geo = new T.OctahedronGeometry(size, 0), arr = [], k;
    for (k = 0; k < count; k++){
      var m = new T.Mesh(geo, mat), an = k / count * 6.283;
      m.position.set(Math.cos(an) * radius, (Math.random() - 0.5) * 0.14, Math.sin(an) * radius);
      m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      inner.add(m); arr.push(m);
    }
    a.shardGs.push(inner);
    return { inner: inner, arr: arr };
  };

  /* ---- F0 IRONBOUND — forged steel, blood core, armor rings (ranks 1,7,13,19) ---- */
  if (fam === 0){
    var steel = std({ color: [0x454a51, 0x6a7078, 0x8f969e, 0xb9bfc6][tier - 1], metalness: 0.3 + tier * 0.2, roughness: 0.85 - tier * 0.17, flatShading: tier < 3, envMapIntensity: 0.7 + tier * 0.4 });
    var sg = starGeo3({ waist: 0.35 + (n % 3) * 0.02, notch: 0.6, holeR: 0.26, depth: 0.16, bevel: 0.05, bevelSeg: bev, hole: "p" });
    a.star = new T.Mesh(sg, steel); g.add(a.star);
    var coreM = std({ color: 0x140908, metalness: 0.4, roughness: 0.5, flatShading: true, emissive: Ec, emissiveIntensity: 0.45 + tier * 0.4 });
    a.core = new T.Mesh(coreGeo3(0.16 + tier * 0.014, 0.17), coreM); a.core.position.z = 0.05; g.add(a.core);
    for (i = 0; i < tier; i++){
      var rr = new T.Mesh(new T.TorusGeometry(1.11 + i * 0.09, 0.042 - i * 0.006, 5, Math.max(10, seg)), steel);
      rr.rotation.x = 1.12 - i * 0.38;
      if (tier >= 3 && i === tier - 1){
        var cg = new T.ConeGeometry(0.05, 0.22, 4), k;
        for (k = 0; k < 8; k++){
          var cn = new T.Mesh(cg, steel), an = k / 8 * 6.283;
          cn.position.set(Math.cos(an) * (1.11 + i * 0.09), Math.sin(an) * (1.11 + i * 0.09), 0);
          cn.rotation.z = an - Math.PI / 2;
          rr.add(cn);
        }
      }
      g.add(rr); a.rings.push({ m: rr, dir: i % 2 ? -1 : 1, sp: 0.5 + i * 0.3 });
    }
    if (tier >= 2){
      a.shell = new T.Mesh(sg, bas({ color: Ec, transparent: true, opacity: 0.16 + tier * 0.05, side: T.BackSide, blending: T.AdditiveBlending, depthWrite: false }));
      a.shell.scale.setScalar(1.05); g.add(a.shell);
    }
    a.glow = glowSprite(3.5 + tier * 0.4, 0.36 + tier * 0.06, Ec);
    a.light = new T.PointLight(Ec, 6 + tier * 5, 0, 2); a.light.position.set(0, 0.25, 1.1); g.add(a.light);
    mote(10 + tier * 10, "orbit", 0.085, E2c);
    upd = function(dt, x){
      a.core.rotation.z -= dt * x.sp * 1.7;
      a.rings.forEach(function(r){ r.m.rotation.y += dt * x.sp * r.dir * r.sp; });
    };
  }

  /* ---- F1 HELLFIRE — basalt body, lava cracks, molten core (ranks 2,8,14,20) ---- */
  else if (fam === 1){
    var basalt = std({ color: 0x181310, metalness: 0.45, roughness: 0.68, flatShading: true, envMapIntensity: 0.85 });
    var sg = starGeo3({ waist: 0.38, notch: 0.63, holeR: 0.27, depth: 0.15, bevel: 0.048, bevelSeg: bev, hole: "p" });
    a.star = new T.Mesh(sg, basalt); g.add(a.star);
    var wm = bas({ color: 0xff5a1a, wireframe: true, transparent: true, opacity: 0.3 + tier * 0.12, blending: T.AdditiveBlending, depthWrite: false });
    a.wire = new T.Mesh(sg, wm); a.wire.scale.setScalar(1.012); g.add(a.wire);
    a.core = new T.Mesh(new T.IcosahedronGeometry(0.15 + tier * 0.02, tier > 2 ? 1 : 0), bas({ color: tier >= 4 ? 0xffd27a : 0xffa23a }));
    a.core.position.z = 0.08; g.add(a.core);
    for (i = 0; i < 1 + (tier >= 2 ? 1 : 0) + (tier >= 4 ? 1 : 0); i++){
      var er = new T.Mesh(new T.TorusGeometry(1.28 + i * 0.1, 0.012, 4, 44), bas({ color: 0xff7a2a, transparent: true, opacity: 0.8, blending: T.AdditiveBlending, depthWrite: false }));
      er.rotation.x = 1.25 - i * 0.5;
      g.add(er); a.rings.push({ m: er, dir: i % 2 ? -1 : 1, sp: 0.9 + i * 0.4 });
    }
    a.glow = glowSprite(4 + tier * 0.35, 0.42 + tier * 0.08, new T.Color(0xff8a2e));
    a.glow2 = new T.Sprite(new T.SpriteMaterial({ map: tex.glow, color: 0xffd9a0, transparent: true, opacity: 0.5 + tier * 0.1, blending: T.AdditiveBlending, depthWrite: false, depthTest: false }));
    a.glow2.scale.set(1.1, 1.1, 1); a.glow2.position.z = 0.34; a.glow2.renderOrder = 5; g.add(a.glow2);
    a.light = new T.PointLight(0xff7a2a, 7 + tier * 5, 0, 2); a.light.position.set(0, 0, 0.9); g.add(a.light);
    mote(12 + tier * 10, "rise", 0.09, new T.Color(0xffb056));
    var wBase = 0.3 + tier * 0.12;
    upd = function(dt, x){
      var p = 1 + 0.5 * Math.sin(x.T * 2.4);
      a.rings.forEach(function(r){ r.m.rotation.y += dt * x.sp * r.dir * r.sp * p; });
      wm.opacity = wBase * (0.8 + 0.25 * Math.sin(x.T * 7.3) + (Math.random() < 0.05 ? 0.5 : 0));
      a.core.rotation.y += dt * 1.4;
    };
  }

  /* ---- F2 SENTINEL BONE — porcelain white, amber rim, arc rings (ranks 3,9,15,21) ---- */
  else if (fam === 2){
    var bone = std({ color: 0xf2ecdc, metalness: 0.14, roughness: 0.5, envMapIntensity: 0.9 });
    var sg = starGeo3({ waist: 0.34, notch: 0.58, holeR: 0.23, depth: 0.12, bevel: 0.055, bevelSeg: bev + 1, hole: "c" });
    a.star = new T.Mesh(sg, bone); g.add(a.star);
    a.core = new T.Mesh(new T.OctahedronGeometry(0.12 + tier * 0.015, 0), std({ color: 0x4a3a22, emissive: 0xffb45e, emissiveIntensity: 0.7 + tier * 0.3, metalness: 0.3, roughness: 0.4 }));
    a.core.position.z = 0.05; g.add(a.core);
    a.shell = new T.Mesh(sg, bas({ color: 0xffc98e, transparent: true, opacity: 0.14 + tier * 0.05, side: T.BackSide, blending: T.AdditiveBlending, depthWrite: false }));
    a.shell.scale.setScalar(1.045); g.add(a.shell);
    var arcM = bas({ color: 0xfff3dd, transparent: true, opacity: 0.5 + tier * 0.1, blending: T.AdditiveBlending, depthWrite: false });
    for (i = 0; i < 1 + tier; i++){
      var ar = new T.Mesh(new T.TorusGeometry(1.26 + i * 0.07, 0.011, 4, 40 + tier * 10, Math.PI * 1.35), arcM);
      ar.rotation.x = 1.35; ar.rotation.z = i * (6.283 / (1 + tier)) * 0.5;
      g.add(ar); a.arcs.push(ar);
    }
    var shards = null;
    if (tier >= 4) shards = shardRing(4, 1.5, 0.5, bone, 0.055);
    a.glow = glowSprite(3.8 + tier * 0.3, 0.32 + tier * 0.05, new T.Color(0xffd9a8));
    a.light = new T.PointLight(0xffe6c4, 5 + tier * 4, 0, 2); a.light.position.set(0.6, 1.2, 1.2); g.add(a.light);
    mote(8 + tier * 7, "drift", 0.07, new T.Color(0xfff0d8));
    upd = function(dt, x){
      a.arcs.forEach(function(ARC, i2){ ARC.rotation.z += dt * x.sp * (0.25 + i2 * 0.1); ARC.rotation.x = 1.35 + Math.sin(x.T * 0.5 + i2) * 0.16; });
      a.core.rotation.y += dt * x.sp * 0.8;
      if (shards){ shards.inner.rotation.y += dt * x.sp * 0.5; shards.arr.forEach(function(m){ m.rotation.x += dt * 1.2; }); }
    };
  }

  /* ---- F3 OBSIDIAN & GOLD (4,10,16) — black metal with gold seams ---- */
  else if (fam === 3 && n !== 22){
    var obsi = std({ color: 0x0b0c10, metalness: 0.9, roughness: 0.3 - tier * 0.02, envMapIntensity: 1.15, flatShading: tier < 2 });
    var sg = starGeo3({ waist: 0.36, notch: 0.6, holeR: 0.26, depth: 0.13, bevel: 0.045, bevelSeg: bev, hole: "p" });
    a.star = new T.Mesh(sg, obsi); g.add(a.star);
    var gwm = bas({ color: 0xe8b54e, wireframe: true, transparent: true, opacity: 0.26 + tier * 0.09, blending: T.AdditiveBlending, depthWrite: false });
    a.wire = new T.Mesh(sg, gwm); a.wire.scale.setScalar(1.012); g.add(a.wire);
    var goldM = std({ color: 0xd9a441, metalness: 1, roughness: 0.26, envMapIntensity: 1.5 });
    for (i = 0; i < tier; i++){
      var gr = new T.Mesh(new T.TorusGeometry(1.12 + i * 0.085, 0.034, 5, Math.max(12, seg)), goldM);
      gr.rotation.x = 0.9 - i * 0.3;
      g.add(gr); a.rings.push({ m: gr, dir: i % 2 ? -1 : 1, sp: 0.55 + i * 0.25 });
    }
    a.core = new T.Mesh(new T.OctahedronGeometry(0.13, 0), std({ color: 0x8a6a2a, emissive: 0xffd27a, emissiveIntensity: 0.5 + tier * 0.2, metalness: 0.6, roughness: 0.3 }));
    a.core.position.z = 0.05; g.add(a.core);
    a.glow = glowSprite(3.9 + tier * 0.3, 0.4 + tier * 0.06, new T.Color(0xffcf7a));
    a.light = new T.PointLight(0xffd27a, 6 + tier * 4, 0, 2); a.light.position.set(0, 0.2, 1); g.add(a.light);
    mote(10 + tier * 8, "orbit", 0.08, new T.Color(0xffd88a));
    var gBase = 0.26 + tier * 0.09;
    upd = function(dt, x){
      a.rings.forEach(function(r){ r.m.rotation.y += dt * x.sp * r.dir * r.sp; });
      a.core.rotation.y += dt * x.sp * 1.2;
      gwm.opacity = gBase * (0.85 + 0.3 * Math.sin(x.T * 3.1));
    };
  }

  /* ---- F3 RANK 22 — ETERNAL SLAYER SOVEREIGN: gold-white crown, 8 orbiting shards, god-rays ---- */
  else if (n === 22){
    var gold = std({ color: 0xffd986, metalness: 1, roughness: 0.09, emissive: 0x2a1c05, emissiveIntensity: 0.8, envMapIntensity: 2.3 });
    var sg = starGeo3({ waist: 0.33, notch: 0.57, holeR: 0.25, depth: 0.13, bevel: 0.05, bevelSeg: 3, hole: "p" });
    a.star = new T.Mesh(sg, gold); g.add(a.star);
    var wwm = bas({ color: 0xfff3c8, wireframe: true, transparent: true, opacity: 0.5, blending: T.AdditiveBlending, depthWrite: false });
    a.wire = new T.Mesh(sg, wwm); a.wire.scale.setScalar(1.01); g.add(a.wire);
    a.core = new T.Mesh(new T.OctahedronGeometry(0.19, 1), bas({ color: 0xfff9e8 }));
    a.core.position.z = 0.1; g.add(a.core);
    /* the crown: a coronet of gold spikes ringing the star + a tall fan behind it */
    var crown = new T.Group(); g.add(crown); a.crown = crown;
    var cg2 = new T.ConeGeometry(0.07, 0.4, 5), k;
    for (k = 0; k < 5; k++){
      var an = -Math.PI / 2 + k * 1.2566, cn = new T.Mesh(cg2, gold);
      cn.position.set(Math.cos(an) * 1.06, Math.sin(an) * 1.06, 0);
      cn.rotation.z = an - Math.PI / 2;
      crown.add(cn);
    }
    var fg = new T.ConeGeometry(0.1, 0.85, 5);
    for (k = 0; k < 5; k++){
      var an2 = -Math.PI / 2 + (k - 2) * 0.5, fn = new T.Mesh(fg, gold);
      fn.position.set(Math.cos(an2) * 0.75, Math.sin(an2) * 0.75, -0.42);
      fn.rotation.z = an2 - Math.PI / 2;
      crown.add(fn);
    }
    crown.add(new T.Mesh(new T.TorusGeometry(1.18, 0.045, 5, 40), gold));
    var shardM = std({ color: 0xffe9b0, metalness: 1, roughness: 0.15, emissive: 0x553d10, emissiveIntensity: 0.5, envMapIntensity: 2 });
    var sh1 = shardRing(4, 1.52, 0.4, shardM, 0.1);
    var sh2 = shardRing(4, 1.68, -0.32, shardM, 0.085);
    var rm = new T.SpriteMaterial({ map: tex.rays, color: 0xffeec2, transparent: true, opacity: 0.42, blending: T.AdditiveBlending, depthWrite: false, depthTest: false });
    a.raysMat = rm; a.rays = new T.Sprite(rm);
    a.rays.scale.set(5.6, 5.6, 1); a.rays.position.z = -0.6; a.rays.renderOrder = -2; g.add(a.rays);
    a.glow = glowSprite(5.2, 0.5, new T.Color(0xfff2cf));
    a.glow2 = new T.Sprite(new T.SpriteMaterial({ map: tex.glow, color: 0xffca6a, transparent: true, opacity: 0.25, blending: T.AdditiveBlending, depthWrite: false, depthTest: false }));
    a.glow2.scale.set(6.6, 6.6, 1); a.glow2.position.z = -0.7; a.glow2.renderOrder = -4; g.add(a.glow2);
    a.light = new T.PointLight(0xfff2d0, 22, 0, 2); a.light.position.set(0, 0.2, 1.3); g.add(a.light);
    mote(26, "orbit", 0.1, new T.Color(0xffe2a0));
    upd = function(dt, x){
      crown.rotation.z -= dt * x.sp * 0.45;
      sh1.inner.rotation.y += dt * x.sp * 0.85;
      sh2.inner.rotation.y -= dt * x.sp * 0.6;
      var all = sh1.arr.concat(sh2.arr);
      all.forEach(function(m){ m.rotation.y += dt * 2.2; });
      rm.rotation += dt * 0.3;
      a.core.rotation.y += dt * x.sp;
    };
  }

  /* ---- F4 CRIMSON HOLO — polished gunmetal, gyro rings, flicker shell (5,11,17) ---- */
  else if (fam === 4){
    var gun = std({ color: 0x737a86, metalness: 0.95, roughness: 0.15, envMapIntensity: 1.8 });
    var sg = starGeo3({ waist: 0.37, notch: 0.61, holeR: 0.25, depth: 0.12, bevel: 0.042, bevelSeg: bev, hole: "p" });
    a.star = new T.Mesh(sg, gun); g.add(a.star);
    var shellM = bas({ color: E2c, transparent: true, opacity: 0.22 + tier * 0.06, side: T.BackSide, blending: T.AdditiveBlending, depthWrite: false });
    a.shell = new T.Mesh(sg, shellM); a.shell.scale.setScalar(1.055); g.add(a.shell);
    a.core = new T.Mesh(new T.OctahedronGeometry(0.12, 0), bas({ color: E2c }));
    a.core.position.z = 0.05; g.add(a.core);
    for (i = 0; i < 2 + (tier >= 3 ? 1 : 0); i++){
      var hr = new T.Mesh(new T.TorusGeometry(1.3 + i * 0.07, 0.009, 4, 50), bas({ color: Ec, transparent: true, opacity: 0.75, blending: T.AdditiveBlending, depthWrite: false }));
      hr.rotation.x = 1.18 - i * 0.75;
      if (i === 2) hr.rotation.y = 0.8;
      g.add(hr); a.rings.push({ m: hr, dir: i % 2 ? -1 : 1, sp: 1 + i * 0.3 });
    }
    a.glow = glowSprite(3.9 + tier * 0.25, 0.42 + tier * 0.05, Ec);
    a.light = new T.PointLight(Ec, 7 + tier * 4, 0, 2); a.light.position.set(0, 0.1, 1); g.add(a.light);
    mote(8 + tier * 7, "orbit", 0.075, E2c);
    var sBase = 0.22 + tier * 0.06;
    upd = function(dt, x){
      a.rings.forEach(function(r){ r.m.rotation.y += dt * x.sp * r.dir * r.sp * 1.5; });
      if (Math.random() < 0.04) shellM.opacity = sBase * (0.55 + Math.random() * 0.8);
      a.core.rotation.y += dt * x.sp * 1.3;
    };
  }

  /* ---- F5 EMBER AMBER — dark steel, big amber core, kick-spun rings (6,12,18) ---- */
  else {
    var dk = std({ color: 0x3f454d, metalness: 0.85, roughness: 0.3, envMapIntensity: 1.05 });
    var sg = starGeo3({ waist: 0.39, notch: 0.64, holeR: 0.28, depth: 0.14, bevel: 0.046, bevelSeg: bev, hole: "p" });
    a.star = new T.Mesh(sg, dk); g.add(a.star);
    a.core = new T.Mesh(new T.OctahedronGeometry(0.19 + tier * 0.02, 0), bas({ color: 0xffb44e }));
    a.core.position.z = 0.07; g.add(a.core);
    a.shell = new T.Mesh(sg, bas({ color: 0xffb44e, transparent: true, opacity: 0.16 + tier * 0.05, side: T.BackSide, blending: T.AdditiveBlending, depthWrite: false }));
    a.shell.scale.setScalar(1.05); g.add(a.shell);
    for (i = 0; i < tier; i++){
      var ar5 = new T.Mesh(new T.TorusGeometry(1.3 + i * 0.08, 0.013, 4, 44, tier >= 3 ? Math.PI * 1.6 : Math.PI * 2), bas({ color: 0xffa23a, transparent: true, opacity: 0.7, blending: T.AdditiveBlending, depthWrite: false }));
      ar5.rotation.x = 1.2 - i * 0.42;
      g.add(ar5); a.rings.push({ m: ar5, dir: i % 2 ? -1 : 1, sp: 0.8 + i * 0.35 });
    }
    a.glow = glowSprite(4.2 + tier * 0.3, 0.46 + tier * 0.07, new T.Color(0xffbe62));
    a.light = new T.PointLight(0xffa23a, 8 + tier * 5, 0, 2); a.light.position.set(0, 0, 0.8); g.add(a.light);
    mote(12 + tier * 9, "pulse", 0.09, new T.Color(0xffc06a));
    upd = function(dt, x){
      var kick = Math.pow(Math.max(0, Math.sin(x.T * 2.2)), 6) * 2.2;
      a.rings.forEach(function(r){ r.m.rotation.y += dt * x.sp * r.dir * (r.sp + kick); });
      a.core.scale.setScalar(1 + 0.12 * Math.sin(x.T * 3.2) + 0.1 * x.fl);
    };
  }

  /* derive the reactive baseline from whatever was built */
  cfg.glowS = a.glow ? a.glow.scale.x : 3.8;
  cfg.glowO = a.glow ? a.glow.material.opacity : 0.4;
  cfg.g2O = a.glow2 ? a.glow2.material.opacity : 0;
  cfg.lightI = a.light ? a.light.intensity : 0;
  if (a.light) cfg.lightC = a.light.color.clone();
  cfg.emI = (a.core && a.core.material && a.core.material.emissiveIntensity) || 0.6;
  g.traverse(function(){ a.meshes++; });
  st.builds++;
  return { n: n, g: g, a: a, cfg: cfg, upd: upd, E: E, Ec: Ec, fam: fam, tier: tier };
}

/* ============================================================
   RUNTIME — burst pool, 3D shockwaves, cinematic, tick, lifecycle
   ============================================================ */
var BURST_CAP = 170;

function makeBurst(){
  var pos = new Float32Array(BURST_CAP * 3), col = new Float32Array(BURST_CAP * 3);
  var vel = new Float32Array(BURST_CAP * 3), base = new Float32Array(BURST_CAP * 3);
  var age = new Float32Array(BURST_CAP), life = new Float32Array(BURST_CAP);
  var i;
  for (i = 0; i < BURST_CAP; i++) pos[i * 3 + 2] = -60;
  var g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  var m = new THREE.PointsMaterial({ size: 0.11, map: tex.glow, vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  var p = new THREE.Points(g, m);
  p.frustumCulled = false; p.renderOrder = 6; p.visible = false;
  scene.add(p);
  return { p: p, pos: pos, col: col, vel: vel, base: base, age: age, life: life, cap: BURST_CAP, cur: 0, alive: 0, E: [1, 0.6, 0.3] };
}
function emitBurst(n, goldMix, spread){
  if (!glOn || !burst || calm) return;
  n = Math.max(4, Math.round(n * QLV[autoQ]));
  var b = burst, i, a, r, sp, gold;
  if (cur) b.E = cur.E;
  for (var k = 0; k < n; k++){
    i = b.cur % b.cap; b.cur++;
    a = Math.random() * Math.PI * 2; r = Math.random();
    sp = (0.7 + Math.random() * 2.1) * spread;
    b.pos[i * 3] = 0; b.pos[i * 3 + 1] = 0; b.pos[i * 3 + 2] = 0.1;
    b.vel[i * 3] = Math.cos(a) * sp * (0.4 + 0.6 * r);
    b.vel[i * 3 + 1] = Math.sin(a) * sp * (0.4 + 0.6 * r);
    b.vel[i * 3 + 2] = Math.random() * 0.9 * sp;
    b.age[i] = 0; b.life[i] = 0.5 + Math.random() * 0.7;
    gold = Math.random() < goldMix;
    b.base[i * 3] = gold ? 1 : Math.min(1, b.E[0] * 0.55 + 0.45);
    b.base[i * 3 + 1] = gold ? 0.84 : Math.min(1, b.E[1] * 0.55 + 0.45);
    b.base[i * 3 + 2] = gold ? 0.42 : Math.min(1, b.E[2] * 0.55 + 0.45);
  }
  b.alive = 1; b.p.visible = true;
}
function updateBurst(dt){
  var b = burst;
  if (!b || !b.alive) return;
  b.p.position.copy(S.position);
  var any = false, i, k, c;
  for (i = 0; i < b.cap; i++){
    if (b.life[i] <= 0) continue;
    b.age[i] += dt;
    if (b.age[i] >= b.life[i]){
      b.life[i] = 0; b.pos[i * 3 + 2] = -60;
      b.col[i * 3] = b.col[i * 3 + 1] = b.col[i * 3 + 2] = 0;
      continue;
    }
    any = true;
    k = 1 - b.age[i] / b.life[i];
    b.vel[i * 3] *= Math.exp(-dt * 2.2);
    b.vel[i * 3 + 1] = b.vel[i * 3 + 1] * Math.exp(-dt * 2.2) - 0.9 * dt;
    b.vel[i * 3 + 2] *= Math.exp(-dt * 2.2);
    b.pos[i * 3] += b.vel[i * 3] * dt;
    b.pos[i * 3 + 1] += b.vel[i * 3 + 1] * dt;
    b.pos[i * 3 + 2] += b.vel[i * 3 + 2] * dt;
    c = 1.6 * k;
    b.col[i * 3] = Math.min(1, b.base[i * 3] * c);
    b.col[i * 3 + 1] = Math.min(1, b.base[i * 3 + 1] * c);
    b.col[i * 3 + 2] = Math.min(1, b.base[i * 3 + 2] * c);
  }
  if (!any){ b.alive = 0; b.p.visible = false; }
  b.p.geometry.attributes.position.needsUpdate = true;
  b.p.geometry.attributes.color.needsUpdate = true;
}

/* 3D shockwave: expanding additive torus around the star (negative t = delay) */
function shock3(mul, delay){
  if (!glOn || !THREE || !S || calm) return;
  if (!tex.shockGeo) tex.shockGeo = new THREE.TorusGeometry(1, 0.02, 4, 72);
  if (shocks.length > 5){
    var old = shocks.shift();
    S.remove(old.m); old.m.material.dispose();
  }
  var c = cur ? cur.Ec : new THREE.Color(0xffc23d);
  var m = new THREE.Mesh(tex.shockGeo, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.renderOrder = 4;
  S.add(m);
  shocks.push({ m: m, t: -(delay || 0), mul: mul || 1 });
  st.shockN++;
}
function updateShocks(dt){
  for (var i = shocks.length - 1; i >= 0; i--){
    var sh = shocks[i];
    sh.t += dt;
    if (sh.t < 0) continue;
    var k = sh.t / 0.68;
    if (k >= 1){ S.remove(sh.m); sh.m.material.dispose(); shocks.splice(i, 1); continue; }
    var e = 1 - Math.pow(1 - k, 3);
    sh.m.scale.setScalar((1 + e * 4.6) * sh.mul);
    sh.m.material.opacity = (1 - k) * 0.85;
  }
}

/* ---------- disposal (no leaks on rank change / teardown) ---------- */
function disposeGroup(g){
  if (!g) return;
  g.traverse(function(o){
    if (o.geometry && o.geometry !== tex.shockGeo) o.geometry.dispose();
    if (o.material){
      var ms = Array.isArray(o.material) ? o.material : [o.material];
      ms.forEach(function(m){
        if (m.map && m.map !== tex.glow && m.map !== tex.rays) m.map.dispose();
        m.dispose();
      });
    }
  });
  if (g.parent) g.parent.remove(g);
  st.disposed++;
}
function teardownMine(){
  if (cur){ disposeGroup(cur.g); cur = null; }
  if (burst){
    if (burst.p.parent) burst.p.parent.remove(burst.p);
    burst.p.geometry.dispose(); burst.p.material.dispose();
    burst = null;
  }
  shocks.forEach(function(sh){ if (sh.m.parent) sh.m.parent.remove(sh.m); sh.m.material.dispose(); });
  shocks = [];
  if (tex.shockGeo){ tex.shockGeo.dispose(); delete tex.shockGeo; }
  if (tex.glow){ tex.glow.dispose(); delete tex.glow; }
  if (tex.rays){ tex.rays.dispose(); delete tex.rays; }
}

/* ---------- GL lifecycle ---------- */
function hideOld(){
  if (myS === S) return;
  stash = [];
  S.children.forEach(function(c){
    if (c.isLight) return;                 /* keep the arena lights: reactive lighting still works */
    if (c.userData && c.userData.vx3d) return;
    stash.push(c);
    c.visible = false;                     /* hidden, never removed — trivially reversible */
  });
  myS = S;
}
function initGL(){
  try {
    if (!ARENA || !ARENA.glOk || !ARENA.glOk()) return false;
    THREE = ARENA.three(); S = ARENA.sigil(); scene = ARENA.scene(); cam = ARENA.camera();
    if (!THREE || !S || !scene || !cam) return false;
    teardownMine();
    hideOld();
    makeTex();
    GOLD = new THREE.Color(0xffc23d);
    burst = makeBurst();
    glOn = true;
    swapRank(rank || 1);
    applyQ();
    stillTick();
    if (calm && ARENA.still){ try { ARENA.still(); } catch(e){} }
    return true;
  } catch(e){
    errs++; glOn = false;
    return false;
  }
}
function onMode(){
  calm = root.classList.contains("calm");
  var webgl = root.classList.contains("fx-webgl");
  if (webgl && ARENA && ARENA.glOk && ARENA.glOk()){
    if (!glOn) initGL();                   /* first arrival, or a restored WebGL context */
  } else if (!webgl && glOn){
    glOn = false;                          /* fell back to 2D/none: keep objects, stop animating */
    cin.on = false;
    if (cam){ try { cam.position.z = 10; } catch(e){} }
  }
}

/* ---------- rank swap + cinematic ---------- */
function swapRank(n){
  if (cur){ disposeGroup(cur.g); cur = null; }
  cur = buildRank(n);
  S.add(cur.g);
  cur.g.scale.setScalar(cin.on && cin.mode === "up" ? 0.045 : 1);
}
function applyRank(n){
  if (n === rank && (cur || !glOn)) return;
  var up = rank > 0 && n > rank;
  rank = n;
  if (!glOn){
    /* WebGL not active (yet / never): the CSS flash + shockwaves are the fallback cinematic */
    if (up && !calm && !document.hidden) cssShock(2, n);
    return;
  }
  if (up && !calm && !document.hidden){
    cin = { on: true, t: 0, mode: "up", target: n, built: false, f1: 0, f2: 0 };
    st.cinN++;
    cssShock(n >= 22 ? 3 : 2, n);
  } else {
    swapRank(n);
    if (calm || document.hidden){
      stillTick();
      if (ARENA.still){ try { ARENA.still(); } catch(e){} }
    } else {
      cin = { on: true, t: 0, mode: "pop", target: n, built: true, f1: 1, f2: 1 };
    }
  }
}
function camZ(t){
  if (t < 0.35) return 10 - 1.75 * (1 - Math.pow(1 - t / 0.35, 3));
  if (t < 0.95) return 8.25 + 0.05 * Math.sin((t - 0.35) * 7);
  var k = Math.min(1, (t - 0.95) / 0.95);
  return 8.25 + 1.75 * (k * k * (3 - 2 * k));
}
function cinStep(dt){
  cin.t += dt;
  if (cin.mode === "pop"){
    var k = Math.min(1, cin.t / 0.35);
    if (cur) cur.g.scale.setScalar(0.55 + 0.45 * (1 - Math.pow(1 - k, 3)));
    if (k >= 1){ cin.on = false; if (cur) cur.g.scale.setScalar(1); }
    return;
  }
  var t = cin.t;
  if (!cin.built){
    var kc = Math.min(1, t / 0.42);
    if (cur){
      cur.g.scale.setScalar(Math.max(0.045, 1 - kc * kc * 0.955));
      cur.g.rotation.z += dt * 11 * kc;
    }
    if (t >= 0.42){ swapRank(cin.target); cin.built = true; }
  } else {
    var kb = Math.min(1, (t - 0.42) / 0.6);
    var s = 0.045 + 0.955 * (1 - Math.pow(1 - kb, 3));
    s *= 1 + 0.14 * Math.sin(Math.min(1, kb) * Math.PI) * (1 - kb);
    if (cur) cur.g.scale.setScalar(s);
  }
  if (cam){ try { cam.position.z = camZ(Math.min(t, 1.9)); } catch(e){} }
  if (!cin.f1 && t >= 0.05){ cin.f1 = 1; shock3(1); }
  if (!cin.f2 && t >= 0.46){
    cin.f2 = 1;
    emitBurst(rank >= 20 ? 96 : 56, 0.7, 1.6);
    if (rank >= 22) shock3(1.5, 0.1);
  }
  if (t >= 1.9){
    cin.on = false;
    if (cam){ try { cam.position.z = 10; } catch(e){} }
    if (cur) cur.g.scale.setScalar(1);
  }
}

/* ---------- reactive hits (wrapped around ARENA.hit) ---------- */
function hit3(kind){
  st.hits[kind] = (st.hits[kind] || 0) + 1;
  if (calm || document.hidden) return;
  if (kind === "set"){
    A.flare = Math.min(1.5, A.flare + 0.5); A.kick = Math.min(1, A.kick + 0.6);
    emitBurst(24, 0.08, 1);
  } else if (kind === "pr"){
    A.flare = Math.min(1.6, A.flare + 1.1); A.gold = 1; A.kick = 1;
    emitBurst(64, 0.55, 1.5); shock3(0.8);
  } else if (kind === "victory"){
    A.surge = 1; A.flare = Math.min(1.6, A.flare + 1.2); A.kick = 1;
    emitBurst(112, 0.4, 2); shock3(1.2); shock3(1.6, 0.22);
  } else if (kind === "rank"){
    A.gold = 1; A.flare = Math.min(1.6, A.flare + 0.9);
    emitBurst(48, 0.8, 1.4); shock3(1);
  } else if (kind === "ready"){
    A.flare = Math.min(1.5, A.flare + 0.25); A.kick = Math.min(1, A.kick + 0.35);
    emitBurst(14, 0.15, 0.8);
  }
}

/* ---------- idle + reactive per-frame update ---------- */
function updateMotes(m, x){
  var pos = m.pos, sd = m.sd, n = m.n, mode = m.mode, TT = T3, i;
  for (i = 0; i < n; i++){
    var s = sd[i], a2 = s.a + TT * s.sp * (x.su > 0.3 ? 1.8 : 1), r = s.r, X, Y, Z;
    if (mode === "orbit"){
      r *= 1 + 0.1 * Math.sin(TT * 0.8 + s.ph);
      X = Math.cos(a2) * r; Y = Math.sin(a2) * r * 0.82; Z = s.z + Math.sin(TT * 0.7 + s.ph) * 0.12;
    } else if (mode === "rise"){
      Y = -1.3 + ((s.ph / 6.283 + TT * s.sp * 0.18) % 1) * 2.7;
      X = Math.cos(s.a) * r * 0.55 + Math.sin(TT + s.ph) * 0.08; Z = s.z * 0.5;
    } else if (mode === "drift"){
      X = Math.cos(a2) * r; Z = Math.sin(a2) * r * 0.55; Y = Math.sin(TT * 0.3 + s.ph) * 0.5;
    } else {
      r *= 1 + 0.22 * Math.sin(TT * 1.4 + s.ph);
      X = Math.cos(a2) * r; Y = Math.sin(a2) * r * 0.82; Z = s.z;
    }
    pos[i * 3] = X; pos[i * 3 + 1] = Y; pos[i * 3 + 2] = Z;
  }
  m.p.geometry.attributes.position.needsUpdate = true;
}
function genericUpd(x){
  var a = cur.a, cfg = cur.cfg, Ec = cur.Ec;
  if (a.glow){
    var gsc = cfg.glowS * (1 + 0.09 * Math.sin(T3 * 1.7) + 0.16 * x.fl + 0.45 * x.su);
    a.glow.scale.set(gsc, gsc, 1);
    a.glow.material.opacity = Math.min(1, cfg.glowO * (1 + 0.4 * x.fl + 0.8 * x.su) + 0.07 * Math.sin(T3 * 2.3));
    a.glow.material.color.copy(Ec).lerp(GOLD, 0.8 * x.go);
  }
  if (a.glow2) a.glow2.material.opacity = Math.min(1, cfg.g2O * (1 + 1.3 * x.fl + 1.8 * x.su + 0.15 * Math.sin(T3 * 3.1)));
  if (a.light){
    a.light.intensity = cfg.lightI * (1 + 0.9 * x.fl + 2.2 * x.su);
    if (cfg.lightC) a.light.color.copy(cfg.lightC).lerp(GOLD, 0.6 * x.go);
  }
  if (a.core && a.core.material && a.core.material.emissive)
    a.core.material.emissiveIntensity = Math.max(0.1, cfg.emI * (1 + 0.3 * Math.sin(T3 * 2.2) + 0.9 * x.fl));
  if (a.rays){
    var rs = 5.6 * (1 + 0.05 * Math.sin(T3 * 1.3) + 0.3 * x.su + 0.12 * x.fl);
    a.rays.scale.set(rs, rs, 1);
    a.raysMat.opacity = 0.42 * (1 + 1.4 * x.su + 0.4 * x.fl);
  }
}
function applyQ(){
  if (!cur) return;
  var a = cur.a, i;
  if (a.motes) a.motes.p.geometry.setDrawRange(0, Math.max(6, Math.round(a.motes.n * QLV[autoQ])));
  for (i = 0; i < a.shardGs.length; i++) a.shardGs[i].visible = autoQ >= 1;
  if (a.shell) a.shell.visible = autoQ >= 1;
  if (a.wire) a.wire.visible = autoQ >= 1;
  if (a.rays) a.rays.visible = autoQ >= 2;
}
function tickInner(dt){
  T3 += dt;
  if (!glOn || !cur || !cur.g || cur.g.parent !== S) return;
  A.flare *= Math.exp(-dt * 1.6); A.gold *= Math.exp(-dt * 0.8);
  A.surge *= Math.exp(-dt * 0.3); A.kick *= Math.exp(-dt * 3.4);
  A.restT = Math.max(0, A.restT - dt);
  var x = {
    fl: Math.min(1.5, A.flare), go: Math.min(1, A.gold), su: Math.min(1, A.surge), T: T3,
    sp: (window.VXSPIN || 0.9) * (A.restT > 0 ? 0.55 : 1) * (1 + 1.5 * Math.min(1, A.surge) + 0.6 * Math.min(1, A.kick))
  };
  if (cin.on) cinStep(dt);
  else cur.g.scale.setScalar(1 + 0.018 * Math.sin(T3 * 0.9));   /* idle breathing */
  cur.upd(dt, x);
  genericUpd(x);
  if (cur.a.motes) updateMotes(cur.a.motes, x);
  updateBurst(dt);
  updateShocks(dt);
  if (!cin.on && cam && Math.abs(cam.position.z - 10) > 1e-4){ try { cam.position.z = 10; } catch(e){} }
  /* auto quality scaler */
  ftE = ftE * 0.93 + dt * 1000 * 0.07;
  if (autoQ > 0 && ftE > 26 && T3 - lastQ > 3){ autoQ--; lastQ = T3; st.qDrops++; applyQ(); }
  else if (autoQ < VFX3D_DIAL && ftE < 15.5 && T3 - lastQ > 10){ autoQ++; lastQ = T3; st.qUps++; applyQ(); }
}
function tick(dt){
  if (broken) return;
  try { tickInner(dt); }
  catch(e){ if (++errs > 5) broken = true; }
}
function stillTick(){
  if (!glOn || !cur || !calm) return;
  try {
    cin.on = false;
    cur.g.scale.setScalar(1); cur.g.rotation.set(0, 0, 0);
    var a = cur.a, cfg = cur.cfg;
    if (a.glow){ a.glow.scale.set(cfg.glowS, cfg.glowS, 1); a.glow.material.opacity = cfg.glowO; }
    if (a.glow2) a.glow2.material.opacity = cfg.g2O;
    if (a.light && cfg.lightC){ a.light.intensity = cfg.lightI; a.light.color.copy(cfg.lightC); }
    if (cam) cam.position.z = 10;
  } catch(e){}
}

/* ---------- boot: observers + ARENA facade wrap ---------- */
function boot(){
  var fl = document.createElement("div");
  fl.id = "vfx3d-flash"; fl.setAttribute("aria-hidden", "true");
  document.body.appendChild(fl);
  var hr = document.getElementById("hud-rank");
  rank = rankFromText(hr);
  if (hr) new MutationObserver(function(){ applyRank(rankFromText(hr)); }).observe(hr, { childList: true, characterData: true, subtree: true });
  new MutationObserver(onMode).observe(root, { attributes: true, attributeFilter: ["class"] });
  onMode();
  if (ARENA){
    if (typeof ARENA.hit === "function"){
      var oh = ARENA.hit;
      ARENA.hit = function(k){
        try { hit3(k); } catch(e){ errs++; }
        return oh.apply(ARENA, arguments);
      };
    }
    if (typeof ARENA.rest === "function"){
      var orr = ARENA.rest;
      ARENA.rest = function(s){
        try { A.restT = Math.max(A.restT, +s || 0); } catch(e){}
        return orr.apply(ARENA, arguments);
      };
    }
  }
}
try { boot(); } catch(e){ errs++; }

/* public surface (ARENA's frame loop calls tick/stillTick) */
window.VFX3D = {
  tick: tick,
  stillTick: stillTick,
  applyRank: applyRank,
  setQuality: function(q){ autoQ = Math.max(0, Math.min(3, q | 0)); applyQ(); },
  state: function(){
    return {
      dial: VFX3D_DIAL, q: autoQ, glOn: glOn, rank: rank, curN: cur ? cur.n : 0,
      meshes: cur ? cur.a.meshes : 0, fam: cur ? cur.fam : -1, tier: cur ? cur.tier : 0,
      cin: cin.on ? +cin.t.toFixed(2) : 0, ftE: +ftE.toFixed(1), errs: errs, broken: broken,
      hits: JSON.parse(JSON.stringify(st.hits)), builds: st.builds, disposed: st.disposed,
      shocks: shocks.length, htmlClass: root.className, stash: stash.length
    };
  }
};
})();
</script>
