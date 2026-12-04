// =============================================================================
//  Le film : N images (lues dans film/manifest.json) dessinées une à une sur
//  <canvas>, pilotées UNIQUEMENT par le défilement (Lenis + ScrollTrigger, scrub
//  court), puis transition vers la carte de Paris. Gère aussi l'écran de
//  chargement, les textes des scènes et la version sans animation.
//
//  Architecture : le téléchargement, le décodage ET le dessin (WebGL) tournent
//  dans un Worker, sur un OffscreenCanvas. Le fil principal ne fait que lire le
//  défilement et envoyer l'index visé : l'envoi d'une image de 8 Mo au GPU
//  (25 à 35 ms sur une machine chargée) ne bloque plus le défilement. Sans
//  OffscreenCanvas, le même moteur tourne sur le fil principal.
//
//  Netteté : canvas = taille affichée × DPR (max 2) ; sur ordinateur et tablette,
//  jamais plus de 1,1× la taille native ; sur téléphone en portrait, plein écran
//  (« cover » sans plafond, jeu m). Une image à la fois.
//
//  Défilement : la part de défilement de chaque image suit film/poids.json
//  (faible sur les images floues des transitions) ; à l'arrêt sur une image
//  floue, on glisse vers l'image nette la plus proche.
// =============================================================================

import { bloc } from './render.js';

const ECHELLE_MAX = 1.1;                                    // agrandissement maximal toléré
const COUVERTURE_MIN = 0.9;                                 // part de l'écran qu'un jeu doit remplir
const LONGUEUR = { film: 680, transition: 100, tenue: 60 }; // en % de hauteur d'écran
const SCRUB = 0.15;                                         // lissage court (s)
const BASE_SCENES = 145;                                    // numérotation des scènes dans textes.json
const GARDE_FOU_MS = 9000;                                  // sortie forcée de l'écran de chargement
const FLOUE = 0.35;                                         // poids sous lequel une image est floue
const NETTE = 0.6;                                          // poids d'une image nette (cible du glissement)

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const t0 = performance.now();

