// =============================================================================
//  Carte de Paris (fin du film, plein écran) + section « Nos adresses ».
//  - Plan en « cover » sur tout le stage ; le conteneur des épingles suit exactement la
//    boîte de l'image recadrée (positions en %). Le recadrage garde toujours les 5 pagodes
//    visibles (sous la nav sur ordinateur, au-dessus du carrousel sur mobile) et ne dépasse
//    jamais ~1,1× la définition de l'image : au-delà, l'image fond dans --film.
//  - Épingles qui tombent une par une au PREMIER `rne:carte` visible, puis lignes
//    pointillées Belleville → les 4 autres (tracé, puis pointillés qui marchent).
//  - Ordinateur : fiche flottante placée dans une zone sans épingle ; Échap / clic dehors.
//  - Mobile (et tablette en portrait) : carrousel de fiches sous le plan.
//  - Bascule Carte / Liste.
//  - Nos adresses : sélecteur + un panneau (ordinateur), accordéon (mobile).
//  Écouteurs par délégation (#carte, #adresses, document) : après un changement de langue
//  on ré-applique seulement l'état (rne:langue).
// =============================================================================

const MQ_MOBILE = '(max-width: 760px), (max-width: 1100px) and (orientation: portrait)';
const PREMIERE = 'belleville';
const RATIO = 1672 / 941;
const SRC_MAX = 3344; // largeur de img/carte-paris-3344

