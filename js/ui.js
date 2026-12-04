// =============================================================================
//  Interface : navigation (pilule + menu mobile), fenêtres de choix, Nos plats
//  (apparition + inclinaison 3D), bandeau, réservation, curseur, boutons magnétiques.
//  Tout passe par la délégation d'événements : les zones sont re-rendues au
//  changement de langue (événement « rne:langue »).
// =============================================================================
import { changerLangue, allerA } from './main.js';
import { initMouvements } from './mouvements.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';
const visibles = (els) => els.filter((el) => el.getClientRects().length > 0 && !el.closest('[hidden], [inert]'));

/* ---------------------------------------------------------------- Blocage du défilement */
let blocages = 0;
function bloquer(state) {
  if (blocages++ > 0) return;
  state.lenis?.stop();
  document.documentElement.classList.add('ui-bloque');
}
function debloquer(state) {
  if (blocages === 0 || --blocages > 0) return;
  state.lenis?.start();
  document.documentElement.classList.remove('ui-bloque');
}

/* ---------------------------------------------------------------- Langues */
function initLangues(state) {
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lang]');
    if (!b) return;
    changerLangue(b.dataset.lang);
  });
  const ui = () => state.data.textes.ui;
  const maj = () => $('.nav__logo')?.setAttribute('aria-label', (ui()[state.lang] || ui().fr).logo_retour);
  maj();
  document.addEventListener('rne:langue', maj);
}