// =============================================================================
//  MOTEUR : téléchargement, décodage, dessin. Fonction autonome (aucune référence
//  au reste du module) : elle est sérialisée pour tourner dans un Worker.
//  Messages reçus : init, taille, jeu, pos, pret. Messages émis : log, avance,
//  affiche.
// =============================================================================
function moteurFilm(scope) {
  const ECHELLE_MAX = 1.1;
  const FILM_RGB = [247, 228, 217];   // = --film (#F7E4D9)
  const FONDU_BORD = 0.02;            // fondu des bords, seulement s'il reste des marges
  const RESEAU_MAX = 4;               // téléchargements simultanés
  const ARRIERE = 3;                  // images décodées gardées derrière (le reste devant)
  const PREMIERES = 20;               // images décodées avant la fin du chargement
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const post = (m) => scope.postMessage(m);
  const log = (niveau, ...args) => post({ type: 'log', niveau, args });
  const fermer = (b) => { try { b?.close?.(); } catch {} };
  const decoder = (blob, cible) => (cible
    ? createImageBitmap(blob, { resizeWidth: cible.w, resizeHeight: cible.h, resizeQuality: cible.q })
    : createImageBitmap(blob));

  /** Ordre de téléchargement : les 20 premières, puis une sur 8, une sur 4, une sur 2, puis toutes. */
  function ordreChargement(n) {
    const vu = new Set();
    const out = [];
    const add = (i) => { if (i >= 1 && i <= n && !vu.has(i)) { vu.add(i); out.push(i); } };
    for (let i = 1; i <= Math.min(PREMIERES, n); i++) add(i);
    for (const pas of [8, 4, 2, 1]) for (let i = 1; i <= n; i += pas) add(i);
    return out;
  }

  // ---------------------------------------------------------------- Un jeu d'images
  class Jeu {
    constructor(cle, info, n, ext, budget, base, pasOrig) {
      Object.assign(this, { cle, w: info.w, h: info.h, n, ext, budget, base, pasOrig });
      this.blobs = new Array(n + 1).fill(null);
      this.bmps = new Map();          // index → ImageBitmap décodé
      this.enDecodage = new Set();
      this.enReseau = new Set();
      this.ordre = ordreChargement(n);
      this.curseur = 0;
      this.urgent = [];
      this.ctrl = new AbortController();
      this.mort = false;
      this.cible = null;              // {w, h, q} taille de décodage, null = native
      this.capacite = clamp(Math.floor(budget / (this.w * this.h * 4)), 6, n);
      this.fenetre = new Set();
      this.ordreFenetre = null;
      this.protege = 0;
      this.decodeMax = 2;
      this.msDecode = 0;
      this.perdues = 0;
      this.attentes = new Map();
      this.essais = new Map();
    }
    url(i) { return `${this.base}film/${this.cle}/${String(i).padStart(4, '0')}.${this.ext}`; }
    prochain() {
      while (this.urgent.length) { const i = this.urgent.shift(); if (!this.blobs[i] && !this.enReseau.has(i)) return i; }
      while (this.curseur < this.ordre.length) { const i = this.ordre[this.curseur++]; if (!this.blobs[i] && !this.enReseau.has(i)) return i; }
      return 0;
    }
    pomper() {
      while (!this.mort && this.enReseau.size < RESEAU_MAX) {
        const i = this.prochain();
        if (!i) return;
        this.enReseau.add(i);
        fetch(this.url(i), { signal: this.ctrl.signal })
          .then((r) => { if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.definitif = r.status === 404; throw e; } return r.blob(); })
          .then((b) => {
            if (this.mort) return;
            this.blobs[i] = b;
            this.attentes.get(i)?.ok(b);
            this.onBlob?.(i);
            this.decoderFenetre();
          })
          .catch((e) => {
            if (this.mort) return;
            const n = (this.essais.get(i) || 0) + 1;   // 3 nouveaux essais, sauf 404
            this.essais.set(i, n);
            if (n <= 3 && !e.definitif) { setTimeout(() => this.prioriser(i), 250 * 2 ** n); return; }
            log('warn', '[film] image', i, 'introuvable :', e.message);
            this.attentes.get(i)?.ko(e);
            this.perdues++;
            this.onBlob?.(i);
          })
          .finally(() => { this.enReseau.delete(i); this.pomper(); });
      }
    }
    attendre(i) {
      if (this.blobs[i]) return Promise.resolve(this.blobs[i]);
      return new Promise((ok, ko) => { this.attentes.set(i, { ok, ko }); this.prioriser(i); });
    }
    prioriser(i) { if (!this.blobs[i] && !this.enReseau.has(i)) { this.urgent.unshift(i); this.pomper(); } }
    estOriginale(i) { return this.pasOrig <= 1 || (i - 1) % this.pasOrig === 0; }

    /**
     * Fenêtre de décodage : cur, puis le chemin cur → fut (pas adapté à la vitesse :
     * on ne décode pas ce qu'on n'aura pas le temps de voir), puis l'avant, et au plus
     * 3 images derrière. Ordre de décodage : images d'origine d'abord, intermédiaires
     * ensuite. Hors fenêtre : close() immédiat.
     */
    planifier(cur, fut, sens, protege) {
      const n = this.n;
      const cap = this.capacite;
      const out = [];
      const vu = new Set();
      const add = (i) => { if (i >= 1 && i <= n && !vu.has(i)) { vu.add(i); out.push(i); } };
      add(cur);
      if (fut !== cur) {
        const d = Math.sign(fut - cur);
        const ecart = Math.abs(fut - cur);
        const debit = Math.max(4, Math.round(350 / Math.max(4, (this.msDecode || 40) / this.decodeMax)));
        const pas = ecart > debit ? Math.ceil(ecart / debit) : 1;
        for (let i = cur + d * pas; d > 0 ? i < fut : i > fut; i += d * pas) add(i);
        add(fut);
        for (let i = cur + d; d > 0 ? i < fut : i > fut; i += d) add(i);
      }
      const s = sens || 1;
      const avant = s > 0 ? Math.max(cur, fut) : Math.min(cur, fut);
      const arriere = s > 0 ? Math.min(cur, fut) : Math.max(cur, fut);
      const nArr = Math.min(ARRIERE, Math.max(1, cap >> 2));
      for (let k = 1; out.length < cap - nArr && k < n; k++) add(avant + s * k);
      for (let k = 1; k <= nArr && out.length < cap; k++) add(arriere - s * k);
      for (let k = 1; out.length < cap && k < n; k++) add(avant + s * k);
      let ordre = out.slice(0, cap);
      this.fenetre = new Set(ordre);
      if (this.pasOrig > 1) ordre = [ordre[0], ...ordre.slice(1).filter((i) => this.estOriginale(i)), ...ordre.slice(1).filter((i) => !this.estOriginale(i))];
      this.ordreFenetre = ordre;
      this.protege = protege;
      this.dernier = [cur, fut, sens, protege];
      for (const [i, b] of this.bmps) if (!this.fenetre.has(i) && i !== protege) { fermer(b); this.bmps.delete(i); }
      for (const i of ordre.slice(0, 4)) if (!this.blobs[i]) this.prioriser(i);
      this.decoderFenetre();
    }
    decoderFenetre() {
      if (this.mort || !this.ordreFenetre) return;
      for (const i of this.ordreFenetre) {
        if (this.enDecodage.size >= this.decodeMax) return;
        if (this.aJour(this.bmps.get(i)) || this.enDecodage.has(i) || !this.blobs[i]) continue;
        this.enDecodage.add(i);
        const debut = performance.now();
        decoder(this.blobs[i], this.cible)
          .then((bmp) => {
            const ms = performance.now() - debut;
            this.msDecode = this.msDecode ? this.msDecode * 0.8 + ms * 0.2 : ms;
            if (this.mort || (!this.fenetre.has(i) && i !== this.protege)) { fermer(bmp); return; }
            if (this.bmps.has(i)) fermer(this.bmps.get(i));
            this.bmps.set(i, bmp);
            this.onBitmap?.(i);
          })
          .catch((e) => {   // mémoire insuffisante (ou image illisible) : fenêtre réduite, on continue
            log('warn', '[film] décodage', i, e?.message || e, ': fenêtre réduite');
            this.reduire();
          })
          .finally(() => { this.enDecodage.delete(i); this.decoderFenetre(); });
      }
    }
    reduire() {
      if (this.mort) return;
      this.capacite = Math.max(4, Math.floor(this.capacite * 0.7));
      this.decodeMax = 1;
      log('warn', '[film] mémoire : fenêtre réduite à', this.capacite, 'images');
      if (this.dernier) this.planifier(...this.dernier);
    }
    redimensionner(w, h) {
      const q = w / this.w >= 0.75 ? 'low' : 'medium';
      const c = Math.abs(w - this.w) <= 1 && Math.abs(h - this.h) <= 1 ? null : { w, h, q };
      if ((c && this.cible && c.w === this.cible.w && c.h === this.cible.h) || (!c && !this.cible)) return;
      this.cible = c;
      const px = Math.max(this.w * this.h, c ? c.w * c.h : 0);
      this.capacite = clamp(Math.floor(this.budget / (px * 4)), 6, this.n);
      if (this.dernier) this.planifier(...this.dernier); else this.decoderFenetre();
    }
    aJour(b) { return b && b.width === (this.cible ? this.cible.w : this.w); }
    plusProche(i) {
      if (this.bmps.has(i)) return i;
      for (let d = 1; d < this.n; d++) { if (this.bmps.has(i - d)) return i - d; if (this.bmps.has(i + d)) return i + d; }
      return 0;
    }
    detruire() {
      this.mort = true;
      for (const a of this.attentes.values()) a.ko(new Error('jeu abandonné'));
      this.ctrl.abort();
      for (const b of this.bmps.values()) fermer(b);
      this.bmps.clear();
      this.blobs = [];
      this.attentes.clear();
      this.urgent = [];
      this.ordreFenetre = null;
    }
  }

  // ---------------------------------------------------------------- Rendu WebGL
  // Agrandissement bicubique (Catmull-Rom, 16 échantillons), plus net que le
  // canvas 2D. Une seule texture, réécrite en place (texSubImage2D).
  const SHADER_V = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
  const SHADER_F = `precision highp float;
uniform sampler2D uTex;uniform vec2 uTexSize;uniform vec4 uImg;uniform vec2 uRes;uniform vec3 uFilm;
uniform vec4 uFades[4];uniform vec3 uWm;
vec4 tx(vec2 t){t=clamp(t,vec2(0.),uTexSize-1.);return texture2D(uTex,(t+.5)/uTexSize);}
vec4 w4(float t){float t2=t*t,t3=t2*t;return .5*vec4(-t3+2.*t2-t,3.*t3-5.*t2+2.,-3.*t3+4.*t2+t,t3-t2);}
vec4 ligne(vec2 i,float dy,vec4 wx){return wx.x*tx(i+vec2(-1.,dy))+wx.y*tx(i+vec2(0.,dy))+wx.z*tx(i+vec2(1.,dy))+wx.w*tx(i+vec2(2.,dy));}
void main(){
  vec2 p=vec2(gl_FragCoord.x,uRes.y-gl_FragCoord.y);
  vec3 c=uFilm;
  vec2 q=(p-uImg.xy)/uImg.zw;
  if(q.x>=0.&&q.x<1.&&q.y>=0.&&q.y<1.){
    vec2 st=q*uTexSize-.5;vec2 i=floor(st);vec2 f=st-i;vec4 wx=w4(f.x);vec4 wy=w4(f.y);
    vec4 s=wy.x*ligne(i,-1.,wx)+wy.y*ligne(i,0.,wx)+wy.z*ligne(i,1.,wx)+wy.w*ligne(i,2.,wx);
    c=clamp(s.rgb,0.,1.);
    if(uWm.z>0.){float r=distance(p,uWm.xy)/uWm.z;if(r<1.){
      vec2 dir=(p-uWm.xy)/max(distance(p,uWm.xy),1e-3);vec3 acc=vec3(0.);float ws=0.;
      for(int k=0;k<16;k++){float a=float(k)*.39269908;vec2 rd=vec2(cos(a),sin(a));
        vec2 tq=(uWm.xy+rd*uWm.z*1.12-uImg.xy)/uImg.zw*uTexSize;float w=pow(1.+dot(dir,rd)*r,3.)+.02;
        acc+=tx(floor(tq)).rgb*w;ws+=w;}
      c=mix(acc/ws,c,smoothstep(.74,1.,r));}}
  }
  for(int k=0;k<4;k++){vec4 F=uFades[k];if(F.z!=0.){float d=((F.x<.5?p.x:p.y)-F.y)/F.z;if(d>=0.&&d<=1.)c=mix(c,uFilm,(1.-d)*(1.-d));}}
  gl_FragColor=vec4(c,1.);
}`;

  function creerRenduGL(canvas, onPerte, onRetour) {
    let gl;
    try {
      gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
    } catch { gl = null; }
    if (!gl) return null;
    const sh = (type, src) => {
      const o = gl.createShader(type);
      gl.shaderSource(o, src);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      return o;
    };
    let U, texBmp = null, texW = 0, texH = 0;
    function init() {
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, SHADER_V));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, SHADER_F));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const a = gl.getAttribLocation(prog, 'a');
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
      U = {};
      for (const n of ['uTex', 'uTexSize', 'uImg', 'uRes', 'uFilm', 'uFades', 'uWm']) U[n] = gl.getUniformLocation(prog, n);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.uniform1i(U.uTex, 0);
      gl.uniform3f(U.uFilm, FILM_RGB[0] / 255, FILM_RGB[1] / 255, FILM_RGB[2] / 255);
      texBmp = null; texW = 0; texH = 0;
    }
    try { init(); } catch (e) { log('warn', '[film] WebGL indisponible :', e.message); return null; }
    let perdu = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); perdu = true; onPerte?.(); });
    canvas.addEventListener('webglcontextrestored', () => { try { init(); perdu = false; onRetour?.(); } catch {} });
    const F = new Float32Array(16);
    return {
      peindre(bmp, pw, ph, ox, oy, dw, dh, fades, wm) {
        if (perdu || gl.isContextLost()) return false;
        gl.viewport(0, 0, pw, ph);
        if (bmp !== texBmp) {
          if (bmp.width === texW && bmp.height === texH) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
          else { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp); texW = bmp.width; texH = bmp.height; }
          texBmp = bmp;
        }
        gl.uniform2f(U.uTexSize, bmp.width, bmp.height);
        gl.uniform4f(U.uImg, ox, oy, dw, dh);
        gl.uniform2f(U.uRes, pw, ph);
        F.fill(0);
        fades.slice(0, 4).forEach((f, k) => { F[k * 4] = f[0]; F[k * 4 + 1] = f[1]; F[k * 4 + 2] = f[2]; });
        gl.uniform4fv(U.uFades, F);
        gl.uniform3f(U.uWm, wm ? wm[0] : 0, wm ? wm[1] : 0, wm ? wm[2] : 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        return true;
      },
    };
  }

  // ---------------------------------------------------------------- État du moteur
  let canvas = null, GL = null, ctx = null;
  let C = null;                 // configuration (init)
  const G = { cssW: 0, cssH: 0, dpr: 1, pw: 1, ph: 1, mobile: false };
  let jeu = null, ancien = null;
  let cur = 1, fut = 1, sens = 1;
  let affiche = { cle: '', i: 0, v: -1 };
  let version = 0;
  let pret = false;
  let critique = null;
  let dernierAvance = -1;
  let premiere = false;
  let tache = 0;
  const cout = { n: 0, total: 0, max: 0 };
  let geo = null;

  const focale = (i) => {
    const f = C.focales;
    for (let k = 0; k < f.length - 1; k++) {
      const [a, xa] = f[k];
      const [b, xb] = f[k + 1];
      if (i >= a && i <= b) return xa + ((xb - xa) * (i - a)) / (b - a || 1);
    }
    return i < f[0][0] ? f[0][1] : f[f.length - 1][1];
  };
  // Sur mobile (portrait), le plein écran prime : « cover » sans plafond (≈ 1,3–1,9×).
  function taille(j) {
    const cover = Math.max(G.pw / j.w, G.ph / j.h);
    const s = G.mobile ? cover : Math.min(cover, ECHELLE_MAX);
    return { s, dw: Math.round(j.w * s), dh: Math.round(j.h * s) };
  }
  // WebGL : décodage à la taille native (le shader met à l'échelle), sauf forte réduction.
  // 2D : décodage à la taille affichée (le dessin est une simple copie).
  function ajuster(j) {
    if (!j) return;
    const t = taille(j);
    if (GL && t.s >= 0.75) j.redimensionner(j.w, j.h);
    else j.redimensionner(t.dw, t.dh);
  }
  function mesurer(m) {
    Object.assign(G, m);
    G.pw = Math.max(1, Math.round(G.cssW * G.dpr));
    G.ph = Math.max(1, Math.round(G.cssH * G.dpr));
    if (canvas.width !== G.pw || canvas.height !== G.ph) { canvas.width = G.pw; canvas.height = G.ph; }
    version++;
  }

  /** La cible si elle est prête, sinon la plus proche ENTRE l'affichée et la cible (jamais en arrière). */
  function choisir(j) {
    if (j.bmps.has(cur)) return cur;
    const a = affiche.cle === j.cle ? affiche.i : 0;
    if (!a || !j.bmps.has(a)) return j.plusProche(cur);
    if (cur > a) { for (let i = cur - 1; i > a; i--) if (j.bmps.has(i)) return i; }
    else { for (let i = cur + 1; i < a; i++) if (j.bmps.has(i)) return i; }
    return a;
  }

  function dessiner(force = false) {
    tache = 0;
    if (!jeu || !canvas) return;
    let j = jeu;
    let i = choisir(j);
    if (!i && ancien) { j = ancien; i = ancien.plusProche(cur); }
    if (!i) return;   // rien de prêt : le canvas garde l'image précédente (jamais d'écran vide)
    if (!force && affiche.cle === j.cle && affiche.i === i && affiche.v === version) return;
    const bmp = j.bmps.get(i);
    const { pw, ph } = G;
    const { dw, dh } = taille(j);
    let ox;
    if (dw <= pw) ox = Math.round((pw - dw) / 2);
    else ox = Math.round(clamp(pw / 2 - (j.cle === 'm' ? 0.5 : focale(i)) * dw, pw - dw, 0));
    const oy = Math.round((ph - dh) / 2);
    const fy = Math.max(6, Math.round(dh * FONDU_BORD));
    const fx = Math.max(6, Math.round(dw * FONDU_BORD));
    const fades = [];
    if (oy > 0.5) fades.push([1, oy, fy]);
    if (oy + dh < ph - 0.5) fades.push([1, oy + dh, -fy]);
    if (ox > 0.5) fades.push([0, ox, fx]);
    if (ox + dw < pw - 0.5) fades.push([0, ox + dw, -fx]);
    // Petit filigrane « AI » d'origine, coin haut gauche (jeux paysage ; le jeu m le recadre)
    let wm = null;
    if (j.cle !== 'm') {
      const r = dw * 0.034, cx = ox + dw * 0.027, cy = oy + dh * 0.052;
      if (cx + r > 0 && cy + r > 0) wm = [cx, cy, r];
    }
    const tP = performance.now();
    if (GL) {
      if (!GL.peindre(bmp, pw, ph, ox, oy, dw, dh, fades, wm)) return;   // contexte perdu : on attend son retour
    } else {
      const rgb = FILM_RGB.join(',');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = `rgb(${rgb})`;
      ctx.fillRect(0, 0, pw, ph);
      ctx.drawImage(bmp, ox, oy, dw, dh);
      for (const [axe, bord, l] of fades) {
        const g = axe ? ctx.createLinearGradient(0, bord, 0, bord + l) : ctx.createLinearGradient(bord, 0, bord + l, 0);
        g.addColorStop(0, `rgba(${rgb},1)`);
        g.addColorStop(0.5, `rgba(${rgb},0.25)`);
        g.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = g;
        if (axe) ctx.fillRect(0, Math.min(bord, bord + l), pw, Math.abs(l));
        else ctx.fillRect(Math.min(bord, bord + l), 0, Math.abs(l), ph);
      }
      if (wm) {   // tampon flouté pris juste à droite du filigrane
        const [cx, cy, r] = wm;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.clip();
        ctx.filter = `blur(${Math.round(r * 0.3)}px)`;
        ctx.drawImage(canvas, cx + r * 1.2, cy - r, r * 2, r * 2, cx - r, cy - r, r * 2, r * 2);
        ctx.restore();
      }
    }
    const dP = performance.now() - tP;
    cout.n++; cout.total += dP; if (dP > cout.max) cout.max = dP;
    affiche = { cle: j.cle, i, v: version };
    geo = { ox, oy, dw, dh };
    if (j === jeu && ancien && jeu.bmps.size) { ancien.detruire(); ancien = null; }
    post({
      type: 'affiche', i, premiere: !premiere, geo, jeu: etatJeu(),
      cout: { n: cout.n, moyen: +(cout.total / cout.n).toFixed(2), max: +cout.max.toFixed(1) },
      rendu: GL ? 'webgl' : '2d',
    });
    premiere = true;
  }
  const etatJeu = () => ({ cle: jeu.cle, ext: jeu.ext, w: jeu.w, h: jeu.h, decodes: jeu.bmps.size, telecharges: jeu.blobs.filter(Boolean).length, capacite: jeu.capacite, msDecode: Math.round(jeu.msDecode) });
  // Statistiques (diagnostic) même sans dessin : au plus deux fois par seconde
  let minuterieStats = 0;
  const stats = () => { if (!minuterieStats) minuterieStats = setTimeout(() => { minuterieStats = 0; if (jeu) post({ type: 'stats', jeu: etatJeu() }); }, 500); };
  const demanderDessin = () => { if (!tache) tache = setTimeout(() => dessiner(), 0); };
  const replanifier = () => jeu?.planifier(cur, fut, sens, affiche.cle === jeu.cle ? affiche.i : 0);

  /** Avancement du chargement : images critiques reçues + 20 images décodées depuis la position. */
  function avancer() {
    if (pret || !jeu) return;
    let recus = jeu.perdues;
    for (const i of critique) if (jeu.blobs[i]) recus++;
    // (fenêtre pleine autour de la position : au départ les 20 premières ; à mi-film, derrière ET devant)
    const nDec = Math.min(PREMIERES, jeu.capacite, jeu.n);
    const dec = Math.min(nDec, jeu.bmps.size);
    const p = clamp((recus + dec) / (critique.size + nDec), 0, 1);
    if (p !== dernierAvance) { dernierAvance = p; post({ type: 'avance', p }); }
  }

  function brancher(j) {
    j.decodeMax = C.decodeMax;
    j.onBlob = (i) => { if (j === jeu) stats(); if (!pret && j === jeu && critique.has(i)) avancer(); };
    j.onBitmap = (i) => {
      if (j !== jeu && j !== ancien) return;
      if (!pret) avancer();
      const a = affiche.i;
      if (affiche.cle !== jeu.cle || i === cur || (cur > a ? i > a && i <= cur : i < a && i >= cur)) demanderDessin();
    };
    ajuster(j);
    j.planifier(cur, fut, sens, 0);
    j.pomper();
  }
  const logJeu = (j) => { const t = taille(j); log('info', '[film] jeu', j.cle, GL ? 'WebGL' : '2D', `${j.w}×${j.h}`, j.ext, `boîte ${G.cssW}×${G.cssH} css, DPR ${G.dpr}`, `affiché ${t.dw}×${t.dh} px (×${t.s.toFixed(3)})`, `fenêtre ${j.capacite} images`, C.worker ? '(worker)' : '(fil principal)'); };
  const nouveauJeu = (cle, ext) => { const j = new Jeu(cle, C.manifest.jeux[cle], C.N, ext, C.budget, C.base, C.pasOrig); j.pomper(); return j; };

  // Image 1 d'abord : elle sert de test de format. Si elle échoue, format suivant.
  async function demarrerJeu(cle) {
    const formats = C.formats[cle];
    for (const e of formats) {
      const j = nouveauJeu(cle, e);
      try {
        const b = await j.attendre(1);
        ajuster(j);
        j.bmps.set(1, await decoder(b, j.cible));
        jeu = j;
        logJeu(j);
        brancher(j);
        avancer();
        dessiner(true);
        return;
      } catch (err) {
        j.detruire();
        log('warn', `[film] ${e.toUpperCase()} indisponible (${err?.message || err})`);
      }
    }
    jeu = nouveauJeu(cle, formats[formats.length - 1]);
    logJeu(jeu);
    brancher(jeu);
  }

  scope.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'init') {
      C = m;
      canvas = m.canvas;
      critique = new Set(m.critique);
      GL = m.film2d ? null : creerRenduGL(canvas, () => { log('warn', '[film] contexte WebGL perdu'); jeu?.reduire(); }, () => { log('info', '[film] contexte WebGL rétabli'); dessiner(true); });
      if (!GL) ctx = canvas.getContext('2d', { alpha: false });
      mesurer(m.taille);
      demarrerJeu(m.cle);
    } else if (m.type === 'taille') {
      if (m.taille.focales) C.focales = m.taille.focales;
      mesurer(m.taille);
      ajuster(jeu);
      dessiner(true);
    } else if (m.type === 'jeu') {
      if (!jeu || m.cle === jeu.cle) return;
      if (ancien) ancien.detruire();
      ancien = jeu;
      ancien.ctrl.abort();
      ancien.blobs = [];          // libère les fichiers de l'ancien jeu (seuls ses bitmaps affichables restent)
      jeu = nouveauJeu(m.cle, C.formats[m.cle][0]);
      jeu.prioriser(cur);
      logJeu(jeu);
      brancher(jeu);
    } else if (m.type === 'pos') {
      cur = m.cur; fut = m.fut; sens = m.sens;
      replanifier();
      dessiner();
    } else if (m.type === 'pret') {
      pret = true;
    } else if (m.type === 'dessiner') {
      dessiner(true);
    }
  };
}