export function initCarte(state) {
  const carte = document.getElementById('carte');
  const adresses = document.getElementById('adresses');
  if (!carte) return;
  const { gsap, ScrollTrigger } = window;
  const $ = (s, r = carte) => r.querySelector(s);
  const $$ = (s, r = carte) => [...r.querySelectorAll(s)];
  const fichesEl = () => $('#fiches');
  const ficheDe = (cle) => document.getElementById(`fiche-${cle}`);
  const positions = () => state.data?.textes?.carte_positions || {};

  const mq = matchMedia(MQ_MOBILE);
  let mobile = mq.matches;
  let vue = 'carte';
  let ouverte = null;      // fiche ouverte (ordinateur)
  let actif = null;        // fiche visible dans le carrousel (mobile)
  let declencheur = null;  // élément qui a ouvert la fiche (pour lui rendre le focus)
  let posees = !!state.reduced || !gsap;
  let tlChute = null;

  // ------------------------------------------------------------ Cadrage du plan (cover)
  const vueCarte = $('.carte__vue--carte');
  const plan = $('.carte__plan');
  const svg = $('.carte__lignes');
  const navEspace = () => parseFloat(getComputedStyle(carte).getPropertyValue('--nav-espace')) || 88;

  function cadrer() {
    if (!vueCarte || !plan) return;
    const zw = vueCarte.clientWidth, zh = vueCarte.clientHeight;
    if (!zw || !zh) return;
    const P = Object.entries(positions()).filter(([k, v]) => k !== '_lisezmoi' && Array.isArray(v)).map(([, v]) => [v[0] / 100, v[1] / 100]);
    if (!P.length) return;
    const xs = P.map((p) => p[0]), ys = P.map((p) => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // marges autour des épingles (corps de l'épingle au-dessus de la pointe, étiquette au survol)
    const padX = mobile ? 26 : 70;
    const padT = mobile ? 40 : navEspace() + 56;
    const padB = mobile ? 14 : 40;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    let W = Math.max(zw, zh * RATIO);                      // cover
    W = Math.min(W, (SRC_MAX * 1.1) / dpr);                // jamais plus de ~1,1× la source
    W = Math.min(W, (zw - 2 * padX) / (x1 - x0));          // les 5 pagodes tiennent en largeur
    W = Math.min(W, ((zh - padT - padB) / (y1 - y0)) * RATIO); // … et en hauteur
    const H = W / RATIO;
    // focale : centre si l'image déborde, puis contraintes « épingles visibles »
    let L = mobile ? zw / 2 - ((x0 + x1) / 2) * W : (zw - W) / 2;
    let T = (zh - H) / 2;
    if (W >= zw) L = Math.min(0, Math.max(zw - W, L));
    if (H >= zh) T = Math.min(0, Math.max(zh - H, T));
    L = Math.min(Math.max(L, padX - x0 * W), zw - padX - x1 * W);
    T = Math.min(Math.max(T, padT - y0 * H), zh - padB - y1 * H);
    Object.assign(plan.style, { left: `${L.toFixed(1)}px`, top: `${T.toFixed(1)}px`, width: `${W.toFixed(1)}px`, height: `${H.toFixed(1)}px`, margin: '0' });
    if (svg) svg.style.setProperty('--k', (1672 / W).toFixed(3));
    if (ouverte && !mobile) placerFiche();
  }
  if (vueCarte && 'ResizeObserver' in window) new ResizeObserver(() => cadrer()).observe(vueCarte);

  // ------------------------------------------------------------ Chute des épingles
  const pinsOrdonnees = () => {
    const p = $$('.pin');
    return [...p.filter((x) => x.dataset.resto === PREMIERE), ...p.filter((x) => x.dataset.resto !== PREMIERE)];
  };

  function cacher() {
    if (posees) return;
    gsap.set($$('.pin__corps'), { y: -96, opacity: 0, scaleX: 1, scaleY: 1, transformOrigin: '50% 100%' });
    gsap.set($$('.pin__ombre'), { scaleX: 0.2, opacity: 0 });
    gsap.set($$('.ligne__trace'), { strokeDashoffset: 1 });
  }

  function poserTout() {
    posees = true;
    tlChute?.kill();
    tlChute = null;
    if (!gsap) return;
    gsap.set($$('.pin__corps'), { clearProps: 'transform,opacity' });
    gsap.set($$('.pin__ombre'), { clearProps: 'transform,opacity' });
    gsap.set($$('.ligne__trace'), { clearProps: 'strokeDashoffset' });
  }

  function chute() {
    if (posees) return;
    posees = true;
    const tl = gsap.timeline({ onComplete: () => { tlChute = null; } });
    tlChute = tl;
    pinsOrdonnees().forEach((pin, i) => {
      const corps = pin.querySelector('.pin__corps');
      const ombre = pin.querySelector('.pin__ombre');
      const t = i === 0 ? 0 : 0.5 + (i - 1) * 0.12; // Belleville d'abord, puis les 4 autres
      tl.fromTo(corps, { y: -96, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'power2.in' }, t)
        .fromTo(ombre, { scaleX: 0.2, opacity: 0 }, { scaleX: 0.9, opacity: 0.7, duration: 0.5, ease: 'power2.in' }, t)
        // impact : l'épingle s'écrase un peu, l'ombre s'élargit
        .to(corps, { scaleX: 1.14, scaleY: 0.84, duration: 0.08, ease: 'power1.out' }, t + 0.5)
        .to(ombre, { scaleX: 1.55, opacity: 1, duration: 0.08, ease: 'power1.out' }, t + 0.5)
        // petit rebond doux, puis posée
        .to(corps, { scaleX: 1, scaleY: 1, duration: 0.5, ease: 'back.out(2.4)' }, t + 0.58)
        .to(corps, { y: -10, duration: 0.17, ease: 'power2.out' }, t + 0.58)
        .to(corps, { y: 0, duration: 0.22, ease: 'power2.in' }, t + 0.75)
        .to(ombre, { scaleX: 1, duration: 0.45, ease: 'power2.out' }, t + 0.58);
    });
    // puis les lignes se tracent depuis Belleville
    tl.to($$('.ligne__trace'), { strokeDashoffset: 0, duration: 1.15, ease: 'power2.inOut', stagger: 0.14 }, '>-0.05');
  }

  document.addEventListener('rne:carte', (e) => {
    const visible = !!e.detail?.visible;
    carte.classList.toggle('is-pause', !visible);
    if (visible) { cadrer(); chute(); }
    else if (ouverte) fermer(false);
  });

  // ------------------------------------------------------------ Fiche flottante (ordinateur)
  const inter = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

  /** Place la fiche dans la zone libre (bas droite, bas gauche, haut droite) qui ne cache ni épingle ni en-tête. */
  function placerFiche() {
    const fe = fichesEl();
    const f = ouverte && ficheDe(ouverte);
    if (!fe || !f) return;
    if (mobile || vue !== 'carte') { fe.removeAttribute('style'); return; }
    const C = carte.getBoundingClientRect();
    const fw = f.offsetWidth, fh = f.offsetHeight;
    const m = $('.carte__colonne')?.offsetLeft || 24;
    const top = navEspace();
    const obstacles = $$('.pin').map((p) => {
      const r = p.getBoundingClientRect();
      return { left: r.left - C.left - 8, right: r.right - C.left + 8, top: r.top - C.top - 30, bottom: r.bottom - C.top + 6 };
    });
    const tete = $('.carte__tete')?.getBoundingClientRect();
    if (tete) obstacles.push({ left: tete.left - C.left, right: tete.right - C.left, top: tete.top - C.top, bottom: tete.bottom - C.top });
    const cands = [
      { x: C.width - m - fw, y: C.height - m - fh, o: '100% 100%' },
      { x: m, y: C.height - m - fh, o: '0 100%' },
      { x: C.width - m - fw, y: top, o: '100% 0' },
      { x: (C.width - fw) / 2, y: C.height - m - fh, o: '50% 100%' },
    ].map((c) => {
      const r = { left: c.x, right: c.x + fw, top: c.y, bottom: c.y + fh };
      return { ...c, cout: obstacles.reduce((s, o) => s + inter(r, o), 0) };
    });
    const best = cands.reduce((a, b) => (b.cout < a.cout ? b : a));
    Object.assign(fe.style, { left: `${Math.round(best.x)}px`, top: `${Math.round(Math.max(top, best.y))}px` });
    f.style.transformOrigin = best.o;
  }

  function majEtats() {
    $$('.pin').forEach((p) => {
      const k = p.dataset.resto;
      p.setAttribute('aria-expanded', String(!mobile && k === ouverte));
      p.classList.toggle('is-actif', mobile ? k === actif : k === ouverte);
      if (mobile && k === actif) p.setAttribute('aria-current', 'true');
      else p.removeAttribute('aria-current');
    });
    $$('.liste__item').forEach((b) => {
      const k = b.dataset.resto;
      b.setAttribute('aria-expanded', String(!mobile && k === ouverte));
      b.classList.toggle('is-actif', mobile ? k === actif : k === ouverte);
    });
    $$('.fiche').forEach((f) => {
      const k = f.dataset.resto;
      const ouv = !mobile && k === ouverte;
      f.classList.toggle('is-ouverte', ouv);
      f.classList.toggle('is-actif', mobile && k === actif);
      if (mobile) { f.removeAttribute('role'); f.removeAttribute('aria-modal'); f.removeAttribute('aria-hidden'); f.style.transformOrigin = ''; }
      else { f.setAttribute('role', 'dialog'); f.setAttribute('aria-modal', 'false'); f.setAttribute('aria-hidden', String(!ouv)); }
    });
    const fe = fichesEl();
    if (fe) {
      fe.classList.toggle('fiches--plan', !mobile && vue === 'carte');
      fe.classList.toggle('fiches--cote', !mobile && vue === 'liste');
      if (mobile || vue !== 'carte') fe.removeAttribute('style');
      else if (ouverte) placerFiche();
    }
  }

  function ouvrir(cle, source) {
    if (!posees) poserTout();
    if (mobile) { allerFiche(cle, true); return; }
    if (ouverte === cle) { fermer(true); return; }
    ouverte = cle;
    declencheur = source || null;
    majEtats();
    const f = ficheDe(cle);
    if (f) requestAnimationFrame(() => f.focus({ preventScroll: true }));
  }

  function fermer(rendreFocus = true) {
    if (!ouverte) return;
    ouverte = null;
    majEtats();
    if (rendreFocus && declencheur?.isConnected) declencheur.focus({ preventScroll: true });
    declencheur = null;
  }

  // ------------------------------------------------------------ Carrousel (mobile)
  function allerFiche(cle, smooth) {
    const sc = fichesEl();
    const f = ficheDe(cle);
    if (!sc || !f) return;
    const left = f.offsetLeft - (sc.clientWidth - f.offsetWidth) / 2;
    sc.scrollTo({ left: Math.max(0, left), behavior: smooth && !state.reduced ? 'smooth' : 'auto' });
    actif = cle;
    majEtats();
  }

  let io = null;
  function observerCarrousel() {
    io?.disconnect();
    const sc = fichesEl();
    if (!sc || !('IntersectionObserver' in window)) return;
    io = new IntersectionObserver((entries) => {
      if (!mobile) return;
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
      if (vis && vis.target.dataset.resto !== actif) { actif = vis.target.dataset.resto; majEtats(); }
    }, { root: sc, threshold: [0.6, 0.85] });
    $$('.fiche').forEach((f) => io.observe(f));
  }

  function changerMode() {
    const avant = mobile;
    mobile = mq.matches;
    if (avant === mobile) return;
    if (mobile) { ouverte = null; actif = actif || PREMIERE; }
    majEtats();
    requestAnimationFrame(() => { cadrer(); if (mobile && actif) allerFiche(actif, false); });
  }
  mq.addEventListener?.('change', changerMode);

  // ------------------------------------------------------------ Bascule Carte / Liste
  // Ordinateur : la liste s'affiche dans la colonne de gauche, le plan reste derrière en voile.
  // Mobile : la liste prend la place du plan.
  function basculer(v) {
    if (v === vue) return;
    vue = v;
    $$('.bascule [data-vue]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vue === v)));
    if (!mobile) fermer(false);
    if (!posees && v === 'carte') poserTout();
    const vl = $('.carte__vue--liste');
    carte.classList.toggle('carte--liste', v === 'liste');
    if (vueCarte) vueCarte.inert = v === 'liste';
    majEtats();
    if (v === 'liste') {
      vl.hidden = false;
      if (!state.reduced && gsap) {
        gsap.fromTo(vl, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: 'power2.out', clearProps: 'opacity' });
        gsap.fromTo($$('.liste__item', vl), { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'expo.out', stagger: 0.05, clearProps: 'transform,opacity' });
      }
    } else {
      vl.hidden = true;
      requestAnimationFrame(cadrer);
    }
  }

  // ------------------------------------------------------------ Délégation (carte)
  carte.addEventListener('click', (e) => {
    const t = e.target;
    const x = t.closest('[data-fiche-fermer]');
    if (x) { fermer(true); return; }
    const pin = t.closest('.pin');
    if (pin) { ouvrir(pin.dataset.resto, pin); return; }
    const li = t.closest('.liste__item');
    if (li) { ouvrir(li.dataset.resto, li); return; }
    const b = t.closest('.bascule [data-vue]');
    if (b) basculer(b.dataset.vue);
  });
  // Une épingle reçoit le focus avant d'être tombée (clavier) : on pose tout.
  carte.addEventListener('focusin', (e) => { if (!posees && e.target.closest('.pin')) poserTout(); });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !ouverte || mobile) return;
    if (document.querySelector('dialog[open]')) return; // une fenêtre de choix passe d'abord
    e.preventDefault();
    fermer(true);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!ouverte || mobile) return;
    if (e.target.closest('.fiche, .pin, .liste__item, dialog')) return;
    fermer(false);
  });

  // ------------------------------------------------------------ Nos adresses : sélecteur + panneau
  // Ordinateur : liste à gauche, panneau à droite. Tablette et mobile (mobile.css) : pastilles
  // qui passent à la ligne + le même panneau dessous. Une adresse est toujours ouverte.
  let choisie = null;
  const mqAdr = { matches: false }; // ancien mode accordéon (≤ 1100 px), remplacé par les pastilles

  function choisir(cle, { anime = true, focus = false } = {}) {
    if (!adresses) return;
    const arts = $$('.adresse', adresses);
    const accordeon = mqAdr.matches;
    if (!accordeon && !cle) cle = PREMIERE;
    if (!accordeon && cle === choisie && anime) return; // pastille déjà active : rien à faire
    const avant = choisie;
    choisie = cle;
    arts.forEach((a) => {
      const k = a.dataset.resto;
      const on = k === cle;
      a.classList.toggle('is-ouverte', on);
      a.querySelector('.adresse__choix')?.setAttribute('aria-expanded', String(on));
    });
    if (!anime || state.reduced || !gsap) return;
    const nouveau = cle && adresses.querySelector(`#adresse-${cle}-p`);
    if (!nouveau) return;
    if (accordeon) {
      gsap.fromTo(nouveau, { height: 0, opacity: 0 }, { height: 'auto', opacity: 1, duration: 0.42, ease: 'power3.out', clearProps: 'height,opacity' });
      const ancien = avant && avant !== cle && adresses.querySelector(`#adresse-${avant}-p`);
      if (ancien) { ancien.style.display = 'block'; gsap.fromTo(ancien, { height: ancien.scrollHeight, opacity: 1 }, { height: 0, opacity: 0, duration: 0.32, ease: 'power2.inOut', onComplete: () => gsap.set(ancien, { clearProps: 'all' }) }); }
    } else {
      // ≤ 1100 px (pastilles), .adresse__gauche est en display: contents : on anime le panneau entier
      const cibles = matchMedia('(max-width: 1100px)').matches ? nouveau : nouveau.children;
      gsap.fromTo(cibles, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: 'expo.out', stagger: 0.06, clearProps: 'transform,opacity' });
    }
    if (focus) nouveau.querySelector('.adresse__titre')?.focus?.();
  }

  function reveler() {
    if (!adresses || state.reduced || !gsap || !ScrollTrigger) return;
    const el = [$('.section__tete', adresses), ...$$('.adresse__h', adresses), $('.adresse.is-ouverte .adresse__panneau', adresses)].filter(Boolean);
    gsap.set(el, { y: 26, opacity: 0 });
    ScrollTrigger.create({
      trigger: adresses, start: 'top 78%', once: true,
      onEnter: () => gsap.to(el, { y: 0, opacity: 1, duration: 0.8, ease: 'power3.out', stagger: 0.06, clearProps: 'transform,opacity' }),
    });
  }

  adresses?.addEventListener('click', (e) => {
    const choix = e.target.closest('.adresse__choix');
    if (choix) { choisir(choix.closest('.adresse').dataset.resto); return; }
    const suite = e.target.closest('.adresse__suite');
    if (suite) {
      const box = document.getElementById(suite.getAttribute('aria-controls'));
      if (!box) return;
      const ouvert = box.hidden;
      box.hidden = !ouvert;
      suite.setAttribute('aria-expanded', String(ouvert));
      const ui = state.data.textes.ui[state.lang] || state.data.textes.ui.fr;
      suite.textContent = ouvert ? ui.reduire : ui.lire_suite;
      if (ouvert && !state.reduced && gsap) gsap.fromTo(box, { opacity: 0, y: 8 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power2.out', clearProps: 'transform,opacity' });
      ScrollTrigger?.refresh();
      return;
    }
    // « Voir la carte de cette adresse » : présélectionne l'adresse dans la section « La carte ».
    // Le défilement vers #la-carte est fait par le gestionnaire d'ancres de main.js (Lenis).
    const vc = e.target.closest('a[data-voir-carte]');
    if (vc) document.dispatchEvent(new CustomEvent('rne:voir-carte', { detail: { resto: vc.dataset.voirCarte } }));
  });
  // Ordinateur : flèches haut/bas entre les 5 adresses
  adresses?.addEventListener('keydown', (e) => {
    const b = e.target.closest('.adresse__choix');
    if (!b || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    const all = $$('.adresse__choix', adresses);
    const i = all.indexOf(b) + (e.key === 'ArrowDown' ? 1 : -1);
    if (all[i]) { e.preventDefault(); all[i].focus(); }
  });

  // ------------------------------------------------------------ Langue : les zones ont été re-rendues
  document.addEventListener('rne:langue', () => {
    if (!posees) cacher();
    else if (tlChute) poserTout();
    majEtats();
    observerCarrousel();
    if (mobile && actif) allerFiche(actif, false);
    if (adresses) choisir(choisie, { anime: false });
  });

  // ------------------------------------------------------------ Démarrage
  if (mobile) actif = PREMIERE;
  choisie = adresses?.querySelector('.adresse.is-ouverte')?.dataset.resto || null;
  cacher();
  cadrer();
  majEtats();
  observerCarrousel();
  reveler();
}