/* ---------------------------------------------------------------- Menu mobile */
function initMenu(state) {
  const { gsap } = window;
  const panel = $('#menu-mobile');
  const burger = $('.nav__burger');
  const nav = $('#nav');
  const autour = () => $$('main, footer, #chapitres, .skip');
  let ouvert = false;
  const FERME = 'inset(0% 0% 100% 0% round 0px 0px 40px 40px)';
  const OUVERT = 'inset(0% 0% 0% 0% round 0px 0px 0px 0px)';

  function ouvrir() {
    if (ouvert || !panel) return;
    ouvert = true;
    gsap.killTweensOf(panel);
    panel.hidden = false;
    burger.setAttribute('aria-expanded', 'true');
    document.body.classList.add('menu-ouvert');
    nav.classList.remove('nav--cachee');
    autour().forEach((el) => el.setAttribute('inert', ''));
    bloquer(state);
    if (!state.reduced) {
      gsap.fromTo(panel, { clipPath: FERME }, { clipPath: OUVERT, duration: 0.75, ease: 'expo.out' });
      gsap.fromTo($$('.menu-mobile__num, .menu-mobile__txt', panel), { yPercent: 115 }, { yPercent: 0, duration: 0.85, ease: 'expo.out', stagger: 0.05, delay: 0.1 });
      gsap.fromTo($('.menu-mobile__bas', panel), { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out', delay: 0.28 });
    }
    $('.menu-mobile__liens a', panel)?.focus({ preventScroll: true });
  }

  function fermer({ rendreFocus = true } = {}) {
    if (!ouvert) return;
    ouvert = false;
    burger.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('menu-ouvert');
    autour().forEach((el) => el.removeAttribute('inert'));
    debloquer(state);
    const fin = () => { panel.hidden = true; gsap.set(panel, { clearProps: 'clipPath' }); };
    if (state.reduced) fin();
    else gsap.to(panel, { clipPath: FERME, duration: 0.5, ease: 'power3.inOut', onComplete: fin });
    if (rendreFocus) burger.focus({ preventScroll: true });
  }

  burger?.addEventListener('click', () => (ouvert ? fermer() : ouvrir()));

  // Clic sur un lien du panneau : on ferme AVANT le défilement de main.js (phase de capture),
  // sinon Lenis, encore arrêté, ignorerait le scrollTo.
  document.addEventListener('click', (e) => {
    if (!ouvert) return;
    if (e.target.closest('#menu-mobile a[href^="#"], #nav a[href^="#"]')) fermer({ rendreFocus: false });
  }, true);

  document.addEventListener('keydown', (e) => {
    if (!ouvert) return;
    if (e.key === 'Escape') { e.preventDefault(); fermer(); return; }
    if (e.key !== 'Tab') return;
    // Focus piégé : pilule (logo, Réserver, croix) + panneau
    const f = visibles([...$$(FOCUSABLE, nav), ...$$(FOCUSABLE, panel)]);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    const dest = e.shiftKey ? (i <= 0 ? f[f.length - 1] : f[i - 1]) : (i === -1 || i === f.length - 1 ? f[0] : f[i + 1]);
    e.preventDefault();
    dest.focus();
  });

  matchMedia('(min-width: 861px)').addEventListener('change', (m) => { if (m.matches) fermer({ rendreFocus: false }); });

  return { ouvert: () => ouvert, fermer };
}

/* ---------------------------------------------------------------- Pilule : se cache / revient, lien actif */
function initNav(state, menu) {
  const nav = $('#nav');
  if (!nav) return;
  let cachee = false;
  const regler = (v) => {
    if (v === cachee) return;
    cachee = v;
    nav.classList.toggle('nav--cachee', v);
  };
  const auDefilement = (y, dir) => {
    if (menu.ouvert() || document.querySelector('dialog.choix[open]')) return regler(false);
    // Demande de la cliente : la barre reste fixe et toujours visible, elle ne se cache jamais.
    regler(false);
  };
  if (state.lenis) {
    state.lenis.on('scroll', (l) => auDefilement(l.scroll, l.direction));
  } else {
    let avant = window.scrollY;
    addEventListener('scroll', () => {
      const y = window.scrollY;
      auDefilement(y, Math.sign(y - avant));
      avant = y;
    }, { passive: true });
  }
  // Au clavier, la pilule revient dès qu'elle reçoit le focus
  nav.addEventListener('focusin', () => regler(false));

  // Lien actif : la section qui croise une fine bande au milieu de l'écran
  const ids = ['histoire', 'plats', 'la-carte', 'adresses'];
  const actives = new Set();
  const majLiens = () => {
    const id = ids.find((k) => actives.has(k)) || null;
    $$('.nav__liens a, .menu-mobile__liens a').forEach((a) => {
      const on = id && a.getAttribute('href') === `#${id}`;
      if (on) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
  };
  const io = new IntersectionObserver((entries) => {
    entries.forEach((en) => (en.isIntersecting ? actives.add(en.target.id) : actives.delete(en.target.id)));
    majLiens();
  }, { rootMargin: '-45% 0px -54% 0px' });
  ids.forEach((id) => { const el = document.getElementById(id); if (el) io.observe(el); });
}

/* ---------------------------------------------------------------- Fenêtres (dialog) */
function initDialogs(state, menu) {
  const { gsap } = window;
  const curseur = $('.curseur');
  let declencheur = null;

  function ouvrir(dlg, depuis) {
    if (!dlg || dlg.open) return;
    if (menu.ouvert()) menu.fermer({ rendreFocus: false });
    $$('dialog.choix[open]').forEach((d) => d.close());
    declencheur = depuis || document.activeElement;
    dlg.showModal();
    bloquer(state);
    if (curseur) dlg.appendChild(curseur); // le point reste visible au-dessus de la fenêtre (couche supérieure)
    requestAnimationFrame(() => dlg.classList.add('est-ouvert'));
    const boite = $('.choix__boite', dlg);
    if (!state.reduced) gsap.fromTo(boite, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, ease: 'power3.out', overwrite: true });
  }

  function fermer(dlg) {
    if (!dlg?.open || dlg.dataset.fermeture) return;
    dlg.dataset.fermeture = '1';
    dlg.classList.remove('est-ouvert');
    if (state.reduced) { dlg.close(); return; }
    gsap.to($('.choix__boite', dlg), { y: 12, opacity: 0, duration: 0.28, ease: 'power2.in', overwrite: true, onComplete: () => dlg.close() });
  }

  $$('dialog.choix').forEach((dlg) => {
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); fermer(dlg); }); // Échap
    dlg.addEventListener('close', () => {
      delete dlg.dataset.fermeture;
      dlg.classList.remove('est-ouvert');
      gsap.set($('.choix__boite', dlg), { clearProps: 'transform,opacity' });
      if (curseur && curseur.parentNode === dlg) document.body.appendChild(curseur);
      debloquer(state);
      const d = declencheur;
      declencheur = null;
      if (d && d.isConnected) d.focus({ preventScroll: true });
    });
  });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-choix], [data-dialog]');
    if (t) {
      e.preventDefault();
      // « Voir / Découvrir la carte » : on descend à la section La carte (plus de fenêtre)
      if (t.dataset.choix === 'carte') { menu?.fermer?.({ rendreFocus: false }); allerA('#la-carte'); return; }
      const id = t.dataset.choix ? `choix-${t.dataset.choix}` : `dialog-${t.dataset.dialog}`;
      ouvrir(document.getElementById(id), t);
      return;
    }
    const f = e.target.closest('[data-fermer]');
    if (f) { fermer(f.closest('dialog')); return; }
    // Clic sur le fond (la fenêtre occupe tout l'écran, la boîte est au centre)
    if (e.target instanceof HTMLDialogElement && e.target.classList.contains('choix')) fermer(e.target);
  });
}