// =============================================================================
//  Lancement du moteur : dans un Worker sur OffscreenCanvas si possible, sinon
//  sur le fil principal (même code). Les messages arrivés avant initFilm sont
//  gardés (dernier état connu).
// =============================================================================
function lancerMoteur(canvas) {
  const etat = { avance: 0, affiche: null, ecouteurs: new Set() };
  const recevoir = (m) => {
    if (m.type === 'log') { (console[m.niveau] || console.log)(...m.args); return; }
    if (m.type === 'avance') etat.avance = m.p;
    if (m.type === 'stats' && etat.affiche) etat.affiche = { ...etat.affiche, jeu: m.jeu };
    if (m.type === 'affiche') {
      if (m.premiere) console.info('[film] première image dessinée', Math.round(performance.now() - t0), 'ms après le module,', Math.round(performance.now()), 'ms après la navigation');
      etat.affiche = m;
    }
    for (const f of etat.ecouteurs) f(m);
  };
  const horsFil = !new URLSearchParams(location.search).has('filmfil') && typeof canvas.transferControlToOffscreen === 'function' && typeof Worker === 'function';
  if (horsFil) {
    try {
      const src = `(${moteurFilm.toString()})(self);`;
      const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      const off = canvas.transferControlToOffscreen();
      w.onmessage = (e) => recevoir(e.data);
      w.onerror = (e) => console.error('[film] worker :', e.message);
      return { etat, worker: true, envoyer: (m, transfert) => w.postMessage(m, transfert || []), toile: off };
    } catch (e) {
      console.warn('[film] Worker indisponible, rendu sur le fil principal :', e.message);
    }
  }
  const scope = { postMessage: (m) => recevoir(m), onmessage: null };
  moteurFilm(scope);
  return { etat, worker: false, envoyer: (m) => scope.onmessage({ data: m }), toile: canvas };
}

