// =============================================================================
//  Rendu HTML des contenus (content/*.json). Utilisé par le navigateur (main.js)
//  ET par le pré-rendu (tools/prerender.mjs) : une seule source pour les deux.
//  Règle : on n'affiche un lien que si son statut est "OK" dans infos.json.
// =============================================================================

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const lienOK = (l) => (l && l.url && l.statut === 'OK' ? l.url : null);

export const mapsUrl = (r) =>
  'https://www.google.com/maps/search/?api=1&query=' +
  encodeURIComponent(`Ravioli Nord-Est, ${r.adresse}, ${r.code_postal} ${r.ville}`);

// ---------------------------------------------------------------- Langues
/** Langues du site : code interne → balise html lang (BCP 47). */
export const LANGUES = { fr: 'fr', en: 'en', zh: 'zh-Hans' };
export const htmlLang = (lang) => LANGUES[lang] || 'fr';
/** Bloc de textes d'un objet dans la langue voulue. Dans film.scenes / film.fin / plats, le champ « zh » est
 *  le caractère chinois décoratif : le texte chinois y est rangé sous « zh-Hans ». */
export const bloc = (o, lang) => (lang === 'zh' ? o?.['zh-Hans'] : o?.[lang]) || o?.fr;

/** Textes d'un restaurant dans la langue voulue (textes.json > restaurants_<lang>, sinon le texte FR). */
export function txtResto(r, lang, textes) {
  const tr = lang === 'fr' ? null : textes[`restaurants_${lang}`]?.[r.cle];
  return { accroche: tr?.accroche || r.accroche, presentation: tr?.presentation || r.presentation };
}

/** Arrondissement d'après le code postal : n, suffixe (« er/e », « st/th », « 区 ») et libellé « Paris 10e » / « 巴黎10区 ». */
export const arr = (cp) => {
  const n = parseInt(String(cp).slice(-2), 10);
  const sfx = { fr: n === 1 ? 'er' : 'e', en: n === 1 ? 'st' : 'th', zh: '区' };
  return { n, sfx, fr: `Paris ${n}${sfx.fr}`, en: `Paris ${n}${sfx.en}`, zh: `巴黎${n}区` };
};

const ext = 'target="_blank" rel="noopener"';

/** Carte d'une adresse : la carte du site Ody (#la-carte) est la même pour les cinq ;
 *  seule une carte en ligne propre à l'adresse, au statut OK (Montparnasse), garde son lien. */
