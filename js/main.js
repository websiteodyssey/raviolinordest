// =============================================================================
//  Orchestration : charge les contenus, remplit la page, démarre Lenis + GSAP,
//  puis lance les modules (film, carte, ui).
// =============================================================================
import { zones, jsonLd, LANGUES, htmlLang } from './render.js';
import { initFilm } from './film.js';
import { initCarte } from './carte.js';
import { initUI } from './ui.js';

export const state = {
  lang: 'fr',
  data: null,
  lenis: null,
  reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
  fine: matchMedia('(hover: hover) and (pointer: fine)').matches,
};
window.RNE = state; // pratique pour le débogage

const loadJSON = (f) => fetch(`content/${f}.json`, { cache: 'no-cache' }).then((r) => r.json());

/** Langue valide (fr / en / zh), sinon fr. */
const langueValide = (l) => (l && l in LANGUES ? l : 'fr');

/** Remplit toutes les zones [data-zone] et les textes [data-i18n] dans la langue voulue.
 *  [data-i18n-attr="attribut:clé;…"] : attributs traduits (aria-label, alt). */
export function rendre(lang) {
  const d = state.data;
  const Z = zones(d, lang);
  document.querySelectorAll('[data-zone]').forEach((el) => {
    const k = el.dataset.zone;
    if (k in Z) el.innerHTML = Z[k];
  });
  const ui = d.textes.ui[lang];
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    const k = el.dataset.i18n;
    if (k in ui) el.textContent = ui[k];
  });
  document.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    for (const paire of el.dataset.i18nAttr.split(';')) {
      const [attr, k] = paire.split(':').map((x) => x.trim());
      if (attr && k in ui) el.setAttribute(attr, ui[k]);
    }
  });
  document.querySelectorAll('[data-fermer]').forEach((b) => b.setAttribute('aria-label', ui.fermer));
  document.documentElement.lang = htmlLang(lang);
  // Titre et description de la page (FR : infos.json > meta ; autres langues : textes.json > meta)
  const meta = lang === 'fr' ? d.infos.meta : d.textes.meta?.[lang];
  if (meta?.title) document.title = meta.title;
  if (meta?.description) document.querySelector('meta[name="description"]')?.setAttribute('content', meta.description);
  const ld = document.getElementById('jsonld');
  if (ld) ld.textContent = jsonLd(d, lang);
  document.querySelectorAll('[data-lang]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === lang)));
}

/** Changement de langue : re-rend puis prévient les modules (ils re-branchent leurs écouteurs). */
export function changerLangue(lang) {
  lang = langueValide(lang);
  if (lang === state.lang) return;
  state.lang = lang;
  try { localStorage.setItem('rne-lang', lang); } catch {}
  // Lien partagé avec ?lang= : l'adresse suit le choix (sans recharger)
  const u = new URL(location.href);
  if (u.searchParams.has('lang')) { u.searchParams.set('lang', lang); history.replaceState(history.state, '', u); }
  rendre(lang);
  document.dispatchEvent(new CustomEvent('rne:langue', { detail: { lang } }));
  window.ScrollTrigger?.refresh();
}

function initLenis() {
  if (state.reduced) return null;
  const lenis = new window.Lenis({ duration: 0.9, easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)), smoothWheel: true });
  lenis.on('scroll', window.ScrollTrigger.update);
  window.gsap.ticker.add((t) => lenis.raf(t * 1000));
  window.gsap.ticker.lagSmoothing(0);
  return lenis;
}

/** Défilement vers une ancre (via Lenis si actif). */
export function allerA(cible, opts = {}) {
  const el = typeof cible === 'string' ? document.querySelector(cible) : cible;
  if (el == null && typeof cible !== 'number') return;
  if (state.lenis) state.lenis.scrollTo(el ?? cible, { offset: 0, duration: 1.4, ...opts });
  else if (typeof cible === 'number') window.scrollTo({ top: cible });
  else el.scrollIntoView({ behavior: state.reduced ? 'auto' : 'smooth' });
}

async function demarrer() {
  const [infos, textes, plats, carte] = await Promise.all(['infos', 'textes', 'plats', 'carte'].map(loadJSON));
  state.data = { infos, textes, plats, carte };
  // Langue : ?lang=zh|en|fr dans l'adresse (lien à partager), sinon le dernier choix (localStorage), sinon fr.
  let lang = new URLSearchParams(location.search).get('lang');
  if (!(lang in LANGUES)) { try { lang = localStorage.getItem('rne-lang'); } catch {} }
  state.lang = langueValide(lang);
  rendre(state.lang);

  const { gsap, ScrollTrigger, SplitText } = window;
  gsap.registerPlugin(ScrollTrigger, SplitText);
  if (state.reduced) document.documentElement.classList.add('reduit');
  state.lenis = initLenis();

  // Ancres internes → Lenis
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href');
    if (id.length < 2) return;
    const el = document.querySelector(id);
    if (!el) return;
    e.preventDefault();
    // Section masquée (« Nos adresses » sur mobile) : on va à la carte de Paris, en fin de film.
    if (!el.getClientRects().length) {
      const st = window.__film?.st;
      if (st) allerA(st.end - 2);
      else allerA('#carte');
      return;
    }
    allerA(el);
    if (a.classList.contains('skip')) el.focus?.({ preventScroll: true });
  });

  initUI(state);
  initCarte(state);
  await initFilm(state); // gère l'écran de chargement et retire body.is-loading
  ScrollTrigger.refresh();
}

// Les scripts vendor sont en "defer" : ils sont exécutés avant les modules.
demarrer().catch((err) => {
  console.error(err);
  document.body.classList.remove('is-loading');
  document.getElementById('loader')?.remove();
});