// =============================================================================
//  Choix du jeu selon la boîte d'affichage et le DPR
// =============================================================================
/**
 * Le plus petit jeu qui remplit au moins 90 % de la boîte une fois plafonné à
 * 1,1× (bord à bord si son échelle « cover » est ≤ 1,1). Le jeu m (portrait,
 * déjà recadré) d'abord si la boîte est portrait (ratio < 0,9). Sinon, le jeu
 * qui remplit le mieux (à 2 % près, le plus grand). Les jeux absents du
 * manifeste sont simplement ignorés.
 */
export function choisirJeu(jeux, boxW, boxH, dpr, mobile = false) {
  if (mobile && jeux.m) return 'm';   // téléphone en portrait : jeu m en plein écran
  const pw = boxW * dpr;
  const ph = boxH * dpr;
  const couverture = (k) => {
    const s = Math.min(Math.max(pw / jeux[k].w, ph / jeux[k].h), ECHELLE_MAX);
    return (Math.min(jeux[k].w * s, pw) * Math.min(jeux[k].h * s, ph)) / (pw * ph);
  };
  const portrait = boxW / boxH < 0.9;
  if (portrait && jeux.m && couverture('m') >= COUVERTURE_MIN) return 'm';
  const paysage = Object.keys(jeux).filter((k) => k !== 'm' && jeux[k]?.w).sort((a, b) => jeux[a].w * jeux[a].h - jeux[b].w * jeux[b].h);
  for (const k of paysage) if (couverture(k) >= COUVERTURE_MIN) return k;
  const tous = portrait && jeux.m ? ['m', ...paysage] : paysage;
  let best = tous[tous.length - 1];
  for (const k of tous) if (couverture(k) > couverture(best) + 0.02) best = k;
  return best;
}