/* ---------------------------------------------------------------- Nos plats : inclinaison 3D au survol */
function initTilt(state) {
  if (state.reduced || !state.fine) return;
  const { gsap } = window;
  let actif = null;

  const entrer = (scene) => {
    gsap.to($('.plat__img', scene), { z: 46, scale: 1.04, duration: 0.6, ease: 'power3.out', overwrite: 'auto' });
    gsap.to($('.plat__ombre', scene), { scale: 1.16, opacity: 0.62, duration: 0.6, ease: 'power3.out', overwrite: 'auto' });
  };
  const sortir = (scene) => {
    gsap.to(scene, { rotationX: 0, rotationY: 0, duration: 1.3, ease: 'elastic.out(1, 0.8)', overwrite: 'auto' });
    gsap.to($('.plat__img', scene), { z: 0, scale: 1, duration: 0.9, ease: 'power3.out', overwrite: 'auto' });
    gsap.to($('.plat__ombre', scene), { x: 0, scale: 1, opacity: 1, duration: 0.9, ease: 'power3.out', overwrite: 'auto' });
  };

  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const scene = e.target.closest?.('[data-tilt]') || null;
    if (scene !== actif) {
      if (actif && actif.isConnected) sortir(actif);
      actif = scene;
      if (scene) entrer(scene);
    }
    if (!scene) return;
    const r = scene.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5;
    const py = (e.clientY - r.top) / r.height - 0.5;
    gsap.to(scene, { rotationY: px * 12, rotationX: -py * 12, duration: 0.6, ease: 'power3.out', overwrite: 'auto' });
    gsap.to($('.plat__ombre', scene), { x: -px * 22, duration: 0.6, ease: 'power3.out', overwrite: 'auto' });
  }, { passive: true });
  document.addEventListener('mouseout', (e) => { if (!e.relatedTarget && actif) { sortir(actif); actif = null; } });
}

