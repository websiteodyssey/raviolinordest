// =============================================================================
//  Mouvements liés au défilement, après le film : une chorégraphie par section.
//  Règles : chaque effet n'existe qu'à un endroit ; 0,6 à 1,2 s, power3 / expo.out ;
//  transform, opacity et clip-path seulement ; les apparitions ne jouent qu'une fois
//  (once), seules les parallaxes suivent le défilement (scrub) ; rien n'est épinglé.
//  Mouvement réduit : rien n'est créé, tout est visible tout de suite.
//  Après un changement de langue, les zones re-rendues arrivent visibles (sans animation) ;
//  les parallaxes et les compteurs sont rebranchés.
//
//  Carte des effets :
//    Nos adresses (ordinateur)  titre mot par mot ; rangées dévoilées en rideau depuis la gauche,
//                               puis le panneau de l'adresse ouverte qui glisse
//    Bandeau                    la ligne s'ouvre depuis le centre
//    La maison                  titre ligne par ligne ; photo levée par le bas + zoom arrière ;
//                               vignette plus rapide que la photo (profondeur) ; lanterne en parallaxe
//    Chiffres                   tuiles qui se posent en cascade en se redressant ; 2009 monte d'un masque ;
//                               filigranes 年 店 代 手 菜 qui remontent après leur tuile ; compteurs
//    Nos plats                  titre lettre par lettre ; cartes en cascade, la photo détourée monte
//                               plus loin et plus tard que sa carte (profondeur)
//    Formules (midi)            photo qui s'ouvre en iris + zoom arrière, texte en cascade
//    Galerie                    titre ligne par ligne ; photos qui grandissent en cascade
//    La carte                   onglets qui glissent en cascade, lignes de plats en cascade
//                               (aussi à chaque changement d'onglet, dans ui.js) ; rosace en parallaxe
//    FAQ                        questions qui montent une à une (l'ouverture est animée dans ui.js)
//    Réservation                饺 levé d'un masque puis en parallaxe ; titre ligne par ligne ;
//                               photo en volet depuis la droite ; sur ordinateur, les deux lignes
//                               du titre s'écartent doucement au défilement
//    Footer                     tuile du logo puis cartes d'adresses en cascade
// =============================================================================

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const P = -10; // après l'épinglage du film (créé plus tard) : positions calculées dans le bon ordre