// Budget des images décodées : ~80 Mo sur ordinateur (10 images 1920×1000 : 2 derrière,
// 8 devant ; la page sans le film pèse déjà ~67 Mo, objectif < 150 Mo pour l'onglet),
// ~56 Mo si la mémoire est réduite, ~48 Mo sur mobile (13 à 14 images du jeu m).
// Le GPU intégré partage la même mémoire que le reste de la machine.
const memoireReduite = () => !!(navigator.deviceMemory && navigator.deviceMemory <= 4);
const budgetMemoire = () => {
  if (matchMedia('(pointer: coarse)').matches || matchMedia('(max-width: 900px)').matches) return 48 * 1024 * 1024;
  return (memoireReduite() ? 56 : 80) * 1024 * 1024;
};
/** Formats d'un jeu, par ordre de préférence : champ « formats » du manifeste, sinon AVIF puis WebP. */
const formatsDe = (info) => info?.formats || ['avif', 'webp'];

/** fetch JSON avec nouveaux essais (réseau ou serveur momentanément saturé). */
async function lireJSON(url, essais = 4) {
  for (let k = 0; ; k++) {
    try {
      const r = await fetch(url);
      if (!r.ok) { const e = new Error(`HTTP ${r.status}`); e.definitif = r.status === 404; throw e; }
      return await r.json();
    } catch (e) {
      if (k >= essais || e.definitif) throw e;
      await new Promise((ok) => setTimeout(ok, 300 * 2 ** k));
    }
  }
}

/** Images critiques (écran de chargement) : les 20 premières + une originale sur 8 (≈ 37 images à 145 comme à 289). */
const jeuCritique = (n, pasOrig = 1) => { const s = new Set(); for (let i = 1; i <= Math.min(20, n); i++) s.add(i); for (let i = 1; i <= n; i += 8 * pasOrig) s.add(i); return [...s]; };

const mesureCadre = (cadre) => ({
  cssW: cadre.clientWidth, cssH: cadre.clientHeight,
  dpr: Math.min(window.devicePixelRatio || 1, 2),
  mobile: matchMedia('(max-width: 760px) and (orientation: portrait)').matches,
});

// =============================================================================
//  Démarrage anticipé : dès l'évaluation du module (avant que main.js ait chargé
//  les JSON), on lit le manifeste, on choisit le jeu et on lance le moteur.
// =============================================================================
const ANTICIPE = matchMedia('(prefers-reduced-motion: reduce)').matches ? null : (() => {
  const manifest = lireJSON('film/manifest.json');
  const poids = lireJSON('film/poids.json', 1).catch(() => null);
  const moteur = manifest.then((m) => {
    const canvas = document.getElementById('film');
    const cadre = canvas?.parentElement;
    if (!canvas || !cadre?.clientWidth) return null;
    const N = m.images || 145;
    const t = mesureCadre(cadre);
    const cle = choisirJeu(m.jeux, t.cssW, t.cssH, t.dpr, t.mobile);
    const pasOrig = (N - 1) % (BASE_SCENES - 1) === 0 ? (N - 1) / (BASE_SCENES - 1) : 1;
    const formats = Object.fromEntries(Object.keys(m.jeux).map((k) => [k, formatsDe(m.jeux[k])]));
    const mot = lancerMoteur(canvas);
    mot.cle = cle;
    mot.envoyer({
      type: 'init', canvas: mot.toile, base: new URL('.', document.baseURI).href, manifest: m, N, cle, formats,
      focales: [[1, 0.5], [N, 0.5]], budget: budgetMemoire(), decodeMax: memoireReduite() ? 1 : 2,
      critique: jeuCritique(N, pasOrig), pasOrig, worker: mot.worker, taille: t,
      film2d: new URLSearchParams(location.search).has('film2d'),
    }, mot.worker ? [mot.toile] : []);
    return mot;
  }).catch((e) => { console.warn('[film] démarrage anticipé impossible :', e?.message || e); return null; });
  return { manifest, poids, moteur };
})();