/* ---------------------------------------------------------------- Bandeau défilant (une ligne, vitesse constante) */
function initBandeau(state) {
  if (state.reduced) return; // mouvement réduit : texte immobile
  const { gsap } = window;
  const bandeau = $('.bandeau');
  if (!bandeau) return;
  const VITESSE = 40; // px par seconde
  let piste = null, set = null, larg = 1, pos = 0, visible = true;
  const ro = new ResizeObserver(() => { if (piste) larg = piste.offsetWidth || 1; });
  const brancher = () => {
    ro.disconnect();
    piste = $('.bandeau__piste', bandeau);
    if (!piste) return;
    set = gsap.quickSetter(piste, 'xPercent');
    larg = piste.offsetWidth || 1;
    ro.observe(piste);
  };
  brancher();
  document.addEventListener('rne:langue', brancher);
  new IntersectionObserver(([en]) => { visible = en.isIntersecting; }).observe(bandeau);
  // La piste contient 4 fois le motif : on boucle sur 25 % de sa largeur (transform seulement).
  gsap.ticker.add((t, dtMs) => {
    if (!visible || !set) return;
    pos = (pos + (VITESSE / larg) * 100 * (Math.min(dtMs, 64) / 1000)) % 25;
    set(-pos);
  });
}

/* ---------------------------------------------------------------- Curseur */
function initCurseur(state) {
  const c = $('.curseur');
  if (!c || !state.fine || state.reduced) return;
  const { gsap } = window;
  const xTo = gsap.quickTo(c, 'x', { duration: 0.35, ease: 'power3.out' });
  const yTo = gsap.quickTo(c, 'y', { duration: 0.35, ease: 'power3.out' });
  let vu = false;
  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    if (!vu) { gsap.set(c, { x: e.clientX, y: e.clientY }); vu = true; }
    xTo(e.clientX);
    yTo(e.clientY);
    c.classList.add('est-visible');
    const t = e.target;
    c.classList.toggle('est-survol', !!t.closest?.('a, button, [data-cursor], [data-tilt], summary, label'));
    c.classList.toggle('curseur--clair', !!t.closest?.('.footer'));
  }, { passive: true });
  const cacher = () => c.classList.remove('est-visible', 'est-presse');
  document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) cacher(); });
  addEventListener('blur', cacher);
  addEventListener('pointerdown', () => c.classList.add('est-presse'));
  addEventListener('pointerup', () => c.classList.remove('est-presse'));
}

/* ---------------------------------------------------------------- Boutons magnétiques */
function initMagnetique(state) {
  if (!state.fine || state.reduced) return;
  const { gsap } = window;
  let actif = null;
  const libelle = (b) => {
    let s = b.querySelector(':scope > .btn__lib');
    if (!s) {
      s = document.createElement('span');
      s.className = 'btn__lib';
      while (b.firstChild) s.appendChild(b.firstChild);
      b.appendChild(s);
    }
    return s;
  };
  const relacher = (b) => {
    const s = b.querySelector(':scope > .btn__lib');
    gsap.to(s ? [b, s] : b, { x: 0, y: 0, scale: 1, duration: 0.9, ease: 'elastic.out(1, 0.7)', overwrite: 'auto' });
  };
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const b = e.target.closest?.('.btn--mag') || null;
    if (b !== actif) {
      if (actif && actif.isConnected) relacher(actif);
      actif = b;
    }
    if (!b) return;
    const r = b.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    gsap.to(b, { x: dx * 8, y: dy * 6, duration: 0.5, ease: 'power3.out', overwrite: 'auto' });
    gsap.to(libelle(b), { x: dx * 5, y: dy * 3, duration: 0.5, ease: 'power3.out', overwrite: 'auto' });
  }, { passive: true });
  document.addEventListener('mouseout', (e) => { if (!e.relatedTarget && actif) { relacher(actif); actif = null; } });
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest?.('.btn--mag');
    if (b) gsap.to(b, { scale: 0.97, duration: 0.15, ease: 'power2.out' });
  });
  document.addEventListener('pointerup', (e) => {
    const b = e.target.closest?.('.btn--mag');
    if (b) gsap.to(b, { scale: 1, duration: 0.35, ease: 'power3.out' });
  });
}