export function initMouvements(state) {
  if (state.reduced) return;
  const { gsap, ScrollTrigger, SplitText } = window;
  const mm = gsap.matchMedia();

  /** Timeline jouée une fois quand `trigger` atteint `start`. */
  const une = (trigger, start = 'top 80%') => gsap.timeline({ scrollTrigger: { trigger, start, once: true, refreshPriority: P } });
  /** Parallaxe (scrub) d'un élément pendant la traversée de son parent / déclencheur. */
  const glisse = (el, de, a, trigger, prop = 'y') => gsap.fromTo(el, { [prop]: de }, { [prop]: a, ease: 'none', immediateRender: false,
    scrollTrigger: { trigger: trigger || el, start: 'top bottom', end: 'bottom top', scrub: 0.7, refreshPriority: P } });

  /** Titre découpé (lignes, mots ou lettres) qui monte d'un masque, une fois.
   *  revert() à la fin : on remet le texte courant (la langue a pu changer entre-temps). */
  const titre = (el, type = 'lines', { stagger = 0.09, duration = 1, start = 'top 86%', y = 105 } = {}) => {
    if (!el || !SplitText) return;
    const split = SplitText.create(el, { type, mask: type, linesClass: 'ligne-masque' });
    const morceaux = split[type];
    gsap.from(morceaux, {
      yPercent: y, duration, ease: 'expo.out', stagger,
      scrollTrigger: { trigger: el, start, once: true, refreshPriority: P },
      onComplete: () => {
        split.revert();
        const t = el.dataset.i18n && state.data?.textes.ui[state.lang]?.[el.dataset.i18n];
        if (t) el.textContent = t;
      },
    });
  };

  // ------------------------------------------------------------ Nos adresses (section masquée sur téléphone)
  mm.add('(min-width: 761px)', () => {
    const sec = $('#adresses');
    if (!sec) return;
    titre($('.titre-section', sec), 'words', { stagger: 0.07 });
    une($('.section__tete', sec), 'top 84%').from($$('.section__tete > :not(h2)', sec), { y: 24, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.08 }, 0.15);
    // Les cinq rangées (boutons) se dévoilent en rideau depuis la gauche, puis le panneau ouvert glisse
    const rangs = $$('.adresse__choix', sec);
    if (rangs.length) {
      const tl = une($('.adresses__liste', sec), 'top 82%');
      tl.fromTo(rangs,
        { clipPath: 'inset(0% 100% 0% 0% round 16px)' },
        { clipPath: 'inset(0% 0% 0% 0% round 16px)', duration: 1.05, ease: 'expo.out', stagger: 0.09, clearProps: 'clipPath' });
      const panneau = $('.adresse.is-ouverte .adresse__panneau', sec);
      if (panneau) tl.from(panneau, { x: 40, opacity: 0, duration: 1, ease: 'power3.out', clearProps: 'transform,opacity' }, 0.25);
    }
  });

  // ------------------------------------------------------------ Bandeau : la ligne s'ouvre depuis le centre
  const bandeau = $('.bandeau');
  if (bandeau) une(bandeau, 'top 92%').fromTo(bandeau, { clipPath: 'inset(0% 50% 0% 50%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.2, ease: 'expo.out', clearProps: 'clipPath' });

  // ------------------------------------------------------------ La maison
  const maison = () => {
    const sec = $('#maison');
    if (!sec) return;
    titre($('#maison-titre', sec));
    const photo = $('.maison__photo', sec);
    if (photo) {
      une(sec, 'top 76%')
        .fromTo(photo, { clipPath: 'inset(100% 0% 0% 0% round 18px)' }, { clipPath: 'inset(0% 0% 0% 0% round 18px)', duration: 1.15, ease: 'expo.out', clearProps: 'clipPath' })
        .from($('img', photo), { scale: 1.12, duration: 1.2, ease: 'expo.out' }, 0)
        .from($('.maison__vignette', sec), { opacity: 0, y: 40, duration: 0.9, ease: 'power3.out' }, 0.35);
    }
    une($('.maison__texte', sec), 'top 78%').from($$('.maison__texte > :not(h2)', sec), { y: 26, opacity: 0, duration: 0.85, ease: 'power3.out', stagger: 0.07 }, 0.1);
    // Chiffres : les tuiles se posent en se redressant ; 2009 monte d'un masque
    const tuiles = $$('.chiffre', sec);
    if (tuiles.length) {
      const tl = une($('.chiffres', sec), 'top 85%');
      tl.from(tuiles, { y: 46, opacity: 0, rotation: (i) => (i % 2 ? 2.2 : -2.2), transformOrigin: '50% 100%', duration: 1, ease: 'power3.out', stagger: 0.08 })
        .from($$('.chiffre__fil', sec), { yPercent: 35, duration: 1.2, ease: 'expo.out', stagger: 0.08 }, 0.1);
      const an = $('.chiffre:first-child .chiffre__n', sec);
      if (an) tl.fromTo(an, { clipPath: 'inset(100% 0% 0% 0%)', yPercent: 30 }, { clipPath: 'inset(-20% -10% -20% -10%)', yPercent: 0, duration: 1.1, ease: 'expo.out', clearProps: 'clipPath' }, 0.15);
    }
  };
  maison();

  // ------------------------------------------------------------ Nos plats
  const plats = $('#plats');
  if (plats) {
    titre($('#plats-titre'), 'chars', { stagger: 0.035, duration: 0.9 });
    une($('.section__tete', plats), 'top 84%').from($$('.section__tete > :not(h2)', plats), { y: 24, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.1 }, 0.1);
  }
  let lots = [];
  const preparerPlats = () => {
    lots.forEach((t) => t.kill());
    const items = $$('#plats .plat');
    if (!items.length) return;
    gsap.set(items, { opacity: 0, y: 56 });
    lots = ScrollTrigger.batch(items, {
      start: 'top 90%', once: true, refreshPriority: P,
      // La carte monte, la photo détourée monte plus loin et un peu plus tard : effet de profondeur
      onEnter: (lot) => {
        gsap.to(lot, { opacity: 1, y: 0, duration: 0.95, ease: 'power3.out', stagger: 0.12, overwrite: true });
        gsap.fromTo(lot.map((a) => $('.plat__img', a)).filter(Boolean), { y: 46 }, { y: 0, duration: 1.2, ease: 'expo.out', stagger: 0.12, delay: 0.08, clearProps: 'y' });
      },
    });
  };
  preparerPlats();

  // ------------------------------------------------------------ Formules (midi) : iris
  const midi = $('.midi');
  if (midi) {
    const photo = $('.midi__photo', midi);
    const tl = une(midi, 'top 80%');
    if (photo) {
      tl.from(photo, { clipPath: 'inset(12% 12% 12% 12% round 18px)', duration: 1.1, ease: 'expo.out', clearProps: 'clipPath' })
        .from($('img', photo), { scale: 1.12, duration: 1.2, ease: 'expo.out' }, 0);
    }
    tl.from($$('.midi__texte > *', midi), { y: 28, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.07 }, 0.15);
  }

  // ------------------------------------------------------------ Galerie : titre, puis les photos grandissent en cascade
  titre($('#galerie-titre'));
  const ruban = $('.galerie__ruban');
  if (ruban) {
    une(ruban, 'top 88%').from($$('.galerie__item', ruban).slice(0, 10), { opacity: 0, y: 50, scale: 0.94, transformOrigin: '50% 100%', duration: 1, ease: 'power3.out', stagger: 0.07 });
  }

  // ------------------------------------------------------------ La carte : onglets puis lignes en cascade
  const lc = $('#la-carte');
  if (lc) {
    titre($('#lc-titre'));
    une($('.lc__tete', lc), 'top 84%').from($$('.lc__tete > :not(h2):not(.deco)', lc), { y: 24, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.08 }, 0.1);
    const corps = $('.lc__corps', lc);
    if (corps) {
      const tl = une(corps, 'top 86%');
      tl.from(corps, { y: 30, opacity: 0, duration: 0.9, ease: 'power3.out' })
        .from($$('.lc__onglet', corps), { x: -18, opacity: 0, duration: 0.7, ease: 'power3.out', stagger: 0.045 }, 0.15)
        .from($$('.lc__rub:not([hidden]) .lc__item', corps).slice(0, 12), { y: 16, opacity: 0, duration: 0.7, ease: 'power3.out', stagger: 0.04 }, 0.3);
    }
  }

  // ------------------------------------------------------------ FAQ : les questions montent une à une
  const faq = $('#faq');
  if (faq) {
    titre($('#faq-titre'));
    une($('.faq__tete', faq), 'top 84%').from($$('.faq__tete > :not(h2)', faq), { y: 24, opacity: 0, duration: 0.8, ease: 'power3.out' }, 0.1);
    une($('.faq__liste', faq), 'top 86%').from($$('.faq__item', faq), { y: 30, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.06 });
  }

  // ------------------------------------------------------------ Réservation
  const resa = $('#reserver');
  if (resa) {
    const zh = $('.resa__zh', resa);
    const tl = une(resa, 'top 72%');
    if (zh) tl.fromTo(zh, { clipPath: 'inset(100% 0% 0% 0%)' }, { clipPath: 'inset(0% 0% 0% 0%)', duration: 1.2, ease: 'expo.out', clearProps: 'clipPath' }, 0);
    tl.fromTo($$('.resa__titre > *', resa), { yPercent: 70, clipPath: 'inset(0% -10% 100% -10%)' }, { yPercent: 0, clipPath: 'inset(-25% -10% -30% -10%)', duration: 1.05, ease: 'expo.out', stagger: 0.12, clearProps: 'clipPath' }, 0.1)
      .from($$('.resa__corps > .etiquette, .resa__actions, .resa__note', resa), { y: 24, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.08 }, 0.3);
    const photo = $('.resa__photo', resa);
    if (photo) {
      une(photo, 'top 86%')
        .fromTo(photo, { clipPath: 'inset(0% 0% 0% 100% round 18px)' }, { clipPath: 'inset(0% 0% 0% 0% round 18px)', duration: 1.15, ease: 'expo.out', clearProps: 'clipPath' })
        .from($('img', photo), { scale: 1.12, duration: 1.2, ease: 'expo.out' }, 0);
    }
    if (zh) glisse(zh, 14, -14, resa, 'yPercent');
    // Téléphone : la photo (agrandie de 10 % en CSS) glisse dans son cadre
    mm.add('(max-width: 760px)', () => { const img = $('.resa__photo img', resa); if (img) glisse(img, -4, 4, img.parentElement, 'yPercent'); });
    // Ordinateur : les deux lignes du titre s'écartent doucement pendant la traversée
    mm.add('(min-width: 761px)', () => {
      const [l1, l2] = $$('.resa__titre > *', resa);
      if (l1) glisse(l1, 0, -28, resa, 'x');
      if (l2) glisse(l2, 0, 28, resa, 'x');
    });
  }

  // ------------------------------------------------------------ Footer : logo puis cartes d'adresses
  const footer = $('.footer');
  if (footer) {
    une(footer, 'top 85%')
      .from($$('.footer__marque > *', footer), { y: 26, opacity: 0, duration: 0.8, ease: 'power3.out', stagger: 0.08 })
      .from($$('.f-adr__item', footer), { y: 34, opacity: 0, duration: 0.85, ease: 'power3.out', stagger: 0.07 }, 0.15)
      .from($$('.footer__adr-bloc > .footer__h, .footer__col > *', footer), { y: 20, opacity: 0, duration: 0.7, ease: 'power3.out', stagger: 0.05 }, 0.3);
  }

  // ------------------------------------------------------------ Parallaxes et compteurs (rebranchés au changement de langue)
  let vivants = [];
  const brancher = () => {
    vivants.forEach((t) => { t.scrollTrigger?.kill(); t.kill(); });
    vivants = [];
    // Décors (lanterne, piments, rosace)
    $$('[data-parallaxe]').forEach((el) => {
      const v = parseFloat(el.dataset.parallaxe) || 0;
      vivants.push(glisse(el, -v, v, el.parentElement));
    });
    // Vignette de La maison : plus rapide que la photo (profondeur)
    const vig = $('#maison .maison__vignette');
    if (vig && matchMedia('(min-width: 761px)').matches) vivants.push(glisse(vig, 34, -34, vig.parentElement)); // ordinateur seulement (téléphone : moins de calques en mouvement)
    // Compteurs
    $$('[data-compte]').forEach((el) => {
      const n = parseInt(el.dataset.compte, 10);
      const o = { v: n > 1000 ? n - 24 : 0 };
      vivants.push(gsap.to(o, {
        v: n, duration: n > 1000 ? 1.2 : 1.1, ease: 'power2.out',
        onStart: () => { el.textContent = Math.round(o.v); },
        onUpdate: () => { el.textContent = Math.round(o.v); },
        onComplete: () => { el.textContent = n; },
        scrollTrigger: { trigger: el, start: 'top 90%', once: true, refreshPriority: P },
      }));
    });
  };
  brancher();
  document.addEventListener('rne:langue', () => {
    preparerPlats();
    brancher();
    ScrollTrigger.refresh();
  });
}