// =============================================================================
//  Point d'entrée
// =============================================================================
export async function initFilm(state) {
  const { gsap, ScrollTrigger, SplitText } = window;
  const body = document.body;
  const loader = $('#loader');
  const histoire = $('#histoire');
  const stage = $('#stage');
  const cadre = $('.film-cadre', stage);
  const carte = $('#carte');
  const fixe = $('#histoire-fixe');
  const F = state.data.textes.film;

  if (state.reduced) {
    loader?.remove();
    body.classList.remove('is-loading');
    initReduit(state, { histoire, stage, fixe, carte });
    return;
  }

  // Carte cachée et inerte tant que le film n'est pas fini
  carte.inert = true;
  gsap.set(carte, { autoAlpha: 0 });
  state.lenis?.stop();

  const echec = (e) => {
    console.error('[film] film indisponible', e);
    loader?.remove();
    body.classList.remove('is-loading');
    carte.inert = false;
    gsap.set(carte, { autoAlpha: 1 });
    state.lenis?.start();
  };

  // ------------------------------------------------ Manifeste, poids, moteur
  let manifest, poidsBruts, moteur;
  try {
    [manifest, poidsBruts, moteur] = await Promise.all([ANTICIPE.manifest, ANTICIPE.poids, ANTICIPE.moteur]);
    if (!moteur) throw new Error('moteur non lancé');
  } catch (e) { echec(e); return; }

  const N = manifest.images || 145;
  // Les scènes et focales sont numérotées sur 145 images (textes.json) : conversion vers N
  // (avec images intermédiaires, l'image k devient 2k-1 pour N = 289).
  const conv = (k) => Math.round(1 + ((k - 1) * (N - 1)) / (BASE_SCENES - 1));
  const focales = (F.focale_mobile || [[1, 0.5], [BASE_SCENES, 0.5]]).map(([i, x]) => [conv(i), x]);

  // ------------------------------------------------ Poids : part de défilement de chaque image
  // poids.json : un poids par image (faible sur les images floues). S'il décrit le film à
  // 289 images alors que le manifeste en annonce 145, on prend les images d'origine (2k-1).
  let poids = null;
  if (Array.isArray(poidsBruts)) {
    if (poidsBruts.length === N) poids = poidsBruts.map((v) => Math.max(0.02, +v || 0));
    else if (poidsBruts.length === 2 * N - 1) poids = Array.from({ length: N }, (_, k) => Math.max(0.02, +poidsBruts[2 * k] || 0));
  }
  const W = poids || new Array(N).fill(1);
  const CUM = new Float64Array(N + 1);
  for (let i = 1; i <= N; i++) CUM[i] = CUM[i - 1] + W[i - 1];
  const TOTALW = CUM[N];
  /** Progression du film (0–1) → image, par CDF inverse des poids. */
  const imageDe = (p) => {
    const x = clamp(p, 0, 1) * TOTALW;
    let lo = 1, hi = N;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (CUM[mid] <= x) lo = mid + 1; else hi = mid; }
    return clamp(lo, 1, N);
  };
  /** Image → progression (centre de sa part de défilement). */
  const progressionDe = (i) => (CUM[i - 1] + CUM[i]) / 2 / TOTALW;
  const poidsDe = (i) => (poids ? poids[i - 1] : 1);

  // ------------------------------------------------ État d'affichage (envoyé par le moteur)
  let cur = 1, fut = 1, sens = 1;
  let pret = false;
  const doigt = { pose: false, tactile: false };
  let dernierMouvement = 0;
  let minuterieArret = 0;
  let glisse = false;
  const E = moteur.etat;

  const envoyerTaille = () => moteur.envoyer({ type: 'taille', taille: { ...mesureCadre(cadre), focales } });
  envoyerTaille();
  const envoyerPos = () => moteur.envoyer({ type: 'pos', cur, fut, sens });

  // ------------------------------------------------ Redimensionnement
  let minuterieJeu = 0;
  let cleCourante = moteur.cle;
  const ro = new ResizeObserver(() => {
    envoyerTaille();
    clearTimeout(minuterieJeu);
    minuterieJeu = setTimeout(() => {
      const t = mesureCadre(cadre);
      const cle = choisirJeu(manifest.jeux, t.cssW, t.cssH, t.dpr, t.mobile);
      if (cle !== cleCourante) { cleCourante = cle; moteur.envoyer({ type: 'jeu', cle }); }
    }, 250);
  });

  // ------------------------------------------------ Textes des scènes
  // Révélation nette : les lignes montent d'un masque (aucun flou).
  const SC = { liste: [], fin: null, active: null };
  // Espaces insécables (« 100 % », « ! », « ? »…) : SplitText coupe aussi sur l'insécable, donc
  // le groupe est mis dans un <span class="insec"> que SplitText ne découpe pas (option ignore).
  const echapper = (x) => x.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const typo = (t) => {
    if (t.children.length) return;
    t.innerHTML = echapper(t.textContent)
      .replace(/(\S+)[ \u00a0\u202f]([%:;!?»])/g, '<span class="insec">$1&nbsp;$2</span>')
      .replace(/«[ \u00a0\u202f](\S+)/g, '<span class="insec">«&nbsp;$1</span>');
  };

  function preparerScenes() {
    for (const s of SC.liste) s.splits?.forEach((sp) => sp.revert());
    SC.liste = $$('.scene', stage).map((el) => {
      const zh = $('.scene__zh', el);
      zh?.style.setProperty('--n', [...zh.textContent.trim()].length);
      const s = {
        el, cle: el.dataset.scene,
        debut: conv(+el.dataset.debut || 1), fin: conv(+el.dataset.fin || 1),
        carte: $('.scene__carte', el), eti: $('.etiquette', el), zh, btn: $('.btn', el),
        lignes: [], splits: [], entre: false,
      };
      s.zhSet = zh ? gsap.quickSetter(zh, 'yPercent') : null;
      s.zhH = zh ? zh.offsetHeight : 0;
      $$('[data-split]', el).forEach((t, k) => {
        typo(t);
        s.splits.push(SplitText.create(t, {
          type: 'lines', mask: 'lines', linesClass: 'ligne', autoSplit: true,
          ignore: '.insec',
          onSplit: (self) => {
            s.lignes[k] = self.lines;
            gsap.set(self.lines, { yPercent: s.entre ? 0 : 110 });
          },
        }));
      });
      return s;
    });
    SC.fin = SC.liste.find((s) => s.cle === 'fin');
    for (const s of SC.liste) {
      gsap.set(s.el, { autoAlpha: 0 });
      cacherParties(s);
      if (s.btn) s.btn.tabIndex = -1;
    }
  }
  const lignes = (s) => s.lignes.flat().filter(Boolean);
  function cacherParties(s) {
    gsap.set(lignes(s), { yPercent: 110 });
    if (s.carte) gsap.set(s.carte, { opacity: 0, y: 18 });
    if (s.eti) gsap.set(s.eti, { opacity: 0 });
    if (s.zh) gsap.set(s.zh, { opacity: 0, y: 24 });
    if (s.btn) gsap.set(s.btn, { opacity: 0, y: 10 });
  }
  const parties = (s) => [s.el, s.carte, s.eti, s.zh, s.btn, ...lignes(s)].filter(Boolean);

  function entrer(s) {
    s.el.classList.add('est-active');
    if (s.btn) s.btn.tabIndex = 0;
    if (s.entre) { gsap.killTweensOf(s.el); gsap.to(s.el, { autoAlpha: 1, duration: 0.25, ease: 'power2.out' }); return; }
    gsap.killTweensOf(parties(s));
    s.entre = true;
    gsap.set(s.el, { autoAlpha: 1 });
    if (s.carte) gsap.to(s.carte, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out' });
    if (s.eti) gsap.to(s.eti, { opacity: 1, duration: 0.5, ease: 'power2.out', delay: 0.1 });
    gsap.to(lignes(s), { yPercent: 0, duration: 0.85, ease: 'expo.out', stagger: 0.07, delay: 0.12 });
    if (s.zh) gsap.to(s.zh, { opacity: 1, y: 0, duration: 0.9, ease: 'expo.out', delay: 0.05 });
    if (s.btn) gsap.to(s.btn, { opacity: 1, y: 0, duration: 0.6, ease: 'expo.out', delay: 0.35 });
  }
  function sortir(s) {
    gsap.killTweensOf(parties(s));
    s.el.classList.remove('est-active');
    if (s.btn) s.btn.tabIndex = -1;
    gsap.to(s.el, {
      autoAlpha: 0, duration: 0.3, ease: 'power2.in',
      onComplete: () => { s.entre = false; cacherParties(s); },
    });
  }

  // ------------------------------------------------ Timeline unique scrubée
  const D = LONGUEUR;
  const TOTAL = D.film + D.transition + D.tenue;
  const hauteur = () => stage.clientHeight || window.innerHeight;
  const plan = $('.carte__plan', carte);
  const defiler = $('.film__defiler', stage);

  const tl = gsap.timeline({
    defaults: { ease: 'none' },
    scrollTrigger: {
      trigger: stage,
      start: 'top top',
      end: () => '+=' + Math.round((hauteur() * TOTAL) / 100),
      pin: true,
      scrub: SCRUB,
      anticipatePin: 1,
      invalidateOnRefresh: true,
      // Pendant le film : pas de grain en mode de fusion ni de flou d'arrière-plan sur la
      // navigation (recomposés à chaque image sur un GPU intégré). Voir film.css.
      onToggle: (self) => body.classList.toggle('film-en-cours', self.isActive),
    },
    onUpdate: () => majEtat(),
  });
  tl.to({}, { duration: D.film }, 0);
  // Transition : la dernière image se réduit (coins qui s'arrondissent) et s'efface,
  // la carte arrive en léger dézoom.
  const T0 = D.film;
  const DT = D.transition;
  tl.fromTo(cadre, { scale: 1, borderRadius: 0 }, { scale: 0.86, borderRadius: 24, duration: DT, ease: 'power1.inOut' }, T0);
  tl.fromTo(cadre, { opacity: 1 }, { opacity: 0, duration: DT * 0.6, ease: 'power1.in' }, T0 + DT * 0.3);
  tl.fromTo(carte, { autoAlpha: 0 }, { autoAlpha: 1, duration: DT * 0.7, ease: 'power1.out' }, T0 + DT * 0.3);
  if (plan) tl.fromTo(plan, { scale: 1.08 }, { scale: 1, duration: DT * 0.7, ease: 'power2.out' }, T0 + DT * 0.3);
  tl.to({}, { duration: D.tenue }, T0 + DT);

  const st = tl.scrollTrigger;
  const FIN_SCENE = T0 + DT * 0.42;
  const CARTE_VISIBLE = T0 + DT * (0.3 + 0.7 * 0.8);
  let carteVisible = false;
  let defilerVisible = true;
  let defilerParti = false;
  let rafTextes = 0;

  const image = (t) => imageDe(t / D.film);
  /** Position de défilement → temps de la timeline. */
  const tempsDe = (y) => clamp((y - st.start) / (st.end - st.start || 1), 0, 1) * TOTAL;
  /** Image → position de défilement (centre de l'image). */
  const scrollDe = (i) => st.start + ((progressionDe(i) * D.film) / TOTAL) * (st.end - st.start);
  function imageFuture() {
    return image(tempsDe(state.lenis ? state.lenis.targetScroll : st.scroll()));
  }

  // Profondeur au défilement : pendant sa durée, chaque scène monte de 2×PARA px (propriété
  // CSS translate, composée sans conflit avec les animations GSAP) ; son grand caractère
  // ne fait que 45 % du chemin (yPercent, indépendant de y). Écritures seules, aucune lecture.
  const PARA = matchMedia('(max-width: 760px)').matches ? 14 : 34;
  function parallaxe(t) {
    const x = clamp(t / D.film, 0, 1) * TOTALW;
    for (const s of SC.liste) {
      if (s.cle === 'fin') continue;
      const a = CUM[s.debut - 1], b = CUM[s.fin];
      const k = clamp((x - a) / (b - a || 1), -0.15, 1.15);
      const v = Math.round((0.5 - k) * 2 * PARA * 2) / 2;
      if (v === s.para) continue;
      s.para = v;
      s.el.style.translate = `0 ${v}px`;
      if (s.zhSet && s.zhH) s.zhSet((-v * 0.55 / s.zhH) * 100);
    }
  }
  function majEtat() {
    dernierMouvement = performance.now();
    const t = tl.time();
    parallaxe(t);
    const f = image(t);
    const fu = imageFuture();
    if (f !== cur || fu !== fut) {
      if (f !== cur) sens = f > cur ? 1 : -1;
      else if (fu !== f) sens = fu > f ? 1 : -1;
      cur = f;
      fut = fu;
      envoyerPos();
    }
    if (pret && !rafTextes) rafTextes = requestAnimationFrame(majTextes);
    // Arrêt sur une image floue : glissement vers la plus proche image nette
    if (pret && poids) { clearTimeout(minuterieArret); minuterieArret = setTimeout(verifierArret, doigt.tactile ? 320 : 150); }
  }

  // ------------------------------------------------ Jamais figé sur une image floue
  // Tactile : on ne glisse jamais doigt posé ni pendant l'inertie (le délai d'arrêt est plus
  // long et repart à chaque mouvement) ; un nouveau contact annule un glissement en cours.
  window.addEventListener('touchstart', () => {
    doigt.pose = true; doigt.tactile = true;
    if (glisse && state.lenis) { state.lenis.scrollTo(window.scrollY, { immediate: true, force: true }); glisse = false; }
  }, { passive: true });
  const lever = () => { doigt.pose = false; clearTimeout(minuterieArret); minuterieArret = setTimeout(verifierArret, 320); };
  window.addEventListener('touchend', lever, { passive: true });
  window.addEventListener('touchcancel', lever, { passive: true });
  function verifierArret() {
    const L = state.lenis;
    if (!L || doigt.pose || glisse) return;
    if (L.isScrolling && L.isScrolling !== 'native') return;   // animation Lenis en cours
    if (L.isScrolling === 'native' && performance.now() - dernierMouvement < 250) return;
    const t = tl.time();
    if (t >= D.film) return;
    const i = image(t);
    if (poidsDe(i) >= FLOUE) return;
    const ici = window.scrollY;
    const cand = [];
    for (const d of [1, -1]) {
      for (let j = i + d; j >= 1 && j <= N; j += d) {
        if (poidsDe(j) >= NETTE) { cand.push({ j, d, dist: Math.abs(scrollDe(j) - ici) }); break; }
      }
    }
    const max = window.innerHeight * 0.5;
    const ok = cand.filter((c) => c.dist <= max).sort((a, b) => a.dist - b.dist);
    if (!ok.length) return;
    // À distance comparable (moins de 25 % d'écart), on suit le sens du dernier mouvement
    let c = ok[0];
    if (ok[1] && ok[1].d === sens && ok[1].dist <= ok[0].dist * 1.25) c = ok[1];
    glisse = true;
    L.scrollTo(scrollDe(c.j), { duration: 0.35, force: true, onComplete: () => { glisse = false; } });
    setTimeout(() => { glisse = false; }, 600);
  }

  function majTextes() {
    rafTextes = 0;
    const t = tl.time();
    const f = cur;
    let cible = null;
    if (f >= N && t < FIN_SCENE) cible = SC.fin;
    else if (t < D.film) cible = SC.liste.find((s) => s.cle !== 'fin' && f >= s.debut && f <= s.fin) || null;
    if (cible !== SC.active) {
      if (SC.active) sortir(SC.active);
      if (cible) entrer(cible);
      SC.active = cible;
    }
    const y = state.lenis ? state.lenis.scroll : window.scrollY;
    if (y - st.start > 12) defilerParti = true;
    const dv = !defilerParti && t < D.film;
    if (defiler && dv !== defilerVisible) { defilerVisible = dv; defiler.classList.toggle('est-cache', !dv); }
    const vis = t >= CARTE_VISIBLE;
    if (vis !== carteVisible) {
      carteVisible = vis;
      carte.inert = !vis;
      document.dispatchEvent(new CustomEvent('rne:carte', { detail: { visible: vis } }));
    }
  }

  // Aucune avance automatique : après un rafraîchissement (chargement, retour sur
  // une page déjà défilée, redimensionnement), la timeline saute directement à la
  // position du défilement au lieu de « jouer » les images jusqu'à elle.
  const caler = () => {
    for (const s of SC.liste) { s.zhH = s.zh ? s.zh.offsetHeight : 0; s.para = undefined; }   // (lecture hors du défilement)
    st.getTween?.()?.progress(1);
    majEtat();
  };
  ScrollTrigger.addEventListener('refresh', caler);

  // ------------------------------------------------ Changement de langue
  document.addEventListener('rne:langue', () => {
    for (const s of SC.liste) gsap.killTweensOf(parties(s));
    preparerScenes();
    SC.active = null;
    if (pret) requestAnimationFrame(() => requestAnimationFrame(majTextes));
  });

  // ------------------------------------------------ Écran de chargement
  // Le ravioli se plie au rythme du vrai chargement (avancement calculé par le moteur :
  // images critiques reçues, puis 20 images décodées depuis la position de départ).
  const prog = { p: 0 };
  const pct = $('#loader-pct');
  const haut = $('.ravioli__haut', loader);
  const plis = $('.ravioli__plis', loader);
  const nomZh = $$('.loader__nom i', loader || document.createElement('div'));   // 东北饺子王, un caractère tous les 20 %
  const bas = $('.ravioli__bas', loader);   // dessous doré : n'apparaît qu'une fois la pâte refermée
  const longPlis = plis?.getTotalLength?.() || 300;
  if (plis) { plis.style.strokeDasharray = `${longPlis}`; plis.style.strokeDashoffset = `${longPlis}`; }
  if (haut) gsap.set(haut, { scaleY: -1, svgOrigin: '80 70' });
  let pctAffiche = -1;
  let sortieLancee = false;
  const easePliage = gsap.parseEase('power2.inOut');

  function rendreLoader() {
    const p = prog.p;
    const n = Math.round(p * 100);
    if (n !== pctAffiche && pct) { pctAffiche = n; pct.textContent = n; }
    if (haut) gsap.set(haut, { scaleY: -1 + 2 * easePliage(clamp(p / 0.75, 0, 1)) });
    if (bas) bas.style.opacity = clamp((p - 0.68) / 0.12, 0, 1);
    if (plis) plis.style.strokeDashoffset = `${longPlis * (1 - clamp((p - 0.6) / 0.4, 0, 1))}`;
    nomZh.forEach((c, k) => { c.style.transform = `translateY(${(105 * (1 - easePliage(clamp((p - k * 0.17) / 0.22, 0, 1)))).toFixed(1)}%)`; });
  }
  function majLoader() {
    if (sortieLancee) return;
    const reel = E.avance;
    if (reel >= 1 && E.affiche) { sortieLoader(); return; }
    gsap.to(prog, { p: Math.min(reel, 0.99), duration: 0.4, ease: 'power2.out', overwrite: true, onUpdate: rendreLoader });
  }
  E.ecouteurs.add((m) => {
    if (m.type === 'avance' || (m.type === 'affiche' && m.premiere)) majLoader();
  });
  rendreLoader();
  window.__testLoader = (v) => { gsap.killTweensOf(prog); prog.p = v; rendreLoader(); };   // vérification visuelle
  const gardeFou = setTimeout(() => { console.warn('[film] chargement long : sortie forcée'); sortieLoader(); }, GARDE_FOU_MS);

  // Séquence d'ouverture (≈ 2,1 s, le défilement est rendu dès ≈ 50 ms) :
  //   0,00 s  le ravioli finit de se plier
  //   0,20 s  il pivote et monte ; le pourcentage, la légende et 东北饺子王 glissent sous leur masque
  //   0,50 s  l'écran crème se lève, bord inférieur courbe (clip-path ellipse), sur la 1re image
  //   0,60 s  la 1re image passe de 1,08 à 1 et de l'opacité 0,35 à 1 (aucun flou animé)
  //   0,95 s  la barre de navigation descend ; la 1re carte de scène monte ligne par ligne
  //   1,10 s  logo, liens, langues puis Réserver en cascade ; 1,45 s indication de défilement
  function sortieLoader() {
    if (sortieLancee) return;
    sortieLancee = true;
    clearTimeout(gardeFou);
    moteur.envoyer({ type: 'dessiner' });
    const tSortie = performance.now();
    const libre = () => {
      state.lenis?.start();
      ScrollTrigger.refresh();   // → caler() : aucune image ne « joue » toute seule
      const ms = Math.round(performance.now() - tSortie);
      window.__film = { ...(window.__film || {}), defilableApres: ms };
      console.info('[film] défilement possible', ms, 'ms après la fin du chargement');
    };
    const fin = () => {
      pret = true;
      moteur.envoyer({ type: 'pret' });
      majEtat();
    };
    if (!loader) { body.classList.remove('is-loading'); libre(); fin(); return; }
    gsap.killTweensOf(prog);
    const html = document.documentElement;
    const nav = $('#nav');
    const navParts = nav ? [$('.nav__logo', nav), ...$$('.nav__liens a', nav), $('.langues', nav), $('.nav__burger', nav), $('[data-choix="reserver"]', nav)]
      .filter((e) => e && e.offsetParent !== null) : [];
    const toile = $('#film');
    const defParts = defiler ? [defiler] : [];   // opacité seulement (sa position utilise la propriété translate)
    const hPct = ($('.loader__pct', loader)?.offsetHeight || 60) * 1.25;
    html.classList.add('intro');
    if (toile) gsap.set(toile, { scale: 1.08, opacity: 0.35, transformOrigin: '50% 50%' });
    if (nav) gsap.set(nav, { yPercent: -170, opacity: 1 });
    gsap.set(navParts, { opacity: 0, y: -10 });
    gsap.set(defParts, { opacity: 0 });
    gsap.timeline({ defaults: { ease: 'expo.out' } })
      .to(prog, { p: 1, duration: 0.25, ease: 'power2.out', onUpdate: rendreLoader }, 0)
      .add(libre, 0.05)
      .to($('.loader__ravioli', loader), { rotation: -12, yPercent: -40, opacity: 0, duration: 0.55, ease: 'power3.in' }, 0.2)
      .to($$('.loader__pct > *', loader), { y: -hPct, duration: 0.42, ease: 'power3.in', stagger: 0.05 }, 0.2)
      .to($('.loader__label', loader), { y: -14, opacity: 0, duration: 0.35, ease: 'power3.in' }, 0.26)
      .to(nomZh, { yPercent: -105, duration: 0.5, ease: 'power3.in', stagger: 0.05, overwrite: true }, 0.24)
      .add(() => {
        body.classList.remove('is-loading');
        const ms = Math.round(performance.now());
        window.__film = { ...(window.__film || {}), imageVisible: ms };
        console.info('[film] première image visible (rideau)', ms, 'ms après la navigation');
      }, 0.5)
      .fromTo(loader, { clipPath: 'ellipse(150% 165% at 50% 0%)' }, { clipPath: 'ellipse(150% 0% at 50% 0%)', duration: 1.05, ease: 'expo.inOut' }, 0.5)
      .to(toile, { scale: 1, opacity: 1, duration: 1.6 }, 0.6)
      .add(fin, 0.95)
      .to(nav, { yPercent: 0, duration: 1.1 }, 0.95)
      .to(navParts, { opacity: 1, y: 0, duration: 0.7, stagger: 0.07 }, 1.1)
      .to(defParts, { opacity: 1, duration: 0.8 }, 1.45)
      .add(() => {
        loader.remove();
        const ms = Math.round(performance.now());
        window.__film = { ...(window.__film || {}), sortieLoader: ms };
        console.info('[film] écran de chargement terminé', ms, 'ms après la navigation');
      }, 1.6)
      .add(() => {
        gsap.set([nav, ...navParts, toile].filter(Boolean), { clearProps: 'transform,opacity,translate,rotate,scale' });
        gsap.set(defParts, { clearProps: 'opacity' });
        html.classList.remove('intro');
      }, 2.25);
  }

  // ------------------------------------------------ Démarrage
  preparerScenes();
  majEtat();
  envoyerPos();
  ro.observe(cadre);
  majLoader();
  window.__film = {
    ...(window.__film || {}),
    dessinee: () => E.affiche?.i || 0, geo: () => E.affiche?.geo || null, cout: () => E.affiche?.cout || null,
    cur: () => cur, fut: () => fut, rendu: () => (E.affiche ? E.affiche.rendu + (moteur.worker ? ' (worker)' : '') : null),
    jeu: () => E.affiche?.jeu || null, image: (p) => imageDe(p), scrollDe, poids: () => !!poids, N,
    st, tl,
  };
}