export function lienMenu(r) {
  const ok = lienOK(r.liens?.menu);
  return ok && !/.pdf(?:$|[?#])/i.test(ok) ? { href: ok, externe: true } : { href: '#la-carte', externe: false };
}

/** Boutons d'action d'un restaurant. variant: 'fiche' | 'liste' ; menu: false = sans « La carte »
 *  (dans « Nos adresses », la carte a son propre lien « Voir la carte de cette adresse »). */
export function boutons(r, ui, variant = 'fiche', { menu: avecMenu = true } = {}) {
  const L = r.liens || {};
  const out = [];
  const resa = lienOK(L.reserver);
  if (resa) out.push(`<a class="btn btn--rouge btn--mag" href="${esc(resa)}" ${ext} data-cursor>${esc(ui.reserver)}</a>`);
  else if (r.telephone_lien) out.push(`<a class="btn btn--rouge btn--mag" href="${esc(r.telephone_lien)}" data-cursor>${esc(ui.resa_tel)}</a>`);
  const emp = lienOK(L.emporter);
  if (emp) out.push(`<a class="btn btn--ligne" href="${esc(emp)}" ${ext} data-cursor>${esc(ui.emporter)}</a>`);
  const liv = lienOK(L.livraison);
  if (liv) out.push(`<a class="btn btn--ligne" href="${esc(liv)}" ${ext} data-cursor>${esc(ui.livraison)}</a>`);
  if (avecMenu) { const m = lienMenu(r); out.push(`<a class="btn btn--ligne" href="${esc(m.href)}" ${m.externe ? ext : ''} data-cursor>${esc(ui.la_carte)}</a>`); }
  return `<div class="actions actions--${variant}">${out.join('')}</div>`;
}

// Largeur native de chaque façade (img/facades/<clé>-<largeur>), jamais agrandie.
const FACADE_MAX = { belleville: 1400, chatelet: 1360 };
const altFacade = (r, lang) => ({
  fr: `Devanture de Ravioli Nord-Est ${r.nom}, ${r.adresse}`,
  en: `Ravioli Nord-Est ${r.nom} storefront, ${r.adresse}`,
  zh: `东北饺子王 ${r.nom} 店门面，${r.adresse}`,
}[lang] || `Devanture de Ravioli Nord-Est ${r.nom}, ${r.adresse}`);
function photoFacade(r, cls, sizes, lang = 'fr') {
  const k = r.cle;
  if (!r.facade) return '';
  const max = FACADE_MAX[k] ? `, img/facades/${k}-${FACADE_MAX[k]}.EXT ${FACADE_MAX[k]}w` : '';
  return `<picture class="${cls}">
    <source type="image/avif" srcset="img/facades/${k}-560.avif 560w, img/facades/${k}-1120.avif 1120w${max.replace('EXT', 'avif')}" sizes="${sizes}">
    <img src="img/facades/${k}-560.webp" srcset="img/facades/${k}-560.webp 560w, img/facades/${k}-1120.webp 1120w${max.replace('EXT', 'webp')}" sizes="${sizes}" width="560" height="${k === 'chatelet' ? 420 : 373}" alt="${esc(altFacade(r, lang))}" loading="lazy" decoding="async">
  </picture>`;
}

function adresseBloc(r) {
  return `<a class="adr" href="${esc(mapsUrl(r))}" ${ext} data-cursor><span>${esc(r.adresse)}</span><span>${esc(r.code_postal)} ${esc(r.ville)}</span></a>`;
}
function telBloc(r) {
  return r.telephone ? `<a class="tel" href="${esc(r.telephone_lien)}" data-cursor>${esc(r.telephone)}</a>` : '';
}

// ---------------------------------------------------------------- Carte (épingles + fiches)
// Les positions (textes.json > carte_positions) sont celles de la POINTE de l'épingle :
// le sommet du ravioli doré posé sur le toit de chaque pagode.
export function renderCarte(d, lang) {
  const { infos, textes } = d;
  const ui = textes.ui[lang];
  const pos = textes.carte_positions;
  const R = infos.restaurants;
  const B = pos.belleville;
  const W = 1672, H = 941;
  const pt = (p) => [(p[0] / 100) * W, (p[1] / 100) * H];
  const [bx, by] = pt(B);
  // Une ligne par adresse : un masque (tracé qui se dessine) + la ligne pointillée visible.
  const autres = R.filter((r) => r.cle !== 'belleville').map((r) => {
    const [x, y] = pt(pos[r.cle]);
    const mx = (bx + x) / 2, my = (by + y) / 2 - Math.hypot(x - bx, y - by) * 0.2;
    return { cle: r.cle, d: `M${bx.toFixed(1)} ${by.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}` };
  });
  const lignes = `<defs>${autres.map((l) => `<mask id="trace-${l.cle}" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><path class="ligne__trace" data-trace="${l.cle}" d="${l.d}" pathLength="1"/></mask>`).join('')}</defs>`
    + autres.map((l) => `<path class="ligne ligne--halo" d="${l.d}" mask="url(#trace-${l.cle})"/>`).join('')
    + autres.map((l) => `<path class="ligne" data-vers="${l.cle}" d="${l.d}" mask="url(#trace-${l.cle})"/>`).join('');
  const pins = R.map((r) => {
    const p = pos[r.cle];
    return `<button class="pin${r.premiere_adresse ? ' pin--premiere' : ''}" type="button" style="left:${p[0]}%;top:${p[1]}%" data-resto="${r.cle}" aria-label="${esc(r.nom)}, ${esc(r.adresse)}" aria-expanded="false" aria-controls="fiche-${r.cle}" data-cursor>
      <span class="pin__ombre" aria-hidden="true"></span>
      <span class="pin__corps" aria-hidden="true"><svg class="pin__svg" viewBox="0 0 40 52"><path class="pin__goutte" d="M20 51C20 51 37 31.5 37 19A17 17 0 1 0 3 19c0 12.5 17 32 17 32Z"/><circle class="pin__coeur" cx="20" cy="19" r="6.5"/></svg></span>
      <span class="pin__nom" aria-hidden="true">${esc(r.nom)}</span>
    </button>`;
  }).join('');
  const fiches = R.map((r) => fiche(r, lang, d)).join('');
  const liste = R.map((r, i) => `<li><button class="liste__item" type="button" data-resto="${r.cle}" aria-controls="fiche-${r.cle}" data-cursor>
      <span class="liste__num">${String(i + 1).padStart(2, '0')}</span><span class="liste__nom">${esc(r.nom)}${r.premiere_adresse ? ` <span class="liste__depuis">${r.depuis}</span>` : ''}</span>
      <span class="liste__adr">${esc(r.adresse)}, ${esc(r.code_postal)}</span><span class="liste__fl" aria-hidden="true">→</span></button></li>`).join('');
  return { lignes, pins, fiches, liste };
}

export function fiche(r, lang, d) {
  const ui = d.textes.ui[lang];
  const t = txtResto(r, lang, d.textes);
  const a = arr(r.code_postal);
  return `<article class="fiche" data-resto="${r.cle}" id="fiche-${r.cle}" aria-labelledby="fiche-${r.cle}-t" tabindex="-1">
    <button class="fiche__fermer" type="button" data-fiche-fermer aria-label="${esc(ui.fermer)}" data-cursor><span aria-hidden="true">×</span></button>
    ${r.facade ? photoFacade(r, 'fiche__photo', '(max-width: 760px) 96px, 380px', lang) : `<div class="fiche__photo fiche__photo--vide" aria-hidden="true"><span class="fiche__arr">${a.n}<small>${a.sfx[lang] || a.sfx.fr}</small></span></div>`}
    <div class="fiche__corps">
      ${r.premiere_adresse ? `<p class="etiquette etiquette--or">${esc(ui.premiere)} · ${r.depuis}</p>` : `<p class="etiquette">${esc(a[lang] || a.fr)}</p>`}
      <h3 class="fiche__nom" id="fiche-${r.cle}-t">${esc(r.nom)}</h3>
      <p class="fiche__accroche">${esc(t.accroche)}</p>
      <div class="fiche__infos">${adresseBloc(r)}${telBloc(r)}</div>
      ${boutons(r, ui, 'fiche')}
    </div>
  </article>`;
}

// ---------------------------------------------------------------- Nos adresses (liste complète)
// Libellés propres à cette section (absents de textes.json > ui).
const TA = {
  fr: { sur_place: 'Sur place', resa_ligne: 'Réservation en ligne', adresse: 'Adresse', tel: 'Téléphone', services: 'Services',
    voir_carte: 'Voir la carte de cette adresse', meme_carte: (a) => `Carte du ${a} (même carte)`, suite: 'Lire la suite' },
  en: { sur_place: 'Dine in', resa_ligne: 'Online booking', adresse: 'Address', tel: 'Phone', services: 'Services',
    voir_carte: 'See this address’s menu', meme_carte: (a) => `${a} arrondissement menu (same menu)`, suite: 'Read more' },
  zh: { sur_place: '堂食', resa_ligne: '在线订座', adresse: '地址', tel: '电话', services: '服务',
    voir_carte: '查看本店菜单', meme_carte: (a) => `${a}菜单（各店相同）`, suite: '展开全文' },
};

/** Services réellement disponibles, d'après les statuts de infos.json uniquement. */

/** Lien vers la carte de l'adresse : section « La carte » (#la-carte, une seule carte pour les cinq),
 *  sauf une carte en ligne propre à l'adresse au statut OK (Montparnasse). */
function lienCarte(r, d, lang, T) {
  const m = lienMenu(r);
  if (m.externe) return `<a class="adresse__carte" href="${esc(m.href)}" ${ext} data-cursor>${esc(T.voir_carte)} <span class="adresse__fl" aria-hidden="true">↗</span></a>`;
  return `<a class="adresse__carte" href="#la-carte" data-voir-carte="${r.cle}" data-cursor>${esc(T.voir_carte)} <span class="adresse__fl" aria-hidden="true">→</span></a>`;
}

export function renderAdresses(d, lang) {
  const ui = d.textes.ui[lang];
  const T = TA[lang] || TA.fr;
  // Sélecteur compact (5 lignes) + UN panneau détaillé. Ordinateur : liste à gauche, panneau à droite ;
  // mobile : accordéon. La première adresse de infos.json est ouverte par défaut (i === 0 ; ordre choisi par la cliente).
  // « Première adresse, depuis 2009 » ne dépend pas de l'ordre : champ premiere_adresse.
  return d.infos.restaurants.map((r, i) => {
    const t = txtResto(r, lang, d.textes);
    const a = arr(r.code_postal);
    const sfx = a.sfx[lang] || a.sfx.fr;
    const n = String(i + 1).padStart(2, '0');
    const ouvert = i === 0;
    const resa = lienOK(r.liens?.reserver) ? T.resa_ligne : ui.resa_tel;
    return `<article class="adresse${ouvert ? ' is-ouverte' : ''}${r.premiere_adresse ? ' adresse--premiere' : ''}" id="adresse-${r.cle}" data-resto="${r.cle}" style="--rang:${i + 1}">
      <h3 class="adresse__h"><button class="adresse__choix" type="button" id="adresse-${r.cle}-b" aria-expanded="${ouvert}" aria-controls="adresse-${r.cle}-p" data-cursor>
        <span class="adresse__num" aria-hidden="true">${n}</span>
        <span class="adresse__nom">${esc(r.nom)}${r.premiere_adresse ? ` <span class="adresse__depuis">${r.depuis}</span>` : ''}</span>
        <span class="adresse__resume">${esc(a[lang] || a.fr)} · ${esc(resa)}</span>
        <span class="adresse__signe" aria-hidden="true"></span>
      </button></h3>
      <div class="adresse__panneau" id="adresse-${r.cle}-p" role="region" aria-labelledby="adresse-${r.cle}-b">
        <div class="adresse__gauche">
          <div class="adresse__visuel">${r.facade ? photoFacade(r, 'adresse__photo', '(max-width: 760px) 92vw, 420px', lang) : `<div class="adresse__arr" aria-hidden="true"><span class="adresse__arr-q">${lang === 'zh' ? '巴黎 · 区' : 'Paris · arrondissement'}</span><span class="adresse__arr-n">${a.n}<small>${sfx}</small></span></div>`}</div>
          <dl class="adresse__infos">
            <div><dt>${esc(T.adresse)}</dt><dd>${adresseBloc(r)}</dd></div>
            ${r.telephone ? `<div><dt>${esc(T.tel)}</dt><dd>${telBloc(r)}</dd></div>` : ''}
          </dl>
        </div>
        <div class="adresse__texte">
          ${r.premiere_adresse ? `<p class="etiquette etiquette--or">${esc(ui.premiere)} · ${r.depuis}</p>` : `<p class="etiquette">${esc(a[lang] || a.fr)}</p>`}
          <p class="adresse__titre">${esc(r.nom)}</p>
          <p class="adresse__accroche">${esc(t.accroche)}</p>
          ${boutons(r, ui, 'liste', { menu: false })}
          ${lienCarte(r, d, lang, T)}
          ${t.presentation ? `<button class="adresse__suite" type="button" aria-expanded="false" aria-controls="pres-${r.cle}" data-cursor>${esc(T.suite)}</button><div class="adresse__presentation" id="pres-${r.cle}" hidden><p>${esc(t.presentation)}</p></div>` : ''}
        </div>
      </div>
    </article>`;
  }).join('');
}

// ---------------------------------------------------------------- Choix d'adresse (Réserver / La carte)
export function renderChoix(d, lang, mode) {
  const ui = d.textes.ui[lang];
  return d.infos.restaurants.map((r) => {
    let lien, label, externe = true;
    if (mode === 'reserver') {
      lien = lienOK(r.liens?.reserver);
      label = ui.reserver;
      if (!lien && r.telephone_lien) { lien = r.telephone_lien; label = r.telephone; externe = false; }
    } else {
      ({ href: lien, externe } = lienMenu(r));
      label = ui.la_carte;
    }
    const inner = `<span class="choix__nom">${esc(r.nom)}</span><span class="choix__adr">${esc(r.adresse)}, ${esc(r.code_postal)}</span>`;
    if (!lien) return `<li class="choix__item choix__item--off">${inner}<span class="choix__cta">${esc(ui.pas_en_ligne)}</span></li>`;
    return `<li><a class="choix__item" href="${esc(lien)}" ${externe ? ext : ''} data-cursor>${inner}<span class="choix__cta">${esc(label)} <span aria-hidden="true">→</span></span></a></li>`;
  }).join('');
}

// ---------------------------------------------------------------- Illustrations SVG (plats sans photo)
// Style « assiette vue de trois quarts », aplats chauds + dégradés doux, palette du site.
// Même cadrage que les photos détourées (440 × 400, plat posé en bas) pour la même échelle visuelle.
const rnd = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const f1 = (n) => n.toFixed(1);

/** Assiette creuse vue de 3/4 : épaisseur, rebord, puits (+ clipPath « id-puits » pour le contenu). */
function assiette(id, cx, cy, rx, ry) {
  return `<ellipse cx="${cx}" cy="${cy + ry * 0.11}" rx="${rx}" ry="${ry}" fill="#DCC7A9"/>
    <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="url(#${id}-rebord)"/>
    <ellipse cx="${cx}" cy="${cy + ry * 0.04}" rx="${rx * 0.8}" ry="${ry * 0.76}" fill="#EFE3D0"/>
    <clipPath id="${id}-puits"><ellipse cx="${cx}" cy="${cy + ry * 0.04}" rx="${rx * 0.8}" ry="${ry * 0.76}"/></clipPath>`;
}
const defsAssiette = (id) => `<radialGradient id="${id}-rebord" cx="45%" cy="35%" r="70%"><stop offset="0" stop-color="#FFFDF8"/><stop offset=".75" stop-color="#F8F0E3"/><stop offset="1" stop-color="#EADCC6"/></radialGradient>`;

function illuGrilles() {
  const r = rnd(7);
  const raviolis = Array.from({ length: 10 }, (_, i) => {
    const a = i * 36 + 8;
    const plis = [-34, -17, 0, 17, 34].map((y) => `<ellipse cx="0" cy="${y}" rx="8" ry="2.6" fill="#E3C995"/>`).join('');
    return `<g transform="rotate(${a}) translate(0 -100)">
      <ellipse cx="3" cy="5" rx="28" ry="66" fill="#9A5418" opacity=".7"/><ellipse cx="2" cy="3" rx="26" ry="64" fill="#C9822E"/>
      <ellipse cx="0" cy="0" rx="24" ry="62" fill="url(#ig-pate)"/>
      <ellipse cx="1" cy="0" rx="7" ry="52" fill="#F1DDB4"/>${plis}
      <ellipse cx="-10" cy="-8" rx="6" ry="30" fill="#FFFDF6" opacity=".6"/>
    </g>`;
  }).join('');
  const trous = Array.from({ length: 70 }, () => {
    const a = r() * Math.PI * 2, d = 40 + r() * 125;
    return `<circle cx="${f1(Math.cos(a) * d)}" cy="${f1(Math.sin(a) * d)}" r="${f1(2 + r() * 5)}" fill="#F7DB93" opacity=".55"/>`;
  }).join('');
  return `<svg viewBox="0 0 440 400" aria-hidden="true"><defs>${defsAssiette('ig')}
    <radialGradient id="ig-croute" cx="50%" cy="45%" r="55%"><stop offset="0" stop-color="#F2C86A"/><stop offset=".72" stop-color="#DB9A3F"/><stop offset="1" stop-color="#B56D26"/></radialGradient>
    <linearGradient id="ig-pate" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF8E8"/><stop offset="1" stop-color="#EBD3A6"/></linearGradient>
    <linearGradient id="ig-bag" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9C2321"/><stop offset=".5" stop-color="#7E1A19"/><stop offset="1" stop-color="#5F1211"/></linearGradient></defs>
    ${assiette('ig', 220, 250, 214, 138)}
    <g transform="translate(220 252) scale(1 .62)">
      <circle r="168" fill="url(#ig-croute)"/>${trous}${raviolis}
      <circle r="34" fill="#FBF6EE"/><circle r="27" fill="#8E2A16"/><circle r="27" fill="#C2412A" opacity=".35"/><ellipse cx="-8" cy="-9" rx="9" ry="6" fill="#E9714A" opacity=".7"/>
    </g>
    <g transform="rotate(28 360 150)"><rect x="352" y="0" width="11" height="236" rx="5.5" fill="url(#ig-bag)"/><rect x="352" y="0" width="11" height="38" rx="5.5" fill="#E9B949"/>
    <rect x="370" y="6" width="11" height="236" rx="5.5" fill="url(#ig-bag)"/><rect x="370" y="6" width="11" height="38" rx="5.5" fill="#E9B949"/></g>
  </svg>`;
}

function illuNouilles() {
  const r = rnd(11);
  const nouilles = Array.from({ length: 9 }, (_, i) => {
    const y = 196 + (i % 5) * 7 + r() * 4, x = 78 + r() * 40 + (i > 4 ? 60 : 0);
    let d = `M${f1(x)} ${f1(y)}`;
    for (let k = 0; k < 5; k++) d += ` q 16 ${k % 2 ? 10 : -10} 32 0`;
    return `<path d="${d}" stroke="#F4DB9C" stroke-width="7" fill="none" stroke-linecap="round"/><path d="${d}" stroke="#FFF1CB" stroke-width="2.4" fill="none" stroke-linecap="round" transform="translate(-1 -2)" opacity=".8"/>`;
  }).join('');
  const boeuf = [[150, 186, -14], [196, 178, 6], [244, 186, 18]].map(([x, y, a]) => `<g transform="translate(${x} ${y}) rotate(${a})">
      <path d="M-34 -4 C -30 -20 26 -22 34 -8 C 38 6 30 18 0 18 C -28 18 -38 10 -34 -4Z" fill="#6E3219"/>
      <path d="M-26 -6 C -18 -14 16 -15 26 -6 C 20 4 -16 6 -26 -6Z" fill="#9A5530" opacity=".85"/>
      <path d="M-16 4 C -6 0 10 0 18 6" stroke="#C78A5E" stroke-width="2.5" fill="none" stroke-linecap="round" opacity=".7"/></g>`).join('');
  const chou = [[300, 186, 30], [318, 204, 58]].map(([x, y, a]) => `<g transform="translate(${x} ${y}) rotate(${a})">
      <ellipse cx="0" cy="-10" rx="20" ry="30" fill="#3F7A33"/><ellipse cx="0" cy="-12" rx="14" ry="22" fill="#5C9A43"/>
      <path d="M-9 12 C -9 26 9 26 9 12 L 6 -6 L -6 -6Z" fill="#CFE3B0"/></g>`).join('');
  const coriandre = Array.from({ length: 16 }, () => `<circle cx="${f1(110 + r() * 220)}" cy="${f1(176 + r() * 50)}" r="${f1(3 + r() * 3)}" fill="${r() > 0.5 ? '#6FA74A' : '#4F8A36'}"/>`).join('');
  const piment = Array.from({ length: 22 }, () => `<circle cx="${f1(70 + r() * 300)}" cy="${f1(180 + r() * 40)}" r="${f1(2 + r() * 3.5)}" fill="#F08A3C" opacity=".75"/>`).join('');
  return `<svg viewBox="0 0 440 400" aria-hidden="true"><defs>
    <linearGradient id="in-corps" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#EBDCC6"/><stop offset=".32" stop-color="#FFFCF6"/><stop offset=".7" stop-color="#F6EDE0"/><stop offset="1" stop-color="#E0CDB2"/></linearGradient>
    <radialGradient id="in-bouillon" cx="50%" cy="35%" r="70%"><stop offset="0" stop-color="#D98A44"/><stop offset=".7" stop-color="#B95E24"/><stop offset="1" stop-color="#94461A"/></radialGradient>
    <linearGradient id="in-bag" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#9C2321"/><stop offset=".5" stop-color="#7E1A19"/><stop offset="1" stop-color="#5F1211"/></linearGradient>
    <clipPath id="in-corps-c"><path d="M30 196 C 40 306 120 352 220 352 C 320 352 400 306 410 196Z"/></clipPath>
    <clipPath id="in-bouillon-c"><ellipse cx="220" cy="204" rx="172" ry="42"/></clipPath></defs>
    <path d="M152 340 L158 370 Q220 380 282 370 L288 340Z" fill="#D8C4A6"/>
    <g clip-path="url(#in-corps-c)"><rect x="0" y="150" width="440" height="240" fill="url(#in-corps)"/>
      <ellipse cx="220" cy="222" rx="196" ry="62" fill="#B82928"/><ellipse cx="220" cy="232" rx="196" ry="60" fill="#7E1A19" opacity=".18"/></g>
    <ellipse cx="220" cy="196" rx="190" ry="52" fill="#FFFBF4"/>
    <ellipse cx="220" cy="199" rx="178" ry="45" fill="#E6D5BE"/>
    <ellipse cx="220" cy="204" rx="172" ry="42" fill="url(#in-bouillon)"/>
    <g clip-path="url(#in-bouillon-c)">${nouilles}${boeuf}${chou}${coriandre}${piment}
      <ellipse cx="150" cy="196" rx="40" ry="6" fill="#FFE2B0" opacity=".25"/></g>
    <g transform="rotate(22 300 120)"><rect x="296" y="10" width="11" height="198" rx="5.5" fill="url(#in-bag)"/><rect x="296" y="10" width="11" height="34" rx="5.5" fill="#E9B949"/>
    <rect x="316" y="2" width="11" height="200" rx="5.5" fill="url(#in-bag)"/><rect x="316" y="2" width="11" height="34" rx="5.5" fill="#E9B949"/></g>
  </svg>`;
}

function illuSalades() {
  const r = rnd(23);
  // Mèches orientées (même direction générale, légère variation) : rendu « julienne » ordonné
  const meches = (n, cx, cy, rx, ry, ang, len, w, cols, reflet) => Array.from({ length: n }, (_, i) => {
    const t = (i + r() * 0.8) / n;
    const x = cx + (t - 0.5) * rx * 1.5 + (r() - 0.5) * 14, y = cy + (r() - 0.5) * ry * 1.1;
    const a = (ang + (r() - 0.5) * 34) * Math.PI / 180, l = len * (0.7 + r() * 0.5);
    const dx = Math.cos(a) * l / 2, dy = Math.sin(a) * l / 2 * 0.62, b = (r() - 0.5) * 18;
    const d = `M${f1(x - dx)} ${f1(y - dy)} q ${f1(dx + b)} ${f1(dy - b * 0.6)} ${f1(dx * 2)} ${f1(dy * 2)}`;
    const col = cols[i % cols.length];
    return `<path d="${d}" stroke="${col}" stroke-width="${w}" fill="none" stroke-linecap="round"/>` +
      (reflet && i % 2 ? `<path d="${d}" stroke="${reflet}" stroke-width="${f1(w * 0.28)}" fill="none" stroke-linecap="round" transform="translate(-1 -${f1(w * 0.22)})" opacity=".8"/>` : '');
  }).join('');
  const grains = (n, cx, cy, rx, ry, col, rr) => Array.from({ length: n }, () => `<ellipse cx="${f1(cx + (r() - 0.5) * rx * 1.3)}" cy="${f1(cy + (r() - 0.5) * ry * 1.0)}" rx="${rr}" ry="${f1(rr * 0.62)}" fill="${col}" transform="rotate(${Math.round(r() * 180)} ${f1(cx)} ${f1(cy)})" />`).join('');
  const dome = (id, cx, cy, rx, ry, col) => `<ellipse cx="${cx}" cy="${cy + 6}" rx="${rx}" ry="${ry}" fill="${col}" opacity=".9"/>`;

  // Algues (海带丝) : mèches vert profond brillantes, sésame, piment
  const algues = dome('a', 128, 146, 70, 34, '#24461F') +
    meches(30, 128, 146, 70, 34, -18, 58, 6.5, ['#2E5A2A', '#3B6E31', '#284F25'], '#7FAA5E') +
    meches(5, 128, 142, 50, 24, -10, 26, 3.4, ['#C2412A'], null) +
    grains(18, 128, 144, 70, 34, '#F7EDD5', 2.4);
  // Pommes de terre sautées froides (土豆丝) : julienne dorée, poivron rouge, ciboule
  const pdt = dome('p', 314, 142, 70, 34, '#E0B04A') +
    meches(40, 314, 140, 70, 34, 16, 54, 4.6, ['#F2D277', '#E8BE55', '#F7E09A'], '#FFF3C9') +
    meches(6, 314, 138, 50, 24, 22, 40, 3.6, ['#C2412A'], null) +
    meches(5, 314, 136, 46, 22, 10, 18, 3.4, ['#6E9C45'], null);
  // Liangpi (凉皮) : larges rubans translucides dans l'huile pimentée, concombre, cacahuètes
  const rubans = Array.from({ length: 8 }, (_, i) => {
    const y = 250 + i * 10 + (r() - 0.5) * 6, x0 = 98 + r() * 24, x1 = 342 - r() * 24;
    const d = `M${f1(x0)} ${f1(y + 10)} C ${f1(x0 + 60)} ${f1(y - 26 + r() * 10)} ${f1(x1 - 70)} ${f1(y + 34 - r() * 10)} ${f1(x1)} ${f1(y - 4)}`;
    return `<path d="${d}" stroke="#B8462A" stroke-width="27" fill="none" stroke-linecap="round" opacity=".55"/>
      <path d="${d}" stroke="${['#F6E6C4', '#F1DDB4', '#FAEED6'][i % 3]}" stroke-width="22" fill="none" stroke-linecap="round" opacity=".96"/>
      <path d="${d}" stroke="#FFFAEE" stroke-width="4" fill="none" stroke-linecap="round" transform="translate(-2 -6)" opacity=".7"/>`;
  }).join('');
  const sauce = Array.from({ length: 9 }, () => `<ellipse cx="${f1(130 + r() * 180)}" cy="${f1(262 + r() * 60)}" rx="${f1(10 + r() * 18)}" ry="${f1(4 + r() * 5)}" fill="#C9472A" opacity=".55"/>`).join('');
  const liangpi = `<ellipse cx="220" cy="292" rx="140" ry="70" fill="#B9401F"/><ellipse cx="200" cy="282" rx="90" ry="34" fill="#D9653A" opacity=".55"/>` +
    rubans + sauce +
    meches(16, 232, 270, 54, 22, 8, 46, 4.4, ['#7FAE4E', '#A9CF7A', '#6C9A40'], null) +
    grains(12, 220, 288, 120, 52, '#C78A4C', 5) + grains(22, 220, 288, 120, 52, '#FBF3E0', 2.1);
  return `<svg viewBox="0 0 440 400" aria-hidden="true"><defs>${defsAssiette('is1')}${defsAssiette('is2')}${defsAssiette('is3')}</defs>
    ${assiette('is1', 128, 150, 116, 66)}<g clip-path="url(#is1-puits)">${algues}</g>
    ${assiette('is2', 314, 146, 116, 66)}<g clip-path="url(#is2-puits)">${pdt}</g>
    ${assiette('is3', 220, 290, 190, 98)}<g clip-path="url(#is3-puits)">${liangpi}</g>
  </svg>`;
}

const ILLU = { grilles: illuGrilles(), nouilles: illuNouilles(), salades: illuSalades() };

/** Dimensions réelles des photos détourées (pour le ratio, sans saut de mise en page). */
const PHOTO_DIM = { vapeur: [440, 445], soupe: [440, 291], xiaolongbao: [440, 532] };

// ---------------------------------------------------------------- Nos plats
export function renderPlats(d, lang) {
  const P = d.plats;
  const ui = d.textes.ui[lang];
  return P.plats.map((p) => {
    const t = bloc(p, lang);
    const [w, h] = PHOTO_DIM[p.photo] || [440, 440];
    const media = p.photo
      ? `<picture class="plat__img"><source type="image/avif" srcset="img/plats/${p.photo}-440.avif 1x, img/plats/${p.photo}-880.avif 2x"><img src="img/plats/${p.photo}-440.webp" srcset="img/plats/${p.photo}-440.webp 1x, img/plats/${p.photo}-880.webp 2x" alt="${esc(t.nom)}, Ravioli Nord-Est" width="${w}" height="${h}" loading="lazy" decoding="async"></picture>`
      : `<div class="plat__img plat__img--illu" role="img" aria-label="${esc(t.nom)} (${esc(ui.photo_a_venir)})">${ILLU[p.illustration] || ''}</div>`;
    return `<article class="plat" data-plat="${p.cle}">
      <div class="plat__scene" data-tilt><span class="plat__ombre" aria-hidden="true"></span>${media}<span class="plat__sceau" lang="zh-Hans" aria-hidden="true">${esc(p.pastille)}</span></div>
      <div class="plat__texte">
        <h3 class="plat__nom">${esc(t.nom)} ${lang === 'zh' ? `<span class="plat__fr" lang="fr">${esc(p.fr.nom)}</span>` : `<span class="zh" lang="zh-Hans">${esc(p.zh)}</span>`}</h3>
        <p class="plat__desc">${esc(t.desc)}</p>
        <p class="plat__prix"><strong>${esc(t.prix)}</strong>${t.unite ? ` <span class="plat__unite">${esc(t.unite)}</span>` : ''}${P.a_confirmer ? ` <!-- PRIX À CONFIRMER --><em class="a-confirmer">${esc(ui.prix_a_confirmer)}</em>` : ''}</p>
      </div>
    </article>`;
  }).join('');
}

// ---------------------------------------------------------------- Photos du shooting (img/photos, 1x/2x)
/** <picture> AVIF + WebP en 1x/2x. Les fichiers s'appellent img/photos/<nom>-<largeur>.(avif|webp). */
function photo(nom, w, h, alt, cls = '', lazy = true) {
  const s = (ext) => `img/photos/${nom}-${w}.${ext} 1x, img/photos/${nom}-${w * 2}.${ext} 2x`;
  return `<picture class="${cls}"><source type="image/avif" srcset="${s('avif')}"><img src="img/photos/${nom}-${w}.webp" srcset="${s('webp')}" width="${w}" height="${h}" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ''} decoding="async"></picture>`;
}
/** Liste lisible : « a, b et c » / « a, b and c » / « a、b和c » (espaces autour de « 和 » à côté d'un mot latin). */
const latin = /[A-Za-zÀ-ÿ0-9)]/;
const enListe = (arr, lang) => {
  if (arr.length < 2) return arr.join('');
  const debut = arr.slice(0, -1), fin = arr[arr.length - 1];
  if (lang === 'zh') {
    const et = latin.test(debut[debut.length - 1].slice(-1)) || latin.test(fin[0]) ? ' 和 ' : '和';
    return `${debut.join('、')}${et}${fin}`;
  }
  return `${debut.join(', ')} ${lang === 'en' ? 'and' : 'et'} ${fin}`;
};
/** Retire les guillemets d'origine ('' … '' ou " … ") autour d'une citation. */
const sansGuillemets = (s) => String(s || '').replace(/^\s*(?:''|"|“|«)\s*/, '').replace(/\s*(?:''|"|”|»)\s*$/, '');
/** Traduction d'un libellé de formule (textes.json > formules_<lang>), sinon le texte d'origine. */
const trFormule = (d, lang, s, champ = 'textes') => d.textes[`formules_${lang}`]?.[champ]?.[s] || s;

// ---------------------------------------------------------------- Formules (carte.json = carte du site Ody, au caractère près)
/** Prix de la carte Ody (« 8,80 ») tel qu'affiché : « 8,80 € ». */
export const euros = (p) => `${p} €`;

export function renderMidi(d, lang) {
  const ui = d.textes.ui[lang];
  const items = d.carte.formules.map((f, i) => `<li class="formule">
      <p class="formule__tete"><span class="formule__zh" aria-hidden="true">${esc(ui.formules_n)} ${String(i + 1).padStart(2, '0')}</span><span class="formule__nom">${esc(trFormule(d, lang, f.nom, 'noms'))}${lang === 'zh' ? `<span class="formule__fr" lang="fr">${esc(f.nom)}</span>` : ''}</span></p>
      <p class="formule__prix"><span>${esc(euros(f.prix))}</span></p>
      <ul class="formule__details"><li><span class="formule__contenu">${esc(trFormule(d, lang, f.detail))}</span></li></ul>
    </li>`).join('');
  return `${photo('formules-xlb', 520, 650, ui.formules_photo_alt, 'midi__photo')}
  <img class="deco deco--piments" src="img/deco/piments.webp" width="123" height="320" alt="" aria-hidden="true" loading="lazy" data-parallaxe="-18">
  <div class="midi__texte">
    <p class="etiquette etiquette--or">${lang === 'zh' ? '' : '<span class="zh" lang="zh-Hans">套餐</span> '}${esc(ui.formules_sous)}</p>
    <h3 class="midi__titre">${esc(ui.formules_titre)}</h3>
    <ul class="formules">${items}</ul>
    <div class="midi__bas">
      <a class="btn btn--rouge btn--mag" href="#la-carte" data-cursor>${esc(ui.midi_voir)}</a>
      ${d.carte.a_confirmer ? `<!-- PRIX À CONFIRMER --><p class="a-confirmer">${esc(ui.prix_a_confirmer)}</p>` : ''}
    </div>
  </div>`;
}

// ---------------------------------------------------------------- La maison
export function maisonChiffres(d) {
  return [
    { cle: 'depuis', n: d.infos.enseigne.depuis, suffixe: '', han: '年' },
    { cle: 'adresses', n: d.infos.restaurants.length, suffixe: '', han: '店' },
    { cle: 'generations', n: 3, suffixe: '', han: '代' },
    { cle: 'maison', n: 100, suffixe: ' %', han: '手' },
    { cle: 'familles', n: d.carte.rubriques.length, suffixe: '', han: '菜' }, // « Neuf familles » : les rubriques de la carte Ody
  ];
}

export function renderMaison(d, lang) {
  const I = d.infos;
  const M = d.textes.maison[lang];
  const ui = d.textes.ui[lang];
  const tx = lang === 'fr'
    ? { restaurant: I.accroches.restaurant.texte, a_propos: I.a_propos.textes, menu: sansGuillemets(I.accroches.menu.texte), accueil: I.accroches.accueil.texte }
    : { restaurant: M.restaurant, a_propos: M.a_propos, menu: M.menu, accueil: M.accueil };
  const fin = lang === 'zh' ? '。' : '.';
  const point = (s) => (/[.!?…。！？]$/.test(s) ? s : `${s}${fin}`);
  const chiffres = maisonChiffres(d).map((c) => `<li class="chiffre"><span class="chiffre__fil" lang="zh-Hans" aria-hidden="true">${c.han}</span><span class="chiffre__n"><span data-compte="${c.n}">${c.n}</span>${c.suffixe ? `<small>${c.suffixe.trim()}</small>` : ''}</span><span class="chiffre__l">${esc(M.chiffres[c.cle])}</span></li>`).join('');
  const alt = M.alt || d.textes.maison.fr.alt;
  return `<div class="maison__visuel">
      ${photo('maison-tablee', 560, 700, alt[0], 'maison__photo')}
      ${photo('maison-macro', 300, 300, alt[1], 'maison__vignette')}
      <img class="deco deco--lanterne" src="img/deco/lanterne.webp" width="155" height="183" alt="" aria-hidden="true" loading="lazy" data-parallaxe="-26">
    </div>
    <div class="maison__texte">
      <p class="etiquette etiquette--or">${lang === 'zh' ? '' : '<span class="zh" lang="zh-Hans">家</span> '}${esc(M.etiquette)}</p>
      <h2 class="titre-section" id="maison-titre" data-titre-masque>${esc(ui.maison_titre)}</h2>
      <p class="maison__lead">${esc(point(tx.restaurant))}</p>
      <p class="maison__corps">${tx.a_propos.map(esc).join(lang === 'zh' ? '' : ' ')}${lang === 'zh' ? '' : ' '}${esc(point(tx.accueil))}</p>
      <blockquote class="maison__citation"><p>${esc(tx.menu)}</p><footer>${esc(I.accroches.accueil.hashtag)}</footer></blockquote>
    </div>
    <ul class="chiffres">${chiffres}</ul>`;
}

// ---------------------------------------------------------------- Galerie (ruban de photos qui glisse au défilement)
const GALERIE = [
  ['g-baguettes', 'Ravioli vert saisi aux baguettes', 'A green dumpling picked up with chopsticks'],
  ['g-xiaolongbao', 'Panier vapeur ouvert de xiaolongbao', 'An open steamer basket of xiaolongbao'],
  ['g-nouilles', 'Nouilles sautées aux crevettes', 'Stir-fried noodles with prawns'],
  ['g-eventail', 'Paniers vapeur empilés et éventail rouge', 'Stacked steamer baskets and a red fan'],
  ['g-serveuse', 'Bol de raviolis en soupe servi à table', 'A bowl of dumpling soup served at the table'],
  ['g-beignet', 'Beignet trempé dans la sauce pimentée', 'A fritter dipped in chili sauce'],
  ['g-nougat', 'Nougat au sésame et théière', 'Sesame nougat and teapot'],
  ['g-set', 'Beignets sur le set de table au logo de la maison', 'Fritters on the house placemat'],
];
export function renderGalerie(d, lang) {
  const zh = d.textes.galerie_alt?.zh || [];
  return GALERIE.map(([n, fr, en], i) => `<figure class="galerie__item galerie__item--${i % 4}">${photo(n, 380, 475, { fr, en, zh: zh[i] }[lang] || fr, 'galerie__photo')}</figure>`).join('');
}

// ---------------------------------------------------------------- La carte (carte du site Ody, content/carte.json)
/** Vignette carrée d'un plat (img/carte/<photo>-112|224), jamais agrandie au-delà de 224 px. */
const vignette = (nom, alt) => `<picture class="lc__vignette"><source type="image/avif" srcset="img/carte/${nom}-112.avif 1x, img/carte/${nom}-224.avif 2x"><img src="img/carte/${nom}-112.webp" srcset="img/carte/${nom}-112.webp 1x, img/carte/${nom}-224.webp 2x" width="112" height="112" alt="${esc(alt)}" loading="lazy" decoding="async"></picture>`;
/** Le nom tel quel ; la partie en caractères chinois (après « - ») passe en rouge, sans changer le texte. */
const nomPlat = (s) => esc(s).replace(/( - )([㐀-鿿（）()]+)$/, '$1<span class="zh" lang="zh-Hans">$2</span>');

/** Tête de rubrique : une image propre à la famille (img/carte/tete-<cle>-120|240), jamais celle d'un plat, avec le caractère en sceau. */
const teteRub = (r, alt) => `<span class="lc__tete-visuel"><picture><source type="image/avif" srcset="img/carte/tete-${r.cle}-120.avif 1x, img/carte/tete-${r.cle}-240.avif 2x"><img src="img/carte/tete-${r.cle}-120.webp" srcset="img/carte/tete-${r.cle}-120.webp 1x, img/carte/tete-${r.cle}-240.webp 2x" width="120" height="120" alt="${esc(alt)}" loading="lazy" decoding="async"></picture><span class="lc__sceau" lang="zh-Hans" aria-hidden="true">${esc(r.han)}</span></span>`;

/** Nom chinois d'un plat : la partie chinoise de son nom (après « - »), sinon textes.json > carte_zh.noms (traductions sûres). */
const RE_ZH = / - ([㐀-鿿（）()]+)$/;
export const nomZh = (p, d) => p.nom.match(RE_ZH)?.[1] || d.textes.carte_zh?.noms?.[p.nom] || '';

/** En chinois : nom chinois d'abord, nom français (celui de la carte, sans sa partie chinoise) en dessous ;
 *  un plat sans traduction sûre garde son seul nom français. Ailleurs : le nom tel quel. */
function nomPlatLangue(p, lang, d) {
  if (lang !== 'zh') return nomPlat(p.nom);
  const zh = nomZh(p, d);
  const fr = p.nom.replace(RE_ZH, '');
  return zh ? `<span class="lc__nom-zh" lang="zh-Hans">${esc(zh)}</span><span class="lc__nom-fr" lang="fr">${esc(fr)}</span>` : `<span class="lc__nom-fr lc__nom-fr--seul" lang="fr">${esc(fr)}</span>`;
}

function lcItem(p, ui, lang = 'fr', d = null) {
  const detail = p.detail && lang !== 'fr' ? d?.textes[`carte_${lang}`]?.details?.[p.detail] || p.detail : p.detail;
  const alt = lang === 'zh' ? nomZh(p, d) || p.nom : p.nom;
  return `<li class="lc__item${p.photo ? ' lc__item--photo' : ''}${p.indisponible ? ' lc__item--indispo' : ''}">
      ${p.photo ? vignette(p.photo, alt) : ''}
      <span class="lc__nom">${nomPlatLangue(p, lang, d)}${detail ? `<span class="lc__detail">${esc(detail)}</span>` : ''}${p.indisponible ? `<span class="lc__indispo">${esc(ui.lc_indispo)}</span>` : ''}</span>
      <span class="lc__prix">${esc(euros(p.prix))}</span>
    </li>`;
}

export function renderLaCarte(d, lang) {
  const ui = d.textes.ui[lang];
  const C = d.carte;
  const R = C.rubriques;
  // Titres et chapos : ceux de la carte (fr) ; autres langues : titre_<lang> (carte.json) ou textes.json > carte_<lang>.titres, et carte_<lang>.chapos
  const CL = d.textes[`carte_${lang}`] || {};
  const tr = CL.chapos || {};
  const titre = (r) => (lang === 'fr' ? r.titre : r[`titre_${lang}`] || CL.titres?.[r.cle] || r.titre);
  const chapo = (r) => (lang === 'fr' ? r.chapo || '' : tr[r.cle] || '');
  const tetes = d.textes.lc_tetes?.[lang] || d.textes.lc_tetes?.fr || {};
  const tabs = R.map((r, i) => `<button class="lc__onglet" type="button" role="tab" id="lc-${r.cle}-t" aria-controls="lc-${r.cle}" aria-selected="${i === 0}" tabindex="${i === 0 ? 0 : -1}" data-lc-rub="${r.cle}" data-cursor>${lang === 'zh' ? '' : `<span class="lc__onglet-han" lang="zh-Hans" aria-hidden="true">${esc(r.han)}</span>`}${esc(titre(r))}</button>`).join('');
  const panneaux = R.map((r, i) => `<div class="lc__rub" role="tabpanel" id="lc-${r.cle}" aria-labelledby="lc-${r.cle}-t" data-lc-rub="${r.cle}"${i === 0 ? '' : ' hidden'}>
      <div class="lc__rub-tete">
        ${tetes[r.cle] ? teteRub(r, tetes[r.cle]) : lang === 'zh' && r.han === titre(r) ? '' : `<span class="lc__han" lang="zh-Hans" aria-hidden="true">${esc(r.han)}</span>`}
        <div><h3 class="lc__rub-nom">${esc(titre(r))}${lang === 'zh' ? ` <span class="lc__rub-fr" lang="fr">${esc(r.titre)}</span>` : ''}</h3>${chapo(r) ? `<p class="lc__chapo">${esc(chapo(r))}</p>` : ''}</div>
        <p class="lc__compte"><strong>${r.plats.length}</strong> ${esc(ui.lc_propositions)}</p>
      </div>
      <ul class="lc__liste lc__liste--2">${r.plats.map((p) => lcItem(p, ui, lang, d)).join('')}</ul>
    </div>`).join('');
  return `<div class="lc__carte">
    <div class="lc__onglets" role="tablist" aria-label="${esc(ui.lc_rubriques)}">${tabs}</div>
    ${panneaux}
    <div class="lc__pied">
      <p class="lc__note">${esc(C.note?.[lang] || CL.note || C.note?.fr || '')}</p>
      ${C.a_confirmer ? `<!-- PRIX À CONFIRMER --><p class="a-confirmer">${esc(ui.prix_a_confirmer)}</p>` : ''}
      ${ui.lc_noms ? `<p class="lc__noms">${esc(ui.lc_noms)}</p>` : ''}
    </div>
  </div>`;
}

// ---------------------------------------------------------------- FAQ (réponses construites depuis infos.json + carte.json)
export function faqItems(d, lang) {
  const R = d.infos.restaurants;
  const L = (cle) => R.filter((r) => lienOK(r.liens?.[cle])).map((r) => r.nom);
  const C = d.carte;
  const rub = (k) => C.rubriques.find((r) => r.cle === k)?.plats || [];
  const [solo, duo] = C.formules;
  const tr = (s, champ) => trFormule(d, lang, s, champ);
  const surg = rub('surgeles');
  const surgRav = surg.filter((p) => /^Raviolis surgelés/.test(p.nom));
  const surgXlb = surg.filter((p) => /^Xiao Long Bao surgelés/.test(p.nom));
  const qte = (p) => p?.detail?.match(/\d+/)?.[0] || '';
  const guillemets = (s) => (lang === 'fr' ? `« ${s} »` : `“${s}”`);
  // En chinois : nom chinois + cuisson (« 韭菜鸡蛋煎饺 ») quand il existe, sinon le nom français entre guillemets.
  const cuisson = { grilles: '煎饺', vapeur: '蒸饺' };
  const nomVege = (p, k) => {
    if (lang !== 'zh') return guillemets(p.nom);
    const zh = nomZh(p, d);
    return zh ? `${zh}${cuisson[k] || ''}` : guillemets(p.nom.replace(RE_ZH, ''));
  };
  const vege = ['grilles', 'vapeur', 'soupes', 'nouilles'].flatMap((k) => rub(k).map((p) => [p, k]))
    .filter(([p]) => !p.indisponible && /ciboulette, oeufs|tofu sec|végétari/i.test(p.nom))
    .map(([p, k]) => nomVege(p, k));
  const bel = R.find((r) => r.premiere_adresse) || R[0];
  const sansResa = R.filter((r) => !lienOK(r.liens?.reserver) && r.telephone);
  const J = {
    // Adresses et téléphones gardent leur ponctuation latine, même en chinois (lisibilité, au caractère près)
    adresses: enListe(R.map((r) => `${r.nom}, ${r.adresse} (${r.code_postal})`), lang),
    resa_en_ligne: enListe(L('reserver'), lang),
    resa_tel: enListe(sansResa.map((r) => `${r.nom} (${r.telephone})`), lang),
    livraison: enListe(L('livraison'), lang),
    emporter: enListe(L('emporter'), lang),
    solo_nom: tr(solo?.nom || '', 'noms'), solo_prix: euros(solo?.prix || ''), solo_detail: tr(solo?.detail || ''),
    duo_nom: tr(duo?.nom || '', 'noms'), duo_prix: euros(duo?.prix || ''), duo_detail: tr(duo?.detail || ''),
    surg_prix: euros(surgRav[0]?.prix || ''), surg_qte: qte(surgRav[0]), surg_n: String(surgRav.length),
    xlb_prix: euros(surgXlb[0]?.prix || ''), xlb_qte: qte(surgXlb[0]),
    vege: enListe(vege, lang),
    depuis: String(d.infos.enseigne.depuis),
    belleville: `${bel.adresse}, ${bel.code_postal} ${bel.ville}`,
  };
  return d.textes.faq[lang].map((it) => ({ q: it.q, a: it.a.replace(/\{(\w+)\}/g, (_, k) => J[k] ?? '') }));
}

export function renderFaq(d, lang) {
  return faqItems(d, lang).map((it, i) => `<details class="faq__item"${i === 0 ? ' open' : ''}>
      <summary class="faq__q" data-cursor><span class="faq__num" aria-hidden="true">${String(i + 1).padStart(2, '0')}</span><span class="faq__q-txt">${esc(it.q)}</span><span class="faq__signe" aria-hidden="true"></span></summary>
      <div class="faq__a"><p>${esc(it.a)}</p></div>
    </details>`).join('');
}

/** Bandeau : une ligne de texte simple qui défile en continu (piste = 4 fois le motif, boucle sur -25 %, voir initBandeau).
 *  Données : ui[lang].bandeau = [phrases]. */
export function renderBandeau(d, lang) {
  // Un seul carrousel de texte, simple : les phrases séparées par un point, qui défilent en continu.
  const phrases = d.textes.ui[lang].bandeau || [];
  const motif = phrases.map((t) => `<span class="bandeau__mot">${esc(t)}</span><span class="bandeau__sep" aria-hidden="true">·</span>`).join('');
  return `<div class="bandeau__rang" aria-hidden="true"><div class="bandeau__piste">${motif.repeat(4)}</div></div>
  <p class="sr-only">${esc(phrases.join(' · '))}</p>`;
}

// ---------------------------------------------------------------- Film : textes des scènes
export function renderScenes(d, lang) {
  const F = d.textes.film;
  const ch = d.textes.chapitres[lang] || d.textes.chapitres.fr;
  // En chinois, l'étiquette ne répète pas le caractère décoratif (déjà en grand sur la scène).
  const zhEti = (zh) => (zh && lang !== 'zh' ? ` · <span class="zh" lang="zh-Hans">${esc(zh)}</span>` : '');
  const sc = F.scenes.map((s) => {
    const t = bloc(s, lang);
    return `<div class="scene" data-scene="${s.cle}" data-debut="${s.debut}" data-fin="${s.fin}" data-chapitre="${s.chapitre}">
      ${s.zh ? `<span class="scene__zh" lang="zh-Hans" aria-hidden="true">${esc(s.zh)}</span>` : ''}
      <div class="scene__carte">
        <p class="etiquette"><span class="scene__num">0${s.chapitre}</span> ${esc(ch[s.chapitre - 1])}${zhEti(s.zh)}</p>
        <h2 class="scene__titre" data-split>${esc(t.titre)}</h2>
        ${t.texte ? `<p class="scene__texte" data-split>${esc(t.texte)}</p>` : ''}
      </div>
    </div>`;
  }).join('');
  const f = F.fin;
  const tf = bloc(f, lang);
  const fin = `<div class="scene scene--fin" data-scene="fin" data-chapitre="5">
      <span class="scene__zh" lang="zh-Hans" aria-hidden="true">${esc(f.zh)}</span>
      <div class="scene__carte">
        <p class="etiquette"><span class="scene__num">05</span> ${esc(ch[4])}${zhEti(f.zh)}</p>
        <h2 class="scene__titre" data-split>${esc(tf.titre)}</h2>
        <p class="scene__texte" data-split>${esc(tf.texte)}</p>
        <a class="btn btn--rouge btn--mag" href="#adresses" data-cursor>${esc(tf.bouton)}</a>
      </div>
    </div>`;
  return sc + fin;
}

// ---------------------------------------------------------------- Footer
// Icônes du pied (pleines, simples, aria-hidden : le texte à côté dit déjà tout).
const ICO = {
  lieu: '<path fill-rule="evenodd" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.6a2.6 2.6 0 1 1 0-5.2 2.6 2.6 0 0 1 0 5.2Z"/>',
  tel: '<path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25c1.1.37 2.3.57 3.6.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1.02l-2.2 2.2Z"/>',
  instagram: '<path fill-rule="evenodd" d="M7.5 2h9A5.5 5.5 0 0 1 22 7.5v9a5.5 5.5 0 0 1-5.5 5.5h-9A5.5 5.5 0 0 1 2 16.5v-9A5.5 5.5 0 0 1 7.5 2Zm0 2A3.5 3.5 0 0 0 4 7.5v9A3.5 3.5 0 0 0 7.5 20h9a3.5 3.5 0 0 0 3.5-3.5v-9A3.5 3.5 0 0 0 16.5 4h-9ZM12 7a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm5.25-3.5a1.25 1.25 0 1 1 0 2.5 1.25 1.25 0 0 1 0-2.5Z"/>',
  tiktok: '<path d="M16.6 2h-3.4v13.6a2.9 2.9 0 1 1-2.1-2.8V9.3a6.3 6.3 0 1 0 5.5 6.3V8.7A8 8 0 0 0 21 10.2V6.8a4.6 4.6 0 0 1-4.4-4.8Z"/>',
  livraison: '<path fill-rule="evenodd" d="M7 7V6.5a5 5 0 0 1 10 0V7h3.1l1 15H2.9l1-15H7Zm2 0h6v-.5a3 3 0 0 0-6 0V7Z"/>',
};
const ico = (k, cls = 'f-ico') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICO[k]}</svg>`;

/** Pied : une carte par adresse = quartier + arrondissement, adresse (lien Google Maps), téléphone (lien d'appel).
 *  Adresse et téléphone affichés tels quels (infos.json). */
export function renderFooterAdresses(d, lang) {
  const ui = d.textes.ui[lang] || d.textes.ui.fr;
  return d.infos.restaurants.map((r) => {
    const a = arr(r.code_postal);
    const tel = r.telephone ? `<a class="f-adr__tel" href="${esc(r.telephone_lien)}" data-cursor>${ico('tel')}<span class="f-adr__num">${esc(r.telephone)}</span><span class="f-adr__appel" aria-hidden="true">${esc(ui.appeler)}</span></a>` : '';
    return `<li class="f-adr__item">
      <p class="f-adr__tete"><span class="f-adr__nom">${esc(r.nom)}</span><span class="f-adr__arr">${esc(a[lang] || a.fr)}</span></p>
      <a class="f-adr__lieu" href="${esc(mapsUrl(r))}" ${ext} data-cursor>${ico('lieu')}<span class="f-adr__txt"><span>${esc(r.adresse)}</span><span>${esc(r.code_postal)} ${esc(r.ville)}</span></span></a>
      ${tel}
    </li>`;
  }).join('');
}
export function renderReseaux(d) {
  const S = d.infos.reseaux || {};
  const names = { instagram: 'Instagram', tiktok: 'TikTok' };
  const out = Object.entries(S).filter(([, v]) => lienOK(v)).map(([k, v]) => `<li><a class="f-res" href="${esc(v.url)}" ${ext} data-cursor>${ICO[k] ? ico(k) : ''}<span>${names[k] || k}</span></a></li>`);
  const liv = d.infos.restaurants.map((r) => lienOK(r.liens?.livraison)).find(Boolean);
  if (liv) out.push(`<li><a class="f-res" href="${esc(liv)}" ${ext} data-cursor>${ico('livraison')}<span>Deliveroo</span></a></li>`);
  return out.join('');
}

// ---------------------------------------------------------------- SEO : schema.org
export function jsonLd(d, lang = 'fr') {
  const site = 'https://raviolinordest.fr/';
  const graph = d.infos.restaurants.map((r) => {
    const o = {
      '@type': 'Restaurant',
      '@id': `${site}#${r.cle}`,
      name: `Ravioli Nord-Est ${r.nom}`,
      alternateName: d.infos.enseigne.nom_zh,
      url: site,
      image: `${site}img/og.jpg`,
      telephone: r.telephone,
      servesCuisine: ['Chinoise', 'Raviolis chinois', 'Cuisine du Nord-Est de la Chine'],
      priceRange: '€',
      address: { '@type': 'PostalAddress', streetAddress: r.adresse, postalCode: r.code_postal, addressLocality: r.ville, addressCountry: 'FR' },
      parentOrganization: { '@id': `${site}#marque` },
    };
    o.hasMenu = `${site}#la-carte`; // une seule carte (site Ody) pour les cinq adresses
    const resa = lienOK(r.liens?.reserver);
    o.acceptsReservations = resa ? resa : true;
    return o;
  });
  const sameAs = Object.values(d.infos.reseaux || {}).filter(lienOK).map((v) => v.url);
  graph.unshift({ '@type': 'Organization', '@id': `${site}#marque`, name: 'Ravioli Nord-Est', alternateName: d.infos.enseigne.nom_zh, url: site, logo: `${site}img/logo-long.webp`, foundingDate: String(d.infos.enseigne.depuis), sameAs });
  if (d.carte && d.textes.faq) graph.push({ '@type': 'FAQPage', '@id': `${site}#faq`, inLanguage: htmlLang(lang), mainEntity: faqItems(d, lang).map((it) => ({ '@type': 'Question', name: it.q, acceptedAnswer: { '@type': 'Answer', text: it.a } })) });
  return JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 0).replace(/</g, '\\u003c');
}

/** Toutes les zones à remplir : nom de zone (data-zone) → HTML */
export function zones(d, lang) {
  const c = renderCarte(d, lang);
  return {
    scenes: renderScenes(d, lang),
    'carte-lignes': c.lignes,
    'carte-pins': c.pins,
    'carte-fiches': c.fiches,
    'carte-liste': c.liste,
    adresses: renderAdresses(d, lang),
    bandeau: renderBandeau(d, lang),
    plats: renderPlats(d, lang),
    midi: renderMidi(d, lang),
    maison: renderMaison(d, lang),
    galerie: renderGalerie(d, lang),
    'la-carte': renderLaCarte(d, lang),
    faq: renderFaq(d, lang),
    'choix-reserver': renderChoix(d, lang, 'reserver'),
    'choix-carte': renderChoix(d, lang, 'carte'),
    'footer-adresses': renderFooterAdresses(d, lang),
    reseaux: renderReseaux(d),
  };
}