/* ---------------------------------------------------------------- La carte : les neuf familles (onglets) */
function initLaCarte(state) {
  const sec = $('#la-carte');
  if (!sec) return;
  const { gsap, ScrollTrigger } = window;
  let rub = null;
  let attente = 0;
  const rafraichir = () => { cancelAnimationFrame(attente); attente = requestAnimationFrame(() => ScrollTrigger?.refresh()); };

  const appliquer = ({ anime = false } = {}) => {
    const onglets = $$('.lc__onglet', sec);
    if (!onglets.length) return;
    if (!onglets.some((o) => o.dataset.lcRub === rub)) rub = onglets[0].dataset.lcRub;
    onglets.forEach((o) => {
      const on = o.dataset.lcRub === rub;
      o.setAttribute('aria-selected', String(on));
      o.tabIndex = on ? 0 : -1;
    });
    $$('.lc__rub', sec).forEach((p) => { p.hidden = p.dataset.lcRub !== rub; });
    // Sur mobile, l'onglet actif reste visible dans la bande qui glisse
    const actif = onglets.find((o) => o.dataset.lcRub === rub);
    const bande = actif?.parentElement;
    if (bande && bande.scrollWidth > bande.clientWidth) {
      bande.scrollTo({ left: actif.offsetLeft - (bande.clientWidth - actif.offsetWidth) / 2, behavior: state.reduced ? 'auto' : 'smooth' });
    }
    if (anime && !state.reduced) {
      const p = $('.lc__rub:not([hidden])', sec);
      // Les lignes de plats arrivent en cascade (les 12 premières ; les suivantes sont hors écran)
      if (p) gsap.fromTo($$('.lc__rub-tete, .lc__item', p).slice(0, 12), { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.6, ease: 'power3.out', stagger: 0.035, overwrite: true, clearProps: 'transform,opacity' });
    }
    rafraichir();
  };

  sec.addEventListener('click', (e) => {
    const o = e.target.closest('.lc__onglet');
    if (o) { rub = o.dataset.lcRub; appliquer({ anime: true }); }
  });

  // Flèches / Début / Fin dans les onglets (motif ARIA tabs)
  sec.addEventListener('keydown', (e) => {
    const el = e.target.closest('.lc__onglet');
    if (!el) return;
    const groupe = $$('.lc__onglet', el.parentElement);
    const i = groupe.indexOf(el);
    const k = { ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: groupe.length - 1 }[e.key];
    if (k === undefined) return;
    e.preventDefault();
    rub = groupe[(k + groupe.length) % groupe.length].dataset.lcRub;
    appliquer({ anime: true });
    $(`.lc__onglet[data-lc-rub="${rub}"]`, sec)?.focus();
  });

  // Après un changement de langue, la zone est re-rendue : on remet la famille choisie
  document.addEventListener('rne:langue', () => appliquer());
  // « Voir la carte » d'une adresse : la carte est la même pour les cinq, on y va simplement
  document.addEventListener('rne:voir-carte', () => allerA(sec));
  appliquer();
}

/* ---------------------------------------------------------------- Galerie : carrousel continu, sans fin
   Le jeu de 8 photos est recopié autant que nécessaire (copies aria-hidden, alt vides) pour couvrir
   l'écran ; le ruban avance à vitesse constante (px/s) et revient d'exactement une période : aucun raccord
   visible. Le défilement de la page l'accélère un peu, rien ne l'arrête (ni survol ni défilement).
   Pause seulement hors écran ou onglet caché. Mouvement réduit : immobile, ruban défilable à la main. */