// =============================================================================
//  prefers-reduced-motion : pas de pin ni de canvas, images clés fixes
// =============================================================================
function initReduit(state, { histoire, stage, fixe, carte }) {
  document.documentElement.classList.add('reduit');
  carte.inert = false;
  if (fixe && stage && fixe.nextElementSibling !== stage) histoire.insertBefore(fixe, stage);
  const esc = (s) => String(s ?? '').replace(/ ([%:;!?»])/g, ' $1').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function remplir() {
    const lang = state.lang;
    const T = state.data.textes;
    const F = T.film;
    const ch = T.chapitres[lang] || T.chapitres.fr;   // (les chapitres sont rangés sous « zh », les scènes sous « zh-Hans »)
    // en chinois, le caractère décoratif répète le nom du chapitre : on ne l'ajoute pas
    const zh = (c) => (c && lang !== 'zh' ? ` · <span class="zh" lang="zh-Hans">${esc(c)}</span>` : '');
    const img = (cle, alt) => `<picture class="hf__img">
        <source type="image/avif" srcset="img/stills/${cle}-1100.avif 1x, img/stills/${cle}-2200.avif 2x">
        <img src="img/stills/${cle}-1100.webp" srcset="img/stills/${cle}-1100.webp 1x, img/stills/${cle}-2200.webp 2x" width="1100" height="619" alt="${esc(alt)}" loading="lazy" decoding="async">
      </picture>`;
    const scenes = F.scenes.map((s) => `<li class="hf__scene">
        ${img(s.cle, bloc(s, lang).titre)}
        <div class="hf__texte">
          <p class="etiquette"><span>0${s.chapitre}</span> ${esc(ch[s.chapitre - 1])}${zh(s.zh)}</p>
          <h2 class="hf__titre">${esc(bloc(s, lang).titre)}</h2>
          ${bloc(s, lang).texte ? `<p class="hf__para">${esc(bloc(s, lang).texte)}</p>` : ''}
        </div>
      </li>`).join('');
    const f = F.fin;
    const fl = bloc(f, lang);
    fixe.innerHTML = `<ol class="hf">${scenes}</ol>
      <div class="hf__fin">
        <p class="etiquette"><span>05</span> ${esc(ch[4])}${zh(f.zh)}</p>
        <h2 class="hf__titre">${esc(fl.titre)}</h2>
        <p class="hf__para">${esc(fl.texte)}</p>
        <a class="btn btn--rouge" href="#adresses">${esc(fl.bouton)}</a>
      </div>`;
  }
  fixe.hidden = false;
  remplir();
  document.addEventListener('rne:langue', remplir);
  document.dispatchEvent(new CustomEvent('rne:carte', { detail: { visible: true } }));
}