function initGalerie(state) {
  const sec = $('.galerie');
  if (!sec) return;
  if (state.reduced) { sec.classList.add('galerie--manuelle'); return; }
  const { gsap, ScrollTrigger } = window;
  const V = 36; // px/s, même vitesse sur téléphone et ordinateur
  const etat = { pos: 0, periode: 0, cible: 0, elan: 0, visible: false };
  let ruban = null; let set = null;
  sec._galerie = etat; // lecture seule, pour les tests de fluidité

  const mesurer = () => {
    if (!ruban) return;
    const premiere = ruban.querySelector('[data-copie="1"]');
    const a = ruban.firstElementChild;
    etat.periode = premiere && a ? premiere.offsetLeft - a.offsetLeft : 0;
    // Assez de copies pour couvrir l'écran pendant tout un tour
    const besoin = Math.max(1, Math.ceil(innerWidth / Math.max(etat.periode, 1)));
    const n = ruban.querySelectorAll('.galerie__item:not([data-copie])').length;
    const copies = ruban.querySelectorAll('[data-copie]').length / Math.max(n, 1);
    if (etat.periode && copies < besoin) { cloner(besoin); return; }
    etat.pos %= etat.periode || 1;
  };
  const cloner = (k = 1) => {
    ruban = $('.galerie__ruban', sec);
    if (!ruban) return;
    ruban.querySelectorAll('[data-copie]').forEach((n) => n.remove());
    const originaux = [...ruban.children];
    for (let c = 1; c <= k; c++) {
      originaux.forEach((o) => {
        const cl = o.cloneNode(true);
        cl.dataset.copie = String(c);
        cl.setAttribute('aria-hidden', 'true');
        cl.querySelectorAll('img').forEach((im) => { im.alt = ''; });
        ruban.appendChild(cl);
      });
    }
    set = gsap.quickSetter(ruban, 'x', 'px');
    mesurer();
  };
  cloner();
  document.addEventListener('rne:langue', () => cloner());
  new ResizeObserver(() => mesurer()).observe(sec);
  new IntersectionObserver(([en]) => { etat.visible = en.isIntersecting; }, { rootMargin: '100px 0px' }).observe(sec);

  // Le défilement de la page donne un peu d'élan (jamais d'arrêt, jamais de marche arrière)
  if (state.lenis) state.lenis.on('scroll', (l) => { etat.cible = Math.max(etat.cible, Math.min(Math.abs(l.velocity || 0) / 20, 1.6)); });
  gsap.ticker.add((t, dtMs) => {
    if (!etat.visible || document.hidden || !etat.periode || !set) return;
    const dt = Math.min(dtMs, 50) / 1000;
    etat.cible *= 0.94;
    etat.elan += (etat.cible - etat.elan) * 0.06;
    etat.pos = (etat.pos + V * (1 + etat.elan) * dt) % etat.periode;
    set(-etat.pos);
  });
}

/* ---------------------------------------------------------------- FAQ : ouverture animée (details) */
function initFaq(state) {
  if (state.reduced) return;
  const { gsap, ScrollTrigger } = window;
  document.addEventListener('click', (e) => {
    const s = e.target.closest('.faq__q');
    if (!s) return;
    const det = s.parentElement;
    const rep = $('.faq__a', det);
    if (!rep) return;
    e.preventDefault();
    const fermer = (d) => {
      const r = $('.faq__a', d);
      gsap.to(r, { height: 0, opacity: 0, duration: 0.4, ease: 'power3.out', onComplete: () => { d.open = false; gsap.set(r, { clearProps: 'height,opacity' }); ScrollTrigger.refresh(); } });
    };
    if (det.open) { fermer(det); return; }
    // Une seule réponse ouverte à la fois
    $$('.faq__item[open]').forEach((d) => d !== det && fermer(d));
    det.open = true;
    gsap.fromTo(rep, { height: 0, opacity: 0 }, { height: 'auto', opacity: 1, duration: 0.5, ease: 'power3.out', clearProps: 'height,opacity', onComplete: () => ScrollTrigger.refresh() });
  });
}

/* ---------------------------------------------------------------- Entrée */
export function initUI(state) {
  initLangues(state);
  const menu = initMenu(state);
  initNav(state, menu);
  initDialogs(state, menu);
  initTilt(state);
  initBandeau(state);
  initCurseur(state);
  initMagnetique(state);
  initLaCarte(state);
  initGalerie(state);
  initMouvements(state);
  initFaq(state);
}
