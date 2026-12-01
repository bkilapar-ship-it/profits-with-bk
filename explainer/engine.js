/*
 * Branded explainer engine (service studio). Copied from explainer/engine.js on 28 Nov 2026 and changed so every
 * video is drawn in the client's own brand: name, tagline, colours and logo come from opts.brand (see brand.js).
 * Turns an episode file (episodes/*.json) into an animated 1920x1080 SVG for one language.
 * Used by the editor (live preview), player.html (rendering) and render.js (video files).
 *
 * Episode shape (see episodes/inflation.json):
 *   { id, title:{lang:..}, languages:{ en:{name,currency,locale,decimals}, te:{...} },
 *     scenes:[ { type, duration, data:{...same in every language}, lang:{ en:{lines:[..], ...}, te:{...} } } ] }
 *
 * Recordings: scene.lang.<lang>.take = { file, kind:'video'|'voice', dur, in, out, store:'device' }
 *   (in/out = where the voice starts and ends, in seconds). That language's scene then follows the voice length.
 *   store 'device': the recording itself stays in the browser that made it; only these timings are in the file.
 *
 * Each scene type below lists its editable fields, so the editor can build its form automatically.
 * Adding a new kind of scene = adding one entry to SCENES. Changing words, prices, order or timing = editing the episode file only.
 */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg', W = 1920, H = 1080, FADE = 0.45;
  // Recordings ("takes"): a scene with a recording in a language lasts as long as the voice, plus a short
  // lead-in before the voice starts and a pause after it ends. The animation stretches to fit.
  const LEAD = 0.3, TAIL = 0.5;
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const lerp = (a, b, u) => a + (b - a) * u;
  let BETA = false; // BETA motion polish (off by default). Same start and end times, only the feel in between changes.
  const easeOld = u => (u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2);
  const easeNew = u => (u < .5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2); // smoother start and stop than the old curve
  const ease = u => (BETA ? easeNew(u) : easeOld(u));
  const easeOut = u => 1 - Math.pow(1 - u, 3);
  const settle = u => { const c = 1.35; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); }; // gentle overshoot then settle
  const bounce = u => { const n = 7.5625, d = 2.75; if (u < 1 / d) return n * u * u; if (u < 2 / d) return n * (u -= 1.5 / d) * u + .75; if (u < 2.5 / d) return n * (u -= 2.25 / d) * u + .9375; return n * (u -= 2.625 / d) * u + .984375; };
  const prog = (t, a, b) => clamp((t - a) / (b - a));
  // ---- brand colours: the original drawing colours are swapped for the brand's at one place (el), so every scene follows the brand
  let CMAP = null, LOGO = null;
  const hex2 = h => { h = String(h).replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); const n = parseInt(h, 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
  const mix = (a, b, u) => { const A = hex2(a), B = hex2(b); return '#' + A.map((x, i) => Math.round(x + (B[i] - x) * u).toString(16).padStart(2, '0')).join(''); };
  function themeMap(b) {
    if (!b || !b.colors) return null;
    const bg = b.colors.background, ac = b.colors.accent, tx = b.colors.text;
    return {
      '#ffd166': ac, '#ffb703': ac, '#e9c46a': mix(ac, '#ffffff', .15), '#f0a93a': mix(ac, '#000000', .18), '#e09f3e': mix(ac, '#000000', .14),
      '#fff0b3': mix(ac, '#ffffff', .6), '#fff3c4': mix(ac, '#ffffff', .65), '#e8c15a': mix(ac, '#000000', .06), '#b88a1f': mix(ac, '#000000', .35),
      '#0d1b2a': bg, '#10294a': mix(bg, '#ffffff', .08), '#1b3a5c': mix(bg, '#ffffff', .14), '#13263b': mix(bg, '#ffffff', .05),
      '#0b1522': mix(bg, '#000000', .2), '#05101c': mix(bg, '#000000', .45), '#1b2433': mix(bg, '#ffffff', .06),
      '#8ecae6': tx, '#cfe3ff': mix(tx, '#ffffff', .5), '#9fb3c8': mix(tx, '#808080', .3)
    };
  }
  const CATTR = { fill: 1, stroke: 1, 'stop-color': 1 };
  function el(tag, attrs, parent, text) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) { let v = attrs[k]; if (CMAP && CATTR[k] && typeof v === 'string' && v[0] === '#') { const m = CMAP[v.toLowerCase()]; if (m) v = m; } e.setAttribute(k, v); }
    if (text != null) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  /** Shrinks a text element's font until it fits maxW pixels. */
  function fit(e, maxW) {
    if (!e.dataset.fs) e.dataset.fs = e.getAttribute('font-size');
    let f = +e.dataset.fs; e.setAttribute('font-size', f);
    try { while (e.getComputedTextLength() > maxW && f > 12) { f -= 1; e.setAttribute('font-size', f); } } catch (err) { /* not in the DOM yet */ }
  }
  function txt(parent, x, y, s, size, weight, fill, opts = {}) {
    const e = el('text', Object.assign({ x, y, 'font-size': size, 'font-weight': weight, fill, 'text-anchor': opts.anchor || 'middle' }, opts.attrs || {}), parent, s);
    if (opts.max) { e.dataset.max = opts.max; }
    return e;
  }
  const fitAll = g => g.querySelectorAll('text[data-max]').forEach(e => fit(e, +e.dataset.max));
  const fill = (s, vars) => String(s == null ? '' : s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m));

  // ---------------------------------------------------------------- characters
  function makePerson(parent, c = {}) {
    const C = Object.assign({ shirt: '#f4a261', shirtB: '#e09f3e', pants: '#264d7a', pantsB: '#1d3557', skin: '#b5835a', hair: '#2b2118' }, c);
    const root = el('g', {}, parent), P = { root };
    el('ellipse', { cx: 0, cy: 0, rx: 60, ry: 10, fill: '#000', opacity: .15 }, root);
    P.body = el('g', {}, root);
    const limb = (color, len, w) => { const g = el('g', {}, P.body); el('rect', { x: -w / 2, y: 0, width: w, height: len, rx: w / 2, fill: color }, g); return g; };
    P.legB = limb(C.pantsB, 145, 30); P.armB = limb(C.shirtB, 118, 24);
    el('rect', { x: -40, y: -270, width: 80, height: 140, rx: 28, fill: C.shirt }, P.body);
    P.legF = limb(C.pants, 145, 30);
    P.head = el('g', {}, P.body);
    el('circle', { cx: 0, cy: -312, r: 38, fill: C.skin }, P.head);
    el('path', { d: 'M-38 -318 a38 38 0 0 1 76 -6 q-30 -18 -76 6z', fill: C.hair }, P.head);
    el('circle', { cx: 18, cy: -314, r: 4.5, fill: '#2b2118' }, P.head);
    P.mouth = el('path', { d: 'M14 -296 q8 6 16 0', stroke: '#2b2118', 'stroke-width': 3.5, fill: 'none', 'stroke-linecap': 'round' }, P.head);
    P.armF = el('g', {}, P.body);
    el('rect', { x: -12, y: 0, width: 24, height: 118, rx: 12, fill: C.shirt }, P.armF);
    P.hold = el('g', {}, P.armF);
    el('circle', { cx: 0, cy: 118, r: 14, fill: C.skin }, P.armF);
    P.set = (x, y, s, o = {}) => {
      root.setAttribute('transform', `translate(${x},${y}) scale(${s})`);
      root.setAttribute('opacity', o.op == null ? 1 : o.op);
      P.body.setAttribute('transform', `translate(0,${-(o.bob || 0)})`);
      P.legB.setAttribute('transform', `translate(0,-140) rotate(${o.legB || 0})`);
      P.legF.setAttribute('transform', `translate(0,-140) rotate(${o.legF || 0})`);
      P.armB.setAttribute('transform', `translate(0,-250) rotate(${o.armB || 0})`);
      P.armF.setAttribute('transform', `translate(0,-250) rotate(${o.armF || 0})`);
      const m = o.mood == null ? 1 : o.mood;
      P.mouth.setAttribute('d', `M14 ${-296 - (m < 0 ? 3 : 0)} q8 ${6 * m} 16 0`);
      P.head.setAttribute('transform', `rotate(${o.tilt || 0} 0 -300)`);
    };
    return P;
  }
  const walk = (t, speed = 1.7) => { const ph = t * 2 * Math.PI * speed, s = Math.sin(ph); return { legF: 26 * s, legB: -26 * s, armF: -22 * s, armB: 22 * s, bob: Math.abs(Math.cos(ph)) * 7 }; };

  // ---------------------------------------------------------------- props
  const ITEM_KINDS = ['bread', 'milk', 'eggs', 'apple', 'cheese', 'rice', 'tea', 'banana'];
  function item(kind, parent) {
    const g = el('g', {}, parent);
    switch (kind) {
      case 'bread': el('rect', { x: -55, y: -62, width: 110, height: 62, rx: 30, fill: '#d4a373' }, g); [-25, 0, 25].forEach(x => el('path', { d: `M${x - 8} -48 l14 26`, stroke: '#a9743f', 'stroke-width': 5, 'stroke-linecap': 'round' }, g)); break;
      case 'milk': el('rect', { x: -34, y: -120, width: 68, height: 120, rx: 6, fill: '#fff', stroke: '#8ecae6', 'stroke-width': 4 }, g); el('path', { d: 'M-34 -120 L0 -150 L34 -120 Z', fill: '#e9f5fb', stroke: '#8ecae6', 'stroke-width': 4 }, g); el('rect', { x: -34, y: -80, width: 68, height: 34, fill: '#219ebc' }, g); break;
      case 'eggs': [-30, 0, 30].forEach(x => el('ellipse', { cx: x, cy: -50, rx: 18, ry: 24, fill: '#fff6e5', stroke: '#e0c9a6', 'stroke-width': 3 }, g)); el('rect', { x: -56, y: -44, width: 112, height: 44, rx: 8, fill: '#c9ada7' }, g); break;
      case 'apple': el('circle', { cx: 0, cy: -44, r: 44, fill: '#e63946' }, g); el('path', { d: 'M0 -88 q4 -18 18 -22', stroke: '#6b4226', 'stroke-width': 6, fill: 'none' }, g); el('ellipse', { cx: 16, cy: -100, rx: 14, ry: 7, fill: '#2a9d8f', transform: 'rotate(-30 16 -100)' }, g); break;
      case 'cheese': el('path', { d: 'M-60 0 L60 0 L60 -70 Z', fill: '#ffd166' }, g); el('path', { d: 'M-60 0 L60 -70 L60 -82 L-60 -6 Z', fill: '#f4b400' }, g); [[20, -20, 8], [40, -40, 6], [0, -8, 5]].forEach(([x, y, r]) => el('circle', { cx: x, cy: y, r, fill: '#f4b400' }, g)); break;
      case 'rice': el('path', { d: 'M-46 0 L-52 -96 Q0 -116 52 -96 L46 0 Z', fill: '#f1e3c6', stroke: '#c9a77a', 'stroke-width': 4 }, g); el('rect', { x: -40, y: -66, width: 80, height: 34, rx: 6, fill: '#2a9d8f' }, g); break;
      case 'tea': el('rect', { x: -44, y: -100, width: 88, height: 100, rx: 8, fill: '#9c2f2f' }, g); el('rect', { x: -44, y: -70, width: 88, height: 30, fill: '#ffd166' }, g); el('path', { d: 'M-10 -90 q10 -16 20 0', stroke: '#ffd166', 'stroke-width': 5, fill: 'none' }, g); break;
      case 'banana': el('path', { d: 'M-58 -30 Q0 30 58 -60 Q40 -10 -50 -14 Z', fill: '#ffd166', stroke: '#e9b200', 'stroke-width': 4 }, g); break;
      default: el('rect', { x: -45, y: -90, width: 90, height: 90, rx: 12, fill: '#8ecae6' }, g);
    }
    return g;
  }
  function coin(parent, x, y, s) { const g = el('g', { transform: `translate(${x},${y}) scale(${s})` }, parent); el('ellipse', { rx: 34, ry: 12, cy: 6, fill: '#c99700' }, g); el('ellipse', { rx: 34, ry: 12, fill: '#ffd166', stroke: '#c99700', 'stroke-width': 3 }, g); return g; }
  function priceCard(parent, x, y, label, stroke) {
    const g = el('g', { transform: `translate(${x},${y})` }, parent);
    el('rect', { x: -160, y: -74, width: 320, height: 148, rx: 22, fill: '#fff', stroke, 'stroke-width': 6 }, g);
    txt(g, 0, -20, label, 30, 700, '#6b7f8e', { max: 290 });
    return { g, v: txt(g, 0, 46, '', 64, 800, stroke) };
  }
  function bulb(parent, x, y, s, glow) { // the brand's logo (an uploaded picture), or a round badge with the brand's initials
    const g = el('g', { transform: `translate(${x},${y}) scale(${s})` }, parent);
    if (glow) el('circle', { cx: 0, cy: -10, r: 70, fill: '#ffd166', opacity: .12 }, g);
    if (LOGO && LOGO.src) { el('image', { href: LOGO.src, x: -50, y: -60, width: 100, height: 100, preserveAspectRatio: 'xMidYMid meet' }, g); return g; }
    if (LOGO) { el('circle', { cx: 0, cy: -10, r: 48, fill: '#ffd166' }, g); el('text', { x: 0, y: 8, 'font-size': LOGO.initials.length > 1 ? 44 : 54, 'font-weight': 800, fill: '#0d1b2a', 'text-anchor': 'middle' }, g, LOGO.initials); return g; }
    const svg = parent.ownerSVGElement || (parent.tagName === 'svg' ? parent : null);
    let fillG = '#ffd166';
    if (svg) {
      const defs = svg.querySelector('defs') || el('defs', {}, svg);
      if (!defs.querySelector('#bulbGlass')) {
        const rg = el('radialGradient', { id: 'bulbGlass', cx: .4, cy: .3, r: .8 }, defs);
        el('stop', { offset: 0, 'stop-color': '#fff0b3' }, rg); el('stop', { offset: .55, 'stop-color': '#ffd166' }, rg); el('stop', { offset: 1, 'stop-color': '#f0a93a' }, rg);
      }
      fillG = 'url(#bulbGlass)';
    }
    const l = el('g', { transform: 'translate(0,-10) scale(.42) translate(-100,-108)' }, g);
    const rays = el('g', { stroke: '#ffd166', 'stroke-width': 11, 'stroke-linecap': 'round' }, l);
    [[100, -8, 100, -34], [154, 6.5, 167, -16], [46, 6.5, 33, -16], [193.5, 46, 216, 33], [6.5, 46, -16, 33]].forEach(([a, b, c, d]) => el('line', { x1: a, y1: b, x2: c, y2: d }, rays));
    el('path', { d: 'M100 12 C48 12 14 52 14 100 C14 134 34 156 52 176 C60 186 62 194 62 204 L138 204 C138 194 140 186 148 176 C166 156 186 134 186 100 C186 52 152 12 100 12Z', fill: fillG }, l);
    el('rect', { x: 60, y: 212, width: 80, height: 16, rx: 8, fill: '#9aa7bb' }, l);
    el('rect', { x: 74, y: 232, width: 52, height: 13, rx: 6.5, fill: '#66758c' }, l);
    el('path', { d: 'M34 132 C50 76 92 150 84 104 C78 74 44 104 70 128 C94 150 112 98 120 100 L166 100', fill: 'none', stroke: '#0d1b2a', 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, l);
    el('path', { d: 'M150 50 l4 12 l12 4 l-12 4 l-4 12 l-4 -12 l-12 -4 l12 -4z', fill: '#fffdf3' }, l);
    return g;
  }

  // ---------------------------------------------------------------- scene library
  // base: the length the scene was designed for (seconds). The animation stretches to whatever duration the episode gives it.
  // cues: where each voiceover line starts, in base seconds (used when the number of lines matches).
  // fields: what the editor shows. per:'lang' = different in each language, per:'data' = same for every language.
  const SCENES = {};
  /** Start of each spoken line, in seconds after the voice starts: matched to the pauses found in your recording (take.marks) when there are some, otherwise spread by line length. */
  function relStarts(lines, tk, span, own) {
    if (!tk && Array.isArray(own) && own.length === lines.length && lines.length > 1) { let prev = -1; return own.map((x, j) => { const v = j === 0 ? 0 : clamp(+x || 0, prev + .3, Math.max(prev + .3, span - .3)); prev = v; return v; }); } // your own line times, set in "Lines and timing"
    if (tk && tk.marksOn && Array.isArray(tk.marks) && tk.marks.length >= lines.length) return tk.marks.slice(0, lines.length).map((m, j) => j === 0 ? 0 : clamp(m - tk.in, 0, Math.max(0, span - .3)));
    const tot = lines.reduce((a, q) => a + Math.max(12, String(q).length), 0); let acc = 0; return lines.map(q => { const x = acc; acc += span * Math.max(12, String(q).length) / tot; return x; });
  }
  /** When each spoken line starts and ends inside a scene (same split of the recording as the captions use). */
  function lineTimesOf(S, ctx) {
    const lines = (S.L.lines || []).filter(x => String(x).trim()), tk = S.L.take, spanT = tk ? tk.out - tk.in : ctx.dur, offT = tk ? LEAD - .15 : 0;
    const st = relStarts(lines, tk, spanT, S.L.lineAt).map(x => offT + x);
    return { n: lines.length, st, en: st.map((x, j) => j + 1 < st.length ? st[j + 1] : offT + spanT + .35) };
  }

  const NOTE_Y = 1064; // small notes and sources sit under the caption bar (935 to 1027), so a caption never hides them
  const CARD_ICONS = ['card', 'fuel', 'dollar', 'phone', 'fingerprint', 'list', 'shop', 'basket', 'lock', 'tick', 'stop', 'bank', 'question', 'pound', 'agent', 'network', 'shield', 'id', 'alert', 'scales', 'bulb', 'detergent', 'soap', 'milk', 'cheese', 'person', 'people', 'home', 'school', 'book', 'health', 'heart', 'clock', 'calendar', 'chart', 'email', 'chat', 'laptop', 'globe', 'car', 'leaf', 'star', 'gear', 'target', 'idea', 'camera', 'money', 'wifi', 'cloud', 'plane', 'passport', 'suitcase', 'pin', 'beach', 'mountain', 'ticket', 'hotel', 'palm', 'sun', 'boat', 'train', 'compass', 'map', 'pool', 'food', 'toiletries', 'clothes', 'shoes', 'hat', 'sunglasses', 'charger', 'towel', 'swimwear', 'medicine', 'suncream', 'item'];
  // Layouts for the presenter scene, like the ones common on YouTube. Your camera picture always sits in the "slot" box.
  const PRES_LAYOUTS = {
    talking: { label: 'Talking head: big and centred, title across the top', slot: { x: 480, y: 200, w: 960, h: 720, r: 36 } },
    cut: { label: 'Standing in front of the banner: only you, no box (cut-out)', slot: { x: 260, y: 150, w: 1400, h: 788, r: 0, mode: 'cut' } },
    soft: { label: 'Soft edges: your whole picture, no box, edges fade into the banner', slot: { x: 302, y: 190, w: 1316, h: 740, r: 0, mode: 'soft' } },
    side: { label: 'Side by side: you on one side, title on the other' },
    circle: { label: 'Circle: you in a round frame, big title beside you' },
    wide: { label: 'Wide: large centred picture under the title', slot: { x: 400, y: 245, w: 1120, h: 630, r: 32 } },
    screen: { label: 'My screen: a screen recording shown whole in a frame (not cropped)', slot: { x: 360, y: 245, w: 1200, h: 675, r: 24, mode: 'fit' } },
    full: { label: 'Full width: picture fills the top, captions underneath', slot: { x: 0, y: 0, w: 1920, h: 925, r: 0 } },
  };
  // "My video" in any scene: a round bubble in a corner, or the scene shrunk to one side with your video beside it
  const CAM_LAYOUTS = {
    'screen-right': { label: 'My SCREEN recording on the right (shown whole), scene small on the left', slot: { x: 860, y: 230, w: 1010, h: 568, r: 24, mode: 'fit' }, panel: { x: 50, y: 298, s: .4 } },
    'screen-left': { label: 'My SCREEN recording on the left (shown whole), scene small on the right', slot: { x: 50, y: 230, w: 1010, h: 568, r: 24, mode: 'fit' }, panel: { x: 1102, y: 298, s: .4 } },
    'bubble-right': { label: 'Round bubble, bottom right', slot: { x: 1560, y: 600, w: 330, h: 330, r: 165 } },
    'bubble-left': { label: 'Round bubble, bottom left', slot: { x: 30, y: 600, w: 330, h: 330, r: 165 } },
    'side-right': { label: 'Scene on the left, my video on the right', slot: { x: 1250, y: 150, w: 620, h: 760, r: 36 }, panel: { x: 50, y: 190, s: .6 } },
    'side-left': { label: 'My video on the left, scene on the right', slot: { x: 50, y: 150, w: 620, h: 760, r: 36 }, panel: { x: 718, y: 190, s: .6 } },
  };
  const camSlot = scene => { const T = SCENES[scene.type]; if (!T) return null; if (T.camera) return T.slot(sceneData(scene)); const c = CAM_LAYOUTS[sceneData(scene).cam]; return c ? c.slot : null; };
  const presLayout = d => { d = d || {}; return d.layout && PRES_LAYOUTS[d.layout] ? d.layout : (d.side === 'wide' ? 'wide' : 'side'); };
  /** Chart-style decoration for the talking-head background: candles and a rising line on each side (drawn from scratch, no logos). */
  /** Background of the channel banner: soft glow, golden dots, and the line that starts tangled and becomes straight, ending in a sparkle. */
  function bannerDecor(parent, uid) {
    const g = el('g', {}, parent), svg = parent.ownerSVGElement, defs = svg.querySelector('defs');
    const halo = el('radialGradient', { id: 'bh' + uid, cx: .5, cy: .5, r: .5 }, defs);
    el('stop', { offset: 0, 'stop-color': '#ffd166', 'stop-opacity': .2 }, halo); el('stop', { offset: 1, 'stop-color': '#ffd166', 'stop-opacity': 0 }, halo);
    el('ellipse', { cx: 960, cy: 500, rx: 800, ry: 380, fill: `url(#bh${uid})` }, g);
    const tr = el('linearGradient', { id: 'bt' + uid, x1: 0, y1: 0, x2: 1, y2: 0 }, defs);
    el('stop', { offset: 0, 'stop-color': '#e09f3e', 'stop-opacity': .25 }, tr); el('stop', { offset: .4, 'stop-color': '#ffd166', 'stop-opacity': .8 }, tr); el('stop', { offset: 1, 'stop-color': '#ffd166' }, tr);
    const t = el('g', { transform: 'translate(0,-35) scale(.75)' }, g), d = 'M-40 1130 C 50 1040 140 1250 240 1130 S 380 1040 450 1170 S 570 1250 650 1120 S 790 1090 860 1170 C 920 1236 980 1178 1040 1180 L 2430 1180';
    el('path', { d, fill: 'none', stroke: `url(#bt${uid})`, 'stroke-width': 14, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, t);
    el('path', { d, fill: 'none', stroke: '#ffd166', 'stroke-width': 3, 'stroke-linecap': 'round', opacity: .35, transform: 'translate(0,34)' }, t);
    el('path', { d: 'M2470 1120 l12 40 l40 12 l-40 12 l-12 40 l-12 -40 l-40 -12 l40 -12z', fill: '#fff6dc' }, t);
    [[1750, 180, 5, .5], [285, 190, 6, .4], [1600, 830, 5, .6]].forEach(([x, y, r, o]) => el('circle', { cx: x, cy: y, r, fill: '#ffd166', opacity: o }, g));
    return g;
  }
  function chartDecor(parent, uid) {
    const g = el('g', {}, parent);
    [[0, '#3aa0ff', 1], [1, '#ff7a45', -1]].forEach(([k, col, dir]) => {
      const x0 = k ? 1500 : 60;
      for (let i = 0; i < 9; i++) {
        const h = 120 + ((i * 97 + k * 53) % 220), x = x0 + i * 40, yb = 930 - ((i * 61 + k * 29) % 140), up = (i + k) % 3 !== 0;
        el('line', { x1: x + 11, x2: x + 11, y1: yb - h - 30, y2: yb + 22, stroke: col, 'stroke-width': 3, opacity: .45 }, g);
        el('rect', { x, y: yb - h, width: 22, height: h * .62, rx: 3, fill: up ? col : 'none', stroke: col, 'stroke-width': 3, opacity: .5 }, g);
      }
      const pts = []; for (let i = 0; i < 9; i++) pts.push(`${x0 + i * 40 + 11},${700 - i * 38 * dir - ((i * 53) % 50)}`);
      el('polyline', { points: pts.join(' '), fill: 'none', stroke: k ? '#ffb347' : '#7fd1ff', 'stroke-width': 5, 'stroke-linejoin': 'round', opacity: .7 }, g);
      for (let i = 0; i < 5; i++) txt(g, x0 + 20 + (i % 3) * 110, 330 + i * 120, ((i * 37 + k * 11) % 90 / 10 + 0.2).toFixed(3), 30, 700, col, { anchor: 'start', attrs: { opacity: .28 } });
    });
    const rg = el('radialGradient', { id: 'pgl' + uid, cx: .5, cy: .55, r: .5 }, parent.ownerSVGElement ? parent.ownerSVGElement.querySelector('defs') || parent : parent);
    el('stop', { offset: 0, 'stop-color': '#3a6ea5', 'stop-opacity': .55 }, rg); el('stop', { offset: 1, 'stop-color': '#3a6ea5', 'stop-opacity': 0 }, rg);
    el('rect', { x: 360, y: 80, width: 1200, height: 1000, fill: `url(#pgl${uid})` }, g);
    return g;
  }

  SCENES.presenter = {
    label: 'Presenter (you on camera)', base: 5, captions: true, camera: true,
    /** Where your camera picture sits on screen (it is cropped to fill this box). */
    slot(data) {
      const lay = presLayout(data), side = (data || {}).side;
      if (PRES_LAYOUTS[lay].slot) return PRES_LAYOUTS[lay].slot;
      if (lay === 'circle') return { x: side === 'left' ? 150 : 1170, y: 230, w: 600, h: 600, r: 300 };
      return side === 'center' ? { x: 610, y: 150, w: 700, h: 600, r: 36 } : { x: side === 'left' ? 110 : 1110, y: 150, w: 700, h: 760, r: 36 };
    },
    fields: [
      { k: 'title', per: 'lang', kind: 'text', label: 'Title (shown on screen)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per caption)' },
      { k: 'layout', per: 'data', kind: 'select', options: Object.keys(PRES_LAYOUTS).map(k => [k, PRES_LAYOUTS[k].label]), label: 'Layout' },
      { k: 'side', per: 'data', kind: 'select', options: ['left', 'right', 'center'], label: 'Which side (for Side by side and Circle)' },
      { k: 'story', per: 'data', kind: 'select', options: [['', 'None'], ['shops', 'Animated story on the empty half: two shops and the agent (Side by side or Circle)']], label: 'Animated story beside you' },
      { k: 'popups', per: 'lang', kind: 'lines', label: 'Popups behind you while you speak, one per line, as: line number | picture | word. The picture appears when that spoken line starts and goes away again. Pictures: ' + CARD_ICONS.join(', ') },
    ],
    defaults: { data: { layout: 'talking', side: 'right' }, lang: { title: 'Topic title', lines: ['Say hello and introduce the topic.'] } },
    build(g, S, ctx) {
      const lay = presLayout(S.data), side = S.data.side || 'right', r = this.slot(S.data), banner = lay === 'talking' || lay === 'cut' || lay === 'soft';
      const bg = el('g', {}, g);
      const grd = el('linearGradient', { id: 'pg' + ctx.uid, x1: 0, y1: 0, x2: 1, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#0d1b2a' }, grd); el('stop', { offset: 1, 'stop-color': banner ? '#10294a' : '#1b3a5c' }, grd);
      el('rect', { width: W, height: H, fill: `url(#pg${ctx.uid})` }, bg);
      const dots = el('g', { opacity: .18 }, bg);
      for (let i = 0; i < 26; i++) { const x = (i * 337) % W, y = (i * 211) % H; el('circle', { cx: x, cy: y, r: 3 + (i % 4) * 2, fill: '#ffd166' }, dots); }
      if (banner) bannerDecor(bg, ctx.uid);
      else { const big = bulb(bg, side === 'left' ? 1500 : 420, 560, 6.5, false); big.setAttribute('opacity', .07); }
      // popups that come and go behind you, each tied to a spoken line (the camera picture is drawn on top of them)
      const popSpec = (S.L.popups || []).map(x => String(x).split('|').map(q => q.trim())).filter(a => a.length >= 2 && +a[0] > 0 && a[1]).map(a => ({ line: +a[0] - 1, icon: a[1].toLowerCase(), label: a[2] || '' })), popLines = (S.L.lines || []).filter(x => String(x).trim());
      const pops = []; let storyFn = null;
      if (popSpec.length && popLines.length) {
        const tk = S.L.take, spanT = tk ? tk.out - tk.in : ctx.dur, offT = tk ? LEAD - .15 : 0;
        const st = relStarts(popLines, tk, spanT).map(x => offT + x), en = st.map((x, j) => (j + 1 < st.length ? st[j + 1] : offT + spanT + .35));
        // popups sit right beside you (just outside the camera picture, or just outside your shoulders for cut-out layouts), nearest column first
        const half = r.mode ? 520 : null, lx = half ? 960 - half : r.x, rx = half ? 960 + half : r.x + r.w, sides = [];
        const room = (a2, b2) => b2 - a2; // free width on that side
        if (room(0, lx) >= 240) sides.push({ dir: -1, edge: lx, free: lx }); if (room(rx, W) >= 240) sides.push({ dir: 1, edge: rx, free: W - rx });
        if (sides.length === 2 && Math.max(sides[0].free, sides[1].free) >= 700) sides.splice(sides[0].free >= sides[1].free ? 1 : 0, 1);
        const slots = [], rows = [340, 520, 700];
        rows.forEach((yy, ri) => [0, 1].forEach(ci => sides.forEach((sd, si) => { if (sd.free < 240 + ci * 260) return; slots.push([Math.round(sd.edge + sd.dir * (125 + ci * 250)), yy + ((ri + ci + si) % 2) * 25]); })));
        if (!slots.length) slots.push([960, 330]);
        // side by side (or circle): the whole empty half becomes a stage where each spoken line's picture pops up BIG, one line at a time
        const bigSd = sides.length === 1 && sides[0].free >= 700 ? sides[0] : null, bigCx = bigSd ? (bigSd.dir < 0 ? bigSd.edge / 2 : bigSd.edge + bigSd.free / 2) : 0;
        const per = {};
        const storyKind = !bigSd ? '' : ['shops', 'agentshop', 'compare'].includes(S.data.story) ? S.data.story : (S.data.story == null && popSpec.some(p => p.icon === 'shop') ? 'shops' : ''), storyOn = !!storyKind, SA = Math.max(0, (+S.data.storyFrom || 3) - 1);
        popSpec.forEach(p => { if (st[p.line] != null && !(storyOn && p.line >= SA)) (per[p.line] = per[p.line] || []).push(p); });
        const popG = el('g', {}, g); let k = 0;
        Object.keys(per).forEach(j => { const arr = per[j], len = en[j] - st[j]; arr.forEach((p, i) => {
          const [px, py] = slots[k % slots.length], gg = el('g', { opacity: 0 }, popG);
          const ring = el('circle', { r: 78, fill: 'none', stroke: '#ffd166', 'stroke-width': 5 }, gg);
          el('circle', { r: 78, fill: '#0b1522', opacity: .9, stroke: '#ffd166', 'stroke-width': 5 }, gg);
          const ic = el('g', { transform: 'scale(.74)' }, gg); cardIcon(ic, p.icon);
          if (p.label) { const t = txt(gg, 0, 134, p.label, 32, 800, '#fff', { max: 236, attrs: { stroke: '#05101c', 'stroke-width': 7, 'paint-order': 'stroke' } }); void t; }
          const Bz = bigSd ? (arr.length > 2 ? 1.1 : arr.length > 1 ? 1.45 : 1.9) : 1, bx = bigSd ? bigCx + (i - (arr.length - 1) / 2) * (arr.length > 2 ? 300 : 380) : px, by = bigSd ? 470 : py;
          pops.push({ gg, ring, B: Bz, px: bx, py: by, k, t0: st[j] + .12 + (len * .78) * (i / arr.length), life: (bigSd ? (l0 => Math.max(1, Math.min(l0, en[j] - (st[j] + .12 + (len * .78) * (i / arr.length)) - .05)))(Math.min(4.4, Math.max(2.6, len / arr.length * 1.5 + 1))) : Math.min(4.4, Math.max(2.6, len / arr.length * 1.5 + 1))) }); k++; }); });
        if (storyOn) { // the animated story on the empty half, timed to the spoken lines
          const sc0 = Math.min(1, (bigSd.free - 40) / 940), sg = el('g', { transform: `translate(${Math.round(bigCx - 450 * sc0)},${Math.round(150 + (1 - sc0) * 40)}) scale(${sc0})` }, g);
          const L1 = (i2, f) => i2 < st.length ? (f ? en[i2] : st[i2]) : (f ? offT + spanT : offT + spanT * .9), tA = L1(SA), tB = L1(SA + 1), tC = L1(SA + 2), tD = L1(SA + 3), tE = L1(SA + 3, 1), tAe = L1(SA, 1), tBe = L1(SA + 1, 1), tCe = L1(SA + 2, 1);
          const ico = (par, name, k2) => { const q = el('g', {}, par), w2 = el('g', { transform: `scale(${k2})` }, q); cardIcon(w2, name); return q; };
          const pill = (par, cx, cy, w2, text, fill, col) => { const q = el('g', {}, par); el('rect', { x: cx - w2 / 2, y: cy - 26, width: w2, height: 52, rx: 26, fill, stroke: '#05101c', 'stroke-width': 3 }, q); txt(q, cx, cy + 9, text, 26, 800, col, { max: w2 - 24 }); return q; };
          const shop = (x0, col, name, items) => { const q = el('g', {}, sg);
            el('rect', { x: x0, y: 250, width: 280, height: 310, fill: '#e9edf2' }, q); el('rect', { x: x0, y: 232, width: 280, height: 30, fill: '#c9d2dc' }, q);
            el('rect', { x: x0 + 20, y: 170, width: 240, height: 52, rx: 10, fill: '#264653' }, q); txt(q, x0 + 140, 207, name, 32, 800, '#ffd166', { max: 210 });
            for (let i = 0; i < 7; i++) el('path', { d: `M${x0 + i * 40} 262 h40 v34 q-20 18 -40 0 z`, fill: i % 2 ? '#fff' : col }, q);
            el('rect', { x: x0 + 20, y: 330, width: 160, height: 140, rx: 8, fill: '#bde0fe', stroke: '#264653', 'stroke-width': 6 }, q);
            items.forEach((n, i) => { const it = ico(q, n, .5); it.setAttribute('transform', `translate(${x0 + 62 + i * 76},${420}) scale(.62)`); });
            el('rect', { x: x0 + 196, y: 380, width: 66, height: 180, fill: '#264653' }, q); return q; };
          if (storyKind === 'shops') {
          const s1 = shop(20, '#2a9d8f', 'SHOP 1', ['detergent', 'soap']), s2 = shop(600, '#e76f51', 'SHOP 2', ['milk', 'cheese']);
          el('rect', { x: -10, y: 560, width: 920, height: 14, rx: 7, fill: '#3a4a60', opacity: .9 }, sg);
          const tg1 = pill(sg, 160, 118, 330, 'Cheapest: detergent, soap', '#2a9d8f', '#fff'), tg2 = pill(sg, 740, 118, 330, 'Best quality: milk, cheese', '#ffd166', '#1b2433');
          const pw = el('g', {}, sg), PP = makePerson(pw, { shirt: '#4cc9f0', shirtB: '#3a9bbd' });
          const bub = el('g', {}, sg); el('rect', { x: 280, y: 190, width: 340, height: 120, rx: 30, fill: '#fff', stroke: '#05101c', 'stroke-width': 4 }, bub); txt(bub, 450, 240, 'Two shops?', 36, 800, '#1b2433', { max: 300 }); txt(bub, 450, 285, 'Such a hassle…', 34, 800, '#1b2433', { max: 300 }); // above the walking person's head
          const ag = el('g', {}, sg); el('circle', { r: 62, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 6 }, ag); ico(ag, 'agent', .85);
          const t1 = pill(sg, 160, 56, 110, '✓', '#16a34a', '#fff'), t2 = pill(sg, 740, 56, 110, '✓', '#16a34a', '#fff');
          const bas = el('g', {}, sg); el('circle', { r: 100, fill: '#0b1522', opacity: .92, stroke: '#ffd166', 'stroke-width': 6 }, bas); ico(bas, 'basket', 1.1);
          const flyN = ['detergent', 'soap', 'milk', 'cheese'], fly = flyN.map((n, i) => { const q = el('g', {}, sg); const w3 = el('g', { transform: 'scale(.6)' }, q); cardIcon(w3, n); return q; });
          const paid = pill(sg, 450, 600, 420, 'Paid for you ✓', '#2a9d8f', '#fff');
          storyFn = t => {
            const pop = (q, t0, x, y, k2 = 1) => { const a = prog(t, t0, t0 + .45), bnc = bounce(a); q.setAttribute('opacity', Math.min(1, a * 3)); q.setAttribute('transform', `translate(${x},${y}) scale(${lerp(.3, 1, bnc) * k2})`); };
            const inA = ease(prog(t, tA, tA + .6));
            s1.setAttribute('transform', `translate(${(1 - inA) * -400},0)`); s2.setAttribute('transform', `translate(${(1 - inA) * 400},0)`); s1.setAttribute('opacity', inA); s2.setAttribute('opacity', inA);
            pop(tg1, tA + .9, 0, 0); pop(tg2, tA + (tAe - tA) * .55, 0, 0);
            // the person (lazy walking back and forth), then relaxing while the agent works
            const walkOn = t >= tB - .2 && t < tC + .3, fade = t >= tC ? 1 - ease(prog(t, tC, tC + .6)) * .65 : ease(prog(t, tB - .2, tB + .3));
            const wt = Math.max(0, t - tB), ph = Math.sin(wt * .8), moving = t < tCe && t >= tB && t < tC, x = 450 + 170 * ph, dir = Math.cos(wt * .8) >= 0 ? 1 : -1;
            pw.setAttribute('transform', `translate(${moving ? x : 450},560) scale(${moving ? dir : 1},1)`);
            PP.set(0, 0, .62, Object.assign({ op: Math.max(0, fade), mood: t > (tB + tBe) / 2 && t < tC ? -1 : 1 }, moving ? walk(wt, 1.6) : {}));
            const bq = prog(t, tB + (tBe - tB) * .5, tB + (tBe - tB) * .5 + .4) * (1 - prog(t, tBe, tBe + .4)); bub.setAttribute('opacity', bq); bub.setAttribute('transform', `translate(0,${(1 - bq) * 20})`);
            // the agent visits both shops, then everything goes into the basket and is paid
            const ak = prog(t, tC + .3, tD - .1), ax = ak < .25 ? lerp(450, 160, ease(ak / .25)) : ak < .6 ? lerp(160, 740, ease((ak - .25) / .35)) : lerp(740, 450, ease((ak - .6) / .4)), ay = 330 + Math.sin(ak * 12) * 10 - (ak > .25 ? 0 : 0);
            const agOn = t >= tC + .2 && t < tD + .3; ag.setAttribute('opacity', agOn ? ease(prog(t, tC + .2, tC + .6)) * (1 - ease(prog(t, tD, tD + .3))) : 0); ag.setAttribute('transform', `translate(${ax},${ay - 40}) scale(${.8 + Math.sin(t * 6) * .03})`);
            pop(t1, tC + .3 + (tD - tC) * .25 * .9, 0, 0); pop(t2, tC + .3 + (tD - tC) * .6 * .9, 0, 0);
            const ba = prog(t, tD, tD + .5); bas.setAttribute('opacity', Math.min(1, ba * 3)); bas.setAttribute('transform', `translate(450,430) scale(${lerp(.3, 1, bounce(ba))})`);
            fly.forEach((q, i) => { const f = prog(t, tD + .4 + i * .35, tD + 1.1 + i * .35), sx = [160, 220, 740, 690][i], sy = 440; q.setAttribute('opacity', f > 0 && f < 1 ? 1 : 0); q.setAttribute('transform', `translate(${lerp(sx, 450, ease(f))},${lerp(sy, 430, ease(f)) - Math.sin(f * Math.PI) * 120}) scale(${1 - f * .3})`); });
            const pa = prog(t, tD + 2.0, tD + 2.5); paid.setAttribute('opacity', Math.min(1, pa * 3)); paid.setAttribute('transform', `translate(0,${(1 - bounce(pa)) * 30})`);
          };
          } else {
          const tF = L1(SA + 4), tFe = L1(SA + 4, 1), pop = (t, q, t0, x, y, k2 = 1) => { const a2 = prog(t, t0, t0 + .45), bnc = bounce(a2); q.setAttribute('opacity', Math.min(1, a2 * 3)); q.setAttribute('transform', `translate(${x},${y}) scale(${lerp(.3, 1, bnc) * k2})`); };
          const note = txt(g, side === 'left' ? 1785 : 145, 912, 'Example prices, made up for this video.', 28, 600, '#9fb3c8', { anchor: side === 'left' ? 'end' : 'start', max: 900 }); note.setAttribute('font-style', 'italic');
          if (storyKind === 'agentshop') {
            // you say what you need, the AI agent visits both shops and adds up each total, pays inside your limit, Shop B wins, then the question
            const s1 = shop(20, '#2a9d8f', 'SHOP A', ['detergent', 'soap']), s2 = shop(600, '#e76f51', 'SHOP B', ['detergent', 'soap']);
            el('rect', { x: -10, y: 560, width: 920, height: 14, rx: 7, fill: '#3a4a60', opacity: .9 }, sg);
            const pwr = el('g', {}, sg), PP = makePerson(pwr, { shirt: '#4cc9f0', shirtB: '#3a9bbd' });
            // speech bubbles sit above the shopper's head (head top is at about y 343), with a little tail pointing down to it
            const tail = (par, y0) => el('path', { d: `M432 ${y0 - 2} L450 ${y0 + 20} L468 ${y0 - 2}`, fill: '#fff', stroke: '#05101c', 'stroke-width': 4, 'stroke-linejoin': 'round' }, par);
            const need = el('g', {}, sg); tail(need, 315); el('rect', { x: 290, y: 165, width: 320, height: 150, rx: 30, fill: '#fff', stroke: '#05101c', 'stroke-width': 4 }, need); txt(need, 450, 211, 'I need:', 34, 800, '#1b2433', { max: 280 });
            { const i1 = ico(need, 'detergent', .6), i2 = ico(need, 'soap', .6); i1.setAttribute('transform', 'translate(395,265) scale(.62)'); i2.setAttribute('transform', 'translate(505,265) scale(.62)'); }
            const ag = el('g', {}, sg); el('circle', { r: 62, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 6 }, ag); ico(ag, 'agent', .85);
            const tgA = pill(sg, 160, 118, 190, '£7.40', '#264653', '#fff'), tgB = pill(sg, 740, 118, 190, '£7.10', '#2a9d8f', '#fff');
            const lim = pill(sg, 450, 56, 500, 'Pays inside your limit ✓', '#ffd166', '#1b2433'), cdi = el('g', {}, sg); { const w2 = el('g', { transform: 'scale(.55)' }, cdi); cardIcon(w2, 'card'); }
            const hi = el('rect', { x: 585, y: 160, width: 310, height: 415, rx: 18, fill: 'none', stroke: '#2a9d8f', 'stroke-width': 10 }, sg), win = pill(sg, 740, 610, 300, 'Shop B wins ✓', '#16a34a', '#fff');
            const ask = el('g', {}, sg); tail(ask, 315); el('rect', { x: 215, y: 170, width: 470, height: 145, rx: 34, fill: '#fff', stroke: '#05101c', 'stroke-width': 4 }, ask); txt(ask, 450, 228, 'What else could an', 36, 800, '#1b2433', { max: 420 }); txt(ask, 450, 278, 'AI agent pay for?', 36, 800, '#1b2433', { max: 420 });
            storyFn = t => {
              const inA = ease(prog(t, tA, tA + .6)), bq = prog(t, tA + .3, tA + .8) * (1 - prog(t, tBe - .2, tBe + .2));
              s1.setAttribute('opacity', inA); s2.setAttribute('opacity', inA); s1.setAttribute('transform', `translate(${(1 - inA) * -300},0)`); s2.setAttribute('transform', `translate(${(1 - inA) * 300},0)`);
              const dim = t >= tD ? ease(prog(t, tD, tD + .5)) : 0; s1.setAttribute('opacity', inA * (1 - dim * .55));
              pwr.setAttribute('transform', 'translate(450,560)'); PP.set(0, 0, .62, { op: ease(prog(t, tA - .1, tA + .4)) * (1 - ease(prog(t, tC, tC + .5)) * .5), mood: 1 });
              need.setAttribute('opacity', bq); need.setAttribute('transform', `translate(0,${(1 - bq) * 20})`);
              const ak = prog(t, tB, tBe); const ax = ak < .2 ? lerp(450, 160, ease(ak / .2)) : ak < .6 ? 160 : ak < .8 ? lerp(160, 740, ease((ak - .6) / .2)) : 740, ay = 330 + Math.sin(t * 6) * 8;
              const agOn = t >= tB - .1 && t < tD + .6; ag.setAttribute('opacity', agOn ? ease(prog(t, tB - .1, tB + .3)) * (1 - ease(prog(t, tD + .2, tD + .6))) : 0); ag.setAttribute('transform', `translate(${t >= tBe ? lerp(740, 450, ease(prog(t, tBe, tC))) : ax},${ay - 40}) scale(${.8 + Math.sin(t * 6) * .03})`);
              pop(t, tgA, tB + (tBe - tB) * .25, 0, 0); pop(t, tgB, tB + (tBe - tB) * .72, 0, 0);
              pop(t, lim, tC + .2, 0, 0); { const f = prog(t, tC + .5, tC + 1.4); cdi.setAttribute('opacity', f > 0 && f < 1 ? 1 : 0); cdi.setAttribute('transform', `translate(${lerp(450, 740, ease(f))},${lerp(300, 330, ease(f)) - Math.sin(f * Math.PI) * 90}) scale(${1 - f * .3})`); }
              const h = prog(t, tD, tD + .45); hi.setAttribute('opacity', Math.min(1, h * 3)); pop(t, win, tD + .25, 0, 0);
              const aq = prog(t, tF + .1, tF + .6) * (1 - prog(t, tFe - .1, tFe + .3) * 0); ask.setAttribute('opacity', aq); ask.setAttribute('transform', `translate(0,${(1 - aq) * 20})`);
            };
          } else { // compare: two price boards, the totals, the winner, then the agent (with 7+ lines: like / share / subscribe over the last two)
            const base = el('g', {}, sg);
            const panel = (x0, name, col, rows, total) => { const q = el('g', {}, base); el('rect', { x: x0, y: 130, width: 410, height: 430, rx: 26, fill: '#0f2236', stroke: col, 'stroke-width': 6 }, q);
              const head = el('rect', { x: x0 + 90, y: 102, width: 230, height: 56, rx: 28, fill: col, stroke: '#05101c', 'stroke-width': 3 }, q); void head; txt(q, x0 + 205, 142, name, 34, 800, '#fff', { max: 200 });
              const rs = rows.map((r, i) => { const rg = el('g', {}, q), iw = el('g', { transform: `translate(${x0 + 70},${255 + i * 120}) scale(.6)` }, rg); cardIcon(iw, r[0]); txt(rg, x0 + 125, 255 + i * 120 + 12, r[1], 28, 700, '#cfe3ff', { anchor: 'start', max: 150 }); txt(rg, x0 + 385, 255 + i * 120 + 14, r[2], 38, 800, '#fff', { anchor: 'end', max: 110 }); return rg; });
              el('rect', { x: x0 + 30, y: 400, width: 350, height: 4, rx: 2, fill: '#3a4a60' }, q);
              const tot = el('g', {}, q); txt(tot, x0 + 60, 478, 'Total', 36, 700, '#9fb3c8', { anchor: 'start', max: 120 }); txt(tot, x0 + 380, 482, total, 56, 800, '#ffd166', { anchor: 'end', max: 200 });
              txt(q, x0 + 205, 538, 'Made-up example prices', 26, 700, '#9fb3c8', { max: 360 }); // the £ figures are illustrative, so say so on screen
              return { q, rs, tot }; };
            const PA = panel(10, 'SHOP A', '#e76f51', [['detergent', 'Detergent', '£3.90'], ['soap', 'Soap', '£3.50']], '£7.40'), PB = panel(480, 'SHOP B', '#2a9d8f', [['detergent', 'Detergent', '£4.10'], ['soap', 'Soap', '£3.00']], '£7.10');
            const tk = el('g', {}, base); el('circle', { r: 38, fill: '#16a34a', stroke: '#05101c', 'stroke-width': 4 }, tk); el('path', { d: 'M-16 2 l11 12 l22 -26', fill: 'none', stroke: '#fff', 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, tk);
            const win = pill(base, 685, 598, 400, 'Wins on the total ✓', '#16a34a', '#fff'), diff = pill(base, 685, 60, 330, '£0.30 less', '#ffd166', '#1b2433');
            const ag = el('g', {}, base); el('circle', { r: 54, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 6 }, ag); ico(ag, 'agent', .75); const agp = pill(base, 560, 598, 440, 'An AI agent can add it up', '#264653', '#fff');
            const bud = pill(base, 450, 60, 440, 'Buys only within your budget ✓', '#ffd166', '#1b2433'), hasBud = /budget|limit/i.test(String(popLines[SA + 4] || ''));
            // like / share / subscribe over the last two spoken lines ("Tell me below", "link in the comments"): the price boards step back
            const CT = st.length > SA + 5, tG = L1(SA + 5), tH = st.length > SA + 6 ? L1(SA + 6) : 1e9, cta = el('g', { opacity: 0 }, sg), gold = '#ffd166';
            const qb = el('g', {}, cta); el('path', { d: 'M300 196 L270 246 L360 196 Z', fill: '#fff', stroke: '#05101c', 'stroke-width': 4, 'stroke-linejoin': 'round' }, qb); el('rect', { x: 150, y: 36, width: 600, height: 160, rx: 40, fill: '#fff', stroke: '#05101c', 'stroke-width': 4 }, qb); el('rect', { x: 262, y: 186, width: 104, height: 14, fill: '#fff' }, qb);
            txt(qb, 450, 106, 'The total, or each price?', 46, 800, '#1b2433', { max: 560 }); txt(qb, 450, 166, 'Tell me below', 38, 700, '#2a9d8f', { max: 560 });
            const ring = q => el('circle', { r: 80, fill: '#13263b', stroke: gold, 'stroke-width': 6 }, q);
            const lk = (() => { const q = el('g', {}, cta); ring(q); const th = el('g', {}, q), tw = el('g', { transform: 'scale(1.2)' }, th); el('rect', { x: -60, y: -8, width: 28, height: 62, rx: 7, fill: gold }, tw); el('path', { d: 'M-24 54 V-4 L6 -52 Q20 -62 28 -46 L20 -12 H54 Q66 -10 62 4 L52 44 Q48 56 36 56 H-24 Z', fill: gold }, tw); txt(q, 0, 140, 'Like', 36, 800, '#fff', { max: 200 }); const rays = []; for (let i = 0; i < 8; i++) rays.push(el('line', { stroke: gold, 'stroke-width': 7, 'stroke-linecap': 'round', 'data-a': i * Math.PI / 4 }, q)); const pl = txt(q, 70, -84, '+1', 44, 800, '#52b788'); return { q, th, rays, pl }; })();
            const sh = (() => { const q = el('g', {}, cta); ring(q); const nd = [[-38, 0], [34, -42], [34, 42]]; nd.slice(1).forEach(([x, y]) => el('line', { x1: nd[0][0], y1: nd[0][1], x2: x, y2: y, stroke: '#8ecae6', 'stroke-width': 7 }, q)); nd.forEach(([x, y]) => el('circle', { cx: x, cy: y, r: 17, fill: gold }, q)); const dots = nd.slice(1).map(() => el('circle', { r: 8, fill: '#fff' }, q)); txt(q, 0, 140, 'Share', 36, 800, '#fff', { max: 200 }); return { q, nd, dots }; })();
            const bl = (() => { const q = el('g', {}, cta); ring(q); const inn = el('g', {}, q), b2 = el('g', { transform: 'translate(0,4) scale(1.2)' }, inn); el('path', { d: 'M0 -50 q-34 0 -34 40 v22 l-12 16 h92 l-12 -16 v-22 q0 -40 -34 -40 z', fill: gold }, b2); el('circle', { cx: 0, cy: 48, r: 9, fill: gold }, b2); const arcs = [-1, 1].map(sd => el('path', { d: `M${sd * 66} -24 q${sd * 12} 24 0 48`, fill: 'none', stroke: '#fff', 'stroke-width': 6, 'stroke-linecap': 'round' }, q)); txt(q, 0, 140, 'Bell', 36, 800, '#fff', { max: 200 }); return { q, inn, arcs }; })();
            const sb = el('g', {}, cta), sbB = el('rect', { x: -150, y: -48, width: 300, height: 96, rx: 48, fill: '#e62117', stroke: '#05101c', 'stroke-width': 3 }, sb), sbT = txt(sb, 0, 15, 'Subscribe', 44, 800, '#fff', { max: 260 });
            const cur = el('g', {}, cta); el('path', { d: 'M0 0 L0 44 L12 34 L21 54 L31 49 L22 30 L38 30 Z', fill: '#fff', stroke: '#05101c', 'stroke-width': 3, 'stroke-linejoin': 'round' }, cur);
            const lnk = el('g', {}, cta); el('rect', { x: 150, y: 40, width: 600, height: 140, rx: 36, fill: gold, stroke: '#05101c', 'stroke-width': 4 }, lnk); txt(lnk, 450, 100, 'Full video:', 40, 800, '#1b2433', { max: 560 }); txt(lnk, 450, 154, 'link in the comments', 40, 800, '#1b2433', { max: 560 });
            const arw = el('g', {}, cta); [0, 1].forEach(i => el('path', { d: `M-26 ${i * 26} L0 ${i * 26 + 24} L26 ${i * 26}`, fill: 'none', stroke: gold, 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, arw));
            const ctaFn = t => {
              const o = ease(prog(t, tG - .1, tG + .45)); base.setAttribute('opacity', 1 - o); base.setAttribute('transform', `translate(${450 * o * .15},${330 * o * .15}) scale(${1 - o * .15})`); cta.setAttribute('opacity', o); if (o <= 0) return;
              const lh = ease(prog(t, tH - .1, tH + .3)), qi = prog(t, tG, tG + .45); qb.setAttribute('opacity', Math.min(1, qi * 3) * (1 - lh)); qb.setAttribute('transform', `translate(-90,${60 + (1 - bounce(qi)) * 24})`);
              const lp = prog(t, tG + .25, tG + .7); lk.q.setAttribute('opacity', Math.min(1, lp * 3)); lk.q.setAttribute('transform', `translate(60,360) scale(${lerp(.3, 1, bounce(lp))})`);
              const tl = t > tG + .6 && t < tG + 1.4 ? -22 * Math.sin(prog(t, tG + .6, tG + 1.4) * Math.PI) : 0; lk.th.setAttribute('transform', `rotate(${tl})`);
              const bu = prog(t, tG + .7, tG + 1.5); lk.rays.forEach(r => { const a = +r.getAttribute('data-a'), r0 = 92 + bu * 18, r1 = r0 + 30 * Math.sin(bu * Math.PI); r.setAttribute('x1', Math.cos(a) * r0); r.setAttribute('y1', Math.sin(a) * r0); r.setAttribute('x2', Math.cos(a) * r1); r.setAttribute('y2', Math.sin(a) * r1); r.setAttribute('opacity', bu > 0 && bu < 1 ? 1 - bu * .6 : 0); });
              const pq = prog(t, tG + .8, tG + 1.8); lk.pl.setAttribute('opacity', pq > 0 && pq < 1 ? Math.sin(pq * Math.PI) : 0); lk.pl.setAttribute('transform', `translate(0,${-pq * 50})`);
              const sp = prog(t, tG + .55, tG + 1); sh.q.setAttribute('opacity', Math.min(1, sp * 3)); sh.q.setAttribute('transform', `translate(230,360) scale(${lerp(.3, 1, bounce(sp))})`);
              sh.dots.forEach((d, i) => { const q = prog(((t - tG) - i * .25) % 1.1, 0, .8); d.setAttribute('cx', lerp(sh.nd[0][0], sh.nd[i + 1][0], q)); d.setAttribute('cy', lerp(sh.nd[0][1], sh.nd[i + 1][1], q)); d.setAttribute('opacity', t > tG + 1 ? 1 : 0); });
              const sbp = prog(t, tG + .85, tG + 1.35), tap = tG + 2.05, pressed = t >= tap, ssc = t > tap - .1 && t < tap + .25 ? 1 - .07 * Math.sin(prog(t, tap - .1, tap + .25) * Math.PI) : 1;
              sb.setAttribute('opacity', Math.min(1, sbp * 3)); sb.setAttribute('transform', `translate(500,${360 + (1 - bounce(sbp)) * 50}) scale(${ssc})`); sbB.setAttribute('fill', pressed ? '#33475f' : '#e62117'); const want = pressed ? 'Subscribed ✓' : 'Subscribe'; if (sbT.textContent !== want) { sbT.textContent = want; fit(sbT, 260); }
              const cp = prog(t, tG + 1.3, tap); cur.setAttribute('opacity', ease(prog(t, tG + 1.3, tG + 1.5)) * (1 - ease(prog(t, tap + .5, tap + .9)))); cur.setAttribute('transform', `translate(${lerp(760, 540, ease(cp))},${lerp(560, 378, ease(cp)) + (t > tap - .1 && t < tap + .2 ? 6 : 0)})`);
              const bp = prog(t, tap + .1, tap + .55); bl.q.setAttribute('opacity', Math.min(1, bp * 3)); bl.q.setAttribute('transform', `translate(712,360) scale(${.7 * lerp(.3, 1, bounce(bp))})`);
              const rg = t > tap + .4 ? 22 * Math.exp(-(t - tap - .4) * 1.1) * Math.sin((t - tap - .4) * 16) : 0; bl.inn.setAttribute('transform', `rotate(${rg} 0 -56)`); bl.arcs.forEach(a => a.setAttribute('opacity', t > tap + .4 && t < tap + 2.6 ? .5 + .5 * Math.sin((t - tap) * 16) : 0));
              const kp = prog(t, tH, tH + .45); lnk.setAttribute('opacity', Math.min(1, kp * 3)); lnk.setAttribute('transform', `translate(360,${60 + (1 - bounce(kp)) * 30}) scale(${lerp(.6, 1, bounce(kp))}) translate(-450,0)`);
              arw.setAttribute('opacity', Math.min(1, prog(t, tH + .3, tH + .6) * 3)); arw.setAttribute('transform', `translate(360,${258 + Math.abs(Math.sin((t - tH) * 4)) * 14})`);
            };
            storyFn = t => {
              const a1 = ease(prog(t, tA, tA + .6)), b1 = ease(prog(t, tC, tC + .6)); PA.q.setAttribute('opacity', a1); PA.q.setAttribute('transform', `translate(${(1 - a1) * -260},0)`); PB.q.setAttribute('opacity', b1); PB.q.setAttribute('transform', `translate(${(1 - b1) * 260},0)`);
              PA.rs.forEach((r, i) => pop(t, r, tA + .5 + i * ((tAe - tA) * .3), 0, 0)); PB.rs.forEach((r, i) => pop(t, r, tC + .5 + i * ((tCe - tC) * .3), 0, 0));
              pop(t, PA.tot, tB + .1, 0, 0); pop(t, PB.tot, tC + (tCe - tC) * .75, 0, 0);
              const d = ease(prog(t, tD, tD + .5)); PA.q.setAttribute('opacity', a1 * (1 - d * .5));
              pop(t, win, tD + .3, 0, 0); pop(t, diff, tD + .6, 0, 0); { const a2 = prog(t, tD + .1, tD + .55); tk.setAttribute('opacity', Math.min(1, a2 * 3)); tk.setAttribute('transform', `translate(870,150) scale(${lerp(.3, 1, bounce(a2))})`); }
              const gx = prog(t, tF, tF + .5); win.setAttribute('opacity', Math.min(1, prog(t, tD + .3, tD + .75) * 3) * (1 - ease(gx))); ag.setAttribute('opacity', Math.min(1, gx * 3)); ag.setAttribute('transform', `translate(${210},${598}) scale(${lerp(.3, 1, bounce(gx))})`); agp.setAttribute('opacity', Math.min(1, gx * 3)); agp.setAttribute('transform', `translate(0,${(1 - bounce(gx)) * 24})`);
              if (hasBud) { pop(t, bud, tF + (tFe - tF) * .45, 0, 0); diff.setAttribute('opacity', Math.min(1, prog(t, tD + .6, tD + 1.05) * 3) * (1 - ease(prog(t, tF + (tFe - tF) * .4, tF + (tFe - tF) * .45)))); } else bud.setAttribute('opacity', 0);
              if (CT) ctaFn(t); else cta.setAttribute('opacity', 0);
            };
          }
          }
        }
      }
      const brand = el('g', {}, g), third = el('g', {}, g);
      const cam = S.L.take && S.L.take.kind === 'video' ? S.L.take : null;
      if (banner) { // channel name big in gold across the top, topic title under it
        const gold = el('linearGradient', { id: 'gd' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
        el('stop', { offset: 0, 'stop-color': '#fff3c4' }, gold); el('stop', { offset: .55, 'stop-color': '#e8c15a' }, gold); el('stop', { offset: 1, 'stop-color': '#b88a1f' }, gold);
        txt(brand, 960, 122, ctx.channelName.toUpperCase(), 100, 800, `url(#gd${ctx.uid})`, { max: 1600, attrs: { stroke: '#0b1522', 'stroke-width': 3, 'paint-order': 'stroke' } });
        txt(third, 960, 176, S.L.title || '', 40, 700, '#cfe3ff', { max: 1400 });
      } else {
        brand.setAttribute('transform', lay === 'wide' || lay === 'screen' ? 'translate(70,22)' : lay === 'full' ? 'translate(70,978)' : 'translate(70,70)');
        bulb(brand, 40, 46, .9, true);
        txt(brand, 100, 70, ctx.channelName, 44, 800, '#fff', { anchor: 'start', max: 900 });
        if (lay === 'wide' || lay === 'screen') {
          txt(third, 960, 205, S.L.title || '', 72, 800, '#fff', { anchor: 'middle', max: 1700 });
          el('rect', { x: 760, y: 222, width: 400, height: 8, rx: 4, fill: '#ffd166' }, third);
        } else if (lay === 'circle') {
          const left = side === 'left', tx = left ? 1000 : 120;
          el('rect', { x: tx - 20, y: 380, width: 10, height: 190, rx: 5, fill: '#ffd166' }, third);
          txt(third, tx, 470, S.L.title || '', 84, 800, '#fff', { anchor: 'start', max: 760 });
          txt(third, tx, 548, ctx.channelName, 36, 700, '#ffd166', { anchor: 'start', max: 760 });
        } else if (lay === 'side') {
          el('rect', { x: side === 'left' ? 1810 : 110, y: 790, width: 10, height: 90, rx: 5, fill: '#ffd166' }, third);
          txt(third, side === 'left' ? 1785 : 145, 856, S.L.title || '', 60, 800, '#fff', { anchor: side === 'left' ? 'end' : 'start', max: cam ? 900 : 1150 });
        }
      }
      let ph = null, img = null, camG = null;
      const border = lay !== 'full' && (!r.mode || r.mode === 'fit');
      if (cam) { // your recorded video, in a frame. In the editor the video plays on top of this box.
        camG = el('g', {}, g);
        const clip = el('clipPath', { id: 'pc' + ctx.uid }, ctx.defs);
        el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: r.r }, clip);
        if (border) el('rect', { x: r.x - 10, y: r.y - 10, width: r.w + 20, height: r.h + 20, rx: r.r + 10, fill: '#ffd166', opacity: .9 }, camG);
        if (!r.mode || r.mode === 'fit') el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: r.r, fill: r.mode === 'fit' ? '#0b1522' : '#13263b' }, camG);
        if (cam.frames) {
          img = el('image', { x: r.x, y: r.y, width: r.w, height: r.h, preserveAspectRatio: 'xMidYMid slice', 'clip-path': `url(#pc${ctx.uid})` }, camG);
          img.addEventListener('load', () => img.removeAttribute('data-pending'));
          img.addEventListener('error', () => img.removeAttribute('data-pending'));
        }
      } else if (ctx.preview) { // where your camera picture goes (preview only, never rendered into the video)
        ph = el('g', { opacity: .4 }, g);
        el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: r.r, fill: 'rgba(255,255,255,.04)', stroke: '#fff', 'stroke-width': 4, 'stroke-dasharray': '14 10' }, ph);
        const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
        el('circle', { cx, cy: cy - r.h * .1, r: Math.min(r.w, r.h) * .13, fill: 'none', stroke: '#fff', 'stroke-width': 4, 'stroke-dasharray': '14 10' }, ph);
        txt(ph, cx, cy + r.h * .2, r.mode === 'fit' ? 'YOUR SCREEN RECORDING' : 'YOUR CAMERA', 30, 700, '#fff');
      }
      return u => {
        const ts = u * this.base, a = ease(prog(ts, .2, .9));
        const dx = lay === 'side' ? (side === 'left' ? 1 : -1) * (1 - a) * 60 : 0, dy = lay === 'side' || lay === 'circle' ? 0 : -(1 - a) * 30;
        third.setAttribute('transform', `translate(${dx},${dy})`); third.setAttribute('opacity', a);
        brand.setAttribute('opacity', ease(prog(ts, 0, .5)));
        dots.setAttribute('transform', `translate(0,${-ts * 6})`);
        if (camG) camG.setAttribute('opacity', ease(prog(u * ctx.dur, 0, .35)));
        if (storyFn) storyFn(u * ctx.dur);
        pops.forEach(p => { const t = u * ctx.dur - p.t0; if (t < 0 || t > p.life) { p.gg.setAttribute('opacity', 0); return; }
          const inn = bounce(prog(t, 0, .5)), out = 1 - ease(prog(t, p.life - .35, p.life)), sc = lerp(.3, 1, inn) * lerp(.7, 1, out) * (p.B || 1), bob = Math.sin(t * 3 + p.k) * 9, rot = Math.sin(t * 2.2 + p.k * 1.7) * 4, rg = prog(t, 0, .7);
          p.gg.setAttribute('opacity', Math.min(1, t / .15) * out); p.gg.setAttribute('transform', `translate(${p.px},${p.py + bob}) rotate(${rot}) scale(${sc})`);
          p.ring.setAttribute('r', lerp(105, 190, rg)); p.ring.setAttribute('opacity', 1 - rg); });
        if (img) { // video frames prepared by render.js: frame number = time since the voice started
          const f = cam.frames, n = clamp(Math.floor((u * ctx.dur - LEAD) * f.fps), 0, f.count - 1) + 1;
          const href = `${f.url}/${String(n).padStart(5, '0')}.jpg`;
          if (img.getAttribute('href') !== href) { img.setAttribute('data-pending', '1'); img.setAttribute('href', href); }
        }
      };
    },
  };

  SCENES.walkToShop = {
    label: 'Person walks into a shop', base: 6, captions: true,
    fields: [
      { k: 'shopName', per: 'lang', kind: 'text', label: 'Shop sign' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'Voiceover lines' },
    ],
    defaults: { data: {}, lang: { shopName: 'CORNER SHOP', lines: ['You pop into the shop.'] } },
    build(g, S, ctx) {
      const sky = el('linearGradient', { id: 'sky' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#8ecae6' }, sky); el('stop', { offset: 1, 'stop-color': '#d6f0fa' }, sky);
      el('rect', { width: W, height: H, fill: `url(#sky${ctx.uid})` }, g);
      el('circle', { cx: 300, cy: 170, r: 70, fill: '#ffe8a3' }, g);
      const cl = el('g', { fill: '#fff', opacity: .9 }, g);
      el('ellipse', { cx: 700, cy: 160, rx: 110, ry: 34 }, cl); el('ellipse', { cx: 770, cy: 135, rx: 70, ry: 40 }, cl); el('ellipse', { cx: 1500, cy: 120, rx: 120, ry: 30 }, cl);
      [[40, 420, 260, 440], [330, 350, 200, 510], [560, 460, 300, 400], [890, 390, 210, 470]].forEach(([x, y, w, h]) => {
        el('rect', { x, y, width: w, height: h, fill: '#a9c6d9' }, g);
        for (let yy = y + 40; yy < y + h - 60; yy += 80) for (let xx = x + 30; xx < x + w - 40; xx += 70) el('rect', { x: xx, y: yy, width: 36, height: 46, fill: '#d8e8f2' }, g);
      });
      el('rect', { x: 1150, y: 360, width: 640, height: 500, fill: '#e76f51' }, g);
      el('rect', { x: 1150, y: 340, width: 640, height: 40, fill: '#c0563b' }, g);
      el('rect', { x: 1230, y: 370, width: 480, height: 80, rx: 10, fill: '#264653' }, g);
      txt(g, 1470, 425, S.L.shopName || '', 46, 800, '#ffd166', { max: 440, attrs: { 'letter-spacing': 3 } });
      for (let i = 0; i < 8; i++) el('path', { d: `M${1150 + i * 80} 470 h80 v60 q-40 30 -80 0 z`, fill: i % 2 ? '#fff' : '#2a9d8f' }, g);
      el('rect', { x: 1520, y: 560, width: 230, height: 200, fill: '#bde0fe', stroke: '#264653', 'stroke-width': 8 }, g);
      [['#2a9d8f', 1545, 690, 60], ['#f4a261', 1595, 670, 80], ['#e9c46a', 1645, 700, 50], ['#2a9d8f', 1695, 680, 70]].forEach(([c, x, y, h]) => el('rect', { x, y, width: 40, height: h, fill: c }, g));
      el('rect', { x: 1290, y: 560, width: 160, height: 300, fill: '#264653' }, g);
      const doorIn = el('rect', { x: 1290, y: 560, width: 160, height: 300, fill: '#ffd9a0', opacity: 0 }, g);
      el('circle', { cx: 1430, cy: 715, r: 8, fill: '#ffd166' }, g);
      el('rect', { y: 860, width: W, height: 220, fill: '#adb5bd' }, g);
      el('rect', { y: 860, width: W, height: 14, fill: '#8d959c' }, g);
      for (let x = 0; x < W; x += 160) el('rect', { x, y: 874, width: 4, height: 206, fill: '#9aa2a9' }, g);
      const P = makePerson(el('g', {}, g));
      return u => {
        const ts = u * this.base, k = prog(ts, 0, 5.0), x = lerp(-120, 1370, k), enter = prog(ts, 5.0, 5.5);
        doorIn.setAttribute('opacity', prog(ts, 4.4, 4.9));
        const wk = ts < 5.0 ? walk(ts) : {};
        P.set(x + enter * 30, 860, 1 - enter * .15, Object.assign({}, wk, { op: 1 - enter }));
      };
    },
  };

  SCENES.tapToPay = {
    label: 'Tap to pay at the till', base: 4.8, captions: true,
    fields: [
      { k: 'amount', per: 'lang', kind: 'money', label: 'Amount on the card machine' },
      { k: 'paid', per: 'lang', kind: 'text', label: 'Screen text after paying' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'Voiceover lines' },
      { k: 'zoom', per: 'data', kind: 'select', options: ['yes', 'no'], label: 'Zoom into the machine at the end' },
    ],
    defaults: { data: { zoom: 'yes' }, lang: { amount: 4.5, paid: '✓ Paid', lines: ['You tap your phone. Beep. Done.'] } },
    cues: [{ at: 3.2, sound: 'beep' }],
    build(g, S, ctx) {
      const z = el('g', {}, g);
      const wall = el('linearGradient', { id: 'wl' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#fdf0d5' }, wall); el('stop', { offset: 1, 'stop-color': '#f6dfb4' }, wall);
      el('rect', { width: W, height: H, fill: `url(#wl${ctx.uid})` }, z);
      [260, 470, 680].forEach(y => { el('rect', { x: 60, y: y + 120, width: 880, height: 18, fill: '#a86f4a' }, z); for (let i = 0, x = 80; x < 900; i++) { const w = 50 + ((i * 37) % 40), h = 70 + ((i * 53) % 50); el('rect', { x, y: y + 120 - h, width: w, height: h, rx: 6, fill: ['#e76f51', '#2a9d8f', '#e9c46a', '#f4a261', '#264653', '#8ecae6'][i % 6] }, z); x += w + 14; } });
      [300, 500].forEach(y => { el('rect', { x: 1300, y: y + 120, width: 560, height: 18, fill: '#a86f4a' }, z); for (let i = 0, x = 1320; x < 1840; i++) { const w = 46 + ((i * 29) % 30), h = 60 + ((i * 41) % 50); el('rect', { x, y: y + 120 - h, width: w, height: h, rx: 6, fill: ['#bde0fe', '#ffafcc', '#cdb4db', '#a2d2ff'][i % 4] }, z); x += w + 12; } });
      el('rect', { y: 1000, width: W, height: 80, fill: '#c9a77a' }, z);
      const P = makePerson(el('g', {}, z));
      const phone = el('rect', { x: -9, y: 110, width: 32, height: 52, rx: 6, fill: '#0d1b2a', stroke: '#adb5bd', 'stroke-width': 3 }, P.hold);
      el('rect', { x: 1000, y: 790, width: 920, height: 290, fill: '#8d5a3b' }, z);
      el('rect', { x: 980, y: 770, width: 960, height: 34, rx: 6, fill: '#a86f4a' }, z);
      const term = el('g', { transform: 'translate(1035,560)' }, z);
      el('rect', { width: 150, height: 215, rx: 20, fill: '#2b2d42' }, term);
      const scr = el('rect', { x: 16, y: 18, width: 118, height: 86, rx: 8, fill: '#8ecae6' }, term);
      const st = txt(term, 75, 72, '', 26, 800, '#0d1b2a', { max: 108 });
      for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) el('rect', { x: 22 + c * 38, y: 122 + r * 28, width: 30, height: 20, rx: 4, fill: r && c === 2 ? '#2a9d8f' : '#555b6e' }, term);
      el('path', { d: 'M58 188 q17 -12 34 0 M64 196 q11 -7 22 0', stroke: '#8d99ae', 'stroke-width': 4, fill: 'none' }, term);
      const rp = el('g', { fill: 'none', stroke: '#2a9d8f', 'stroke-width': 6 }, z);
      const glow = el('radialGradient', { id: 'gl' + ctx.uid }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#ffd166' }, glow); el('stop', { offset: 1, 'stop-color': '#ffd166', 'stop-opacity': 0 }, glow);
      const flash = el('circle', { cx: 1110, cy: 620, r: 160, fill: `url(#gl${ctx.uid})`, opacity: 0 }, z);
      const amount = ctx.money(S.L.amount, true);
      return u => {
        const ts = u * this.base, reach = ease(prog(ts, .8, 1.8)), armF = lerp(8, -78, reach);
        phone.setAttribute('opacity', prog(ts, .3, .7));
        P.set(820, 1010, 1.45, { armF, armB: 4 + Math.sin(ts * 2.2) * 1.2, legF: 2, legB: -2 });
        rp.innerHTML = '';
        const hx = 820 + Math.sin(-armF * Math.PI / 180) * 1.45 * 125, hy = 1010 - 1.45 * 250 + Math.cos(armF * Math.PI / 180) * 1.45 * 125;
        for (let k = 0; k < 3; k++) { const v = prog(ts, 1.8 + k * .22, 2.7 + k * .22); if (v > 0 && v < 1) el('circle', { cx: hx + 20, cy: hy, r: 20 + v * 90, opacity: 1 - v }, rp); }
        if (ts < 2.0) { scr.setAttribute('fill', '#8ecae6'); st.textContent = amount; }
        else if (ts < 3.0) { scr.setAttribute('fill', '#ffd166'); st.textContent = '•'.repeat((Math.floor((ts - 2) * 4) % 4) + 1); }
        else { scr.setAttribute('fill', '#06d6a0'); st.textContent = S.L.paid || '✓'; }
        fit(st, 108);
        flash.setAttribute('opacity', (1 - prog(ts, 3.0, 3.7)) * prog(ts, 2.95, 3.05));
        const zz = S.data.zoom === 'no' ? 0 : ease(prog(ts, 3.8, 4.8)), s = lerp(1, 5, zz);
        z.setAttribute('transform', `translate(1110,640) scale(${s}) translate(-1110,-640)`);
      };
    },
  };

  SCENES.paymentJourney = {
    label: 'Payment journey (4 stops and back)', base: 6, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading' },
      { k: 'stops', per: 'lang', kind: 'lines', label: 'The 4 stops (one per line)' },
      { k: 'notes', per: 'lang', kind: 'lines', label: 'Small text under each stop (one per line)' },
      { k: 'approved', per: 'lang', kind: 'text', label: 'Final word' },
      { k: 'seconds', per: 'data', kind: 'number', label: 'Timer counts up to (seconds)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'Voiceover lines' },
    ],
    defaults: { data: { seconds: 2 }, lang: { heading: 'What happens in those 2 seconds', stops: ['Card terminal', "Shop's bank", 'Card network', 'Your bank'], notes: ['reads your card', 'passes the request on', 'routes it to your bank', 'checks money & fraud'], approved: '✓ Approved', lines: ['But your payment just went on a journey.', "Your bank checks it's really you, and says yes."] } },
    cues: [{ line: 0, at: 0 }, { line: 1, at: 3.0 }],
    build(g, S, ctx) {
      el('rect', { width: W, height: H, fill: '#0d1b2a' }, g);
      const grid = el('g', { stroke: '#1b2f45', 'stroke-width': 2 }, g);
      for (let x = 0; x <= W; x += 80) el('line', { x1: x, y1: 0, x2: x, y2: H }, grid);
      for (let y = 0; y <= H; y += 80) el('line', { x1: 0, y1: y, x2: W, y2: y }, grid);
      txt(g, 960, 130, S.L.heading || '', 58, 800, '#fff', { max: 1450 });
      const timer = txt(g, 1800, 130, '0.0s', 52, 800, '#ffd166', { anchor: 'end' });
      const fp = 'M260 470 L1660 470', bp = 'M1660 600 C1400 880 520 880 260 600';
      el('path', { d: fp, stroke: '#2c4a6b', 'stroke-width': 10, fill: 'none', 'stroke-linecap': 'round' }, g);
      el('path', { d: bp, stroke: '#2c4a6b', 'stroke-width': 10, fill: 'none', 'stroke-dasharray': '4 22', 'stroke-linecap': 'round' }, g);
      const fl = el('path', { d: fp, stroke: '#ffd166', 'stroke-width': 10, fill: 'none', 'stroke-linecap': 'round' }, g);
      const bl = el('path', { d: bp, stroke: '#06d6a0', 'stroke-width': 10, fill: 'none', 'stroke-linecap': 'round' }, g);
      const stops = (S.L.stops || []).slice(0, 4), notes = S.L.notes || [];
      const N = [260, 727, 1193, 1660].map((x, i) => {
        const ng = el('g', { transform: `translate(${x},515)` }, g);
        const ring = el('circle', { r: 78, fill: '#13263b', stroke: '#2c4a6b', 'stroke-width': 8 }, ng);
        txt(ng, 0, 20, ['💳', '🏛️', '🌐', '🏛️'][i], 56, 400, '#fff');
        const lab = txt(ng, 0, -150, stops[i] || '', 36, 800, '#fff', { max: 440 });
        const sub = txt(ng, 0, -106, notes[i] || '', 28, 400, '#8ecae6', { max: 440 });
        return { x, ng, ring, lab, sub };
      });
      const glow = el('radialGradient', { id: 'pj' + ctx.uid }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#ffd166' }, glow); el('stop', { offset: 1, 'stop-color': '#ffd166', 'stop-opacity': 0 }, glow);
      const dg = el('circle', { r: 40, fill: `url(#pj${ctx.uid})` }, g), dot = el('circle', { r: 16, fill: '#fff' }, g);
      const ap = txt(g, 960, 740, S.L.approved || '', 64, 800, '#06d6a0', { max: 900 });
      const secs = +S.data.seconds || 2;
      return u => {
        const ts = u * this.base, A = .7, B = 3.2, C = 3.5, D = 5.4;
        const flen = fl.getTotalLength(), blen = bl.getTotalLength(), uf = ease(prog(ts, A, B)), ub = ease(prog(ts, C, D));
        fl.setAttribute('stroke-dasharray', `${flen} ${flen}`); fl.setAttribute('stroke-dashoffset', flen * (1 - uf));
        bl.setAttribute('stroke-dasharray', `${blen} ${blen}`); bl.setAttribute('stroke-dashoffset', blen * (1 - ub));
        const pt = ts < C ? fl.getPointAtLength(flen * uf) : bl.getPointAtLength(blen * ub), on = ts >= A - .1 && ts < D + .3;
        [dot, dg].forEach(d => { d.setAttribute('cx', pt.x); d.setAttribute('cy', pt.y); d.setAttribute('opacity', on ? 1 : 0); });
        N.forEach((n, i) => {
          const at = A + (B - A) * (i / 3) * .98, lit = ts >= at - .05, pulse = lit ? Math.max(0, 1 - (ts - at) / .5) : 0;
          const decide = i === 3 && ts >= B && ts < C + .6;
          n.ring.setAttribute('stroke', (i === 0 && ts >= D) || decide ? '#06d6a0' : lit ? '#ffd166' : '#2c4a6b');
          n.ring.setAttribute('fill', lit ? '#1d3a57' : '#13263b');
          n.ng.setAttribute('transform', `translate(${n.x},515) scale(${1 + pulse * .18})`);
          n.sub.setAttribute('opacity', lit ? 1 : .25); n.lab.setAttribute('opacity', lit ? 1 : .4);
        });
        timer.textContent = (ts < A ? 0 : ts < D ? secs * prog(ts, A, D) : secs).toFixed(1) + 's';
        ap.setAttribute('opacity', prog(ts, D, D + .3));
      };
    },
  };

  SCENES.basket = {
    label: 'Shopping basket: same money buys less', base: 11, captions: true,
    fields: [
      { k: 'items', per: 'data', kind: 'items', label: 'Items in the basket' },
      { k: 'priceStart', per: 'lang', kind: 'money', label: 'Price of each item at the start' },
      { k: 'priceEnd', per: 'lang', kind: 'money', label: 'Price of each item later' },
      { k: 'yearStart', per: 'data', kind: 'number', label: 'Start year number' },
      { k: 'yearEnd', per: 'data', kind: 'number', label: 'Later year number' },
      { k: 'yearLabel', per: 'lang', kind: 'text', label: 'Year label ({n} = the number)' },
      { k: 'totalLabel', per: 'lang', kind: 'text', label: 'Total label' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note (top right)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'Voiceover lines (1: basket fills, 2: prices rise, 3: item removed)' },
    ],
    defaults: { data: { items: ['bread', 'milk', 'eggs', 'apple', 'cheese'], yearStart: 1, yearEnd: 5 }, lang: { priceStart: 2, priceEnd: 2.5, yearLabel: 'YEAR {n}', totalLabel: 'Basket total', note: 'Illustrative prices', lines: ['Imagine this money buys you this basket.', 'A few years later, the same money buys less.', "That's inflation."] } },
    cues: [{ line: 0, at: 0 }, { line: 1, at: 6.0 }, { line: 2, at: 8.9 }],
    build(g, S, ctx) {
      const wall = el('linearGradient', { id: 'bw' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#fdf0d5' }, wall); el('stop', { offset: 1, 'stop-color': '#f6dfb4' }, wall);
      el('rect', { width: W, height: H, fill: `url(#bw${ctx.uid})` }, g);
      [220, 440].forEach(y => { el('rect', { x: 40, y: y + 120, width: 640, height: 18, fill: '#a86f4a' }, g); for (let i = 0, x = 60; x < 640; i++) { const w = 50 + ((i * 37) % 40), h = 70 + ((i * 53) % 50); el('rect', { x, y: y + 120 - h, width: w, height: h, rx: 6, fill: ['#e76f51', '#2a9d8f', '#e9c46a', '#f4a261', '#264653', '#8ecae6'][i % 6] }, g); x += w + 14; } });
      el('rect', { y: 1000, width: W, height: 80, fill: '#c9a77a' }, g);
      const P = makePerson(el('g', {}, g));
      const budgetV = (S.data.items || []).length * (+S.L.priceStart || 0);
      const note = el('g', {}, P.hold);
      el('rect', { x: -6, y: 112, width: 120, height: 56, rx: 6, fill: '#52b788', stroke: '#2d6a4f', 'stroke-width': 3 }, note);
      const nt = txt(note, 54, 149, ctx.money(budgetV, false), 26, 800, '#1b4332', { max: 108 });
      el('rect', { x: 760, y: 800, width: 1160, height: 280, fill: '#8d5a3b' }, g);
      el('rect', { x: 740, y: 780, width: 1200, height: 34, rx: 6, fill: '#a86f4a' }, g);
      const items = (S.data.items || []).slice(0, 7), n = items.length || 1, span = Math.min(110, 500 / Math.max(1, n - 1 || 1));
      const xs = items.map((_, i) => 1250 + (i - (n - 1) / 2) * (n > 1 ? span : 0));
      const ig = el('g', {}, g), IT = items.map(k => item(k, ig));
      el('path', { d: 'M960 660 L1540 660 L1500 785 L1000 785 Z', fill: '#bc6c25' }, g);
      el('line', { x1: 980, y1: 700, x2: 1520, y2: 700, stroke: '#9c5418', 'stroke-width': 6 }, g);
      el('line', { x1: 992, y1: 740, x2: 1510, y2: 740, stroke: '#9c5418', 'stroke-width': 6 }, g);
      el('rect', { x: 945, y: 648, width: 610, height: 22, rx: 11, fill: '#9c5418' }, g);
      const TG = xs.map(x => { const t = el('g', {}, g); el('rect', { x: -52, y: -30, width: 104, height: 52, rx: 12, fill: '#fff', stroke: '#264653', 'stroke-width': 4 }, t); return { g: t, v: txt(t, 0, 8, '', 26, 800, '#264653', { max: 96 }), x }; });
      const yp = el('g', {}, g); el('rect', { x: 60, y: 50, width: 270, height: 78, rx: 39, fill: '#264653' }, yp);
      const yt = txt(yp, 195, 104, '', 40, 800, '#ffd166', { max: 240 });
      txt(g, 1250, 340, S.L.totalLabel || '', 34, 700, '#6b4f3a', { max: 600 });
      const tot = txt(g, 1250, 408, '', 64, 800, '#264653');
      txt(g, 1880, 60, S.L.note || '', 24, 400, '#8a6f5a', { anchor: 'end', max: 520 });
      const p0 = +S.L.priceStart || 0, p1 = +S.L.priceEnd || 0;
      const keep = p1 > 0 ? Math.min(n, Math.floor(budgetV / p1 + 1e-9)) : n; // how many items the same money still buys
      let lastYear = null;
      return u => {
        const ts = u * this.base, rise = ease(prog(ts, 6.6, 7.4)), price = lerp(p0, p1, rise);
        let total = 0;
        IT.forEach((g2, i) => {
          const d = prog(ts, 1 + i * (3 / n), 1.6 + i * (3 / n)), y = lerp(-700, 0, bounce(d));
          const leaveIdx = n - 1 - i, leaving = i >= keep, out = leaving ? ease(prog(ts, 7.9 + (n - 1 - i) * .25, 8.8 + (n - 1 - i) * .25)) : 0;
          let x = xs[i], yy = 672 + y, op = d > 0 ? 1 : 0, rot = 0;
          if (out > 0) { yy = 672 - out * 260; x = xs[i] + out * 140; op = 1 - prog(out, .5, 1); rot = out * 25; }
          g2.setAttribute('transform', `translate(${x},${yy}) rotate(${rot})`); g2.setAttribute('opacity', op);
          const tg = TG[i], on = prog(ts, 1.4 + i * (3 / n), 1.7 + i * (3 / n)) * (leaving ? 1 - prog(ts, 7.9, 8.3) : 1);
          const pulse = ts > 6.6 && ts < 7.6 ? 1 + .12 * Math.sin(prog(ts, 6.6, 7.6) * Math.PI) : 1;
          tg.g.setAttribute('transform', `translate(${tg.x},492) scale(${pulse})`); tg.g.setAttribute('opacity', on);
          tg.v.textContent = ctx.money(price, false); tg.v.setAttribute('fill', rise > .05 ? '#d62828' : '#264653'); fit(tg.v, 96);
          if (d >= 1 && !(leaving && out >= .5)) total += price;
          void leaveIdx;
        });
        tot.textContent = ctx.money(total, true); tot.setAttribute('fill', total > budgetV + 1e-6 ? '#d62828' : '#264653');
        const yr = ts < 6 ? S.data.yearStart : S.data.yearEnd;
        if (yr !== lastYear) { yt.textContent = fill(S.L.yearLabel || '{n}', { n: yr }); fit(yt, 240); lastYear = yr; }
        const flip = ts >= 6 && ts < 6.4 ? Math.sin(prog(ts, 6, 6.4) * Math.PI) * .15 : 0;
        yp.setAttribute('transform', `translate(195,89) scale(${1 + flip}) translate(-195,-89)`);
        const mood = ts < 7 ? 1 : lerp(1, -1, ease(prog(ts, 7, 7.6)));
        P.set(470, 1040, 1.4, { armF: -58 + Math.sin(ts * 2.2) * 1.2, armB: 6, legF: 2, legB: -2, mood, tilt: ts > 8 && ts < 9.5 ? Math.sin((ts - 8) * 6) * 3 : 0 });
        void nt;
      };
    },
  };

  SCENES.moreMoney = {
    label: 'More money chasing the same goods', base: 5.3, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading' },
      { k: 'unit', per: 'lang', kind: 'text', label: 'Price card label' },
      { k: 'priceFrom', per: 'lang', kind: 'money', label: 'Price before' },
      { k: 'priceTo', per: 'lang', kind: 'money', label: 'Price after' },
      { k: 'product', per: 'data', kind: 'item', label: 'What is on the stall' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'Voiceover lines' },
    ],
    defaults: { data: { product: 'bread' }, lang: { heading: 'Cause 1: more money, same stuff', unit: 'per loaf', priceFrom: 1, priceTo: 2, lines: ['More money chasing the same bread pushes prices up.'] } },
    build(g, S, ctx) {
      const wall = el('linearGradient', { id: 'mw' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#e0f1f7' }, wall); el('stop', { offset: 1, 'stop-color': '#c6e4ef' }, wall);
      el('rect', { width: W, height: H, fill: `url(#mw${ctx.uid})` }, g);
      txt(g, 960, 110, S.L.heading || '', 54, 800, '#264653', { max: 1750 });
      for (let i = 0; i < 10; i++) el('path', { d: `M${560 + i * 80} 180 h80 v70 q-40 34 -80 0 z`, fill: i % 2 ? '#fff' : '#e76f51' }, g);
      el('rect', { x: 550, y: 160, width: 820, height: 26, rx: 8, fill: '#c0563b' }, g);
      el('rect', { x: 560, y: 560, width: 800, height: 110, rx: 10, fill: '#8d5a3b' }, g);
      el('rect', { x: 540, y: 545, width: 840, height: 28, rx: 8, fill: '#a86f4a' }, g);
      [760, 960, 1160].forEach(x => { const it = item(S.data.product || 'bread', g); it.setAttribute('transform', `translate(${x},548) scale(1.5)`); });
      const pc = priceCard(g, 1500, 330, S.L.unit || '', '#264653');
      const cols = [{ shirt: '#e76f51', shirtB: '#c0563b' }, { shirt: '#2a9d8f', shirtB: '#21867a', skin: '#8d5524' }, { shirt: '#7b2cbf', shirtB: '#5a189a', skin: '#e0ac69', hair: '#6f4518' }];
      const B = [640, 960, 1280].map((x, i) => ({ x, P: makePerson(el('g', {}, g), cols[i]) }));
      const cg = el('g', {}, g), sym = ctx.L.currency || '';
      return u => {
        const ts = u * this.base, extra = prog(ts, 1.6, 2.8), pr = ease(prog(ts, 3.0, 4.6));
        pc.v.textContent = ctx.money(lerp(+S.L.priceFrom || 0, +S.L.priceTo || 0, pr), true); pc.v.setAttribute('fill', pr > .05 ? '#d62828' : '#264653'); fit(pc.v, 290);
        cg.innerHTML = '';
        B.forEach((b, bi) => {
          const n = 2 + Math.floor(extra * 3), wave = Math.max(0, Math.sin(prog(ts, 3.0, 4.6) * Math.PI * 3 + bi)) * 8;
          b.P.set(b.x, 1040, .95, { armF: -30 - wave, armB: 8, mood: pr > .4 ? -.3 : 1 });
          for (let k = 0; k < n; k++) { const pop = k >= 2 ? prog(ts, 1.6 + (k - 2) * .35 + bi * .08, 1.9 + (k - 2) * .35 + bi * .08) : 1; if (pop > 0) coin(cg, b.x + 110, 860 - k * 22, .6 + .4 * bounce(pop)); }
          if (n > 2) { const tg = el('g', { transform: `translate(${b.x + 110},${860 - n * 22 - 30})`, opacity: prog(ts, 1.8, 2.2) * (1 - prog(ts, 4.8, 5.2)) }, cg); txt(tg, 0, 0, '+' + sym, 30, 800, '#2a9d8f'); }
        });
      };
    },
  };

  SCENES.costPush = {
    label: 'Making it costs more (rising costs)', base: 4.6, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading' },
      { k: 'meter', per: 'lang', kind: 'text', label: 'Cost bar label' },
      { k: 'unit', per: 'lang', kind: 'text', label: 'Price card label' },
      { k: 'priceFrom', per: 'lang', kind: 'money', label: 'Price before' },
      { k: 'priceTo', per: 'lang', kind: 'money', label: 'Price after' },
      { k: 'product', per: 'data', kind: 'item', label: 'Product' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'Voiceover lines' },
    ],
    defaults: { data: { product: 'bread' }, lang: { heading: 'Cause 2: making it costs more', meter: '⚡ Energy & ingredients cost', unit: 'per loaf', priceFrom: 2, priceTo: 2.4, lines: ['And when making things costs more, prices rise too.'] } },
    build(g, S, ctx) {
      const wall = el('linearGradient', { id: 'cw' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#f3e5f5' }, wall); el('stop', { offset: 1, 'stop-color': '#e3cfe8' }, wall);
      el('rect', { width: W, height: H, fill: `url(#cw${ctx.uid})` }, g);
      txt(g, 960, 110, S.L.heading || '', 54, 800, '#4a2c5a', { max: 1750 });
      const ov = el('g', { transform: 'translate(330,330)' }, g);
      el('rect', { width: 460, height: 520, rx: 30, fill: '#6c757d' }, ov);
      el('rect', { x: 40, y: 60, width: 380, height: 250, rx: 18, fill: '#2b2d42' }, ov);
      const og = el('radialGradient', { id: 'og' + ctx.uid }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#ffb703' }, og); el('stop', { offset: 1, 'stop-color': '#ffb703', 'stop-opacity': 0 }, og);
      const glow = el('circle', { cx: 230, cy: 185, r: 170, fill: `url(#og${ctx.uid})` }, ov);
      const fl = el('g', {}, ov);
      el('rect', { x: 40, y: 340, width: 380, height: 20, rx: 10, fill: '#495057' }, ov);
      [110, 230, 350].forEach(x => el('circle', { cx: x, cy: 430, r: 26, fill: '#adb5bd' }, ov));
      el('rect', { y: 520, width: 460, height: 40, fill: '#495057' }, ov);
      txt(g, 1000, 300, S.L.meter || '', 38, 800, '#4a2c5a', { anchor: 'start', max: 760 });
      el('rect', { x: 1000, y: 330, width: 700, height: 70, rx: 35, fill: '#fff', stroke: '#4a2c5a', 'stroke-width': 5 }, g);
      const meter = el('rect', { x: 1008, y: 338, width: 200, height: 54, rx: 27, fill: '#2a9d8f' }, g);
      const lf = item(S.data.product || 'bread', g); lf.setAttribute('transform', 'translate(1210,720) scale(2)');
      const pc = priceCard(g, 1500, 650, S.L.unit || '', '#4a2c5a');
      el('rect', { y: 890, width: W, height: 190, fill: '#cdb4db' }, g);
      return u => {
        const ts = u * this.base, up = ease(prog(ts, 1.0, 2.7)), pr = ease(prog(ts, 2.1, 3.5));
        meter.setAttribute('width', lerp(180, 620, up)); meter.setAttribute('fill', up > .5 ? '#e63946' : up > .2 ? '#f4a261' : '#2a9d8f');
        pc.v.textContent = ctx.money(lerp(+S.L.priceFrom || 0, +S.L.priceTo || 0, pr), true); pc.v.setAttribute('fill', pr > .05 ? '#d62828' : '#4a2c5a'); fit(pc.v, 290);
        glow.setAttribute('opacity', .45 + .35 * up + .08 * Math.sin(ts * 9));
        fl.innerHTML = '';
        for (let i = 0; i < 5; i++) { const x = 130 + i * 50, h = (30 + up * 40) * (.8 + .3 * Math.sin(ts * 10 + i * 1.7)); el('path', { d: `M${x - 14} 300 Q${x} ${300 - h * 2} ${x + 14} 300 Z`, fill: i % 2 ? '#ffb703' : '#fb8500' }, fl); }
      };
    },
  };

  SCENES.endCard = {
    label: 'End card (topic, key message, channel)', base: 3, captions: false,
    fields: [
      { k: 'kicker', per: 'lang', kind: 'text', label: 'Small word on top' },
      { k: 'main', per: 'lang', kind: 'text', label: 'Main message' },
      { k: 'small', per: 'lang', kind: 'text', label: 'Small print at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: {}, lang: { kicker: 'TOPIC', main: 'The one thing to remember.', small: 'Simplified illustration.', lines: ['The one thing to remember.'] } },
    build(g, S, ctx) {
      el('rect', { width: W, height: H, fill: '#0d1b2a' }, g);
      const k = txt(g, 960, 430, S.L.kicker || '', 40, 700, '#ffd166', { max: 1700, attrs: { 'letter-spacing': 6 } });
      const m = txt(g, 960, 540, S.L.main || '', 88, 800, '#fff', { max: 1760 });
      const brand = el('g', {}, g);
      bulb(brand, 960, 668, 1.05, true);
      txt(brand, 960, 770, ctx.channelName, 44, 800, '#fff', { max: 1400 });
      txt(brand, 960, 825, ctx.tagline, 32, 400, '#8ecae6', { max: 1600 });
      txt(g, 960, 1010, S.L.small || '', 26, 400, '#6c7f93', { max: 1700 });
      return u => { const ts = u * this.base; m.setAttribute('opacity', ease(prog(ts, 0, .5))); k.setAttribute('opacity', ease(prog(ts, 0, .4))); brand.setAttribute('opacity', ease(prog(ts, .5, 1.1))); };
    },
  };

  // ---------------------------------------------------------------- step cards (icons + short words, appearing one by one)
  // ---- drawn pictures for everyday things (icons.js, the studio's own flat style). No emoji: they look out of place in animation.
  const EPEND = {};
  /** The emoji file for an everyday word ("chicken", "bananas", "ice cream"), or ''. */
  const LIBX = () => root.ICONLIB || { find: () => '', has: () => false, draw: () => false, near: () => [], search: () => [], fromEmoji: () => '' };
  /** The drawn picture for a word (name), or ''. The studio no longer shows emoji: they look out of place in animation. */
  function emojiFor(w) { return LIBX().find(w); }
  const isPic = n => CARD_ICONS.includes(n) || LIBX().has(n);
  function emojiSearch(q, n = 30) { return LIBX().search(q, n); }
  function drawEmoji(g, file) {
    const nm = LIBX().fromEmoji(String(file || '').replace(/^emoji:/, '')) || (isPic(file) ? file : ''); if (!nm) return false;
    cardIcon(el('g', { transform: 'scale(.88)' }, g), nm); return true;
  }
  /** Kept for older callers: drawn pictures need no loading. */
  const emojiReady = () => Promise.resolve();
  function cardIcon(parent, name) { // simple flat pictures, no brand logos; drawn inside about -70..70
    const g = el('g', {}, parent), gold = '#ffd166', ink = '#0d1b2a', blue = '#8ecae6';
    switch (name) {
      case 'fuel': el('rect', { x: -44, y: -62, width: 64, height: 124, rx: 10, fill: '#e76f51' }, g); el('rect', { x: -34, y: -50, width: 44, height: 30, rx: 5, fill: '#e9f5fb' }, g); el('rect', { x: -50, y: 56, width: 76, height: 10, rx: 4, fill: '#9fb3c8' }, g); el('path', { d: 'M20 -30 h18 q10 0 10 10 v52 q0 10 -8 10 q-8 0 -8 -10 v-26', fill: 'none', stroke: '#c9d3df', 'stroke-width': 7, 'stroke-linecap': 'round' }, g); el('rect', { x: 36, y: -44, width: 16, height: 18, rx: 4, fill: ink }, g); break;
      case 'dollar': el('circle', { r: 58, fill: gold }, g); txt(g, 0, 28, '$', 84, 800, ink); break;
      case 'card': el('rect', { x: -66, y: -42, width: 132, height: 84, rx: 12, fill: gold }, g); el('rect', { x: -66, y: -22, width: 132, height: 16, fill: ink, opacity: .75 }, g); el('rect', { x: -50, y: 12, width: 34, height: 12, rx: 4, fill: ink, opacity: .6 }, g); break;
      case 'phone': el('rect', { x: -38, y: -66, width: 76, height: 132, rx: 14, fill: '#1b3a5c', stroke: gold, 'stroke-width': 6 }, g); el('rect', { x: -24, y: -30, width: 48, height: 32, rx: 6, fill: gold }, g); el('rect', { x: -24, y: 10, width: 48, height: 10, rx: 5, fill: blue }, g); el('circle', { cx: 0, cy: 48, r: 5, fill: gold }, g); break;
      case 'fingerprint': [60, 46, 32, 18].forEach((r, i) => el('path', { d: `M${-r} ${14 - i * 3} a${r} ${r} 0 0 1 ${2 * r} 0`, fill: 'none', stroke: i % 2 ? blue : gold, 'stroke-width': 7, 'stroke-linecap': 'round', 'stroke-dasharray': i === 1 ? '70 14' : i === 2 ? '50 12' : '' }, g)); el('path', { d: 'M0 14 v40', stroke: gold, 'stroke-width': 7, 'stroke-linecap': 'round' }, g); el('path', { d: 'M-18 24 v30 M18 24 v26', stroke: blue, 'stroke-width': 7, 'stroke-linecap': 'round' }, g); break;
      case 'list': el('rect', { x: -48, y: -64, width: 96, height: 128, rx: 12, fill: '#fff' }, g); el('rect', { x: -22, y: -72, width: 44, height: 18, rx: 6, fill: gold }, g); [-30, 0, 30].forEach(y => { el('path', { d: `M-34 ${y} l7 8 l13 -16`, stroke: '#2a9d8f', 'stroke-width': 6, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); el('rect', { x: -8, y: y - 5, width: 36, height: 9, rx: 4, fill: '#9fb3c8' }, g); }); break;
      case 'shop': el('rect', { x: -56, y: -6, width: 112, height: 66, fill: '#e9f5fb' }, g); el('rect', { x: -14, y: 18, width: 28, height: 42, fill: '#1b3a5c' }, g); for (let i = 0; i < 6; i++) el('path', { d: `M${-60 + i * 20} -54 h20 l-4 46 h-20 z`, fill: i % 2 ? '#fff' : '#e76f51' }, g); el('path', { d: 'M-60 -54 h120 l8 -8 h-136 z', fill: '#bf4b30' }, g); break;
      case 'basket': el('path', { d: 'M-62 -14 h124 l-16 66 h-92 z', fill: '#bc6c25' }, g); el('path', { d: 'M-34 -14 q34 -64 68 0', fill: 'none', stroke: '#9c5418', 'stroke-width': 8 }, g); el('line', { x1: -40, y1: 10, x2: 40, y2: 10, stroke: '#9c5418', 'stroke-width': 5 }, g); el('line', { x1: -36, y1: 32, x2: 36, y2: 32, stroke: '#9c5418', 'stroke-width': 5 }, g); break;
      case 'lock': el('path', { d: 'M-28 -10 v-22 a28 28 0 0 1 56 0 v22', fill: 'none', stroke: '#c9d3df', 'stroke-width': 12 }, g); el('rect', { x: -48, y: -12, width: 96, height: 74, rx: 12, fill: gold }, g); el('circle', { cx: 0, cy: 22, r: 9, fill: ink }, g); el('rect', { x: -4, y: 24, width: 8, height: 22, rx: 4, fill: ink }, g); break;
      case 'tick': el('circle', { r: 58, fill: '#2a9d8f' }, g); el('path', { d: 'M-28 2 l20 22 l38 -44', stroke: '#fff', 'stroke-width': 14, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); break;
      case 'stop': el('path', { d: 'M-24 -64 h48 l40 40 v48 l-40 40 h-48 l-40 -40 v-48 z', fill: '#d62828' }, g); el('rect', { x: -36, y: -9, width: 72, height: 18, rx: 6, fill: '#fff' }, g); break;
      case 'bank': el('path', { d: 'M-66 -20 L0 -64 L66 -20 z', fill: gold }, g); [-44, -15, 15, 44].forEach(x => el('rect', { x: x - 8, y: -14, width: 16, height: 56, fill: '#e9f5fb' }, g)); el('rect', { x: -66, y: 46, width: 132, height: 14, rx: 4, fill: '#9fb3c8' }, g); break;
      case 'question': el('circle', { r: 58, fill: gold }, g); txt(g, 0, 32, '?', 100, 800, ink); break;
      case 'pound': el('circle', { r: 58, fill: gold }, g); txt(g, 0, 28, '£', 84, 800, ink); break;
      case 'agent': el('line', { x1: 0, y1: -64, x2: 0, y2: -44, stroke: gold, 'stroke-width': 6 }, g); el('circle', { cx: 0, cy: -68, r: 8, fill: gold }, g); el('rect', { x: -54, y: -44, width: 108, height: 92, rx: 24, fill: '#c9d3df' }, g); [-22, 22].forEach(x => el('circle', { cx: x, cy: -8, r: 12, fill: ink }, g)); el('path', { d: 'M-22 22 q22 16 44 0', stroke: ink, 'stroke-width': 6, fill: 'none', 'stroke-linecap': 'round' }, g); break;
      case 'network': [[-46, 30], [46, 30], [0, -44]].forEach(([x, y], i, a) => { const q = a[(i + 1) % 3]; el('line', { x1: x, y1: y, x2: q[0], y2: q[1], stroke: blue, 'stroke-width': 6 }, g); }); [[-46, 30], [46, 30], [0, -44]].forEach(([x, y]) => el('circle', { cx: x, cy: y, r: 18, fill: gold }, g)); break;
      case 'shield': el('path', { d: 'M0 -64 L52 -42 v36 q0 46 -52 70 q-52 -24 -52 -70 v-36 z', fill: '#2a9d8f' }, g); el('path', { d: 'M-22 -2 l16 18 l30 -34', stroke: '#fff', 'stroke-width': 11, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); break;
      case 'id': el('rect', { x: -64, y: -44, width: 128, height: 88, rx: 12, fill: '#e9f5fb' }, g); el('circle', { cx: -30, cy: -8, r: 14, fill: '#6b7f8e' }, g); el('path', { d: 'M-52 34 q22 -34 44 0 z', fill: '#6b7f8e' }, g); [-14, 8, 30].forEach(y => el('rect', { x: 0, y: y - 12, width: 52, height: 9, rx: 4, fill: '#9fb3c8' }, g)); break;
      case 'alert': el('rect', { x: -38, y: -66, width: 76, height: 132, rx: 14, fill: '#1b3a5c', stroke: gold, 'stroke-width': 6 }, g); el('circle', { cx: 0, cy: -4, r: 24, fill: '#d62828' }, g); el('rect', { x: -4, y: -18, width: 8, height: 20, rx: 3, fill: '#fff' }, g); el('circle', { cx: 0, cy: 10, r: 4.5, fill: '#fff' }, g); break;
      case 'scales': el('rect', { x: -4, y: -56, width: 8, height: 104, fill: '#c9d3df' }, g); el('rect', { x: -40, y: 44, width: 80, height: 12, rx: 5, fill: '#c9d3df' }, g); el('rect', { x: -62, y: -50, width: 124, height: 8, rx: 4, fill: gold }, g); [-52, 52].forEach(x => { el('path', { d: `M${x} -42 l-24 52 h48 z`, fill: 'none', stroke: gold, 'stroke-width': 4 }, g); el('path', { d: `M${x - 30} 10 h60 a30 22 0 0 1 -60 0 z`, fill: blue }, g); }); break;
      case 'bulb': bulb(g, 0, 10, 1.7, false); break;
      case 'detergent': el('rect', { x: -14, y: -66, width: 28, height: 22, rx: 5, fill: gold }, g); el('rect', { x: -38, y: -48, width: 76, height: 112, rx: 20, fill: '#4cc9f0' }, g); el('rect', { x: -38, y: -4, width: 76, height: 44, fill: '#fff' }, g); el('path', { d: 'M-38 18 q19 -16 38 0 t38 0', fill: 'none', stroke: '#4cc9f0', 'stroke-width': 6 }, g); break;
      case 'soap': el('g', { transform: 'rotate(-14)' }, g).appendChild(el('rect', { x: -58, y: -28, width: 116, height: 62, rx: 26, fill: '#f7a8d8' })); [[40, -46, 16], [58, -20, 10], [24, -66, 9]].forEach(([x, y, r]) => el('circle', { cx: x, cy: y, r, fill: 'none', stroke: blue, 'stroke-width': 5 }, g)); el('rect', { x: -34, y: -6, width: 62, height: 10, rx: 5, fill: '#fff', opacity: .6, transform: 'rotate(-14)' }, g); break;
      case 'milk': item('milk', g).setAttribute('transform', 'translate(0,64) scale(.62)'); break;
      case 'cheese': item('cheese', g).setAttribute('transform', 'translate(0,46) scale(1)'); break;
      // general pictures (Nov 2026, service studio): plain flat drawings, no brand logos
      case 'person': el('circle', { cx: 0, cy: -34, r: 26, fill: blue }, g); el('path', { d: 'M-50 62 q0 -62 50 -62 q50 0 50 62 z', fill: gold }, g); break;
      case 'people': [[-34, blue, .85], [34, blue, .85], [0, gold, 1]].forEach(([x, c, k]) => { const q = el('g', { transform: `translate(${x},${k < 1 ? 6 : 0}) scale(${k})` }, g); el('circle', { cx: 0, cy: -34, r: 22, fill: c, stroke: ink, 'stroke-width': 4 }, q); el('path', { d: 'M-40 58 q0 -54 40 -54 q40 0 40 54 z', fill: c, stroke: ink, 'stroke-width': 4 }, q); }); break;
      case 'home': el('path', { d: 'M-62 -4 L0 -60 L62 -4', fill: 'none', stroke: gold, 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); el('rect', { x: -46, y: -8, width: 92, height: 70, rx: 6, fill: '#e9f5fb' }, g); el('rect', { x: -14, y: 22, width: 28, height: 40, rx: 4, fill: ink }, g); break;
      case 'school': el('path', { d: 'M-70 -16 L0 -50 L70 -16 L0 18 z', fill: gold }, g); el('path', { d: 'M-40 2 v30 q40 26 80 0 v-30 L0 22 z', fill: '#e9f5fb' }, g); el('path', { d: 'M56 -10 v40', stroke: gold, 'stroke-width': 5 }, g); el('circle', { cx: 56, cy: 34, r: 7, fill: gold }, g); break;
      case 'book': el('path', { d: 'M0 -44 q-30 -18 -64 -10 v100 q34 -8 64 10 z', fill: '#e9f5fb' }, g); el('path', { d: 'M0 -44 q30 -18 64 -10 v100 q-34 -8 -64 10 z', fill: gold }, g); el('line', { x1: 0, y1: -44, x2: 0, y2: 56, stroke: ink, 'stroke-width': 4 }, g); break;
      case 'health': el('circle', { r: 58, fill: '#e9f5fb' }, g); el('rect', { x: -14, y: -40, width: 28, height: 80, rx: 6, fill: '#2a9d8f' }, g); el('rect', { x: -40, y: -14, width: 80, height: 28, rx: 6, fill: '#2a9d8f' }, g); break;
      case 'heart': el('path', { d: 'M0 54 C-80 0 -62 -60 -24 -60 C-8 -60 0 -46 0 -40 C0 -46 8 -60 24 -60 C62 -60 80 0 0 54 Z', fill: '#e76f51' }, g); break;
      case 'clock': el('circle', { r: 58, fill: '#e9f5fb', stroke: gold, 'stroke-width': 8 }, g); el('path', { d: 'M0 -36 V0 L26 16', fill: 'none', stroke: ink, 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g); break;
      case 'calendar': el('rect', { x: -56, y: -48, width: 112, height: 104, rx: 12, fill: '#e9f5fb' }, g); el('rect', { x: -56, y: -48, width: 112, height: 28, rx: 12, fill: gold }, g); [-30, 0, 30].forEach(x => [8, 34].forEach(y => el('rect', { x: x - 10, y: y - 10, width: 20, height: 18, rx: 4, fill: x === 0 && y === 8 ? '#e76f51' : '#9fb3c8' }, g))); [-30, 30].forEach(x => el('rect', { x: x - 4, y: -60, width: 8, height: 22, rx: 4, fill: ink }, g)); break;
      case 'chart': el('path', { d: 'M-60 -60 V56 H62', fill: 'none', stroke: '#c9d3df', 'stroke-width': 7, 'stroke-linecap': 'round' }, g); [[-40, 30], [-10, 52], [20, 72], [48, 40]].forEach(([x, h], i) => el('rect', { x: x - 11, y: 50 - h, width: 22, height: h, rx: 4, fill: i === 2 ? gold : blue }, g)); break;
      case 'email': el('rect', { x: -62, y: -40, width: 124, height: 84, rx: 10, fill: '#e9f5fb' }, g); el('path', { d: 'M-58 -34 L0 10 L58 -34', fill: 'none', stroke: gold, 'stroke-width': 8, 'stroke-linejoin': 'round' }, g); break;
      case 'chat': el('path', { d: 'M-60 -48 h120 a12 12 0 0 1 12 12 v56 a12 12 0 0 1 -12 12 h-70 l-30 24 v-24 h-20 a12 12 0 0 1 -12 -12 v-56 a12 12 0 0 1 12 -12 z', fill: gold }, g); [-30, 0, 30].forEach(x => el('circle', { cx: x, cy: -8, r: 8, fill: ink }, g)); break;
      case 'laptop': el('rect', { x: -52, y: -50, width: 104, height: 70, rx: 8, fill: '#1b3a5c', stroke: gold, 'stroke-width': 6 }, g); el('path', { d: 'M-68 30 h136 l-10 18 h-116 z', fill: '#c9d3df' }, g); break;
      case 'globe': el('circle', { r: 58, fill: blue }, g); ['M-58 0 H58', 'M0 -58 V58'].forEach(d => el('path', { d, stroke: ink, 'stroke-width': 4, fill: 'none', opacity: .6 }, g)); el('ellipse', { rx: 26, ry: 58, fill: 'none', stroke: ink, 'stroke-width': 4, opacity: .6 }, g); el('path', { d: 'M-50 -28 H50 M-50 28 H50', stroke: ink, 'stroke-width': 4, opacity: .6 }, g); break;
      case 'car': el('path', { d: 'M-66 20 v-18 q0 -10 10 -12 l16 -30 q4 -8 14 -8 h52 q10 0 14 8 l16 30 q10 2 10 12 v18 z', fill: gold }, g); el('path', { d: 'M-30 -12 l10 -22 h40 l10 22 z', fill: '#e9f5fb' }, g); [-38, 38].forEach(x => el('circle', { cx: x, cy: 24, r: 16, fill: ink, stroke: '#c9d3df', 'stroke-width': 5 }, g)); break;
      case 'leaf': el('path', { d: 'M-50 50 C-60 -30 0 -60 56 -56 C56 0 30 56 -50 50 Z', fill: '#2a9d8f' }, g); el('path', { d: 'M-50 50 L30 -30', stroke: '#e9f5fb', 'stroke-width': 6, 'stroke-linecap': 'round' }, g); break;
      case 'star': el('path', { d: 'M0 -62 L18 -20 L62 -18 L28 10 L40 54 L0 30 L-40 54 L-28 10 L-62 -18 L-18 -20 Z', fill: gold, 'stroke-linejoin': 'round' }, g); break;
      case 'gear': { const d = []; for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, r = i % 2 ? 46 : 60; d.push((i ? 'L' : 'M') + (r * Math.cos(a)).toFixed(1) + ' ' + (r * Math.sin(a)).toFixed(1)); } el('path', { d: d.join(' ') + 'Z', fill: '#c9d3df', 'stroke-linejoin': 'round' }, g); el('circle', { r: 20, fill: ink }, g); break; }
      case 'target': [58, 40, 22].forEach((r, i) => el('circle', { r, fill: i % 2 ? '#e9f5fb' : '#e76f51' }, g)); el('circle', { r: 8, fill: gold }, g); break;
      case 'idea': el('path', { d: 'M0 -62 C-34 -62 -46 -36 -46 -18 C-46 6 -26 18 -22 34 H22 C26 18 46 6 46 -18 C46 -36 34 -62 0 -62 Z', fill: gold }, g); el('rect', { x: -20, y: 40, width: 40, height: 10, rx: 4, fill: '#c9d3df' }, g); el('rect', { x: -14, y: 54, width: 28, height: 9, rx: 4, fill: '#9fb3c8' }, g); break;
      case 'camera': el('rect', { x: -62, y: -34, width: 124, height: 86, rx: 14, fill: '#1b3a5c', stroke: gold, 'stroke-width': 5 }, g); el('rect', { x: -24, y: -50, width: 48, height: 20, rx: 6, fill: '#1b3a5c', stroke: gold, 'stroke-width': 5 }, g); el('circle', { cx: 0, cy: 10, r: 26, fill: blue, stroke: gold, 'stroke-width': 5 }, g); break;
      case 'money': el('rect', { x: -64, y: -36, width: 128, height: 72, rx: 10, fill: '#52b788' }, g); el('rect', { x: -54, y: -26, width: 108, height: 52, rx: 6, fill: 'none', stroke: '#e9f5fb', 'stroke-width': 3 }, g); el('circle', { r: 18, fill: '#e9f5fb' }, g); break;
      case 'wifi': [54, 36, 18].forEach(r => el('path', { d: `M${-r} ${30 - r * .6} a${r} ${r} 0 0 1 ${2 * r} 0`, fill: 'none', stroke: gold, 'stroke-width': 10, 'stroke-linecap': 'round', transform: `translate(0,${r * .3})` }, g)); el('circle', { cx: 0, cy: 40, r: 9, fill: gold }, g); break;
      case 'cloud': el('path', { d: 'M-44 40 a30 30 0 0 1 0 -60 a40 40 0 0 1 76 -6 a32 32 0 0 1 12 66 z', fill: '#e9f5fb' }, g); break;
      // travel kit (Nov 2026)
      case 'toiletries': el('rect', { x: -60, y: -30, width: 120, height: 76, rx: 22, fill: '#2a9d8f' }, g); el('path', { d: 'M-60 -6 h120', stroke: '#1f7a6f', 'stroke-width': 6 }, g); el('rect', { x: -10, y: -40, width: 20, height: 16, rx: 5, fill: '#c9d3df' }, g); el('rect', { x: 24, y: -64, width: 16, height: 40, rx: 6, fill: '#e9f5fb' }, g); el('rect', { x: 20, y: -70, width: 24, height: 10, rx: 3, fill: '#9fb3c8' }, g); el('rect', { x: -44, y: -58, width: 30, height: 30, rx: 8, fill: '#f7a8d8' }, g); break;
      case 'clothes': el('path', { d: 'M-24 -56 L-62 -36 L-48 -6 L-34 -14 V56 H34 V-14 L48 -6 L62 -36 L24 -56 Q0 -36 -24 -56 Z', fill: '#4cc9f0', stroke: '#1b3a5c', 'stroke-width': 4, 'stroke-linejoin': 'round' }, g); break;
      case 'shoes': [[-28, 0], [26, 16]].forEach(([x, y]) => { const q = el('g', { transform: `translate(${x},${y})` }, g); el('path', { d: 'M-34 -18 h22 l8 14 q34 4 38 22 h-68 z', fill: '#e76f51', stroke: '#1b3a5c', 'stroke-width': 4, 'stroke-linejoin': 'round' }, q); el('rect', { x: -36, y: 16, width: 72, height: 8, rx: 4, fill: '#e9f5fb' }, q); }); break;
      case 'hat': el('ellipse', { cx: 0, cy: 22, rx: 68, ry: 18, fill: '#d4a373' }, g); el('path', { d: 'M-36 22 q0 -64 36 -64 q36 0 36 64 z', fill: '#e9c46a' }, g); el('rect', { x: -36, y: 4, width: 72, height: 12, fill: '#e76f51' }, g); break;
      case 'sunglasses': [-30, 30].forEach(x => el('ellipse', { cx: x, cy: 4, rx: 26, ry: 20, fill: '#0b1522', stroke: '#c9d3df', 'stroke-width': 5 }, g)); el('path', { d: 'M-6 0 q6 -8 12 0 M-56 -4 l-12 -16 M56 -4 l12 -16', stroke: '#c9d3df', 'stroke-width': 5, fill: 'none', 'stroke-linecap': 'round' }, g); break;
      case 'charger': el('rect', { x: -30, y: -50, width: 60, height: 56, rx: 10, fill: '#e9f5fb' }, g); [-14, 14].forEach(x => el('rect', { x: x - 4, y: -70, width: 8, height: 22, rx: 2, fill: '#9fb3c8' }, g)); el('path', { d: 'M0 6 q0 30 30 34 t30 20', stroke: '#e9f5fb', 'stroke-width': 8, fill: 'none', 'stroke-linecap': 'round' }, g); el('path', { d: 'M-6 -36 l-8 16 h12 l-6 14', stroke: gold, 'stroke-width': 5, fill: 'none', 'stroke-linejoin': 'round' }, g); break;
      case 'towel': el('rect', { x: -50, y: -56, width: 100, height: 112, rx: 10, fill: '#f7a8d8' }, g); [-30, -10, 10, 30].forEach(y => el('rect', { x: -50, y, width: 100, height: 8, fill: '#fff', opacity: .7 }, g)); break;
      case 'swimwear': el('path', { d: 'M-56 -30 h112 v18 q-30 10 -40 50 h-32 q-10 -40 -40 -50 z', fill: '#e63946' }, g); el('path', { d: 'M-56 -18 h112', stroke: '#fff', 'stroke-width': 5, opacity: .7 }, g); break;
      case 'medicine': el('rect', { x: -56, y: -40, width: 112, height: 84, rx: 12, fill: '#e9f5fb' }, g); el('rect', { x: -20, y: -54, width: 40, height: 16, rx: 5, fill: '#9fb3c8' }, g); el('rect', { x: -9, y: -24, width: 18, height: 52, rx: 4, fill: '#2a9d8f' }, g); el('rect', { x: -26, y: -7, width: 52, height: 18, rx: 4, fill: '#2a9d8f' }, g); break;
      case 'suncream': el('rect', { x: -26, y: -40, width: 52, height: 100, rx: 14, fill: '#ffb703' }, g); el('rect', { x: -14, y: -62, width: 28, height: 24, rx: 5, fill: '#e9f5fb' }, g); cardIcon(el('g', { transform: 'translate(0,10) scale(.38)' }, g), 'sun'); break;
      case 'item': el('rect', { x: -50, y: -46, width: 100, height: 92, rx: 12, fill: '#d4a373', stroke: '#6b4226', 'stroke-width': 4 }, g); el('path', { d: 'M-50 -16 h100 M0 -46 v30', stroke: '#6b4226', 'stroke-width': 4 }, g); break;
      // travel pictures (Nov 2026): plain drawings, no airline or company logos
      case 'plane': el('path', { d: 'M-66 0 q0 -10 14 -10 h40 l30 -44 h16 l-14 44 h34 l12 -16 h12 l-6 26 l6 26 h-12 l-12 -16 h-34 l14 44 h-16 l-30 -44 h-40 q-14 0 -14 -10 z', fill: '#e9f5fb', stroke: '#1b3a5c', 'stroke-width': 4, 'stroke-linejoin': 'round' }, g); el('rect', { x: -40, y: -4, width: 16, height: 6, rx: 3, fill: blue }, g); break;
      case 'passport': el('rect', { x: -44, y: -62, width: 88, height: 124, rx: 10, fill: '#7b2d26' }, g); el('circle', { cx: 0, cy: -10, r: 24, fill: 'none', stroke: gold, 'stroke-width': 5 }, g); el('path', { d: 'M-24 -10 h48 M0 -34 q-14 24 0 48 q14 -24 0 -48', fill: 'none', stroke: gold, 'stroke-width': 4 }, g); el('rect', { x: -26, y: 32, width: 52, height: 8, rx: 4, fill: gold }, g); break;
      case 'suitcase': el('path', { d: 'M-20 -44 v-14 h40 v14', fill: 'none', stroke: '#6b4226', 'stroke-width': 8 }, g); el('rect', { x: -60, y: -44, width: 120, height: 96, rx: 14, fill: '#e76f51' }, g); [-30, 30].forEach(x => el('rect', { x: x - 5, y: -44, width: 10, height: 96, fill: '#c2553d' }, g)); [-40, 40].forEach(x => el('circle', { cx: x, cy: 58, r: 7, fill: ink }, g)); break;
      case 'pin': el('path', { d: 'M0 62 C-18 30 -46 4 -46 -18 a46 46 0 0 1 92 0 C46 4 18 30 0 62 Z', fill: '#e63946' }, g); el('circle', { cx: 0, cy: -18, r: 17, fill: '#fff' }, g); break;
      case 'beach': el('circle', { r: 60, fill: '#bde0fe' }, g); el('circle', { cx: 26, cy: -26, r: 14, fill: '#ffd166' }, g); el('path', { d: 'M-60 10 q30 -10 60 0 t60 0 v50 h-120 z', fill: '#219ebc' }, g); el('path', { d: 'M-60 36 q60 -20 120 0 v24 h-120 z', fill: '#f4d58d' }, g); el('path', { d: 'M-24 34 q4 -40 -4 -64', stroke: '#6b4226', 'stroke-width': 6, fill: 'none' }, g); el('path', { d: 'M-28 -30 q-30 -6 -36 14 M-28 -30 q26 -12 34 8 M-28 -30 q-4 -26 16 -30', stroke: '#2a9d8f', 'stroke-width': 8, fill: 'none', 'stroke-linecap': 'round' }, g); break;
      case 'mountain': el('path', { d: 'M-66 54 L-14 -40 L14 0 L32 -24 L68 54 Z', fill: '#4a6fa5' }, g); el('path', { d: 'M-14 -40 L-30 -12 L-20 -16 L-10 -6 L0 -18 Z', fill: '#fff' }, g); el('path', { d: 'M32 -24 L22 -8 L32 -12 L42 -6 Z', fill: '#fff' }, g); break;
      case 'ticket': el('path', { d: 'M-66 -34 h132 v20 a14 14 0 0 0 0 28 v20 h-132 v-20 a14 14 0 0 0 0 -28 z', fill: gold }, g); el('path', { d: 'M20 -30 v60', stroke: ink, 'stroke-width': 4, 'stroke-dasharray': '6 6' }, g); el('rect', { x: -48, y: -12, width: 52, height: 8, rx: 4, fill: ink, opacity: .7 }, g); el('rect', { x: -48, y: 6, width: 36, height: 8, rx: 4, fill: ink, opacity: .5 }, g); break;
      case 'hotel': el('rect', { x: -46, y: -60, width: 92, height: 120, rx: 6, fill: '#e9f5fb' }, g); for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) el('rect', { x: -34 + c * 26, y: -50 + r * 24, width: 16, height: 14, rx: 2, fill: (r + c) % 3 ? blue : gold }, g); el('rect', { x: -12, y: 40, width: 24, height: 20, fill: '#1b3a5c' }, g); break;
      case 'palm': el('path', { d: 'M4 60 q-12 -50 6 -96', stroke: '#8d5524', 'stroke-width': 10, fill: 'none', 'stroke-linecap': 'round' }, g); ['M10 -36 q-40 -14 -58 10', 'M10 -36 q40 -16 58 8', 'M10 -36 q-20 -30 -46 -26', 'M10 -36 q22 -30 46 -24', 'M10 -36 q0 -30 4 -36'].forEach(d => el('path', { d, stroke: '#2a9d8f', 'stroke-width': 12, fill: 'none', 'stroke-linecap': 'round' }, g)); break;
      case 'sun': el('circle', { r: 30, fill: '#ffb703' }, g); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; el('line', { x1: 42 * Math.cos(a), y1: 42 * Math.sin(a), x2: 60 * Math.cos(a), y2: 60 * Math.sin(a), stroke: '#ffb703', 'stroke-width': 8, 'stroke-linecap': 'round' }, g); } break;
      case 'boat': el('path', { d: 'M-62 14 h124 l-20 30 h-84 z', fill: '#e9f5fb', stroke: '#1b3a5c', 'stroke-width': 4 }, g); el('path', { d: 'M-4 10 V-60 L46 4 Z', fill: gold }, g); el('path', { d: 'M-10 10 V-46 L-46 4 Z', fill: '#bde0fe' }, g); el('path', { d: 'M-66 54 q16 -8 33 0 t33 0 t33 0 t33 0', stroke: '#219ebc', 'stroke-width': 5, fill: 'none' }, g); break;
      case 'train': el('rect', { x: -46, y: -60, width: 92, height: 104, rx: 18, fill: '#e76f51' }, g); el('rect', { x: -32, y: -46, width: 64, height: 38, rx: 6, fill: '#e9f5fb' }, g); [-22, 22].forEach(x => el('circle', { cx: x, cy: 20, r: 8, fill: '#ffd166' }, g)); el('path', { d: 'M-30 44 l-16 18 M30 44 l16 18', stroke: '#c9d3df', 'stroke-width': 6, 'stroke-linecap': 'round' }, g); break;
      case 'compass': el('circle', { r: 58, fill: '#e9f5fb', stroke: gold, 'stroke-width': 7 }, g); el('path', { d: 'M0 -42 L12 0 L0 42 L-12 0 Z', fill: '#c9d3df' }, g); el('path', { d: 'M0 -42 L12 0 L-12 0 Z', fill: '#e63946' }, g); el('circle', { r: 6, fill: ink }, g); break;
      case 'map': el('path', { d: 'M-62 -44 l40 -12 l44 12 l40 -12 v100 l-40 12 l-44 -12 l-40 12 z', fill: '#e9f5fb' }, g); el('path', { d: 'M-22 -56 v100 M22 -44 v100', stroke: '#c9d3df', 'stroke-width': 3 }, g); el('path', { d: 'M-46 20 q20 -40 44 -10 t40 -26', stroke: '#e63946', 'stroke-width': 5, fill: 'none', 'stroke-dasharray': '8 7' }, g); break;
      case 'pool': el('rect', { x: -64, y: -20, width: 128, height: 70, rx: 14, fill: '#4cc9f0' }, g); el('path', { d: 'M-54 4 q14 -8 27 0 t27 0 t27 0 t27 0 M-54 26 q14 -8 27 0 t27 0 t27 0 t27 0', stroke: '#e9f5fb', 'stroke-width': 4, fill: 'none' }, g); el('path', { d: 'M30 -20 v-36 h20 v36 M30 -44 h20', stroke: '#c9d3df', 'stroke-width': 5, fill: 'none' }, g); break;
      case 'food': el('circle', { r: 56, fill: '#e9f5fb' }, g); el('circle', { r: 38, fill: 'none', stroke: '#c9d3df', 'stroke-width': 4 }, g); el('circle', { cx: -10, cy: -6, r: 14, fill: '#e63946' }, g); el('circle', { cx: 14, cy: 8, r: 12, fill: '#52b788' }, g); el('circle', { cx: 6, cy: -18, r: 8, fill: '#ffd166' }, g); break;
      default: { const nm = String(name || ''); if (LIBX().draw(g, nm)) break; const alt = nm.startsWith('emoji:') ? LIBX().fromEmoji(nm.slice(6)) : LIBX().find(nm); if (alt && alt !== nm && isPic(alt)) { cardIcon(g, alt); break; }
        el('circle', { r: 50, fill: gold }, g); const w = nm.trim() || '?'; txt(g, 0, 22, (w[0] || '?').toUpperCase(), 64, 800, ink); } // unknown picture name: an emoji if one fits, else its first letter in a circle
    }
    return g;
  }
  function wrapWords(s, size, maxW) { // rough line breaking for SVG text; "/" in the words forces a new line
    const per = size * 0.54, maxC = Math.max(6, Math.floor(maxW / per)), out = [];
    String(s || '').split('/').forEach(part => { let line = ''; part.trim().split(/\s+/).filter(Boolean).forEach(w => { if ((line + ' ' + w).trim().length > maxC && line) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); }); if (line) out.push(line); });
    return out;
  }
  SCENES.cards = {
    label: 'Step cards (pictures with short words, shown one by one)', base: 10, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top (for example Step 1: Set up once)' },
      { k: 'items', per: 'lang', kind: 'lines', label: 'Cards, one per line, as: picture | title | small words (use / for a new line). Pictures: ' + CARD_ICONS.join(', ') + '. Add ! after the picture to highlight a card. Optional 4th part: the number of the spoken line the card appears with, for example: phone | Add your card | Like a wallet | 2. Without it each card comes in on the line that mentions it, or the cards are spread across the lines from the first one.' },
      { k: 'arrows', per: 'data', kind: 'select', options: [['yes', 'Arrows between the cards'], ['no', 'No arrows']], label: 'Arrows' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom (for example Example prices)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per caption)' },
    ],
    defaults: { data: { arrows: 'yes' }, lang: { heading: 'Step 1', items: ['card | First card | A few small words', 'tick | Second card | A few small words'], note: '', lines: ['Say what these cards show.'] } },
    build(g, S, ctx) {
      const grd = el('linearGradient', { id: 'cg' + ctx.uid, x1: 0, y1: 0, x2: 1, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#0d1b2a' }, grd); el('stop', { offset: 1, 'stop-color': '#10294a' }, grd);
      el('rect', { width: W, height: H, fill: `url(#cg${ctx.uid})` }, g);
      const dots = el('g', { opacity: .14 }, g); for (let i = 0; i < 24; i++) el('circle', { cx: (i * 337) % W, cy: (i * 211) % H, r: 3 + (i % 4) * 2, fill: '#ffd166' }, dots);
      const gold = el('linearGradient', { id: 'cgd' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#fff3c4' }, gold); el('stop', { offset: 1, 'stop-color': '#e8c15a' }, gold);
      const head = txt(g, 960, 170, S.L.heading || '', 84, 800, `url(#cgd${ctx.uid})`, { max: 1700, attrs: { stroke: '#0b1522', 'stroke-width': 3, 'paint-order': 'stroke' } });
      const items = (S.L.items || []).map(x => String(x).split('|').map(p => p.trim())).filter(a => a[0]).slice(0, 4), n = Math.max(1, items.length), gap = 70;
      const cw = Math.min(520, (1740 - gap * (n - 1)) / n), x0 = 960 - (cw * n + gap * (n - 1)) / 2, top = 250, ch = 625;
      const cards = items.map(([ic, title, detail], i) => {
        const hi = /!$/.test(ic), icon = ic.replace(/!$/, '').toLowerCase(), cx = x0 + i * (cw + gap);
        const root = el('g', {}, g), box = el('g', {}, root);
        el('rect', { x: cx, y: top, width: cw, height: ch, rx: 34, fill: hi ? '#1c3b2e' : '#13263b', stroke: hi ? '#52b788' : '#ffd166', 'stroke-width': hi ? 9 : 5 }, box);
        const pic = el('g', { transform: `translate(${cx + cw / 2},${top + 170}) scale(1.35)` }, box); cardIcon(pic, icon);
        txt(box, cx + cw / 2, top + 366, title || '', 50, 800, '#fff', { max: cw - 50 });
        const size = n > 3 ? 32 : 36; wrapWords(detail || '', size, cw - 60).slice(0, 5).forEach((ln, j) => txt(box, cx + cw / 2, top + 424 + j * (size + 9), ln, size, 500, '#cfe3ff', { max: cw - 40 }));
        if (hi) { const tk = el('g', { transform: `translate(${cx + cw - 46},${top + 46}) scale(.5)` }, box); cardIcon(tk, 'tick'); }
        return { root, cx };
      });
      const arrows = S.data.arrows !== 'no' ? cards.slice(1).map(c => { const a = el('g', {}, g); el('path', { d: `M${c.cx - gap + 18} ${top + ch / 2 - 24} l${gap - 36} 24 l-${gap - 36} 24`, fill: 'none', stroke: '#ffd166', 'stroke-width': 10, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, a); return a; }) : [];
      txt(g, 960, 912, S.L.note || '', 30, 500, '#8fa6bd', { max: 1700, attrs: { 'font-style': 'italic' } });
      const br = el('g', {}, g); // the channel logo at the top of every middle scene
      el('rect', { x: 40, y: 24, width: 440, height: 80, rx: 40, fill: '#0b1522', opacity: .88, stroke: '#ffd166', 'stroke-width': 2 }, br);
      bulb(br, 92, 68, .85, false); txt(br, 138, 81, ctx.channelName, 40, 800, '#fff6dc', { anchor: 'start', max: 320 });
      // each card comes in when the line it belongs to starts being spoken
      const LT = lineTimesOf(S, ctx), PHZ = LT.n > 0, at = PHZ ? partTimes(S, ctx, n, items.map(a => a[3]), this.base, items.map(a => a[1])).at : items.map(() => 0); // same rule as every other scene: the line that mentions a card, else spread from the first line
      return u => {
        const ts = u * this.base, tt = u * ctx.dur; head.setAttribute('opacity', ease(prog(PHZ ? tt : ts, 0, .5)));
        cards.forEach((c, i) => {
          const a = PHZ ? at[i] : .7 + i * (5.2 / n), ts = PHZ ? tt : u * this.base, d = prog(ts, a, a + .55), k = lerp(.8, 1, bounce(d)), cxm = c.cx + cw / 2, cym = top + ch / 2;
          c.root.setAttribute('opacity', ease(prog(ts, a, a + .3)));
          c.root.setAttribute('transform', `translate(${cxm},${cym}) scale(${k}) translate(${-cxm},${-cym})`);
          if (arrows[i - 1]) arrows[i - 1].setAttribute('opacity', ease(prog(ts, a - .1, a + .3)));
        });
      };
    },
  };

  // ---------------------------------------------------------------- general scenes (Nov 2026, service studio): timeline, before and after, big number, list
  // Shared look: brand background, brand name at the top left, heading in the brand colour. Each part appears when its spoken line starts
  // (same timing as the captions, so it follows the recording), or evenly across the scene when there are no lines.
  function middleBg(g, ctx) {
    const grd = el('linearGradient', { id: 'mg' + ctx.uid, x1: 0, y1: 0, x2: 1, y2: 1 }, ctx.defs);
    el('stop', { offset: 0, 'stop-color': '#0d1b2a' }, grd); el('stop', { offset: 1, 'stop-color': '#10294a' }, grd);
    el('rect', { width: W, height: H, fill: `url(#mg${ctx.uid})` }, g);
    const dots = el('g', { opacity: .12 }, g); for (let i = 0; i < 22; i++) el('circle', { cx: (i * 337) % W, cy: (i * 211) % H, r: 3 + (i % 4) * 2, fill: '#ffd166' }, dots);
    const br = el('g', {}, g);
    el('rect', { x: 40, y: 24, width: 440, height: 80, rx: 40, fill: '#0b1522', opacity: .88, stroke: '#ffd166', 'stroke-width': 2 }, br);
    bulb(br, 92, 68, .85, false); txt(br, 138, 81, ctx.channelName, 40, 800, '#fff6dc', { anchor: 'start', max: 320 });
  }
  function headingOf(g, ctx, text, y) {
    const gd = el('linearGradient', { id: 'mh' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
    el('stop', { offset: 0, 'stop-color': '#fff3c4' }, gd); el('stop', { offset: 1, 'stop-color': '#e8c15a' }, gd);
    return txt(g, 960, y || 190, text || '', 80, 800, `url(#mh${ctx.uid})`, { max: 1700, attrs: { stroke: '#0b1522', 'stroke-width': 3, 'paint-order': 'stroke' } });
  }
  /** When part i of n appears (seconds into the scene). want[i] = a spoken line number (1-based) chosen by the user, if any. */
  /** Which spoken line (from 0) first mentions a picture's words, or -1. Lets a picture come in on the line that says it. */
  function lineMentioning(lines, label, from) {
    const ws = String(label || '').toLowerCase().split(/[^a-z0-9\u00c0-\u024f]+/).filter(w => w.length >= 3); if (!ws.length) return -1;
    for (let j = Math.max(0, from); j < lines.length; j++) { const l = ' ' + String(lines[j]).toLowerCase() + ' '; if (ws.some(w => l.includes(w.length > 4 ? w.slice(0, w.length - 1) : w))) return j; }
    return -1;
  }
  function partTimes(S, ctx, n, want, base, labels) {
    const LT = lineTimesOf(S, ctx);
    if (!LT.n) return { at: Array.from({ length: n }, (_, i) => .6 + i * ((base - 1.6) / Math.max(1, n))), lines: false };
    const ls = (S.L.lines || []).filter(x => String(x).trim()); let last = 0;
    const idx = Array.from({ length: n }, (_, i) => { const e = parseInt(want && want[i], 10); if (e >= 1 && e <= LT.n) return (last = e - 1);
      const m = LT.n > 1 && labels ? lineMentioning(ls, labels[i], last) : -1; if (m >= 0) return (last = m);
      return (last = Math.max(last, Math.min(LT.n - 1, Math.floor(i * LT.n / n)))); }); // spread from the first line, so the scene is never empty while you talk
    return { at: idx.map((li, i) => { const grp = idx.map((x, j) => x === li ? j : -1).filter(j => j >= 0), k = grp.indexOf(i); return LT.st[li] + .15 + k * ((LT.en[li] - LT.st[li]) * .7 / grp.length); }), lines: true };
  }
  const splitParts = x => String(x || '').split('|').map(p => p.trim());
  const popIn = (node, t, a, cx, cy) => { const d = prog(t, a, a + .5), k = lerp(.85, 1, easeOut(d)); node.setAttribute('opacity', ease(prog(t, a, a + .3))); node.setAttribute('transform', `translate(${cx},${cy}) scale(${k.toFixed(4)}) translate(${-cx},${-cy})`); };

  SCENES.timeline = {
    label: 'Timeline (dates or steps along a line)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'items', per: 'lang', kind: 'lines', label: 'Points on the line, 2 to 8, one per line, as: date or step | title | small words. Optional 4th part: the spoken line it appears with, for example: 1990 | The first website | Text only | 2' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom (for example where the dates come from)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per caption)' },
    ],
    defaults: { data: {}, lang: { heading: 'How it happened', items: ['Step 1 | It starts | A few small words', 'Step 2 | It grows | A few small words', 'Step 3 | Today | A few small words'], note: '', lines: ['Here is how it happened, step by step.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading);
      const items = (S.L.items || []).map(splitParts).filter(a => a[0] || a[1]).slice(0, 8), n = Math.max(1, items.length), sm = n > 5 ? .78 : 1; // up to 8 points: smaller words when there are more than 5
      const x0 = 220, x1 = 1700, y = 560, step = n > 1 ? (x1 - x0) / (n - 1) : 0;
      el('line', { x1: x0, y1: y, x2: x1, y2: y, stroke: '#1b3a5c', 'stroke-width': 14, 'stroke-linecap': 'round' }, g);
      const bar = el('line', { x1: x0, y1: y, x2: x0, y2: y, stroke: '#ffd166', 'stroke-width': 14, 'stroke-linecap': 'round' }, g);
      const pts = items.map(([when, title, small], i) => {
        const x = n > 1 ? x0 + i * step : 960, up = i % 2 === 0, q = el('g', {}, g), w = Math.min(380, n > 1 ? step * 1.8 : 600); // points alternate above and below, so each can be nearly two steps wide
        el('circle', { cx: x, cy: y, r: 30, fill: '#ffd166', stroke: '#0b1522', 'stroke-width': 6 }, q);
        txt(q, x, up ? y - 62 : y + 100, when || '', 52 * sm, 800, '#ffd166', { max: w });
        txt(q, x, up ? y - 230 : y + 168, title || '', 40 * sm, 800, '#fff', { max: w });
        wrapWords(small || '', 30 * sm, w).slice(0, 2).forEach((ln, j) => txt(q, x, (up ? y - 186 : y + 212) + j * 36 * sm, ln, 30 * sm, 500, '#cfe3ff', { max: w }));
        return { q, x };
      });
      txt(g, 960, NOTE_Y, S.L.note || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const T = partTimes(S, ctx, n, items.map(a => a[3]), this.base, items.map(a => a[1]));
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        let reach = x0; pts.forEach((p, i) => { const a = T.at[i]; popIn(p.q, t, a, p.x, y); if (t >= a) reach = p.x; else if (i && t > T.at[i - 1]) reach = lerp(pts[i - 1].x, p.x, ease(prog(t, T.at[i - 1], a))); });
        bar.setAttribute('x2', reach); };
    },
  };

  SCENES.compare = {
    label: 'Before and after (two sides compared)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'leftTitle', per: 'lang', kind: 'text', label: 'Left side title (for example Before)' },
      { k: 'left', per: 'lang', kind: 'lines', label: 'Left side points, up to 4, one per line' },
      { k: 'rightTitle', per: 'lang', kind: 'text', label: 'Right side title (for example After)' },
      { k: 'right', per: 'lang', kind: 'lines', label: 'Right side points, up to 4, one per line' },
      { k: 'leftPic', per: 'data', kind: 'select', options: [['', 'No picture']].concat(CARD_ICONS.map(x => [x, x])), label: 'Picture for the left side' },
      { k: 'rightPic', per: 'data', kind: 'select', options: [['', 'No picture']].concat(CARD_ICONS.map(x => [x, x])), label: 'Picture for the right side' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (the left side comes with the first half of the lines, the right side with the rest)' },
    ],
    defaults: { data: { leftPic: 'clock', rightPic: 'tick' }, lang: { heading: 'What changes', leftTitle: 'Before', left: ['Slow', 'Lots of steps'], rightTitle: 'After', right: ['Quick', 'One simple step'], note: '', lines: ['Before, it was slow and took lots of steps.', 'After, it is quick and simple.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading);
      const side = (x, title, pts, pic, hi) => {
        const q = el('g', {}, g), cw = 760;
        el('rect', { x, y: 250, width: cw, height: 660, rx: 34, fill: hi ? '#10294a' : '#13263b', stroke: hi ? '#ffd166' : '#9fb3c8', 'stroke-width': hi ? 8 : 4 }, q);
        if (pic) cardIcon(el('g', { transform: `translate(${x + cw / 2},${360}) scale(1.05)` }, q), String(pic).toLowerCase());
        txt(q, x + cw / 2, pic ? 500 : 360, title || '', 60, 800, hi ? '#ffd166' : '#fff', { max: cw - 60 });
        (pts || []).filter(v => String(v).trim()).slice(0, 4).forEach((v, j) => { const yy = (pic ? 590 : 460) + j * 82;
          el('circle', { cx: x + 70, cy: yy - 14, r: 12, fill: hi ? '#ffd166' : '#9fb3c8' }, q); txt(q, x + 100, yy, v, 42, 600, '#fff', { anchor: 'start', max: cw - 140 }); });
        return q;
      };
      const L = side(160, S.L.leftTitle, S.L.left, S.data.leftPic, false), R = side(1000, S.L.rightTitle, S.L.right, S.data.rightPic, true);
      const arrow = el('path', { d: 'M932 560 l40 0 m-18 -20 l20 20 l-20 20', fill: 'none', stroke: '#ffd166', 'stroke-width': 10, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
      txt(g, 960, NOTE_Y, S.L.note || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const LT = lineTimesOf(S, ctx), half = Math.max(1, Math.ceil(LT.n / 2)), T = LT.n >= 2 ? { at: [LT.st[0] + .15, LT.st[half] + .15], lines: true } : { at: [.6, this.base * .5], lines: false };
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        popIn(L, t, T.at[0], 540, 580); popIn(R, t, T.at[1], 1380, 580); arrow.setAttribute('opacity', ease(prog(t, T.at[1] - .2, T.at[1] + .2))); };
    },
  };

  SCENES.bigNumber = {
    label: 'Big number (one fact, counted up)', base: 6, captions: true,
    fields: [
      { k: 'kicker', per: 'lang', kind: 'text', label: 'Small words above (for example In the UK)' },
      { k: 'number', per: 'lang', kind: 'text', label: 'The number, as you want it shown (for example 1 in 3, 72%, £2,500). Plain numbers count up.' },
      { k: 'label', per: 'lang', kind: 'text', label: 'What the number means' },
      { k: 'pic', per: 'data', kind: 'select', options: [['', 'No picture']].concat(CARD_ICONS.map(x => [x, x])), label: 'Picture beside it' },
      { k: 'source', per: 'lang', kind: 'text', label: 'Source (please say where the number comes from, for example ONS, 2025)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: { pic: 'people' }, lang: { kicker: 'DID YOU KNOW?', number: '1 in 3', label: 'Say what the number means', source: 'Source: add where this number comes from', lines: ['Say the number and what it means.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx);
      const pic = S.data.pic ? String(S.data.pic).toLowerCase() : '', cx = pic ? 1080 : 960;
      const k = txt(g, cx, 330, S.L.kicker || '', 44, 700, '#ffd166', { max: 1300, attrs: { 'letter-spacing': 6 } });
      const raw = String(S.L.number || ''), m = raw.match(/^(\D*?)(\d[\d,]*(?:\.\d+)?)(\D*)$/), target = m ? parseFloat(m[2].replace(/,/g, '')) : NaN;
      const dec = m && m[2].includes('.') ? m[2].split('.')[1].length : 0, comma = m && m[2].includes(',');
      const num = txt(g, cx, 600, raw, 260, 800, '#fff', { max: pic ? 1300 : 1700, attrs: { stroke: '#0b1522', 'stroke-width': 6, 'paint-order': 'stroke' } });
      const lab = txt(g, cx, 730, S.L.label || '', 56, 700, '#cfe3ff', { max: pic ? 1300 : 1700 });
      const src = txt(g, 960, NOTE_Y, S.L.source || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const icon = pic ? el('g', { transform: 'translate(300,560) scale(2.2)' }, g) : null; if (icon) cardIcon(icon, pic);
      const show = v => (m ? m[1] + (comma ? v.toLocaleString('en-GB', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : v.toFixed(dec)) + m[3] : raw);
      const LT = lineTimesOf(S, ctx), a = LT.n ? LT.st[0] + .1 : .3, useT = LT.n > 0;
      return u => { const t = useT ? u * ctx.dur : u * this.base;
        k.setAttribute('opacity', ease(prog(t, a - .2, a + .3))); num.setAttribute('opacity', ease(prog(t, a, a + .3)));
        if (m && isFinite(target)) { const c = easeOut(prog(t, a, a + 1.4)); num.textContent = show(c >= 1 ? target : target * c); }
        lab.setAttribute('opacity', ease(prog(t, a + .9, a + 1.4))); src.setAttribute('opacity', ease(prog(t, a + 1.2, a + 1.7)));
        if (icon) icon.setAttribute('opacity', ease(prog(t, a + .3, a + .8))); };
    },
  };

  SCENES.list = {
    label: 'List (points that appear one by one)', base: 8, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'items', per: 'lang', kind: 'lines', label: 'Points, 2 to 6, one per line. Optional: picture | words, for example: clock | Saves time. Optional 3rd part: the spoken line it appears with.' },
      { k: 'style', per: 'data', kind: 'select', options: [['numbers', 'Numbered 1, 2, 3'], ['ticks', 'Ticks'], ['pictures', 'Pictures (the first part of each point)']], label: 'Bullets' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per caption)' },
    ],
    defaults: { data: { style: 'numbers' }, lang: { heading: 'Three things to know', items: ['The first point', 'The second point', 'The third point'], note: '', lines: ['Here are three things to know.', 'First, the first point.', 'Second, the second point.', 'And third, the third point.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading);
      const style = S.data.style || 'numbers', items = (S.L.items || []).filter(x => String(x).trim()).slice(0, 6).map(x => { const p = splitParts(x); return p.length > 1 && style === 'pictures' ? { pic: p[0].toLowerCase(), text: p[1], line: p[2] } : p.length > 1 && /^\d+$/.test(p[p.length - 1]) ? { text: p.slice(0, -1).join(' '), line: p[p.length - 1] } : { pic: '', text: p.length > 1 ? p[1] : p[0], line: '' }; });
      const n = Math.max(1, items.length), rowH = Math.min(120, 640 / n), y0 = 280 + (640 - rowH * n) / 2;
      const rows = items.map((it, i) => { const q = el('g', {}, g), yy = y0 + i * rowH + rowH / 2;
        el('rect', { x: 260, y: yy - rowH / 2 + 8, width: 1400, height: rowH - 16, rx: (rowH - 16) / 2, fill: '#13263b' }, q);
        const bx = 260 + (rowH - 16) / 2;
        if (style === 'ticks') cardIcon(el('g', { transform: `translate(${bx},${yy}) scale(${(rowH - 30) / 120})` }, q), 'tick');
        else if (style === 'pictures') cardIcon(el('g', { transform: `translate(${bx},${yy}) scale(${(rowH - 30) / 140})` }, q), it.pic || 'star');
        else { el('circle', { cx: bx, cy: yy, r: (rowH - 30) / 2, fill: '#ffd166' }, q); txt(q, bx, yy + rowH * .17, String(i + 1), rowH * .45, 800, '#0b1522'); }
        txt(q, bx + rowH * .7, yy + rowH * .14, it.text, Math.min(48, rowH * .4), 700, '#fff', { anchor: 'start', max: 1300 - rowH }); return { q, yy }; });
      txt(g, 960, NOTE_Y, S.L.note || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const T = partTimes(S, ctx, n, items.map(it => it.line), this.base, items.map(it => it.text));
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5))); rows.forEach((r, i) => popIn(r.q, t, T.at[i], 960, r.yy)); };
    },
  };

  // ---------------------------------------------------------------- travel pack (Nov 2026, service studio)
  // Drawn from scratch: no airline or company logos, no real photos, and the maps are made-up shapes (not real geography).
  function brandPill(g, ctx) {
    const br = el('g', {}, g);
    el('rect', { x: 40, y: 24, width: 440, height: 80, rx: 40, fill: '#0b1522', opacity: .88, stroke: '#ffd166', 'stroke-width': 2 }, br);
    bulb(br, 92, 68, .85, false); txt(br, 138, 81, ctx.channelName, 40, 800, '#fff6dc', { anchor: 'start', max: 320 });
    return br;
  }
  /** Outdoor picture behind a scene: beach, mountain or city. Natural colours (not brand colours), so it reads as a place. */
  function outdoor(g, ctx, kind) {
    const sky = el('linearGradient', { id: 'sk' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
    const top = kind === 'city' ? ['#2b2d6e', '#f28f6b'] : kind === 'mountain' ? ['#5aa9e6', '#cfeaff'] : ['#3fa7d6', '#bfe9ff'];
    el('stop', { offset: 0, 'stop-color': top[0] }, sky); el('stop', { offset: 1, 'stop-color': top[1] }, sky);
    const root = el('g', {}, g); el('rect', { width: W, height: H, fill: `url(#sk${ctx.uid})` }, root);
    const sun = el('g', { transform: kind === 'city' ? 'translate(1460,640)' : 'translate(1500,230)' }, root);
    el('circle', { r: 150, fill: '#fff3b0', opacity: .35 }, sun); el('circle', { r: 95, fill: kind === 'city' ? '#ffb38a' : '#fff3b0' }, sun);
    const clouds = el('g', { opacity: .9 }, root);
    [[300, 200, 1], [900, 140, .8], [1250, 330, .6]].forEach(([x, y, k]) => { const c = el('g', { transform: `translate(${x},${y}) scale(${k})` }, clouds); [[0, 0, 60], [60, -20, 70], [130, 0, 55]].forEach(([a, b, r]) => el('circle', { cx: a, cy: b, r, fill: '#ffffff' }, c)); });
    const parts = { root, sun, clouds, waves: null, sway: [] };
    if (kind === 'mountain') {
      el('path', { d: 'M0 760 L360 330 L560 560 L820 250 L1160 640 L1400 420 L1920 860 V1080 H0 Z', fill: '#4a6fa5' }, root);
      [['M360 330 L300 402 L340 392 L372 420 L404 380 Z'], ['M820 250 L752 330 L800 318 L840 350 L880 300 Z'], ['M1400 420 L1352 476 L1390 470 L1420 488 L1446 462 Z']].forEach(([d]) => el('path', { d, fill: '#ffffff' }, root));
      el('path', { d: 'M0 860 Q480 760 960 840 T1920 800 V1080 H0 Z', fill: '#2d6a4f' }, root);
      [180, 420, 1500, 1720].forEach((x, i) => { const t = el('g', { transform: `translate(${x},${880 - (i % 2) * 30})` }, root); el('path', { d: 'M0 -120 L44 0 H-44 Z', fill: '#1b4332' }, t); el('rect', { x: -8, y: 0, width: 16, height: 24, fill: '#6b4226' }, t); });
    } else if (kind === 'city') {
      const sk = el('g', {}, root); [[80, 300], [220, 420], [330, 260], [470, 380], [600, 220], [760, 340], [900, 280], [1040, 400], [1180, 240], [1320, 360], [1620, 300], [1760, 420]].forEach(([x, h], i) => {
        el('rect', { x, y: 900 - h, width: 120, height: h, fill: i % 2 ? '#3d2c5e' : '#4b3a75' }, sk);
        for (let r = 0; r < Math.floor(h / 60); r++) for (let c = 0; c < 3; c++) if ((r * 3 + c + i) % 4) el('rect', { x: x + 18 + c * 32, y: 900 - h + 24 + r * 60, width: 18, height: 26, rx: 3, fill: '#ffd98a', opacity: .85 }, sk); });
      el('rect', { x: 0, y: 900, width: W, height: 180, fill: '#2a1f45' }, root);
      el('path', { d: 'M0 980 Q960 930 1920 980', stroke: '#ffd98a', 'stroke-width': 6, fill: 'none', opacity: .5 }, root);
    } else if (kind === 'park') {
      el('path', { d: 'M0 700 Q400 600 900 690 T1920 660 V1080 H0 Z', fill: '#74c69d' }, root); el('path', { d: 'M0 820 Q520 760 1000 810 T1920 790 V1080 H0 Z', fill: '#52b788' }, root);
      el('path', { d: 'M760 1080 Q900 900 1060 840 Q1180 800 1400 790', stroke: '#e9d8a6', 'stroke-width': 60, fill: 'none', 'stroke-linecap': 'round' }, root);
      [[160, 800, 1.2], [420, 760, 1], [1560, 760, 1.1], [1800, 800, 1.3]].forEach(([x, y, k]) => { const t = el('g', { transform: `translate(${x},${y}) scale(${k})` }, root); el('rect', { x: -10, y: -40, width: 20, height: 70, fill: '#7f5539' }, t); el('circle', { cx: 0, cy: -90, r: 70, fill: '#2d6a4f' }, t); el('circle', { cx: -40, cy: -60, r: 45, fill: '#40916c' }, t); el('circle', { cx: 40, cy: -60, r: 45, fill: '#40916c' }, t); });
      const bench = el('g', { transform: 'translate(1180,800)' }, root); el('rect', { x: -70, y: -40, width: 140, height: 14, rx: 4, fill: '#9c6644' }, bench); el('rect', { x: -60, y: -26, width: 10, height: 30, fill: '#6b4226' }, bench); el('rect', { x: 50, y: -26, width: 10, height: 30, fill: '#6b4226' }, bench);
    } else { // beach
      parts.waves = el('g', {}, root);
      el('rect', { x: 0, y: 640, width: W, height: 300, fill: '#219ebc' }, parts.waves);
      for (let k = 0; k < 3; k++) el('path', { d: `M-200 ${690 + k * 60} q60 -16 120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0 t120 0`, stroke: '#8ecae6', 'stroke-width': 5, fill: 'none', opacity: .6 }, parts.waves);
      el('path', { d: 'M0 840 Q480 790 960 830 T1920 820 V1080 H0 Z', fill: '#f4d58d' }, root);
      [[220, 860, 1.6], [1700, 840, 1.9]].forEach(([x, y, k]) => { const pw = el('g', { transform: `translate(${x},${y}) scale(${k})` }, root), sw = el('g', {}, pw); cardIcon(sw, 'palm'); parts.sway.push(sw); });
    }
    return parts;
  }
  const sceneT = (S, ctx, base) => { const LT = lineTimesOf(S, ctx); return { LT, real: LT.n > 0 }; };

  SCENES.flight = {
    label: 'Travel: plane flies a route on a map', base: 7, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top (optional)' },
      { k: 'from', per: 'lang', kind: 'text', label: 'From (for example London)' },
      { k: 'to', per: 'lang', kind: 'text', label: 'To (for example Lisbon)' },
      { k: 'info', per: 'lang', kind: 'text', label: 'Small words under the route (for example About 3 hours)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (the plane takes off with the first line and lands with the last)' },
    ],
    defaults: { data: {}, lang: { heading: '', from: 'Home', to: 'Somewhere sunny', info: 'Direct flight', lines: ['From home to somewhere sunny, in one easy flight.'] } },
    build(g, S, ctx) {
      el('rect', { width: W, height: H, fill: '#0d1b2a' }, g);
      const land = el('g', { opacity: .9 }, g); // made-up land shapes, not real geography
      ['M120 520 C120 380 300 300 470 340 C620 380 700 500 640 620 C580 760 380 820 250 760 C150 710 120 640 120 520 Z', 'M820 260 C960 180 1180 200 1300 280 C1400 350 1380 470 1260 520 C1120 580 940 540 860 460 C790 390 760 310 820 260 Z', 'M1360 620 C1460 560 1640 580 1760 660 C1840 720 1800 840 1680 870 C1540 900 1400 860 1350 780 C1310 720 1300 660 1360 620 Z'].forEach(d => el('path', { d, fill: '#13263b', stroke: '#1b3a5c', 'stroke-width': 4 }, land));
      const grid = el('g', { opacity: .1 }, g); for (let x = 0; x <= W; x += 120) el('line', { x1: x, y1: 0, x2: x, y2: H, stroke: '#8ecae6', 'stroke-width': 2 }, grid); for (let y = 0; y <= H; y += 120) el('line', { x1: 0, y1: y, x2: W, y2: y, stroke: '#8ecae6', 'stroke-width': 2 }, grid);
      brandPill(g, ctx); const head = S.L.heading ? headingOf(g, ctx, S.L.heading, 180) : null;
      const A = [380, 640], B = [1560, 440], C = [960, 120], at = t => { const v = 1 - t; return [v * v * A[0] + 2 * v * t * C[0] + t * t * B[0], v * v * A[1] + 2 * v * t * C[1] + t * t * B[1]]; };
      const tan = t => Math.atan2(2 * (1 - t) * (C[1] - A[1]) + 2 * t * (B[1] - C[1]), 2 * (1 - t) * (C[0] - A[0]) + 2 * t * (B[0] - C[0])) * 180 / Math.PI;
      const dots = []; for (let i = 1; i < 40; i++) { const [x, y] = at(i / 40); dots.push(el('circle', { cx: x, cy: y, r: 7, fill: '#ffd166', opacity: 0 }, g)); }
      const pin = (P, label) => { const q = el('g', {}, g), ic = el('g', { transform: `translate(${P[0]},${P[1] - 62}) scale(.9)` }, q); cardIcon(ic, 'pin'); el('ellipse', { cx: P[0], cy: P[1] + 4, rx: 26, ry: 8, fill: '#000', opacity: .3 }, q); txt(q, P[0], P[1] + 70, label || '', 52, 800, '#fff', { max: 520, attrs: { stroke: '#0b1522', 'stroke-width': 6, 'paint-order': 'stroke' } }); return q; };
      const pA = pin(A, S.L.from), pB = pin(B, S.L.to);
      const info = txt(g, 960, 880, S.L.info || '', 44, 700, '#cfe3ff', { max: 1500 });
      const plane = el('g', {}, g), pl = el('g', {}, plane); cardIcon(pl, 'plane');
      const { LT, real } = sceneT(S, ctx), T0 = real ? LT.st[0] + .2 : this.base * .12, T1 = real ? Math.max(T0 + 1.5, Math.min((LT.en[LT.n - 1] || ctx.dur) - .6, ctx.dur * .72)) : this.base * .72; // lands with time to spare, so the arrival is seen
      return u => { const t = real ? u * ctx.dur : u * this.base;
        if (head) head.setAttribute('opacity', ease(prog(t, 0, .5)));
        popIn(pA, t, .1, A[0], A[1]); const f = ease(prog(t, T0, T1));
        dots.forEach((d, i) => d.setAttribute('opacity', f >= (i + 1) / 40 ? .9 : 0));
        const [x, y] = at(Math.max(.001, Math.min(.999, f))), sc = 1.1 + .5 * Math.sin(Math.PI * f);
        plane.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${tan(f).toFixed(1)}) scale(${sc.toFixed(3)})`);
        plane.setAttribute('opacity', t < T0 - .3 ? 0 : f >= 1 ? 1 - prog(t, T1, T1 + .4) : ease(prog(t, T0 - .3, T0)));
        popIn(pB, t, T1 - .1, B[0], B[1]); info.setAttribute('opacity', ease(prog(t, T1, T1 + .5))); };
    },
  };

  SCENES.reveal = {
    label: 'Travel: destination reveal', base: 6, captions: true,
    fields: [
      { k: 'backdrop', per: 'data', kind: 'select', options: [['beach', 'Beach'], ['mountain', 'Mountains'], ['city', 'City at sunset']], label: 'Picture behind' },
      { k: 'kicker', per: 'lang', kind: 'text', label: 'Small words above (for example Next stop)' },
      { k: 'name', per: 'lang', kind: 'text', label: 'Destination name' },
      { k: 'sub', per: 'lang', kind: 'text', label: 'Words under the name (for example 7 nights, flights included)' },
      { k: 'price', per: 'lang', kind: 'text', label: 'Price tag (optional, for example from £499). Only show real prices you offer.' },
      { k: 'priceNote', per: 'lang', kind: 'text', label: 'Small print for the price (for example per person, terms apply)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: { backdrop: 'beach' }, lang: { kicker: 'NEXT STOP', name: 'Your destination', sub: 'Say what is included', price: '', priceNote: '', lines: ['Next stop: your destination.'] } },
    build(g, S, ctx) {
      const bg = outdoor(g, ctx, S.data.backdrop || 'beach');
      const shade = el('linearGradient', { id: 'rv' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#000', 'stop-opacity': 0 }, shade); el('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': .6 }, shade);
      el('rect', { y: 380, width: W, height: 700, fill: `url(#rv${ctx.uid})` }, g);
      brandPill(g, ctx);
      const k = txt(g, 960, 470, S.L.kicker || '', 46, 800, '#ffd166', { max: 1600, attrs: { 'letter-spacing': 8, stroke: '#0b1522', 'stroke-width': 4, 'paint-order': 'stroke' } });
      const cp = el('clipPath', { id: 'rc' + ctx.uid }, ctx.defs), cr = el('rect', { x: 0, y: 440, width: 0, height: 260 }, cp);
      const nm = el('g', { 'clip-path': `url(#rc${ctx.uid})` }, g); txt(nm, 960, 640, S.L.name || '', 170, 800, '#ffffff', { max: 1760, attrs: { stroke: '#0b1522', 'stroke-width': 8, 'paint-order': 'stroke' } });
      const sub = txt(g, 960, 730, S.L.sub || '', 50, 700, '#ffffff', { max: 1600, attrs: { stroke: '#0b1522', 'stroke-width': 5, 'paint-order': 'stroke' } });
      let tag = null; if (S.L.price) { tag = el('g', {}, g); el('rect', { x: 1380, y: 90, width: 470, height: 150, rx: 30, fill: '#ffd166', transform: 'rotate(-4 1615 165)' }, tag); txt(tag, 1615, 190, S.L.price, 66, 800, '#0b1522', { max: 420, attrs: { transform: 'rotate(-4 1615 165)' } }); }
      const note = txt(g, 960, 900, S.L.priceNote || '', 28, 500, '#ffffff', { max: 1700, attrs: { opacity: .9 } });
      const { LT, real } = sceneT(S, ctx), a = real ? LT.st[0] : .3;
      return u => { const t = real ? u * ctx.dur : u * this.base, z = 1 + .06 * u;
        bg.root.setAttribute('transform', `translate(960 540) scale(${z.toFixed(4)}) translate(-960 -540)`);
        bg.clouds.setAttribute('transform', `translate(${(-60 * u).toFixed(1)},0)`);
        if (bg.waves) bg.waves.setAttribute('transform', `translate(${(Math.sin(t * 1.3) * 30).toFixed(1)},0)`);
        bg.sway.forEach((q, i) => q.setAttribute('transform', `rotate(${(Math.sin(t * 1.6 + i) * 3).toFixed(2)})`));
        k.setAttribute('opacity', ease(prog(t, a, a + .4))); cr.setAttribute('width', (W * ease(prog(t, a + .3, a + 1.3))).toFixed(1));
        sub.setAttribute('opacity', ease(prog(t, a + 1.2, a + 1.7))); note.setAttribute('opacity', ease(prog(t, a + 1.5, a + 2)));
        if (tag) popIn(tag, t, a + 1.6, 1615, 165); };
    },
  };

  SCENES.packing = {
    label: 'Travel: packing a suitcase', base: 8, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'items', per: 'lang', kind: 'lines', label: 'What goes in, 2 to 8, one per line, as: picture | word (for example passport | Passport). Optional 3rd part: the spoken line it appears with.' },
      { k: 'done', per: 'lang', kind: 'text', label: 'Words on the tag when it closes (for example Ready to go!)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: {}, lang: { heading: 'Packed and ready', items: ['passport | Passport', 'ticket | Tickets', 'sun | Sun cream', 'camera | Camera'], done: 'Ready to go!', lines: ['Passport, tickets, sun cream and a camera.', 'And you are ready to go.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading, 180);
      const items = (S.L.items || []).map(splitParts).filter(a => a[0]).slice(0, 8).map(a => (a.length === 1 ? [CARD_ICONS.includes(a[0].toLowerCase()) ? a[0] : 'item', a[0]] : a)), n = Math.max(1, items.length);
      const cx = 960, by = 700; // suitcase: base, then items, then the lid on top
      const back = el('g', {}, g); el('rect', { x: cx - 330, y: by - 40, width: 660, height: 250, rx: 30, fill: '#9c3d2a' }, back);
      const inner = el('g', {}, g);
      const front = el('g', {}, g); el('rect', { x: cx - 340, y: by + 60, width: 680, height: 170, rx: 30, fill: '#e76f51' }, front); [-180, 180].forEach(d => el('rect', { x: cx + d - 10, y: by + 60, width: 20, height: 170, fill: '#c2553d' }, front)); el('rect', { x: cx - 50, y: by + 130, width: 100, height: 26, rx: 8, fill: '#ffd166' }, front);
      const lid = el('g', {}, g); el('rect', { x: cx - 340, y: by - 210, width: 680, height: 190, rx: 30, fill: '#e76f51' }, lid); [-180, 180].forEach(d => el('rect', { x: cx + d - 10, y: by - 210, width: 20, height: 190, fill: '#c2553d' }, lid)); el('path', { d: `M${cx - 70} ${by - 210} v-40 h140 v40`, fill: 'none', stroke: '#6b4226', 'stroke-width': 18, 'stroke-linejoin': 'round' }, lid);
      const slots = items.map((_, i) => [cx - 240 + (n > 1 ? i * (480 / (n - 1)) : 240), by - 20]);
      const things = items.map(([pic, word], i) => { const q = el('g', {}, inner), k0 = n > 5 ? .9 : 1.15, ic = el('g', { transform: `scale(${k0})` }, q), pk = String(pic).toLowerCase(); cardIcon(ic, CARD_ICONS.includes(pk) ? pk : 'item'); if (!CARD_ICONS.includes(pk) || pk === 'item') txt(q, 0, 10, String(word || pic).slice(0, 10), 22, 800, '#3b2412', { max: 92 }); const lb = el('g', {}, g); const w = Math.max(160, String(word || '').length * 26 + 50); el('rect', { x: -w / 2, y: -34, width: w, height: 60, rx: 30, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 3 }, lb); txt(lb, 0, 8, word || '', 34, 700, '#fff', { max: w - 20 }); return { q, lb, start: [i % 2 ? 1900 : 20, 300 + (i % 3) * 120], end: slots[i], lx: 230 + (i % 2 ? 1460 : 0), ly: 300 + Math.floor(i / 2) * (n > 6 ? 105 : 130) }; });
      const tag = el('g', {}, g); el('rect', { x: -230, y: -50, width: 460, height: 100, rx: 50, fill: '#2a9d8f' }, tag); txt(tag, 0, 18, S.L.done || '', 48, 800, '#fff', { max: 420 });
      const T = partTimes(S, ctx, n, items.map(a => a[2]), this.base, items.map(a => a[1])), { LT, real } = sceneT(S, ctx), lim = (T.lines ? ctx.dur : this.base) * .6;
      if (T.at[n - 1] > lim) T.at = T.at.map(x => x * lim / T.at[n - 1]); // everything is packed in time for the lid to close while you are still talking
      const last = T.at[n - 1] + .9, close = real ? Math.max(last, Math.min(LT.st[LT.n - 1] || last, ctx.dur * .75)) : this.base * .75;
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        things.forEach((o, i) => { const a = T.at[i], f = easeOut(prog(t, a, a + .7)), x = lerp(o.start[0], o.end[0], f), y = lerp(o.start[1], o.end[1], f) - Math.sin(Math.PI * f) * 160;
          o.q.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${((1 - f) * (i % 2 ? -40 : 40)).toFixed(1)})`); o.q.setAttribute('opacity', t < a ? 0 : 1);
          o.lb.setAttribute('transform', `translate(${o.lx},${o.ly})`); o.lb.setAttribute('opacity', ease(prog(t, a + .3, a + .6)) * (1 - prog(t, close, close + .4))); });
        const c = ease(prog(t, close, close + .6)); // lid swings shut: from standing open to resting on the base
        lid.setAttribute('transform', `translate(0,${lerp(-150, 270, c).toFixed(1)}) translate(${cx} ${by - 20}) scale(1 ${(1 - c * 0.12).toFixed(3)}) translate(${-cx} ${-(by - 20)})`);
        inner.setAttribute('opacity', 1 - c);
        tag.setAttribute('opacity', ease(prog(t, close + .5, close + .9))); tag.setAttribute('transform', `translate(${cx},${by - 280}) scale(${lerp(.7, 1, bounce(prog(t, close + .5, close + 1.1))).toFixed(3)})`); };
    },
  };

  // ---------------------------------------------------------------- storyboard: one beat per spoken line, each with its own picture, words and motion
  const MOTIONS = [['pop', 'Pop in'], ['left', 'Fly in from the left'], ['right', 'Fly in from the right'], ['drop', 'Drop in'], ['rise', 'Rise up'], ['zoom', 'Zoom in'], ['spin', 'Spin in'], ['draw', 'Draw on'], ['shake', 'Pop and shake']];
  const MOTION_KEYS = MOTIONS.map(m => m[0]);
  /** One beat from what is saved: { pic, word, motion } (or the text form "picture | words | motion"). */
  function normBeat(b) {
    if (typeof b === 'string') { const a = splitParts(b); b = { pic: a[0], word: a[1], motion: a[2] }; }
    b = b || {}; const pic = String(b.pic || '').toLowerCase();
    const em = pic.startsWith('emoji:') ? LIBX().fromEmoji(pic.slice(6)) : (!isPic(pic) && pic ? emojiFor(pic) : '');
    return { pic: isPic(pic) ? pic : em || (pic ? 'item' : 'idea'), word: String(b.word || '').slice(0, 40), motion: MOTION_KEYS.includes(b.motion) ? b.motion : 'pop', label: !isPic(pic) && pic && !em ? b.pic : '' };
  }
  /** The storyboard's style sentence, read on the device: how pictures come in, and whether they stay or come and go. */
  function styleOf(t) { t = String(t || '').toLowerCase(); if (!t.trim()) return {};
    const layout = /\b(disappear|come and go|comes and goes|go away|fade|vanish|one at a time|one by one|big)\b/.test(t) ? 'one' : /\b(path|journey|road|map)\b/.test(t) ? 'path' : /\b(row|side by side|build|stay|pile)\b/.test(t) ? 'row' : '';
    const motion = /\bfl(y|ies|ying)\b|slide/.test(t) ? 'fly' : /\b(drop|fall|falls)\b/.test(t) ? 'drop' : /\bzoom/.test(t) ? 'zoom' : /\bspin|twirl|rotate/.test(t) ? 'spin' : /\b(draw|drawn|sketch|wipe)/.test(t) ? 'draw' : /\b(shake|wobble|wiggle)/.test(t) ? 'shake' : /\b(rise|float|up from)/.test(t) ? 'rise' : /\b(pop|bounce|bouncy)/.test(t) ? 'pop' : '';
    return { layout, motion }; }
  const backOut = p => { const c = 1.70158, q = p - 1; return 1 + (c + 1) * q * q * q + c * q * q; };
  SCENES.story = {
    label: 'Storyboard: a picture, words and motion for each line', base: 8, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top (optional)' },
      { k: 'layout', per: 'data', kind: 'select', label: 'How the pictures sit on screen', options: [['row', 'Build up in a row (up to 4, then a new row)'], ['path', 'Along a path that draws itself (up to 5)'], ['one', 'One big picture at a time']] },
      { k: 'style', per: 'data', kind: 'text', label: 'Style in plain words (optional), for example: pictures pop up and disappear, or fly in one at a time. Leave it empty to use each line\'s own motion.' },
      { k: 'beats', per: 'lang', kind: 'beats', label: 'Storyboard: each spoken line gets a picture, a few words and a motion' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one beat per line)' },
    ],
    defaults: { data: { layout: 'row' }, lang: { heading: '', beats: [{ pic: 'idea', word: 'The idea', motion: 'pop' }, { pic: 'tick', word: 'Made simple', motion: 'left' }], lines: ['Here is the idea.', 'And here it is, made simple.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading, 175);
      const lines = (S.L.lines || []).filter(x => String(x).trim()), nL = Math.max(1, lines.length);
      const bs = Array.from({ length: nL }, (_, j) => normBeat((S.L.beats || [])[j]));
      const sty = styleOf(S.data.style); if (sty.motion) bs.forEach((b, j) => { b.motion = sty.motion === 'fly' ? (j % 2 ? 'right' : 'left') : sty.motion; });
      const lay = sty.layout || (['row', 'path', 'one'].includes(S.data.layout) ? S.data.layout : 'row'), per = lay === 'one' ? 1 : lay === 'path' ? 5 : 4;
      const LT = lineTimesOf(S, ctx), real = LT.n > 0;
      const at = bs.map((_, j) => real && LT.st[j] != null ? LT.st[j] + .1 : .4 + j * ((this.base - 1.2) / nL));
      const pageEnd = bs.map((_, j) => { const nx = (Math.floor(j / per) + 1) * per; return nx < nL ? at[nx] : 1e9; });
      const segs = [];
      const items = bs.map((b, j) => {
        const pg = Math.floor(j / per), k = j - pg * per, c = Math.min(per, nL - pg * per);
        let x = 960, y = 520, sc = 2.3, fs = 54;
        if (lay === 'row') { const step = Math.min(560, 1700 / c); x = 960 + (k - (c - 1) / 2) * step; sc = [3, 2.5, 2.1, 1.8][c - 1]; fs = [62, 56, 50, 44][c - 1]; }
        else if (lay === 'path') { const step = c > 1 ? 1480 / (c - 1) : 0; x = 960 + (k - (c - 1) / 2) * step; y = c > 1 ? (k % 2 ? 660 : 400) : 520; sc = c > 4 ? 1.4 : 1.6; fs = 40; }
        else { sc = 3.2; fs = 66; }
        const out = el('g', {}, g), mo = el('g', {}, out);
        el('circle', { cx: 0, cy: 0, r: 92 * sc, fill: '#ffd166', opacity: .1 }, mo);
        const icon = el('g', { transform: `scale(${sc})` }, mo); cardIcon(icon, b.pic);
        if (b.label) txt(icon, 0, 10, String(b.label).slice(0, 10), 22, 800, '#3b2412', { max: 92 });
        let clip = null; if (b.motion === 'draw') { const cp = el('clipPath', { id: `sbw${ctx.uid}_${j}` }, ctx.defs); clip = el('rect', { x: -80, y: -80, width: 0, height: 160 }, cp); icon.setAttribute('clip-path', `url(#sbw${ctx.uid}_${j})`); }
        let pill = null; if (b.word) { pill = el('g', { transform: `translate(0,${(74 * sc + 52).toFixed(0)})` }, mo); const mw = lay === 'row' ? Math.min(420, 1600 / c) - 20 : lay === 'path' ? 300 : 900, w = Math.min(mw, Math.max(150, b.word.length * fs * .56 + 56)); el('rect', { x: -w / 2, y: -fs * .95, width: w, height: fs * 1.6, rx: fs * .8, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 3 }, pill); txt(pill, 0, fs * .3, b.word, fs, 700, '#ffffff', { max: w - 24 }); }
        if (lay === 'path' && k > 0) { const px = 960 + (k - 1 - (c - 1) / 2) * (1480 / (c - 1)), py = (k - 1) % 2 ? 640 : 420, mx = (px + x) / 2; segs[j] = el('path', { d: `M${px + 90} ${py} C${mx} ${py} ${mx} ${y} ${x - 90} ${y}`, fill: 'none', stroke: '#ffd166', 'stroke-width': 8, 'stroke-linecap': 'round', 'stroke-dasharray': '1 0', pathLength: 1, opacity: .7 }, g); g.insertBefore(segs[j], items0(g)); }
        return { out, mo, pill, clip, x, y, pg, k, c, step: lay === 'row' ? Math.min(560, 1700 / c) : 0, b };
      });
      function items0(gr) { return gr.firstChild && gr.firstChild.nextSibling; } // keep the path lines under the pictures
      return u => {
        const t = real ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        items.forEach((o, j) => {
          const a = at[j], p = prog(t, a, a + .65), pe = pageEnd[j], gone = 1 - ease(prog(t, pe - .3, pe + .1));
          if (t < a - .02 || gone <= 0) { o.out.setAttribute('opacity', 0); if (segs[j]) segs[j].setAttribute('opacity', 0); return; }
          let dx = 0, dy = 0, s = 1, r = 0, op = 1;
          switch (o.b.motion) {
            case 'left': dx = -1300 * (1 - easeOut(p)); r = -(1 - p) * 25; break;
            case 'right': dx = 1300 * (1 - easeOut(p)); r = (1 - p) * 25; break;
            case 'drop': dy = -820 * (1 - bounce(p)); break;
            case 'rise': dy = 420 * (1 - easeOut(p)); op = ease(p); break;
            case 'zoom': s = lerp(3.2, 1, easeOut(p)); op = ease(p); break;
            case 'spin': r = -(1 - easeOut(p)) * 540; s = Math.max(.01, easeOut(p)); break;
            case 'draw': op = 1; break;
            case 'shake': s = Math.max(.01, backOut(Math.min(1, p * 1.5))); r = Math.sin((t - a) * 38) * 11 * (1 - prog(t, a + .35, a + 1.4)) * (t > a + .35 ? 1 : 0); break;
            default: s = Math.max(.01, backOut(p)); op = ease(Math.min(1, p * 3));
          }
          if (o.clip) o.clip.setAttribute('width', (160 * ease(p)).toFixed(1));
          const nx = j + 1 < at.length && Math.floor((j + 1) / (lay === 'one' ? 1 : lay === 'path' ? 5 : 4)) === o.pg ? ease(prog(t, at[j + 1], at[j + 1] + .35)) : 0; // the line being spoken stays bright
          const fl = p >= 1 ? Math.sin((t - a) * 2.2 + j) * 6 : 0;
          s *= 1 - .08 * nx; op *= (1 - .45 * nx) * gone;
          let ox = o.x; if (lay === 'row' && o.c > 1) { // the row stays centred: pictures already there slide over to make room for the next one
            let m = 0; for (let q = 0; q < o.c; q++) if (at[o.pg * per + q] <= t) m++; m = Math.max(m, o.k + 1);
            const posAt = n => 960 + (o.k - (n - 1) / 2) * o.step, la = at[o.pg * per + m - 1], f = o.k < m - 1 ? ease(prog(t, la, la + .5)) : 1;
            ox = lerp(posAt(Math.max(o.k + 1, m - 1)), posAt(m), f); }
          o.out.setAttribute('transform', `translate(${(ox + dx).toFixed(1)},${(o.y + dy + fl).toFixed(1)})`);
          o.mo.setAttribute('transform', `rotate(${r.toFixed(2)}) scale(${s.toFixed(4)})`); o.out.setAttribute('opacity', op.toFixed(3));
          if (o.pill) o.pill.setAttribute('opacity', ease(prog(t, a + .3, a + .7)).toFixed(3));
          if (segs[j]) { segs[j].setAttribute('opacity', (.7 * gone).toFixed(3)); segs[j].setAttribute('stroke-dasharray', `${ease(prog(t, a - .35, a + .15)).toFixed(3)} 1`); }
        });
      };
    },
  };
  // ---------------------------------------------------------------- story kit: type what happens on each line in plain English, and it is acted out
  // Understands a fixed set of words on the device (no AI service): people and the robot agent, places from the picture library,
  // walk / visit / go back / appear, moods, says "...", thinks about, carries, pays, ticks, jumps, waves, and popups that come and go.
  const NUMW = { one: 1, two: 2, three: 3, four: 4, '1': 1, '2': 2, '3': 3, '4': 4, a: 1, b: 2, c: 3, d: 4 };
  const ICON_SYN = { shops: 'shop', store: 'shop', stores: 'shop', supermarket: 'shop', market: 'shop', house: 'home', airport: 'plane', flight: 'plane', doctor: 'health', hospital: 'health', pharmacy: 'medicine', computer: 'laptop', website: 'laptop', robot: 'agent', bot: 'agent', ai: 'agent', cash: 'money', coins: 'money', price: 'pound', prices: 'pound', limit: 'pound', groceries: 'basket', shopping: 'basket', trolley: 'basket', quote: 'list', quotes: 'list', receipt: 'list', rules: 'scales', law: 'scales', danger: 'alert', warning: 'alert', fingerprint: 'fingerprint', wallet: 'card', cards: 'card', mobile: 'phone', message: 'chat', messages: 'chat', letter: 'email', tickets: 'ticket', bags: 'suitcase', bag: 'suitcase', luggage: 'suitcase', idea: 'idea', time: 'clock', date: 'calendar', world: 'globe', sun: 'sun', sea: 'beach', detergents: 'detergent', soaps: 'soap', cheeses: 'cheese', banks: 'bank', hotels: 'hotel', homes: 'home' };
  const PLACE_KEYS = ['shop', 'bank', 'home', 'hotel', 'plane', 'beach', 'school', 'health', 'laptop', 'mountain', 'train', 'boat', 'pool', 'shop'];
  Object.assign(ICON_SYN, { wallet: 'card', purse: 'money', credit: 'card', debit: 'card', creditcard: 'card', coin: 'money', note: 'money', notes: 'money', smartphone: 'phone', iphone: 'phone', android: 'phone', pc: 'laptop', bill: 'list', invoice: 'list', contract: 'list', form: 'list', checklist: 'list', key: 'lock', password: 'lock', security: 'shield', safe: 'shield', cart: 'basket', trolley: 'basket', meal: 'food', restaurant: 'food', cafe: 'food', taxi: 'car', van: 'car', building: 'home', graph: 'chart', watch: 'clock', alarm: 'alert', check: 'tick', tick: 'tick', love: 'heart', computer: 'laptop', aeroplane: 'plane', airplane: 'plane', jet: 'plane', ship: 'boat', cruise: 'boat', suitcases: 'suitcase', sunscreen: 'suncream', clothing: 'clothes', shirt: 'clothes', dress: 'clothes', trainers: 'shoes', cap: 'hat', pills: 'medicine', medication: 'medicine', human: 'person', family: 'people', friends: 'people', team: 'people' });
  const iconOf = w => { w = String(w || '').toLowerCase().replace(/[^a-z0-9'-]/g, ''); if (!w) return ''; if (CARD_ICONS.includes(w) && w !== 'item') return w; if (ICON_SYN[w]) return ICON_SYN[w];
    for (const s of [w.replace(/'s$/, ''), w.replace(/ies$/, 'y'), w.replace(/(es|s)$/, ''), w.replace(/s$/, '')]) { if (CARD_ICONS.includes(s) && s !== 'item') return s; if (ICON_SYN[s]) return ICON_SYN[s]; }
    if (SKIPW.test(w)) return ''; const lib = emojiFor(w); if (lib) return lib; /* a drawn picture for the whole word comes before a partial match: "planet" is not a plane */
    if (w.length >= 4) { const hit = CARD_ICONS.find(n => n !== 'item' && n.length >= 4 && (w.startsWith(n) || n.startsWith(w))); if (hit) return hit; } return ''; }; // partial matches: "cards", "creditcard", "passports"
  const DOING = /\b(?:falls?|falling|fell|rises?|rising|rose|grows?|growing|grew|cools?|cooling|warms?|warming|heats?|heating|melts?|melting|flows?|flowing|freezes?|freezing|evaporates?|evaporating|condenses?|erupts?|erupting|spins?|spinning|orbits?|orbiting|hurts?|breathes?|breathing|explains?|explaining|teaches|helps?|builds?|cuts?|taps?|clicks?|scans?|scanning|weighs?|checks?|tests?|records?|uploads?|downloads?|syncs?|turns?|presses?|swipes?|logs?|signs?|joins?|wants?|needs?|tries|learns?|becomes?|changes?|happens?|works? out)\b/g; /* actions that are not pictures */
  const DOING1 = new RegExp(DOING.source);
  /* labels: "Dna" is DNA, "Gp" is GP */
  const NICE = s => String(s).replace(/machinearm/gi, 'robot arm').replace(/\b(gp|dna|ecg|qr|bmi|uk|pc|tv|abc|sms|pin|nhs|cpr|mri|hiv|api|usb|ai)\b/gi, m => m.toUpperCase()).replace(/^\w/, c => c.toUpperCase());
  const TOO_BIG = /^(blackboard|hospital bed|ambulance|castle|pyramid|column|server|tractor|bus|horse|cow|volcano|tree|planet|earth|moon|rainbow|clinic|wheelchair|dashboard|monitor|printer|rain cloud|shop|bank|hospital|school|home|office|factory|airport|station|truck|plane|ship|robot arm)$/;
  const SKIPW = /^(hurry|rush|moment|while|mood|bit|lot|way|sort|kind|really|quite|so|too|very|alone|together|today|now|again|a|an|the|some|his|her|its|their|my|your|our|in|on|at|of|to|with|and|hand|hands|is|are|was|were|be|being|been|has|have|had|does|did|do|will|would|can|could|should|there|here|this|that|just|big|small|little|new|old|then|also|over|about|because|for|by|from|up|down|off|into|onto|out|under|after|before|through|across|around|near|closed|full|empty|lots|many|much|more|most|everything|something|nothing|anything|everyone|nobody|each|every|all|both|hello|hi|bye|yes|no|please|thanks|thank|it|them|they|while|who|what|when|where|why|how|which|not|very|past|away|again|back|front|top|side|really|one)$/;
  const VERB = /\b(walks?|walking|goes|go|going|runs?|visits?|visiting|moves?|heads?|comes?|returns?|enters?|arrives?|appears?|leaves?|looks?|is|feels?|gets?|says?|said|shouts?|asks?|thinks?|wonders?|carries|carry|picks?|buys?|takes?|holds?|pays?|ticks?|approves?|checks?|shows?|pop|pops|popups?|disappears?|vanish(es)?|fades?|jumps?|waves?|smiles?|frowns?|shrugs?|cries|laughs?)\b/;
  // every-day verb forms read as one: walking / walked / walks -> walks
  const VFORM = { walking: 'walks', walked: 'walks', walk: 'walks', running: 'runs', ran: 'runs', run: 'runs', going: 'goes', went: 'goes', coming: 'comes', came: 'comes', visiting: 'visits', visited: 'visits', visit: 'visits', driving: 'drives', drove: 'drives', leaving: 'leaves', arriving: 'arrives', arrived: 'arrives', entering: 'enters', entered: 'enters', returning: 'returns', returned: 'returns', heading: 'heads', headed: 'heads', moving: 'moves', moved: 'moves', smiling: 'smiles', smiled: 'smiles', waving: 'waves', waved: 'waves', carrying: 'carries', carried: 'carries', carry: 'carries', paying: 'pays', paid: 'pays', pay: 'pays', saying: 'says', said: 'says', buying: 'buys', bought: 'buys', holding: 'holding', held: 'holds', looking: 'looks', looked: 'looks', thinking: 'thinks', thought: 'thinks', jumping: 'jumps', jumped: 'jumps', ticking: 'ticks', ticked: 'ticks', approving: 'approves', approved: 'approves', showing: 'shows', frowning: 'frowns', frowned: 'frowns', laughing: 'laughs', laughed: 'laughs', crying: 'cries', cried: 'cries', strolling: 'walks', strolls: 'walks', stroll: 'walks', wandering: 'walks', wanders: 'walks', wander: 'walks', jogging: 'runs', jogs: 'runs', rushing: 'runs', rushes: 'runs', hurrying: 'runs', hurries: 'runs', flying: 'flies', flew: 'flies', picking: 'picks', picked: 'picks', standing: 'stands', stood: 'stands', sitting: 'sits', sit: 'sits', sat: 'sits', waiting: 'stands', riding: 'rides', rode: 'rides', ride: 'rides', cycling: 'cycles', cycled: 'cycles', talking: 'talks', talked: 'talks', chatting: 'chats', chatted: 'chats', speaking: 'speaks', spoke: 'speaks', giving: 'gives', gave: 'gives', give: 'gives', handing: 'hands', handed: 'hands', passing: 'passes', pointing: 'points', pointed: 'points', calling: 'calls', called: 'calls', phoning: 'phones', phoned: 'phones', ringing: 'rings', rang: 'rings', receiving: 'receives', received: 'receives', receive: 'receives', sending: 'sends', sent: 'sends', meeting: 'meets', met: 'meets', asking: 'asks', asked: 'asks', telling: 'tells', told: 'tells', greeting: 'greets', taking: 'takes', took: 'takes', catching: 'catches', caught: 'catches', delivering: 'delivers', delivered: 'delivers', bringing: 'brings', brought: 'brings', offering: 'offers', explaining: 'explains', boarding: 'boards', drive: 'drives', waits: 'stands', waited: 'stands' };
  const verbBase = t => String(t).replace(/\b(go|goes|going|went)\s+shopping\b/gi, 'goes to the shop').replace(/\b[a-z]+\b/gi, w => { const v = VFORM[w.toLowerCase()]; return v ? (w[0] === w[0].toUpperCase() && w[0] !== w[0].toLowerCase() ? v[0].toUpperCase() + v.slice(1) : v) : w; });
  const SETTING = { street: 'city', road: 'city', city: 'city', town: 'city', 'high street': 'city', village: 'city', downtown: 'city', 'city centre': 'city', 'town centre': 'city', park: 'park', garden: 'park', countryside: 'park', field: 'park', hill: 'park', woods: 'park', forest: 'park', beach: 'beach', seaside: 'beach', coast: 'beach', sea: 'beach', mountain: 'mountain', alp: 'mountain' };
  const INSET = { college: 'school', university: 'school', campus: 'school', 'lecture hall': 'school', 'graduation hall': 'hall', 'convocation hall': 'hall', auditorium: 'hall', 'assembly hall': 'hall', 'great hall': 'hall', 'town hall': 'hall', 'concert hall': 'hall', 'event hall': 'hall', hall: 'hall', stage: 'hall', 'shower room': 'bathroom', washroom: 'bathroom', 'en suite': 'bathroom', 'fast food shop': 'restaurant', 'fast food restaurant': 'restaurant', 'fast food place': 'restaurant', 'burger bar': 'restaurant', takeaway: 'restaurant', diner: 'restaurant', canteen: 'restaurant', bedroom: 'home', bathroom: 'bathroom', study: 'study', den: 'study', 'meeting room': 'meeting', boardroom: 'meeting', 'interview room': 'meeting', 'consulting room': 'meeting', "estate agent's": 'meeting', 'estate agents': 'meeting', agency: 'meeting', 'living room': 'home', lounge: 'home', house: 'home', home: 'home', flat: 'home', kitchen: 'kitchen', office: 'office', cafe: 'cafe', 'café': 'cafe', 'coffee shop': 'cafe', restaurant: 'restaurant', shop: 'shop', store: 'shop', 'corner shop': 'shop', supermarket: 'supermarket', 'grocery store': 'supermarket', bank: 'bank', hospital: 'hospital', clinic: 'hospital', 'gp surgery': 'hospital', school: 'school', classroom: 'school', airport: 'airport', 'train station': 'station', station: 'station', platform: 'station', factory: 'factory', warehouse: 'factory', farm: 'farm', barn: 'farm' };
  const IN_RE = new RegExp('\\b(in|at|inside|into|enters|within)\\s+(?:the\\s+|a\\s+|an\\s+|his\\s+|her\\s+|their\\s+|my\\s+|our\\s+|your\\s+|its\\s+)?(' + Object.keys(INSET).sort((a, b) => b.length - a.length).join('|') + ')\\b(?!\\s*(?:\\d|one|two|three|four)\\b)', 'i');
  const SETTING_RE = /\b(?:on|in|at|through|along|around|across|down|up|into|by|near|outside|over|walks)\s+(?:the\s+|a\s+|an\s+|some\s+)?(high street|city centre|town centre|streets?|roads?|city|town|village|downtown|parks?|gardens?|countryside|fields?|hills?|woods|forest|beach|seaside|coast|sea|mountains?|alps)\b/i;
  // who is in a line: nobody, unless a person or the robot is named (or something they do needs someone, like "sleeping")
  const ROLE = { person: 'person', customer: 'person', shopper: 'person', client: 'person', user: 'person', you: 'person', i: 'person', me: 'person', we: 'person', someone: 'person', traveller: 'person', tourist: 'person', owner: 'person', student: 'person', passenger: 'person', patient: 'person', buyer: 'person', friend: 'person',
    man: 'man', guy: 'man', dad: 'man', father: 'man', husband: 'man', gentleman: 'man', woman: 'woman', lady: 'woman', mum: 'woman', mom: 'woman', mother: 'woman', wife: 'woman',
    girl: 'child', boy: 'child', kid: 'child', child: 'child', baby: 'child', son: 'child', daughter: 'child', grandma: 'elder', granny: 'elder', grandmother: 'elder', grandad: 'elder', grandpa: 'elder', grandfather: 'elder', pensioner: 'elder', elderly: 'elder', 'old man': 'elder', 'old woman': 'elder', 'old lady': 'elder', 'older person': 'elder', elder: 'elder',
    worker: 'worker', builder: 'worker', engineer: 'worker', plumber: 'worker', electrician: 'worker', mechanic: 'worker', farmer: 'worker', 'delivery driver': 'worker', courier: 'worker', postman: 'worker',
    doctor: 'doctor', nurse: 'doctor', dentist: 'doctor', vet: 'doctor', surgeon: 'doctor', pharmacist: 'doctor', shopkeeper: 'shopkeeper', cashier: 'shopkeeper', seller: 'shopkeeper', 'shop assistant': 'shopkeeper', waiter: 'shopkeeper', waitress: 'shopkeeper', barista: 'shopkeeper', clerk: 'shopkeeper', banker: 'shopkeeper', 'bank clerk': 'shopkeeper', teller: 'shopkeeper', receptionist: 'shopkeeper', manager: 'shopkeeper',
    chef: 'chef', baker: 'chef', teacher: 'teacher', professor: 'teacher', tutor: 'teacher', trainer: 'teacher', lecturer: 'teacher', instructor: 'teacher', coach: 'teacher', headteacher: 'teacher',
    midwife: 'doctor', paramedic: 'doctor', carer: 'doctor', physio: 'doctor', physiotherapist: 'doctor', optician: 'doctor', scientist: 'doctor', researcher: 'doctor', 'health visitor': 'doctor',
    developer: 'worker', programmer: 'worker', designer: 'worker', technician: 'worker', knight: 'man', king: 'man', prince: 'man', queen: 'woman', princess: 'woman', pupil: 'child', learner: 'person', colleague: 'person',
    adviser: 'adviser', advisor: 'adviser', 'financial adviser': 'adviser', 'mortgage adviser': 'adviser', 'estate agent': 'adviser', 'letting agent': 'adviser', 'travel agent': 'adviser', 'insurance agent': 'adviser', 'property agent': 'adviser', broker: 'adviser', lawyer: 'adviser', solicitor: 'adviser', accountant: 'adviser', interviewer: 'adviser', boss: 'adviser', consultant: 'adviser', businessman: 'adviser', businesswoman: 'adviser', 'sales person': 'adviser', salesperson: 'adviser',
    people: 'group', family: 'group', friends: 'group', team: 'group', crowd: 'group', kids: 'group', children: 'group', customers: 'group', parents: 'group', couple: 'group', students: 'group', staff: 'group', group: 'group', men: 'group', women: 'group', shoppers: 'group', clients: 'group', users: 'group', teachers: 'group', doctors: 'group', nurses: 'group', pupils: 'group', learners: 'group', workers: 'group', colleagues: 'group', patients: 'group', everyone: 'group', everybody: 'group', audience: 'group', class: 'group', scientists: 'group', developers: 'group', soldiers: 'group' };
  const ROLE_WORDS = Object.keys(ROLE).sort((a, b) => b.length - a.length), ROLE_RE = new RegExp('\\b(' + ROLE_WORDS.join('|') + ')\\b', 'g');
  const PERSON_RE = new RegExp('\\b(' + ROLE_WORDS.join('|') + '|he|she|him|they|them)\\b');
  const ROBOT_RE = /\brobot|\bagent\b|\bai\b|\bbot\b|\bassistant\b/;
  const ANIMAL_PICS = ['dog', 'cat', 'bird', 'horse', 'cow', 'fish'], animalPic = w => { const n = emojiFor(w); return ANIMAL_PICS.includes(n) ? n : ''; }; // only the animals we draw
  const ANIMALS = 'dog|puppy|cat|kitten|bird|horse|cow|sheep|pig|rabbit|duck|hen|mouse|fox|bear|lion|tiger|monkey|elephant|panda|frog|owl|penguin|parrot|goat|hamster|turtle';
  const ANIMAL_RE = new RegExp('^(?:a |an |the |my |his |her |their |our |your |some |little |big |small |cute |old |young |happy |sad )*(' + ANIMALS + ')s?\\b');
  /** Everyone a line mentions, in the order they are mentioned: cast names, the robot, role words, he/she, and an animal at the start. */
  function whoIn(p, st, showLine) {
    const out = [], seen = new Set(), add = (i, id, kind) => { if (seen.has(id)) return; seen.add(id); out.push({ i, id, kind }); }, cast = st.cast || {}, byKind = {};
    for (const nm in cast) { if (!byKind[cast[nm]]) byKind[cast[nm]] = nm; const m = new RegExp('\\b' + nm.replace(/[^a-z0-9'-]/g, '') + '\\b').exec(p); if (m) add(m.index, nm, cast[nm]); }
    const rb = ROBOT_RE.exec(p.replace(/\b(estate|letting|travel|insurance|property|booking|real estate) agents?\b/g, m => m.replace(/agent/, 'agxnt'))); if (rb && !/shop assistant/.test(p)) add(rb.index, byKind.robot || 'robot', 'robot');
    let m; ROLE_RE.lastIndex = 0; while ((m = ROLE_RE.exec(p))) { const kind = ROLE[m[1]], id = byKind[kind] || (kind === 'person' && byKind.person) || kind; add(m.index, id, cast[id] || kind); }
    // he / she / him / her: the most recent character it can be (not one already named in this line)
    const PR = /\b(he|she|him|her|they|them)\b/g; let pm; if (!/\b(show|shows|popup|pop up)\b/.test(p)) while ((pm = PR.exec(p))) { const w = pm[1]; if (/^(they|them)$/.test(w) && /\b(they|them)\s+(disappear|go away|goes away|vanish|fade|stay|pop|all|come and go)/.test(p)) continue;
      const fem = /^(she|her)$/.test(w), masc = /^(he|him)$/.test(w), kinds = st.kinds || {}, ok = id => { const k = kinds[id] || cast[id] || ''; return !(fem && k === 'man') && !(masc && k === 'woman') && !(fem || masc ? k === 'robot' || String(k).startsWith('animal:') || k === 'group' : false); };
      let id = (st.recent || []).find(x => !seen.has(x) && ok(x)); if (st.lastObj && !seen.has(st.lastObj) && ok(st.lastObj) && pm.index === 0 && (fem || masc)) id = st.lastObj; /* "Maya hands Liam the award and he smiles": the one given to reacts */ if (w === 'her' && !/\b(to|gives|hands|tells|asks|with|at|for|helps|meets|calls|phones|passes|sends|from|thanks|greets|follows|hugs|pays|serves)\s+her\b/.test(p) && seen.size) continue; /* "her phone": belongs to someone already named */ if (!id && [...seen].some(ok)) continue; /* "Mia sleeps at her desk": her is Mia */ if (!id) id = fem ? (byKind.woman || 'woman') : masc ? (byKind.man || 'man') : 'person'; if (seen.has(id)) continue; if ((fem || masc) && !/^(woman|man|person)$/.test(id)) { st.sex = st.sex || {}; if (!st.sex[id]) st.sex[id] = fem ? 'f' : 'm'; } /* "she" tells us the doctor is a woman */ add(pm.index, id, kinds[id] || cast[id] || ROLE[id] || id); }
    if (!showLine) { const am = ANIMAL_RE.exec(p); if (am) { const w = am[1], e = animalPic(w), id = Object.keys(cast).find(n => cast[n] === 'animal:' + e) || w; if (e) add(am.index, id, 'animal:' + e); } }
    return out.sort((a, b) => a.i - b.i);
  }
  // feelings and states are acted out on the person (closed eyes and zzz, tears, a red mark...), never shown as a box
  const MOODS = [
    ['sleep', /\b(sleeps?|sleeping|slept|asleep|naps?|napping|dozes|dozing|snores?|snoring)\b/],
    ['tired', /\b(tired|exhausted|weary|worn out|sleepy|yawns?|yawning|drained|knackered)\b/],
    ['cry', /\b(cries|cry|crying|cried|tears|sobs?|sobbing|weeps?|weeping)\b/],
    ['angry', /\b(angry|furious|cross|mad|annoyed|frustrated|grumpy|fed up|rage|raging|shouts?|shouting|yells?|yelling)\b/],
    ['worried', /\b(worried|worries|worry|worrying|anxious|nervous|scared|afraid|frightened|stressed|stress|panics?|panicking|panicked)\b/],
    ['love', /\b(in love|loves?|loving|adores?|romantic)\b/],
    ['happy', /\b(happy|pleased|smiles?|smiling|glad|excited|delighted|relieved|laughs?|cheerful|joyful|thrilled|proud|grins?|grinning|cheers?|cheering|celebrat\w*|dances?|dancing|plays?|playing|enjoys?|enjoying)\b/],
    ['sad', /\b(sad|disappointed|disappointment|upset|unhappy|frowns?|lonely|bored|gloomy|miserable|lazy)\b/],
    ['confused', /\b(confused|puzzled|unsure|wonders?|shrugs?|lost)\b/],
    ['surprised', /\b(surprised|shocked|amazed|stunned|astonished|gasps?|wow)\b/],
  ];
  const moodOf = p => (MOODS.find(([, re]) => re.test(p)) || [''])[0];
  // "a dog running", "a car drives past": the thing itself crosses the screen
  const MOVER_RE = /^(?:a |an |the |some |two |three |many |lots of |little |big |small |red |blue |fast )*([a-z]+)\s+(?:is |are )?(runs|walks|flies|drives|moves|goes|comes|swims|swimming|jumps|rolls|rolling|falls|falling|races|racing|passes|passing|zooms|zooming|floats|floating|sails|sailing|hops|hopping|crawls|crawling|rides|riding|drifts|drifting|speeds|speeding)\b/;
  const ART = '(?:a |an |the |some |his |her |their |its |my |your |our |new |big |small |little |hot |cold |fresh |nice |cup of |glass of |bowl of |slice of |piece of |plate of |bag of |box of )*';
  // doing something with a thing: eating an apple, reading a book, typing on a laptop, on the phone
  const USE_RE = new RegExp('\\b(?:eats?|eating|drinks?|drinking|reads?|reading|uses?|using|types?|typing|writes?|writing|cooks?|cooking|opens?|opening|receives?|receiving|gets?|getting|got|watch(?:es|ing)?|plays? with|playing with|talks?|talking|calls?|calling|chats?|chatting|texts?|texting|scrolls?|scrolling|checks?|checking|counts?|counting|signs?|signing|fills? in|filling in|looks at|stares at|staring at|hugs?|hugging|grabs?|grabbing|wins?|winning|sends?|sending|wears?|wearing|enjoys?|enjoying|loves?|delivers?|delivering|brings?|bringing)\\s+(?:on |at |with |in |into |to |up |through |over )?' + ART + '([a-z]+)');
  const IMPLIED_RE = /\b(eats?|eating|drinks?|drinking|reads?|reading|types?|typing|writes?|writing|cooks?|cooking|calls?|calling|phones?|phoning|texts?|texting|scrolls?|scrolling|watch(?:es|ing)? (?:tv|television))\b/;
  const IMPLIED = { eat: 'food', dri: 'drink', rea: 'book', typ: 'laptop', wri: 'pencil', coo: 'cooking', cal: 'phone', pho: 'phone', tex: 'phone', scr: 'phone', wat: 'television' };
  // booking, ordering, finding: the thing pops up and gets a tick
  const BOOK_RE = /\b(books?|booking|booked|reserves?|reserving|orders?|ordering|ordered|compares?|comparing|finds?|finding|found|searches|searching|looks? for|looking for|chooses?|choosing|picks? out|plans?|planning)\s+(?:for )?(?:a |an |the |some |two |three |cheap |cheaper |cheapest |best |better |new |nice |good |great |all |his |her |their |my |your |our )*([a-z]+(?:\s*(?:,|and|&)\s*[a-z]+)*)/;
  const HELP_RE = /\b(helps?|helping|assists?|assisting|serves?|serving|supports?|guides?|guiding|meets?|meeting|greets?|greeting|talks? to|talking to|speaks? to|gives?|hands?)\b/;
  const TITLE_RE = /\b(Dr|Doctor|Nurse|Mr|Mrs|Ms|Miss|Mx|Prof|Professor|Sir|Dame|Lord|Coach)\.?\s+([A-Z][a-z]{1,15})\b/g, TITLE_KIND = { dr: 'doctor', doctor: 'doctor', nurse: 'doctor', mr: 'man', sir: 'man', lord: 'man', mrs: 'woman', ms: 'woman', miss: 'woman', dame: 'woman', prof: 'teacher', professor: 'teacher', coach: 'teacher', mx: 'person' };
  const TITLE_SEX = { mr: 'm', sir: 'm', lord: 'm', mrs: 'f', ms: 'f', miss: 'f', dame: 'f' };
  const NOT_NAME = /^(show|title|then|and|but|so|after|finally|next|first|second|last|robot|agent|ai|bot|they|he|she|it|we|you|a|an|the|this|that|in|on|at|to|step|text|words|heading|caption|message|please|yes|no|ok|okay|hello|hi|thanks|thank|today|tomorrow|tonight|now|meanwhile|later|suddenly|everyone|someone|nobody|our|my|your|their|his|her|its|with|from|by|for|of|or|if|when|while|as|just|only|also|still|again|here|there|pop|popup|big|small|new|old|london|lisbon|paris|uk|europe|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december)$/;
  const NOTHING = /^(it|them|this|that|something|everything|nothing|one|time|way|lot|bit)$/;
  // everyday verbs: when one comes straight after a name it is something the person does, never a picture to pop up
  const VERBISH = new RegExp('^(?:' + 'work|bath|bathe|shower|wash|brush|clean|cook|eat|drink|stud|learn|teach|practis|practic|train|exercis|swim|play|sing|read|writ|type|draw|paint|build|fix|repair|fly|sail|climb|danc|laugh|cr|sleep|wak|rest|relax|wait|watch|listen|hear|see|meet|greet|help|serv|sell|sav|spend|earn|invest|borrow|lend|plan|prepar|finish|start|begin|complet|pass|fail|win|los|tr|decid|choos|open|clos|lock|stay|liv|lift|push|pull|throw|catch|kick|hit|smil|nod|hug|kiss|celebrat|graduat|appl|interview|text|email|post|shar|count|search|scroll|wonder|worr|hop|wish|dream|remember|forget|notic|realis|realiz|understand|explain|answer|repl|tell|shout|whisper|argu|agre|thank|struggl|tri|succeed|achiev|improv|grow|chang|lov|hat|lik|want|need|feel|seem|becom|stand|sit|lie|li|lay|dress|shav|comb|iron|sweep|mop|hoover|vacuum|tid|rush|hurr|commut|travel|retir|celebrat' + ')(?:s|es|ies|ing|ed|d|ied|e|y)?$');
  /** Reads one line's direction. Returns the steps it understood, in order, plus any words it did not. */
  function parseDirection(text, ctx0) {
    const st = ctx0 || {}, ops = [], unknown = [], titled = {}, sexed = {};
    const raw = String(text || '').replace(/[“”]/g, '"').replace(TITLE_RE, (m, t, n) => { titled[n.toLowerCase()] = TITLE_KIND[t.toLowerCase()]; if (TITLE_SEX[t.toLowerCase()]) sexed[n.toLowerCase()] = TITLE_SEX[t.toLowerCase()]; return n; }).replace(/\brobot(?:ic)? arms?\b/gi, 'machinearm').replace(/\b(takes?|taking|took|makes?|making|made|writes?|writing|wrote) notes\b/gi, '$1 clipboard').trim(); /* "Dr Khan" is one person, a doctor; a robot arm is a machine, not the robot */ if (!raw) return { ops, unknown };
    const quotes = []; const safe = raw.replace(/"([^"]*)"/g, (m, q) => { quotes.push(q); return ` QQ${quotes.length - 1} `; }).replace(/(\d),(?=\d{3}\b)/g, '$1\u0001').replace(/(\d)\.(?=\d)/g, '$1\u0002'); // "£800,000" and "£4.50" are one number, not two parts
    { const tm = raw.match(/^\s*(?:show\s+|big\s+|just\s+)*(?:text|title|words|heading|caption|message)\b\s*(?:only)?\s*[:\-]?\s*([\s\S]*)$/i); // "title: Agentic payments" shows just the words, no people
      if (tm) { const tx = tm[1].trim().replace(/^["']|["']$/g, '').trim(); ops.push({ k: 'text', text: tx || '…' }); return { ops, unknown }; } }
    { /* "pop up: user, password, robot arm and Dev looks happy": a list of pictures, each read as a whole ("open book", "rain cloud"), never as actions */
      const pm = raw.match(/^\s*(?:(?:show(?:s| me)?|display|pictures? of)\s*:|(?:pop ?ups?|pops? up)\s*:?)\s*([\s\S]+)$/i);
      if (pm) { const chunks = pm[1].split(/\s*(?:,|;|\band\b|&|\bthen\b)\s*/i).map(c => c.replace(/[.!]+$/, '').trim()).filter(Boolean);
        let k = chunks.findIndex(c => c.split(/\s+/).length > 1 && (VERB.test(c.toLowerCase()) || /\b(looks?|feels?|smiles?|nods?|cheers?|claps?|waves?)\b/i.test(c)));
        if (k < 0) k = chunks.length;
        const pic = c => { const w = c.replace(/^(?:a|an|the|some)\s+/i, '').trim(), lw = w.toLowerCase(), ws = lw.split(/\s+/); const ic = LIBX().find(lw) || iconOf(lw.replace(/\s+/g, '')) || iconOf(ws[ws.length - 1]) || iconOf(ws[0]) || 'item'; return { icon: ic === 'person' || ic === 'people' || ic === 'agent' ? (LIBX().find(lw) || 'item') : ic, label: NICE(w).slice(0, 30) }; };
        const items = chunks.slice(0, k).filter(c => !/^(a|an|the|some)$/i.test(c)).map(pic);
        if (items.length) ops.push({ k: 'popup', items, go: !/\b(stay|stays|keep|kept)\b/i.test(raw) });
        if (k < chunks.length) { const r2 = parseDirection(chunks.slice(k).join(' and '), st); ops.push(...r2.ops); unknown.push(...r2.unknown); }
        if (ops.length) return { ops, unknown }; } }
    // a capitalised word that is not a thing, a feeling or a verb is a name ("Ben gives Mia a parcel"): a person, unless the cast says otherwise
    st.cast = st.cast || {}; Object.keys(titled).forEach(n => { if (!st.cast[n] || st.cast[n] === 'person') st.cast[n] = titled[n]; }); st.sex = st.sex || {}; Object.keys(sexed).forEach(n => { st.sex[n] = sexed[n]; }); (raw.replace(/"[^"]*"/g, ' ').match(/\b[A-Z][a-z]{1,15}\b/g) || []).forEach(w0 => { const w = w0.toLowerCase(); if (st.cast[w] || ROLE[w] || NOT_NAME.test(w) || VFORM[w] || VERB.test(w) || moodOf(w) || INSET[w] || SETTING[w] || NUMW[w] || iconOf(w)) return; st.cast[w] = 'person'; });
    const goAway = /\b(disappear|disappears|go away|goes away|vanish|fade|fades|come and go)\b/i.test(raw), stay = /\b(stay|stays|keep|kept)\b/i.test(raw);
    let parts = safe.replace(/\b(because|since|as soon as|so that)\b.*$/i, '').split(/\s*(?:[,;.]|\bthen\b|\band then\b|\bafter that\b|\bfinally\b)\s*/i).flatMap(p => p.split(/\s+and\s+(?=(?:the |a |he |she |they |it |robot|agent|person|you )?(?:\w+\s)?(?:walks?|goes|runs?|visits?|comes?|returns?|looks?|feels?|gets?|says?|thinks?|carries|picks?|buys?|takes?|pays?|ticks?|approves?|checks?|shows?|disappears?|jumps?|waves?|smiles?|frowns?|shrugs?|appears?|leaves?|cries|sleeps|dances?|eats?|drinks?|reads?|shakes?|shake|hugs?|brushes|washes|showers?|works?|studies|wakes?|wears?|cooks?)\b)/i)).map(s => s.trim()).filter(Boolean);
    if (!parts.length) parts = [safe.trim()];
    const unq = s => s.replace(/QQ(\d+)/g, (m, k) => quotes[+k]).replace(/\u0001/g, ',').replace(/\u0002/g, '.');
    const cap = NICE;
    const strip = s => s.replace(/^(?:a|an|the|some|his|her|their|its|my|your|our|big|small|little|large|huge|nice|new)\s+/i, '').replace(/^(?:a|an|the|some|big|small|little|large|huge|nice|new)\s+/i, '');
    parts.forEach(p00 => {
      const pre0 = ops.length;
      let p0 = verbBase(p00).replace(/\bin to (?=the |a |his |her |their )/gi, 'into '); const sm = p0.match(SETTING_RE); // "on the streets", "in the city", "at the park": the backdrop, not a thing
      if (sm) { ops.push({ k: 'setting', kind: SETTING[sm[1].toLowerCase().replace(/s$/, '')] || 'city', word: sm[1] }); p0 = p0.replace(sm[0], ' ').replace(/\s+/g, ' ').trim(); if (!p0) return; }
      const im = p0.match(IN_RE); // "in the kitchen", "at the bank": the room or building becomes the backdrop
      if (im) { ops.push({ k: 'setting', kind: INSET[im[2].toLowerCase()], word: im[2] }); p0 = p0.replace(im[0], /^(into|enters)$/i.test(im[1]) ? ' comes in ' : ' ').replace(/\s+/g, ' ').trim(); if (!p0) return; }
      const wm = p0.match(/\b(?:in the |it is |it's |when it's |while it's |heavy |light )?(raining|rainy|rains|rain|storm|stormy|snowing|snowy|snows|snow)\b/i); if (wm) { ops.push({ k: 'weather', kind: /sno/i.test(wm[1]) ? 'snow' : 'rain' }); p0 = p0.replace(wm[0], ' ').replace(/\s+/g, ' ').trim(); if (!p0) return; }
      const nm0 = p0.match(/\b(at night|night time|nighttime|tonight|in the evening|at midnight|late at night|after dark|in the dark|at dusk)\b/i); if (nm0) { ops.push({ k: 'sky', kind: 'night' }); p0 = p0.replace(nm0[0], ' ').replace(/\s+/g, ' ').trim(); if (!p0) return; }
      const dm0 = p0.match(/\b(in the morning|during the day|daytime|at dawn|next morning|in the daytime)\b/i); if (dm0) { ops.push({ k: 'sky', kind: 'day' }); p0 = p0.replace(dm0[0], ' ').replace(/\s+/g, ' ').trim(); if (!p0) return; }
      const start = ops.length;
      const p = p0.toLowerCase(), last = ops[ops.length - 1];
      const showLine = /\b(shows?|show me|popups?|pop ?ups?|pops? up|pictures? of|display)\b/.test(p);
      st.kinds = st.kinds || {}; const ms = whoIn(p, st, showLine), named = ms.length > 0; ms.forEach(x => { st.kinds[x.id] = x.kind; });
      if (named) { const lead = p.slice(0, ms[0].i).trim(); /* "talks to Sam": Sam is who they talk to, the one doing it stays the same */ if (!(st.actor && !ms.some(x => x.id === st.actor) && lead && !/^(?:(?:and|then|so|but|now|also|finally|later|next|meanwhile|suddenly|soon|after|that|when|while|once|the|a|an|here|there|today|tonight)\s+)*$/.test(lead + ' '))) st.actor = ms[0].id; } const others = [...new Set(ms.map(x => x.id).filter(id => id !== st.actor))], actorWord = w => !!(ROLE[w] || (st.cast || {})[w] || w === st.actor);
      const AA = () => { if (!st.actor) { st.actor = 'person'; st.kinds.person = 'person'; } return st.actor; }, mine = o => o.a && o.a === st.actor;
      const placeIn = s => { const m = s.match(/\b(?:to|into|at|in|from|visit|visits|visiting|reach|reaches|outside|near|by|beside|towards?|in front of|next to)\s+(?:the\s+|a\s+|an\s+|another\s+|other\s+|second\s+|first\s+)?([a-z]+)(?:\s+(\d|one|two|three|four|a|b|c|d)\b)?/) || s.match(/\b([a-z]+)\s+(\d|one|two|three|four|a|b|c|d)\b/) || s.match(/\b([a-z]+)\b/g) && { 1: (s.match(/\b[a-z]+\b/g) || []).find(w => iconOf(w) && PLACE_KEYS.includes(iconOf(w))) };
        const key = m && !actorWord(m[1]) && iconOf(m[1]); if (!key || key === 'agent' || key === 'person' || key === 'people') return null; if (!CARD_ICONS.includes(key) && !/\b(to|into|at|in|from|visits?|visiting|reach|reaches|outside|near|by|beside|towards?|in front of|next to)\s+(the\s+|a\s+|an\s+)?[a-z]+/.test(s)) return null; let n = m[2] ? NUMW[m[2]] : 0; if (/\banother\b|\bother\b|\bsecond\b|\bnext\b/.test(s)) n = -1; if (/\bfirst\b/.test(s)) n = 1; return { key, n, word: m[1] }; };
      const thing = w => { if (/^(keys?|house ?keys?)$/.test(w || '')) return 'key'; if (/^(certificates?|degrees?|diplomas?|scrolls?)$/.test(w || '')) return 'scroll'; const ic = w && !NOTHING.test(w) && !moodOf(w) && !PERSON_RE.test(w) && !ROBOT_RE.test(w) ? iconOf(w) : ''; return ic && ic !== 'agent' && ic !== 'person' && ic !== 'people' ? ic : ''; };
      const itemOf = x => { const q = x.match(/QQ(\d+)/i), rest = strip(x.replace(/QQ\d+/gi, ' ').trim()), ws = rest.split(/\s+/).filter(Boolean), ic = LIBX().find(rest.toLowerCase()) || iconOf(ws[ws.length - 1]) || iconOf(ws[0]) || 'item'; return { icon: ic, label: q ? quotes[+q[1]] : cap(rest) }; };
      let mm, ride = '', handled = false;
      if ((mm = p.match(/^(?:show\s+|big\s+|just\s+)*(?:text|title|words|heading|caption|message)\b\s*:?\s*(.*)$/))) { const tx = unq(p0.slice(p0.length - mm[1].length)).trim(); ops.push({ k: 'text', text: tx || '…' }); return; }
      if ((mm = p.match(/qq(\d+)/)) && !showLine && /\b(says?|said|shouts?|asks?|goes|thinks?|wonders?|tells?|replies|answers?)\b|^qq/.test(p)) { const think = /think|wonder/.test(p); if (!think && others.length) ops.push({ k: 'talk', a: AA(), b: others[0], text: quotes[+mm[1]] }); else ops.push({ k: think ? 'think' : 'say', a: AA(), text: quotes[+mm[1]] }); return; }
      if (!named && !showLine && (mm = p.match(MOVER_RE)) && thing(mm[1])) { ops.push({ k: 'mover', icon: thing(mm[1]), label: cap(mm[1]), fast: /runs|races|racing|zooms|zooming|speeds|speeding|drives/.test(mm[2]), fly: /flies|floats|floating|drifts|drifting|sails|sailing/.test(mm[2]) || thing(mm[1]) === 'plane' }); return; }
      if ((mm = p.match(/\b(?:visits?|visiting|goes to|walks to|checks?|compares?|tries|tried|goes round|goes around)\b(?:\s+[a-z]+){0,3}?\s+(?:at |in |across )?(two|three|four|2|3|4)\s+([a-z]+)/))) { const key = iconOf(mm[2]); if (key && PLACE_KEYS.includes(key)) { for (let q = 1; q <= NUMW[mm[1]]; q++) ops.push({ k: 'walk', a: AA(), place: { key, n: q } }); const md = moodOf(p); if (md) ops.push({ k: 'mood', a: AA(), mood: md }); return; } }
      if (/\b(drives|drove)\b|\bby car\b|\bin (?:a|the|his|her|their) car\b/.test(p)) ride = 'car';
      else if ((mm = p.match(/\b(?:rides|cycles)\b(?:\s+(?:a|the|his|her|their|my|on))?\s*(bike|bicycle|scooter|motorbike|horse)?/))) ride = ({ scooter: 'scooter', motorbike: 'motorbike', horse: 'horse' })[mm[1]] || 'bike';
      else if ((mm = p.match(/\b(?:takes|catches|gets|on|by|rides|boards)\s+(?:the |a )?(bus|taxi|train|tram|coach|cab)\b/))) ride = ({ cab: 'taxi', coach: 'bus', tram: 'train' })[mm[1]] || mm[1];
      const pickThing = s => { const ws = (s.match(/[a-z][a-z'-]*/g) || []).filter(w => !actorWord(w) && !PERSON_RE.test(w) && !ROBOT_RE.test(w) && !/^(a|an|the|some|his|her|their|its|my|your|our|to|from|back|over|new|big|small|little|it|them)$/.test(w)); for (const w of ws) { const ic = thing(w); if (ic && !(PLACE_KEYS.includes(ic) && ic !== 'laptop')) return { icon: ic, label: ic.startsWith('emoji:') || ic === 'item' ? w : '' }; } return null; };
      if (others.length && !/\bshak(e|es|ing) hands\b/.test(p) && (mm = p.match(/\b(gives|hands|passes|offers|sends|delivers|brings)\b/))) { const it = pickThing(p.slice(mm.index + mm[0].length)) || { icon: 'gift', label: '' }; ops.push({ k: 'give', a: AA(), b: others[0], icon: it.icon, label: it.label }); handled = true; }
      else if (others.length && (mm = p.match(/\b(receives|gets|takes|accepts|collects|buys)\b(.*?)\bfrom\b/))) { const it = pickThing(mm[2]) || { icon: 'gift', label: '' }; AA(); ops.push({ k: 'give', a: others[0], b: st.actor, icon: it.icon, label: it.label }); handled = true; }
      { // at a desk or table: people sit either side, side-on; things can be put on it, with a price tag
        const TB = /\b(desk|table|counter)\b/, tm = p.match(/\b(?:sits?|sitting|seated|sat|meets?|meeting|talks?|chats?|eats?|eating|has (?:lunch|dinner|breakfast|a meal)|works?|working|studies|studying|reads?|reading)\b[^.]*?\b(?:at|around|across|behind|by|on either side of)\s+(?:the |a |an |his |her |their |my |our |your )?(desk|table)\b/) || p.match(/\bacross (?:the |a )?(desk|table)\b/) || p.match(/^(?:at|around) (?:the |a )?(desk|table)\b/);
        const om = p.match(/\b(puts?|places?|sets?|lays?|slides?|shows?|pushes?)\b\s+(.*?)\s+\b(?:on|onto|across|over)\s+(?:the |a |his |her |their )?(desk|table)\b/);
        if (tm || om) {
          if (tm) { const who = ms.length ? ms.map(x => x.id) : [AA()]; if (!ms.length) st.actor = who[0]; who.forEach(id => ops.push({ k: 'table', a: id, word: tm[1] })); }
          if (om) { const pk = q => { for (const w of (q.match(/[a-z][a-z'-]*/g) || [])) { if (/^(a|an|the|some|his|her|their|its|my|your|our|model|toy|little|small|big|new|it|with|price|tag|worth|of)$/.test(w)) continue; const ic = thing(w); if (ic) return { icon: ic, label: ic.startsWith('emoji:') ? w : '' }; } return null; }, it0 = pk(om[2]), it = it0 || { icon: 'item', label: cap(strip(unq(om[2])).replace(/\s*(?:worth|priced at|for|at)\s+.*$/i, '')).slice(0, 30) }, pm = raw.match(/(?:£|\$|€|₹)\s?\d[\d,.]*\s?(?:k|m|bn|million|thousand)?\b/i); /* from the whole line: "£800,000" has a comma */ if (!it0 && /^[£$€₹]/.test(it.label)) { it.icon = 'money'; it.label = ''; } ops.push({ k: 'ontable', a: ms.length || st.actor ? AA() : null, icon: it.icon, label: it.label, price: pm ? pm[0].replace(/\s+/g, '').toUpperCase().replace(/MILLION$/, 'M').replace(/THOUSAND$/, 'K') : '', word: om[3] }); }
          if (!om) { const rest = p.replace(tm[0], ' ').trim(); if (!/\b(eats?|eating|has|works?|working|studies|studying|reads?|reading)\b/.test(tm[0]) && !/\b(gives|hands|passes|offers|leans?|reaches|shakes|smiles?|looks?|says|asks|nods|points|eats?|eating|has|drinks?|works?|working|studies|studying|reads?|reading|writes?|types?|sleeps?|falls)\b/.test(rest)) return; } else return;
        }
      }
      if (/\bleans?\b|\bleaning\b/.test(p)) ops.push({ k: 'lean', a: AA(), back: /\b(back|away)\b/.test(p) });
      if (/\breach(es)?\b|\breaching\b/.test(p) && !/\bgives|hands|passes\b/.test(p)) ops.push({ k: 'reach', a: AA(), b: others[0] || null });
      if (/\bshak(e|es|ing) hands\b|\bhandshake\b/.test(p)) { ops.push({ k: 'shake', a: AA(), b: others[0] || (st.recent || []).find(x => x !== st.actor) || null }); if (others.length) return; }
      { /* everyday actions acted out: work, meals, washing, teeth, getting ready, bed, waking, outfits, a clock */
        const busy = (k2, extra) => { handled = true; ops.push(Object.assign({ k: 'do', a: AA(), act: k2 }, extra || {})); };
        const sleepy = /\b(sleeps?|sleeping|slept|asleep|naps?|napping|dozes|dozing|goes to sleep|falls asleep)\b/.test(p);
        if (/\bwakes? up\b|\bwaking up\b|\bwoke up\b|\bgets? (?:out of bed|up)\b|\bgetting up\b/.test(p)) ops.push({ k: 'wake', a: AA() });
        if (/\b(?:in|on|into|to|from) (?:his |her |their |my |your |the |a )?bed\b|\bgoes to bed\b|\blies down\b|\b(?:lies|lying|lay|rests?|resting) (?:in |on )?(?:a |the |his |her |their )?(?:hospital )?bed\b|\blying (?:down|in|on)\b|\blays down\b/.test(p) && !/\b(wakes?|woke|waking|gets? out)\b/.test(p) || (sleepy && !/\b(desk|table|sofa|couch|chair|class|bus|train|plane|car|work|meeting|bench)\b/.test(p))) ops.push({ k: 'bed', a: AA() });
        if (/\bbrush(?:es|ing)? (?:his |her |their |my |your |the )?teeth\b/.test(p)) busy('brush', { icon: 'toothbrush' });
        if ((mm = p.match(/\b(?:has|have|having|had|got|gets?|with) (?:a |an |the |bad )?(fever|high temperature|temperature|cold|flu|headache|cough|sore throat|virus|infection|tummy ache|stomach ache|rash)\b|\b(?:feels?|feeling|felt|is|looks?|looking|gets?) (?:very |a bit |really )?(ill|unwell|sick|poorly)\b/))) { ops.push({ k: 'mood', a: AA(), mood: 'tired' }); const ic = /fever|temperature/.test(mm[0]) ? 'thermometer' : /cold|flu|virus|infection|cough|throat/.test(mm[0]) ? 'germ' : /tummy|stomach/.test(mm[0]) ? 'stomach' : 'thermometer'; ops.push({ k: 'popup', items: [{ icon: ic, label: cap(mm[1] || mm[2]) }], go: !stay }); handled = true; }
        if ((mm = p.match(/\b(?:has|have|having|had|gets?|does|takes?) (?:a |an |the |her |his |their )?([a-z]+(?: [a-z]+)?) (test|check|check-up|checkup|scan|exam|appointment|screening)\b/)) && !handled) { const ic = LIBX().find(mm[1]) || LIBX().find(mm[2]) || 'clipboard'; ops.push({ k: 'here', a: AA() }, { k: 'popup', items: [{ icon: ic, label: cap(mm[1] + ' ' + mm[2]) }], go: !stay }); handled = true; }
        if (/\bwash(?:es|ing)? (?:his |her |their |my |your |the )?(?:face|hands)\b/.test(p)) { busy('wash', { icon: 'drops' }); if (/hands\b/.test(p)) ops.push({ k: 'popup', items: [{ icon: 'hand washing', label: 'Hand washing' }], go: !stay }); }
        else if (/\b(bath(?:es|ing|s)?|bathe[sd]?|showers?|showering|showered|has a (?:bath|shower)|takes a (?:bath|shower)|washes (?:up|himself|herself|themselves))\b/.test(p)) busy('shower', { icon: 'shower' });
        if (/\b(eats?|eating|ate|has (?:a |his |her |their )?(?:meal|lunch|dinner|breakfast)|having (?:a |his |her |their )?(?:meal|lunch|dinner|breakfast))\b/.test(p)) { const it = /\b(fast food|burgers?|chips|fries)\b/.test(raw.toLowerCase()) ? 'burger' : (pickThing(p.slice(p.search(/\b(eats?|eating|ate|has|having)\b/)).replace(/^\S+/, '')) || {}).icon; busy('eat', { icon: it && it !== 'food' ? it : 'bowl' }); handled = true; }
        else if (/\b(drinks?|drinking|drank|sips?|sipping)\b/.test(p)) { const it = (pickThing(p.slice(p.search(/\b(drinks?|drinking|drank|sips?|sipping)\b/)).replace(/^\S+/, '')) || {}).icon; busy('drink', { icon: it || 'cup' }); handled = true; }
        if (/\b(gets? (?:ready|dressed)|getting (?:ready|dressed)|dress(?:es)? up|puts? on (?:his |her |their |a )?(?:clothes|tie|shirt))\b/.test(p)) { busy('dress', { icon: 'tie', wear: 'smart' }); handled = true; }
        const gown = /\b(gown|robe|convocation|graduation|graduates?|graduating|graduated|mortarboard)\b/.test(p), suit = /\b(suit|blazer|formal|smart clothes)\b/.test(p) && /\b(wears?|wearing|puts? on|dressed|in a)\b/.test(p);
        if (gown || suit) { ops.push({ k: 'wear', a: AA(), outfit: gown ? 'gown' : 'suit' }); handled = true; }
        if (gown || /\b(degree ceremony|graduation ceremony|award ceremony|prize giving|on stage)\b/.test(p)) { const so = ops.slice(pre0).find(o => o.k === 'setting'); if (so) { if (so.kind === 'school' || so.kind === 'hall') so.kind = 'hall'; } else ops.push({ k: 'setting', kind: 'hall', word: 'hall' }); } /* a graduation is in a hall with a stage, not a classroom */
        const inPop = ops.length && ops[ops.length - 1].k === 'popup' && ops.length === pre0 && p.trim().split(/\s+/).length <= 3; /* "pop up: cards, homework": a listed item, not an action */
        if (/\b(works?|working|worked|labou?rs?|toils?|toiling)\b/.test(p) && !inPop && !/\b(works? (?:out|for)|homework|network|artwork|paperwork|(?:the|his|her|their|my|your|our|good|great) work)\b/.test(p)) busy('work', { hard: /\b(hard|so hard|non-stop|long hours|day and night|busy|overtime)\b/.test(p) });
        if (/\b(stud(?:y|ies|ying|ied)|revis(?:es|ing)|homework|learns?|learning)\b/.test(p) && !inPop && !ops.some(o => o.k === 'carry' && mine(o))) { ops.push({ k: 'carry', a: AA(), icon: 'book', label: '' }); handled = true; }
        if (/\b(clock|alarm|timer)\b/.test(p) || /\b(overnight|all night|hours later|time passes|for hours|late into the night)\b/.test(p)) { const tq = unq(p0).match(/\b(\d{1,2}(?::\d\d)?\s?(?:am|pm|o'clock)|midnight|\d+(?:\.\d)?\s?(?:hours?|hrs?)\b)/i); ops.push({ k: 'clock', label: tq ? tq[0].replace(/\s?hrs?$/i, ' hours').replace(/^1 hours$/, '1 hour') : '', ring: /\balarm\b|\brings\b|\bringing\b/.test(p) }); if (/\b(overnight|all night|late into the night)\b/.test(p)) ops.push({ k: 'sky', kind: 'night' }); if (!named && /\b(clock|alarm|timer)\b/.test(p)) return; }
      }
      const isCall = /\b(calls|phones|rings|video calls?|facetimes)\b|\bon (?:the|a|his|her|their|my) (?:phone|call)\b|\bphone call\b/.test(p);
      if (isCall && !showLine) { ops.push({ k: 'call', a: AA(), b: others[0] || null }); handled = true; }
      else if (others.length && /\b(talks?|chats?|speaks?|says hello|says hi|asks|tells|explains?|greets?|discuss(?:es)?|argues?|shouts at|whispers?|interviews?|thanks)\b/.test(p)) { ops.push({ k: 'talk', a: AA(), b: others[0], text: '' }); handled = true; }
      if ((mm = p.match(/\b(points|pointing)\b(?:\s+(?:at|to|towards))?\s*(.*)$/))) { const it = pickThing(mm[2]); ops.push({ k: 'point', a: AA() }); if (it && !others.length) ops.push({ k: 'popup', items: [{ icon: it.icon, label: cap(it.label || mm[2].replace(/^(the|a|an)\s+/, '').split(/\s+/)[0] || it.icon) }], go: !stay }); handled = true; }
      if (/\b(sits|seated|sat)\b/.test(p) && !ops.some(o => o.k === 'table' && mine(o))) ops.push({ k: 'sit', a: AA() });
      if (!ride && !handled && (mm = p.match(/\b(?:carries|carry|brings?|takes?|delivers?|delivering|brings)\s+(?:a |an |the |some |his |her |their |its )?([a-z]+)\s+(?:to|into|back)\b/))) { const ic = thing(mm[1]); if (ic) ops.push({ k: 'carry', a: AA(), icon: ic, label: ic.startsWith('emoji:') ? mm[1] : '' }); }
      if (others.length && !handled && /\b(walks|runs|goes|comes|moves|heads|drives|rides|hurries|cycles)\b/.test(p) && /\b(to|towards|up to|over to)\b/.test(p) && !placeIn(p)) ops.push({ k: 'meet', a: AA(), b: others[0], fast: /\bruns\b/.test(p) });
      else if (/\b(goes|go|comes?|walks?|runs?|heads?|gets|drives|rides)\s+(back|home)\b|\breturns?\b/.test(p)) { ops.push({ k: 'walk', a: AA(), place: { key: 'home', n: 0 }, fast: /\bruns\b/.test(p) }); }
      else if (/\b(walks?|walking|goes|go|going|runs?|visits?|visiting|moves?|heads?|comes?|enters?|arrives?|drives?|rides|cycles|flies|carries|brings?|takes?|delivers?|hurries)\b/.test(p) && placeIn(p)) ops.push({ k: 'walk', a: AA(), place: placeIn(p), fast: /\b(runs|hurries)\b/.test(p) });
      else if (/\b(appears?|arrives?|comes in|enters|shows up|joins?)\b/.test(p) && !/\b(show|popup|pop up)\b/.test(p)) { const pl = placeIn(p); if (pl && !named) ops.push({ k: 'place', place: pl }); else ops.push({ k: 'enter', a: AA() }); }
      else if (/\bleaves?\b|\bwalks? (off|away)\b/.test(p)) ops.push({ k: 'leave', a: AA() });
      else if (/\b(walks|runs|moves|heads|goes|drives|rides|cycles)\b/.test(p) && !/\bgoes (away|off)\b/.test(p)) ops.push({ k: 'stroll', a: AA(), fast: /\bruns\b/.test(p) }); // walking about, no place named
      else if (/\bstands\b/.test(p)) ops.push(placeIn(p) ? { k: 'walk', a: AA(), place: placeIn(p) } : { k: 'here', a: AA() });
      const mood = moodOf(p);
      if (mood) { ops.push({ k: 'mood', a: AA(), mood }); if (mood !== 'love' && (mm = p.match(/\b(?:about|of|over)\s+(?:the |a |an |his |her |their |my |your |some |all )?([a-z]+)/)) && thing(mm[1])) ops.push({ k: 'think', a: AA(), icon: thing(mm[1]), text: '' }); }
      if ((mm = p.match(/\bthinks?\s+(?:about|of)\s+(.+)/))) { const ws = mm[1].split(/\s+/); ops.push({ k: 'think', a: AA(), icon: thing(ws[ws.length - 1]) || thing(ws[0]) || 'idea', text: '' }); }
      else if (/\b(thinks|ponders?|pondering|has an idea|gets an idea)\b/.test(p) && !ops.some(o => o.k === 'think')) ops.push({ k: 'think', a: AA(), icon: /idea/.test(p) ? 'idea' : '', text: /idea/.test(p) ? '' : '…' });
      const hasCarry = () => ops.some(o => o.k === 'carry' && mine(o));
      if (!ride && !handled && !hasCarry() && (mm = p.match(/\b(?:with|holding|holds|has|having|carrying|carries|got)\s+(?:a |an |the |some |his |her |its |their |my |your )?([a-z]+)/)) && !/\b(with|has)\s+(him|her|them|us|me|it)\b/.test(p) && !PERSON_RE.test(mm[1]) && !ROBOT_RE.test(mm[1])) { const ic = thing(mm[1]) || (moodOf(mm[1]) ? '' : 'item'); if (ic) ops.push({ k: 'carry', a: AA(), icon: ic, label: (ic === 'item' || ic.startsWith('emoji:')) ? mm[1] : '' }); }
      if (!ride && !handled && !hasCarry() && (mm = p.match(/\b(?:carries|carry|picks? up|buys?|takes?|holds?|fills? (?:up )?(?:a |the )?)\s+(?:a |an |the |some |his |her |their |its )?([a-z]+)/))) { const ic = thing(mm[1]); if (ic && !(PLACE_KEYS.includes(ic) && ic !== 'laptop')) ops.push({ k: 'carry', a: AA(), icon: ic, label: ic.startsWith('emoji:') ? mm[1] : '' }); }
      if (!ride && !handled && !showLine && !hasCarry() && (mm = p.match(/\bon (?:the |a |his |her |their |my |your )?(phone|mobile|laptop|computer|tablet|call)\b/))) ops.push({ k: 'carry', a: AA(), icon: mm[1] === 'call' ? 'phone' : iconOf(mm[1]) });
      if (!ride && !handled && !showLine && !hasCarry() && (mm = p.match(USE_RE))) { const ic = thing(mm[1]); if (ic && !(PLACE_KEYS.includes(ic) && ic !== 'laptop')) ops.push({ k: 'carry', a: AA(), icon: ic, label: ic.startsWith('emoji:') ? mm[1] : '' }); }
      if (!ride && !handled && !showLine && !hasCarry() && (mm = p.match(IMPLIED_RE))) { const ic = iconOf(IMPLIED[mm[1].slice(0, 3)]); if (ic) ops.push({ k: 'carry', a: AA(), icon: ic, label: '' }); }
      let booked = false;
      if (!showLine && (mm = p.match(BOOK_RE))) { const items = mm[2].split(/\s*(?:,|\band\b|&)\s*/).map(w => w.trim()).filter(Boolean).map(w => ({ icon: thing(w) || 'item', label: cap(w) })).filter(x => x.icon !== 'item' || !SKIPW.test(x.label.toLowerCase())); if (items.length) { AA(); ops.push({ k: 'popup', items, go: !stay }); if (/^(book|reserv|order|found|find|choos|pick)/.test(mm[1])) { ops.push({ k: 'tick', a: AA() }); booked = true; } } }
      if (/\bpays?\b|\bpaying\b/.test(p)) { if (!ops.some(o => o.k === 'walk' && mine(o)) && placeIn(p)) ops.push({ k: 'walk', a: AA(), place: placeIn(p) }); ops.push({ k: 'pay', a: AA() }); }
      if (!booked && !showLine && !(ops.length && ops[ops.length - 1].k === 'tick') && /\b(ticks?|approves?|approved|confirm|confirms|done)\b/.test(p)) ops.push({ k: 'tick', a: st.actor || null });
      if (/\bjumps?\b|\bcelebrates?\b|\bdances?\b|\bdancing\b|\bplays\b|\bplaying\b|\bcheers\b|\bclap(?:s|ping)?\b|\bapplauds?\b/.test(p) && !ops.slice(start).some(o => o.k === 'jump')) ops.push({ k: 'jump', a: AA(), rep: /clap|applau|danc|play|celebrat|cheer/.test(p) });
      if (/\bwaves?\b/.test(p)) ops.push({ k: 'wave', a: AA() });
      st.recent = [...new Set([st.actor, ...others, ...(st.recent || [])])].filter(Boolean).slice(0, 6);
      st.lastObj = ops.slice(start).some(o => o.k === 'give' && o.b) ? ops.slice(start).find(o => o.k === 'give' && o.b).b : null;
      if (ride) { const mv = ops.slice(start).filter(o => mine(o) && (o.k === 'walk' || o.k === 'stroll')); if (mv.length) mv.forEach(o => { o.ride = ride; }); else ops.push({ k: 'stroll', a: AA(), ride }); }
      others.forEach(other => { if (!ops.slice(start).some(o => o.a === other || o.b === other)) { ops.push({ k: 'here', a: other }); if (HELP_RE.test(p)) ops.push({ k: 'mood', a: other, mood: 'happy' }); } }); if (others.length && !ops.slice(start).some(mine)) ops.splice(start, 0, { k: 'here', a: st.actor });
      // "sleeping at home", "drinking coffee at the cafe": go there first
      if (ops.slice(start).some(mine) && !ops.slice(start).some(o => mine(o) && ['walk', 'enter', 'stroll', 'leave'].includes(o.k)) && (mm = p.match(/\b(?:at|in|inside|outside)\s+(?:the |a |an |his |her |their |my |your )?([a-z]+)/))) { const key = iconOf(mm[1]); if (key && (PLACE_KEYS.includes(key) || key === 'food') && key !== 'laptop') ops.splice(start, 0, { k: 'walk', a: st.actor, place: { key, n: 0, word: mm[1] } }); }
      if ((mm = p.match(/\b(?:shows?|show me|popups?|pop ?ups?|pops? up|pictures? of|display)\b\s*:?\s*(.*)$/))) { const from = p.indexOf(mm[1]), orig = p0.slice(from, from + mm[1].length);
        const items = orig.split(/\s+and\s+|\s*&\s*/i).map(x => x.trim().split(/\s+/).filter(w => !PERSON_RE.test(w.toLowerCase()) && !ROBOT_RE.test(w.toLowerCase()) && !moodOf(w.toLowerCase())).join(' ')).filter(x => x && !/^(a|an|the|some)$/i.test(x));
        if (items.length) { if (named && !ops.slice(start).some(mine)) ops.push({ k: 'here', a: AA() }); ops.push({ k: 'popup', items: items.map(itemOf), go: !stay }); } return; }
      if (/\b(disappears?|disappear|vanish(es)?|fades?|go away|goes away)\b/.test(p) && !ops.length) { ops.push({ k: 'clear' }); return; }
      if (last && last.k === 'popup' && !VERB.test(p) && ops.length === start) { p0.split(/\s+and\s+|\s*&\s*/i).map(x => x.trim()).filter(Boolean).forEach(x => last.items.push(itemOf(x))); return; }
      if (last && (last.k === 'walk' || last.k === 'enter') && !VERB.test(p) && placeIn(p) && ops.length === start) { ops.push({ k: 'walk', a: last.a, place: placeIn(p) }); return; } // "goes to shop 1 then shop 2"
      if (ops.length === start) { // nothing matched: never do nothing, and never a box for a word with no picture
        if (/^(and|so|but)$/.test(p) || /\b(disappear|vanish|fade|go away|stay)\b/.test(p)) return;
        const toks = p.match(/[a-z0-9][a-z0-9%'-]*/g) || [], vpos = w => { const i = toks.indexOf(w); return i >= 0 && VERBISH.test(w) && (i === 0 && (st.actor || named) || i > 0 && (actorWord(toks[i - 1]) || /^(he|she|they|it|we|you|i)$/.test(toks[i - 1]))); };
        const nouns = (p.replace(/qq\d+/g, ' ').replace(DOING, ' ').match(/[a-z0-9][a-z0-9%'-]*/g) || []).filter(w => !vpos(w) && !SKIPW.test(w) && !PERSON_RE.test(w) && !ROBOT_RE.test(w) && !VERB.test(w) && !moodOf(w) && !/ly$/.test(w) && !(/ing$/.test(w) && !CARD_ICONS.includes(w) && !ICON_SYN[w] && !LIBX().has(w)));
        const phr = (LIBX().inText ? LIBX().inText(p) : []), used = new Set(phr.flatMap(x => x.words)); /* "qr code", "hand washing", "stop smoking" as one picture */
        const seen = new Set(), pics = [...phr.map(x => ({ icon: x.name, label: cap(x.text) })), ...nouns.filter(w => !used.has(w)).map(w => ({ icon: thing(w), label: cap(w) }))].filter(x => x.icon && !seen.has(x.icon) && seen.add(x.icon));
        if (named) { ops.push({ k: 'here', a: AA() }); const pl = pics.find(x => PLACE_KEYS.includes(x.icon)); if (pl) { ops.push({ k: 'walk', a: AA(), place: { key: pl.icon, n: 0 } }); return; } if (pics.length) ops.push({ k: 'popup', items: pics.slice(0, 3), go: !stay }); return; }
        if (pics.length) { ops.push({ k: 'popup', items: pics.slice(0, 4), go: !stay }); return; }
        if (!nouns.length && DOING1.test(p)) return; /* "rain falls": the rain is already shown */
        const words = unq(p0).trim(); if (words && nouns.length) { ops.push({ k: 'popup', items: [{ icon: 'item', label: cap(strip(words)).slice(0, 40) }], go: !stay }); return; }
        unknown.push(unq(p0)); }
    });
    ops.forEach(o => { if (o.k === 'popup' && !goAway && stay) o.go = false; });
    /* things too big to hold (a blackboard, an ambulance, a hospital bed) pop up beside the person instead */
    const worn = /\b(wears?|wearing|puts? on)\b/i.test(raw);
    for (let i = ops.length - 1; i >= 0; i--) { const o = ops[i]; if (o.k === 'carry' && (TOO_BIG.test(o.icon) || worn && /^(glasses|sunglasses|mask|hat|smartwatch)$/.test(o.icon))) { const pop = { k: 'popup', items: [{ icon: o.icon, label: cap(o.label || o.icon) }], go: !stay }; if (o.a && !ops.some(x => x !== o && (x.a === o.a || x.b === o.a))) ops.splice(i, 1, { k: 'here', a: o.a }, pop); else ops[i] = pop; } }
    /* "goes to bed": the bed is the place, no extra walk along */
    ops.filter(o => o.k === 'bed').forEach(b => { for (let i = ops.length - 1; i >= 0; i--) if (ops[i].k === 'stroll' && ops[i].a === b.a) ops.splice(i, 1); });
    return { ops, unknown };
  }
  const MOOD_WORDS = { sad: 'looks disappointed', sleep: 'falls asleep (zzz)', tired: 'looks tired', cry: 'cries (tears)', angry: 'looks angry', worried: 'looks worried', love: 'is in love (hearts)', happy: 'looks happy', confused: 'looks confused', surprised: 'looks surprised' };
  const DO_WORDS = { wash: 'washes their face at the sink', work: 'works', eat: 'eats', drink: 'has a drink', brush: 'brushes their teeth', shower: 'has a shower', dress: 'gets ready' };
  const OP_WORDS = { do: o => `${o.a} ${DO_WORDS[o.act] || o.act}${o.act === 'work' && o.hard ? ' hard' : ''}`, wake: o => `${o.a} wakes up`, bed: o => `${o.a} lies down in bed`, wear: o => `${o.a} wears ${o.outfit === 'gown' ? 'a graduation gown and cap' : 'a suit and tie'}`, clock: o => `a clock${o.label ? ' (' + o.label + ')' : ''} with spinning hands${o.ring ? ', ringing' : ''}`, table: o => `${o.a} sits at the ${o.word || 'table'}`, ontable: o => `${o.label || o.icon} on the ${o.word || 'table'}${o.price ? ' with a ' + o.price + ' tag' : ''}`, lean: o => `${o.a} leans ${o.back ? 'back' : 'in'}`, reach: o => `${o.a} reaches${o.b ? ' to ' + o.b : ' out'}`, shake: o => `${o.a} shakes hands${o.b ? ' with ' + o.b : ''}`, walk: o => `${o.a} ${o.ride === 'car' ? 'drives' : o.ride ? 'goes by ' + o.ride : o.fast ? 'runs' : 'walks'} to ${o.place.key === 'home' ? 'home' : (o.place.key.startsWith('emoji:') ? o.place.word : o.place.key) + (o.place.n > 0 ? ' ' + o.place.n : o.place.n < 0 ? ' (another)' : '')}`, enter: o => `${o.a} comes in`, leave: o => `${o.a} leaves`, mood: o => `${o.a} ${MOOD_WORDS[o.mood] || 'looks ' + o.mood}`, say: o => `${o.a} says "${o.text}"`, think: o => `${o.a} thinks ${o.text ? '"' + o.text + '"' : o.icon ? 'about ' + (o.icon.startsWith('emoji:') ? 'it' : o.icon) : ''}`, carry: o => `${o.a} holds ${o.label || (o.icon.startsWith('emoji:') ? 'it' : o.icon)}${o.icon === 'item' ? ' (as a box)' : ''}`, here: o => `${o.a} is there`, stroll: o => `${o.a} ${o.ride ? (o.ride === 'car' ? 'drives' : o.ride === 'bus' || o.ride === 'train' || o.ride === 'taxi' ? 'takes the ' + o.ride : 'rides a ' + o.ride) : o.fast ? 'runs' : 'walks'} along`, setting: o => `the scene is ${({ city: 'a city street', park: 'a park', beach: 'a beach', mountain: 'the mountains', home: 'at home', station: 'a train station' })[o.kind] || (/^[aeiou]/.test(o.kind) ? 'an ' : 'a ') + o.kind}`, text: o => `just the words "${o.text}" (no people)`, pay: o => `${o.a} pays`, tick: o => 'a tick appears', jump: o => `${o.a} jumps`, wave: o => `${o.a} waves`, popup: o => `pop up: ${o.items.map(i => i.label + (i.icon === 'item' ? ' (as words)' : '')).join(', ')}${o.go ? ', then they go' : ', and they stay'}`, clear: () => 'popups go away', place: o => `${o.place.key} appears`, talk: o => `${o.a} talks to ${o.b}${o.text ? ': "' + o.text + '"' : ''}`, meet: o => `${o.a} goes over to ${o.b}`, give: o => `${o.a} gives ${o.label || (o.icon.startsWith('emoji:') ? 'it' : o.icon)} to ${o.b}`, point: o => `${o.a} points`, sit: o => `${o.a} sits down`, call: o => `${o.a} is on the phone${o.b ? ' to ' + o.b : ''}`, weather: o => `it ${o.kind === 'snow' ? 'snows' : 'rains'}`, sky: o => o.kind === 'night' ? 'it is night' : 'it is day', mover: o => `${o.label.toLowerCase()} ${o.fly ? 'flies' : o.fast ? 'races' : 'moves'} across` };
  /** Plain words for what was understood, shown under each "What happens" box. */
  function explainDirection(text, cast) { const r = parseDirection(text, { cast: castOf(cast) }), undrawn = [];
    const note = (icon, label) => { const w = String(label || '').toLowerCase().trim(); if (icon !== 'item' || !w || w.length > 30 || undrawn.some(u => u.word === w)) return; undrawn.push({ word: w, near: LIBX().near(w, 2) }); };
    r.ops.forEach(o => { if (o.items) o.items.forEach(i => note(i.icon, i.label)); else note(o.icon, o.label); });
    return { said: r.ops.map(o => (OP_WORDS[o.k] || (() => o.k))(o)), unknown: r.unknown, undrawn }; }

  // ---------------------------------------------------------------- the cast: people of many kinds, groups, animals and the robot
  const SKINS = ['#e9b98f', '#8d5524', '#c68642', '#f1c9a5', '#5c3a21', '#a86b3c'];
  const HAIRS = ['#3b2412', '#1b1b1b', '#6b3e1f', '#b5651d', '#2b1a10', '#4a2c18'];
  const LOOK = {
    person: { top: '#2a9d8f', legs: '#2f3e55', hair: 'short' }, man: { top: '#3a6ea5', legs: '#2b2d42', hair: 'short' }, woman: { top: '#e76f51', legs: '#3d405b', hair: 'long', skirt: '#b5523b' },
    child: { top: '#f4a261', legs: '#457b9d', hair: 'short', sc: .7 }, elder: { top: '#8a6d5a', legs: '#4a4e69', hair: 'grey', glasses: 1, stick: 1 }, worker: { top: '#f77f00', legs: '#264653', hair: 'short', hat: 'hard', vest: 1 },
    doctor: { top: '#f8f9fa', legs: '#2a9d8f', hair: 'short', coat: 1 }, shopkeeper: { top: '#6c757d', legs: '#2b2d42', hair: 'short', apron: 1 }, chef: { top: '#f8f9fa', legs: '#2b2d42', hair: 'short', hat: 'chef' },
    teacher: { top: '#6a994e', legs: '#3d405b', hair: 'long', glasses: 1 }, adviser: { top: '#33415c', legs: '#1d2433', hair: 'short', tie: 1 },
  };
  const KINDS = Object.keys(LOOK).concat(['group', 'robot']);
  const OUTFIT = { suit: { top: '#2b3445', legs: '#1d2433', tie: 1 }, gown: { top: '#1b1b1b' }, smart: { top: '#f1f3f5', tie: 1 } };
  const lookFor = (kind, sex) => { const L0 = LOOK[kind] || LOOK.person; return sex === 'm' && L0.hair === 'long' ? Object.assign({}, L0, { hair: 'short', skirt: '' }) : sex === 'f' && L0.hair === 'short' && kind !== 'man' ? Object.assign({}, L0, { hair: 'long' }) : L0; }; /* a title or the cast says man or woman */
  function figure(body, kind, idx, sex) {
    const L = lookFor(kind, sex), skin = SKINS[idx % SKINS.length], hairC = L.hair === 'grey' ? '#d9d9d9' : HAIRS[(idx * 2 + 1) % HAIRS.length], fy = -258, f = { legs: [], arms: [], eyes: [], mouths: [], brows: [], tears: [], drops: [], fy };
    if (L.hair === 'long') sP(body, 'M-52 -250 Q-58 -170 -40 -150 L40 -150 Q58 -170 52 -250 Q50 -310 0 -308 Q-50 -310 -52 -250Z', hairC);
    [-16, 16].forEach(x => { const l = el('line', { x1: x, y1: -95, x2: x, y2: -6, stroke: L.legs, 'stroke-width': 18, 'stroke-linecap': 'round' }, body); l._px = x; l._s = x < 0 ? -1 : 1; f.legs.push(l); });
    if (L.skirt) sP(body, 'M-44 -120 L44 -120 L60 -50 L-60 -50 Z', L.skirt);
    const torso = sR(body, -42, -205, 84, 120, L.top, { rx: 30 }), exG = el('g', { opacity: 0 }, body), exT = el('g', { opacity: 0 }, body); // outfits put on in a scene: graduation gown, tie
    sP(exG, 'M-46 -206 L46 -206 L62 -34 L-62 -34 Z', '#1b1b1b'); sP(exG, 'M-20 -206 L0 -168 L20 -206 Z', '#f1f3f5'); sP(exG, 'M-34 -204 L-24 -204 L-16 -60 L-28 -60 Z M34 -204 L24 -204 L16 -60 L28 -60 Z', '#c9a227');
    sP(exT, 'M-14 -205 L0 -186 L14 -205 Z', '#ffffff'); sP(exT, 'M-6 -190 L6 -190 L10 -132 L0 -120 L-10 -132 Z', '#c1121f');
    if (L.vest) { sP(body, 'M-42 -190 L-14 -205 L-14 -90 L-42 -95 Z M42 -190 L14 -205 L14 -90 L42 -95 Z', '#ff9f1c'); sR(body, -42, -150, 84, 10, '#e9ecef'); sR(body, -42, -120, 84, 10, '#e9ecef'); }
    if (L.coat) { sR(body, -10, -200, 20, 112, '#2a9d8f', { rx: 6 }); sP(body, 'M-20 -200 Q-40 -150 -6 -140 Q8 -140 6 -128', 'none', { stroke: '#495057', 'stroke-width': 5 }); sC(body, 6, -126, 7, '#adb5bd'); }
    if (L.apron) { sR(body, -30, -175, 60, 125, '#ffd166', { rx: 10 }); sR(body, -12, -150, 24, 18, '#e09f3e', { rx: 4 }); }
    if (L.tie) { sP(body, 'M-14 -205 L0 -186 L14 -205 Z', '#ffffff'); sP(body, 'M-6 -190 L6 -190 L10 -132 L0 -120 L-10 -132 Z', '#c1121f'); }
    [-1, 1].forEach(sd => { const a = el('line', { x1: sd * 40, y1: -190, x2: sd * 58, y2: -120, stroke: L.coat ? '#f8f9fa' : L.top, 'stroke-width': 16, 'stroke-linecap': 'round' }, body); a._px = sd * 40; a._s = sd; f.arms.push(a); });
    [-1, 1].forEach(sd => sC(body, sd * 58, -116, 10, skin));
    if (L.stick) el('line', { x1: -60, y1: -116, x2: -74, y2: -4, stroke: '#6b4226', 'stroke-width': 8, 'stroke-linecap': 'round' }, body);
    sC(body, 0, -255, 46, skin);
    if (L.hair === 'short') sP(body, 'M-46 -262 Q-40 -312 0 -306 Q40 -312 46 -262 Q30 -290 0 -288 Q-30 -290 -46 -262Z', hairC);
    else if (L.hair === 'long') sP(body, 'M-46 -258 Q-40 -314 0 -306 Q40 -314 46 -258 Q26 -292 -8 -284 Q-30 -280 -46 -258Z', hairC);
    else if (L.hair === 'grey') { sP(body, 'M-46 -246 Q-50 -286 -30 -294 Q-34 -270 -40 -246Z M46 -246 Q50 -286 30 -294 Q34 -270 40 -246Z', hairC); }
    if (L.hat === 'hard') { sP(body, 'M-50 -280 Q-48 -330 0 -332 Q48 -330 50 -280 Z', '#f6c445'); sR(body, -58, -284, 116, 12, '#f6c445', { rx: 6 }); }
    if (L.hat === 'chef') { sR(body, -34, -330, 68, 40, '#ffffff', { rx: 6 }); [-24, 0, 24].forEach(x => sC(body, x, -340, 24, '#ffffff')); }
    const exC = el('g', { opacity: 0 }, body); sP(exC, 'M-38 -292 L38 -292 L36 -322 L-36 -322 Z', '#1b1b1b'); sP(exC, 'M-80 -324 L0 -346 L80 -324 L0 -304 Z', '#262626'); el('line', { x1: 44, y1: -322, x2: 56, y2: -280, stroke: '#ffd166', 'stroke-width': 5 }, exC); sC(exC, 56, -278, 7, '#ffd166');
    f.dress = k => { const O = OUTFIT[k] || {}; torso.setAttribute('fill', O.top || L.top); f.arms.forEach(a => a.setAttribute('stroke', O.top || (L.coat ? '#f8f9fa' : L.top))); f.legs.forEach(l => l.setAttribute('stroke', O.legs || L.legs)); exG.setAttribute('opacity', k === 'gown' ? 1 : 0); exT.setAttribute('opacity', O.tie && !L.tie ? 1 : 0); exC.setAttribute('opacity', k === 'gown' ? 1 : 0); };
    const face = el('g', {}, body);
    [-16, 16].forEach(x => f.eyes.push(sC(face, x, fy, 6, '#0d1b2a')));
    if (L.glasses) [-16, 16].forEach(x => sC(face, x, fy, 14, 'none', { stroke: '#2b2d42', 'stroke-width': 4 }));
    f.brows.push(sP(face, '', 'none', { stroke: '#0d1b2a', 'stroke-width': 5, 'stroke-linecap': 'round' }));
    f.mouths.push(sP(face, '', 'none', { stroke: '#0d1b2a', 'stroke-width': 5, 'stroke-linecap': 'round' }));
    const tears = el('g', { opacity: 0 }, face); f.tears.push(tears); [-20, 20].forEach(x => f.drops.push(sP(tears, `M${x} ${fy + 4} q-14 22 0 32 q14 -10 0 -32Z`, '#4cc3f5', { stroke: '#e9f7fd', 'stroke-width': 3 })));
    return f;
  }
  // ---------------------------------------------------------------- side-on people: a jointed figure seen from the side, facing right (the scene flips it)
  // Hips at y -100, shoulders at -205, head centre at -258, feet on 0. Angles are degrees forward from pointing straight down.
  const SIDE_MOUTH = { '': y => `M24 ${y + 24} L38 ${y + 22}`, happy: y => `M20 ${y + 19} Q30 ${y + 32} 41 ${y + 17}`, love: y => `M20 ${y + 19} Q30 ${y + 32} 41 ${y + 17}`, sad: y => `M22 ${y + 30} Q30 ${y + 21} 38 ${y + 28}`, cry: y => `M22 ${y + 31} Q30 ${y + 20} 38 ${y + 29}`,
    angry: y => `M22 ${y + 28} L39 ${y + 24}`, worried: y => `M22 ${y + 28} Q27 ${y + 23} 31 ${y + 27} Q35 ${y + 31} 39 ${y + 26}`, surprised: y => `M31 ${y + 18} a6 7 0 1 0 0.1 0`, confused: y => `M22 ${y + 27} Q27 ${y + 22} 31 ${y + 26} Q35 ${y + 30} 39 ${y + 24}`, sleep: y => `M24 ${y + 25} L37 ${y + 25}`, tired: y => `M22 ${y + 27} Q27 ${y + 24} 31 ${y + 27} Q35 ${y + 30} 39 ${y + 26}` };
  const SIDE_BROW = { tired: y => `M8 ${y - 13} L31 ${y - 19}`, angry: y => `M8 ${y - 26} L31 ${y - 14}`, worried: y => `M8 ${y - 14} L31 ${y - 24}`, sad: y => `M8 ${y - 15} L31 ${y - 22}`, cry: y => `M8 ${y - 14} L31 ${y - 24}`, surprised: y => `M8 ${y - 27} Q20 ${y - 34} 32 ${y - 26}`, confused: y => `M8 ${y - 22} L31 ${y - 27}` };
  const SIDE_LEN = { thigh: 50, shin: 48, upper: 46, fore: 42 }, RAD = Math.PI / 180;
  function sideFigure(body, kind, idx, sex) {
    const L = lookFor(kind, sex), skin = SKINS[idx % SKINS.length], hairC = L.hair === 'grey' ? '#d9d9d9' : HAIRS[(idx * 2 + 1) % HAIRS.length], dk = c => mix(c, '#000000', .25), N = SIDE_LEN;
    const joint = (parent, x, y) => el('g', { transform: `translate(${x},${y})` }, parent);
    const seg = (parent, len, w, col) => { el('line', { x1: 0, y1: 0, x2: 0, y2: len, stroke: col, 'stroke-width': w, 'stroke-linecap': 'round' }, parent); return joint(parent, 0, len); };
    const leg = (col, back) => { const hip = joint(body, back ? -6 : 4, -100), knee = seg(hip, N.thigh, 19, col), ankle = seg(knee, N.shin, 17, col); el('line', { x1: 0, y1: 2, x2: 16, y2: 2, stroke: back ? '#1b1b1b' : '#2b2b2b', 'stroke-width': 13, 'stroke-linecap': 'round' }, ankle); return { hip, knee, x: back ? -6 : 4 }; };
    const up = el('g', { transform: 'translate(0,-100)' }, body); // everything above the hips: leans as one
    const sleeve = L.coat ? '#f8f9fa' : L.top;
    const arm = back => { const sh = joint(up, back ? -4 : 6, -100), el2 = seg(sh, N.upper, 15, back ? dk(sleeve) : sleeve), wr = seg(el2, N.fore, 13, back ? dk(sleeve) : sleeve); sC(wr, 0, 2, 9, back ? dk(skin) : skin); return { sh, el: el2, x: back ? -4 : 6 }; };
    const aB = arm(true); const lB = leg(dk(L.legs), true);
    // torso, then the head on top of it
    if (L.skirt) sP(up, 'M-30 -22 L32 -22 L44 40 L-38 40 Z', L.skirt);
    const torso = sR(up, -27, -110, 56, 112, L.coat ? '#f8f9fa' : L.top, { rx: 24 }), exG = el('g', { opacity: 0 }, up), exT = el('g', { opacity: 0 }, up);
    sP(exG, 'M-29 -112 L31 -112 L44 34 L-40 34 Z', '#1b1b1b'); sP(exG, 'M16 -110 L24 -110 L30 -10 L20 -10 Z', '#c9a227');
    sP(exT, 'M22 -108 L30 -108 L33 -62 L26 -52 L20 -62 Z', '#c1121f'); sP(exT, 'M14 -110 L28 -96 L32 -110 Z', '#ffffff');
    if (L.vest) { sR(up, -27, -90, 56, 9, '#e9ecef'); sR(up, -27, -60, 56, 9, '#e9ecef'); sR(up, 10, -108, 19, 104, '#ff9f1c', { rx: 8, opacity: .85 }); }
    if (L.coat) { sR(up, 16, -104, 9, 96, '#2a9d8f', { rx: 4 }); sC(up, 22, -60, 5, '#adb5bd'); }
    if (L.apron) sR(up, 4, -84, 28, 90, '#ffd166', { rx: 8 });
    if (L.tie) { sP(up, 'M22 -108 L30 -108 L33 -62 L26 -52 L20 -62 Z', '#c1121f'); sP(up, 'M14 -110 L28 -96 L32 -110 Z', '#ffffff'); }
    const head = el('g', { transform: 'translate(6,-158)' }, up), fy = -8;
    if (L.hair === 'long') sP(head, 'M-46 -4 Q-58 52 -30 76 L-8 70 Q-22 34 -18 4 Z', hairC);
    sC(head, -8, 4, 9, dk(skin)); sC(head, 0, 0, 44, skin); sC(head, 41, 6, 9, skin); sC(head, -6, 4, 8, dk(skin));
    if (L.hair === 'short') sP(head, 'M-46 10 Q-54 -44 0 -48 Q38 -50 46 -14 Q24 -34 2 -30 Q-18 -26 -24 8 Z', hairC);
    else if (L.hair === 'long') sP(head, 'M-46 12 Q-54 -46 2 -48 Q40 -50 46 -12 Q20 -36 -4 -30 Q-22 -22 -26 12 Z', hairC);
    else if (L.hair === 'grey') sP(head, 'M-44 0 Q-50 -32 -30 -40 Q-36 -16 -28 4 Z', hairC);
    if (L.hat === 'hard') { sP(head, 'M-48 -16 Q-46 -66 4 -64 Q48 -62 50 -16 Z', '#f6c445'); sR(head, -50, -22, 122, 11, '#f6c445', { rx: 5 }); }
    if (L.hat === 'chef') { sR(head, -30, -78, 62, 38, '#ffffff', { rx: 6 }); [-20, 2, 24].forEach(x => sC(head, x, -86, 20, '#ffffff')); }
    const exC = el('g', { opacity: 0 }, head); sP(exC, 'M-36 -30 L38 -30 L36 -58 L-34 -58 Z', '#1b1b1b'); sP(exC, 'M-74 -58 L4 -76 L78 -58 L0 -44 Z', '#262626'); el('line', { x1: -50, y1: -58, x2: -58, y2: -20, stroke: '#ffd166', 'stroke-width': 5 }, exC); sC(exC, -58, -18, 6, '#ffd166');
    const eye = sC(head, 22, fy, 6, '#0d1b2a');
    if (L.glasses) { sC(head, 22, fy, 13, 'none', { stroke: '#2b2d42', 'stroke-width': 4 }); el('line', { x1: 9, y1: fy - 2, x2: -6, y2: fy - 2, stroke: '#2b2d42', 'stroke-width': 4 }, head); }
    const brow = sP(head, '', 'none', { stroke: '#0d1b2a', 'stroke-width': 5, 'stroke-linecap': 'round' }), mouth = sP(head, '', 'none', { stroke: '#0d1b2a', 'stroke-width': 5, 'stroke-linecap': 'round' });
    const tears = el('g', { opacity: 0 }, head), drop = sP(tears, `M24 ${fy + 6} q-12 20 0 30 q12 -10 0 -30Z`, '#4cc3f5', { stroke: '#e9f7fd', 'stroke-width': 3 });
    const lF = leg(L.legs, false); body.appendChild(up); // the front leg goes behind the torso, so the torso is drawn over the hip
    if (L.stick) el('line', { x1: 58, y1: -116, x2: 70, y2: -4, stroke: '#6b4226', 'stroke-width': 8, 'stroke-linecap': 'round' }, body);
    const aF = arm(false);
    const rot = (j, x, y, a) => j.setAttribute('transform', `translate(${x},${y}) rotate(${(-a).toFixed(1)})`);
    /** Sets the pose; returns where the front hand is (body coordinates, facing right). */
    function pose(P) {
      const lean = P.lean || 0; up.setAttribute('transform', `translate(0,-100) rotate(${lean.toFixed(1)})`); head.setAttribute('transform', `translate(6,-158) rotate(${(P.tilt || 0).toFixed(1)} 0 30)`);
      const legs = P.sit ? [[88, -86], [84, -84]] : P.walk ? [[P.ph * 24, -Math.max(0, P.ph) * 26], [-P.ph * 24, -Math.max(0, -P.ph) * 26]] : [[0, 0], [-4, -2]];
      [[lF, legs[0]], [lB, legs[1]]].forEach(([l, [a, b]]) => { rot(l.hip, l.x, -100, a); rot(l.knee, 0, N.thigh, b); });
      const AF = P.aF || [6, 14], AB = P.aB || [-4, 12];
      rot(aF.sh, aF.x, -100, AF[0]); rot(aF.el, 0, N.upper, AF[1]); rot(aB.sh, aB.x, -100, AB[0]); rot(aB.el, 0, N.upper, AB[1]);
      const sx = 105 * Math.sin(lean * RAD) + aF.x * Math.cos(lean * RAD), sy = -100 - 105 * Math.cos(lean * RAD) + aF.x * Math.sin(lean * RAD), a1 = (AF[0] - lean) * RAD, a2 = (AF[0] + AF[1] - lean) * RAD;
      return { x: sx + N.upper * Math.sin(a1) + N.fore * Math.sin(a2), y: sy + N.upper * Math.cos(a1) + N.fore * Math.cos(a2) };
    }
    pose({});
    const sleeves = [[aF.sh.firstChild, 0], [aF.el.firstChild, 0], [aB.sh.firstChild, 1], [aB.el.firstChild, 1]], trousers = [[lF.hip.firstChild, 0], [lF.knee.firstChild, 0], [lB.hip.firstChild, 1], [lB.knee.firstChild, 1]];
    const dress = k => { const O = OUTFIT[k] || {}, top = O.top || (L.coat ? '#f8f9fa' : L.top), lg = O.legs || L.legs; torso.setAttribute('fill', top); sleeves.forEach(([e, b]) => e.setAttribute('stroke', b ? dk(top) : top)); trousers.forEach(([e, b]) => e.setAttribute('stroke', b ? dk(lg) : lg)); exG.setAttribute('opacity', k === 'gown' ? 1 : 0); exT.setAttribute('opacity', O.tie && !L.tie ? 1 : 0); exC.setAttribute('opacity', k === 'gown' ? 1 : 0); };
    return { eyes: [eye], mouths: [mouth], brows: [brow], tears: [tears], drops: [drop], fy, pose, dress };
  }
  function drawSideActor(parent, kind, idx, sex) {
    const L = LOOK[kind] || LOOK.person, g = el('g', {}, parent), flip = el('g', {}, g), chair = el('g', { opacity: 0 }, flip), body = el('g', {}, flip);
    // a chair seen from the side: seat under the hips, back behind
    sR(chair, -52, -62, 92, 14, '#3a2f2a', { rx: 5 }); sR(chair, -60, -214, 13, 166, '#3a2f2a', { rx: 6 }); sR(chair, -50, -50, 10, 50, '#2a211d'); sR(chair, 28, -50, 10, 50, '#2a211d');
    const f = sideFigure(body, kind in LOOK ? kind : 'person', idx, sex);
    const d = { g, flip, body, chair, kind, side: 1, legs: [], arms: [], eyes: f.eyes, mouths: f.mouths, brows: f.brows, tears: f.tears, drops: f.drops, fy: f.fy, sc: L.sc || 1, top: -320, pose: f.pose, dress: f.dress };
    d.hand = el('g', {}, g); d.ride = el('g', { opacity: 0 }, g); d.sym = el('g', { opacity: 0 }, g); d.bub = el('g', { opacity: 0 }, g);
    return d;
  }
  // ---------------------------------------------------------------- a desk or table between people, with things on it (and a price tag)
  function drawTable(g, dine) {
    const t = el('g', { opacity: 0 }, g);
    if (dine) { el('ellipse', { cx: 960, cy: 846, rx: 260, ry: 14, fill: '#000000', opacity: .22 }, t); sR(t, 800, 712, 18, 132, '#4a3426'); sR(t, 1102, 712, 18, 132, '#4a3426'); sP(t, 'M770 700 L1150 700 L1162 776 Q1100 790 960 784 Q820 790 758 776 Z', '#fdfcf7'); sR(t, 764, 696, 392, 10, '#ffffff', { rx: 4 }); el('line', { x1: 770, y1: 760, x2: 1150, y2: 760, stroke: '#e3dccb', 'stroke-width': 3 }, t); return t; }
    el('ellipse', { cx: 960, cy: 846, rx: 300, ry: 16, fill: '#000000', opacity: .25 }, t);
    sR(t, 760, 718, 400, 124, '#4a3426', { rx: 6 }); sR(t, 760, 718, 400, 10, '#5c4130'); sR(t, 776, 742, 368, 2, '#3a281d');
    sR(t, 736, 700, 448, 22, '#7a5537', { rx: 6 }); sR(t, 736, 700, 448, 6, '#94694a', { rx: 3 });
    return t;
  }
  function tableItem(g, it) {
    const e = el('g', { opacity: 0 }, g);
    if (it.icon === 'home') { // a little model house reads better than an icon on a desk
      sR(e, -62, -92, 124, 92, '#f1e3c8', { rx: 3 }); sP(e, 'M-80 -88 L0 -150 L80 -88 Z', '#c8553d'); sR(e, 34, -150, 16, 40, '#8d99ae');
      sR(e, -14, -48, 28, 48, '#6b4226', { rx: 3 }); [-44, 22].forEach(x => sR(e, x, -76, 22, 20, '#ffd166', { rx: 2 })); el('rect', { x: -62, y: -4, width: 124, height: 4, fill: '#000000', opacity: .2 }, e);
    } else { const pic = el('g', { transform: 'translate(0,-62) scale(1.15)' }, e); cardIcon(pic, it.icon || 'item'); }
    if (it.icon === 'item' && it.label) { const w = Math.max(160, it.label.length * 22 + 50); el('rect', { x: -w / 2, y: -96, width: w, height: 64, rx: 14, fill: '#f8f4e9', stroke: '#0b1522', 'stroke-width': 3 }, e); txt(e, 0, -54, it.label, 32, 800, '#0b1522', { max: w - 20 }); }
    if (it.price) { const w = Math.max(200, it.price.length * 30 + 60); el('line', { x1: 0, y1: -150, x2: 0, y2: -186, stroke: '#ffd166', 'stroke-width': 4 }, e); el('rect', { x: -w / 2, y: -262, width: w, height: 76, rx: 12, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 4 }, e); txt(e, 0, -210, it.price, 44, 800, '#ffd166', { max: w - 24, attrs: { 'letter-spacing': 2 } }); }
    return e;
  }
  // ---------------------------------------------------------------- a bed (seen from the front, head end on the left) and things people do with their hands
  function drawBed(g, x, z) {
    const b = el('g', { opacity: 0, transform: `translate(${x},840) scale(${z})` }, g);
    el('ellipse', { cx: -150, cy: 4, rx: 260, ry: 14, fill: '#000000', opacity: .22 }, b);
    sR(b, -376, -250, 28, 250, '#6b4a33', { rx: 9 }); sR(b, 54, -150, 24, 150, '#6b4a33', { rx: 9 });
    sR(b, -352, -72, 410, 42, '#7a5537', { rx: 6 }); sR(b, -344, -32, 16, 32, '#5a3e2b'); sR(b, 36, -32, 16, 32, '#5a3e2b');
    sR(b, -352, -104, 410, 38, '#f1f3f5', { rx: 12 }); sR(b, -342, -138, 124, 42, '#ffffff', { rx: 18, stroke: '#d9dee5', 'stroke-width': 3 });
    return b;
  }
  function drawBlanket(g, x, z) {
    const b = el('g', { opacity: 0, transform: `translate(${x},840) scale(${z})` }, g);
    sR(b, -232, -146, 296, 80, '#4f6d9a', { rx: 24 }); sR(b, -232, -146, 46, 80, '#6d8bb8', { rx: 18 }); for (let k = 0; k < 3; k++) el('line', { x1: -140 + k * 70, y1: -138, x2: -150 + k * 70, y2: -74, stroke: '#43608a', 'stroke-width': 4, opacity: .6 }, b);
    return b;
  }
  /** Arm angles while doing something: front view gives [right, left] in degrees, side view gives [front arm, back arm or null] as [shoulder, elbow]. */
  function actArms(q, t, side) {
    const w = t * 12, f = (Math.sin(t * 4.5) + 1) / 2, lap = q.icon === 'laptop';
    if (!side) switch (q.act) {
      case 'work': return lap ? [-28 + Math.sin(t * 22) * 7, 28 - Math.sin(t * 22 + 1) * 7] : [-62 + Math.sin(w) * 34, 26 + Math.sin(w + 1.6) * 14];
      case 'wash': return [-150 + Math.sin(t * 10) * 10, 150 - Math.sin(t * 10) * 10]; case 'eat': return [lerp(-20, -148, f), 16]; case 'drink': return [-138 + Math.sin(t * 2) * 6, 16]; case 'brush': return [-148, 16];
      case 'shower': return [-158 + Math.sin(t * 9) * 14, 158 - Math.sin(t * 9) * 14]; case 'dress': return [-34 + Math.sin(t * 6) * 10, 34 - Math.sin(t * 6) * 10]; default: return [0, 0]; }
    switch (q.act) {
      case 'work': return lap ? [[44 + Math.sin(t * 22) * 5, 58], [40 + Math.sin(t * 22 + 1) * 5, 56]] : [[70 + Math.sin(w) * 30, 30 + Math.sin(w) * 20], [30, 40]];
      case 'wash': return [[34, 146 + Math.sin(t * 10) * 8], [30, 140 - Math.sin(t * 10) * 8]]; case 'eat': return [[lerp(22, 34, f), lerp(76, 146, f)], null]; case 'drink': return [[34, 140], null]; case 'brush': return [[34, 146 + Math.sin(t * 20) * 6], null];
      case 'shower': return [[164, 20 + Math.sin(t * 9) * 18], [158, 24 - Math.sin(t * 9) * 18]]; case 'dress': return [[40, 60 + Math.sin(t * 6) * 10], [36, 56]]; default: return [[6, 14], null]; }
  }
  function actProp(parent, q) {
    const e = el('g', { opacity: 0 }, parent);
    if (q.act === 'shower' && q.inBath) { q.drops = el('g', {}, e); for (let r = 0; r < 4; r++) for (let k = 0; k < 8; k++) el('line', { x1: -52 + k * 15 + (r % 2) * 7, y1: -470 + r * 46, x2: -55 + k * 15 + (r % 2) * 7, y2: -448 + r * 46, stroke: '#7cc4f2', 'stroke-width': 5, 'stroke-linecap': 'round', opacity: .8 }, q.drops); [[-24, -318, 16], [2, -330, 20], [26, -316, 15], [-8, -300, 12]].forEach(([x, y, r]) => sC(e, x, y, r, '#ffffff', { opacity: .95, stroke: '#d6eef6', 'stroke-width': 3 })); sR(e, -125, -235, 250, 235, '#e3f4fb', { opacity: .82, rx: 6, stroke: '#ffffff', 'stroke-width': 6 }); [[-90, -200], [60, -150], [-20, -90]].forEach(([x, y]) => el('line', { x1: x, y1: y, x2: x + 40, y2: y - 40, stroke: '#ffffff', 'stroke-width': 6, opacity: .7, 'stroke-linecap': 'round' }, e)); return e; }
    if (q.act === 'shower') { drawEmoji(el('g', { transform: 'translate(10,-440) scale(1.1)' }, e), '1f6bf'); q.drops = el('g', {}, e); for (let k = 0; k < 9; k++) el('line', { x1: -60 + k * 15, y1: -384, x2: -64 + k * 15, y2: -352, stroke: '#7cc4f2', 'stroke-width': 5, 'stroke-linecap': 'round', opacity: .85 }, q.drops); drawEmoji(el('g', { transform: 'translate(80,-110) scale(.5)' }, e), '1f9fc'); return e; }
    q.inner = el('g', {}, e);
    cardIcon(el('g', { transform: `scale(${q.icon === 'laptop' ? .6 : q.act === 'work' ? .7 : .5})` }, q.inner), q.icon || 'item');
    if (q.act === 'work' && q.hard) { q.sweat = el('g', {}, e); drawEmoji(el('g', { transform: 'scale(.5)' }, q.sweat), '1f4a6'); }
    return e;
  }
  function placeProp(q, on, A, t, d) {
    const f = on ? Math.max(0, Math.min(1, prog(t, q.t0, q.t0 + .25), 1 - prog(t, q.t1 - .2, q.t1))) : 0; q.e.setAttribute('opacity', f.toFixed(3)); if (!on) return;
    const h = A.hand || { x: 60, y: -120, face: 1 }, fc = h.face || 1;
    if (q.act === 'shower') { q.drops.setAttribute('transform', `translate(0,${((t * 260) % (q.inBath ? 46 : 70)).toFixed(1)})`); return; }
    let x = h.x, y = h.y;
    if (q.act === 'work' && q.icon === 'laptop') { x = d.side ? fc * 52 : 0; y = -120 + (A.sitNow ? 40 : 0); }
    if (q.act === 'brush') x += Math.sin(t * 20) * 8;
    if (q.act === 'wash') { x = fc * (d.side ? 40 : 0); y = -300 + Math.sin(t * 8) * 10; }
    if (q.act === 'dress') { const p2 = ease(prog(t, q.t0, q.t1 - .3)); x = fc * (d.side ? 22 : 0); y = lerp(-430, -175, p2); }
    q.inner.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`);
    if (q.sweat) q.sweat.setAttribute('transform', `translate(${(-fc * 52).toFixed(1)},${(-318 + ((t * 40) % 30)).toFixed(1)})`);
  }
  function drawActor(parent, kind, idx = 0, side, sex) {
    if (side && kind in LOOK) return drawSideActor(parent, kind, idx, sex);
    const g = el('g', {}, parent), chair = el('g', { opacity: 0 }, g), body = el('g', {}, g);
    sR(chair, -66, -66, 132, 18, '#8b5e3c', { rx: 6 }); sR(chair, -60, -190, 16, 140, '#8b5e3c', { rx: 6 }); sR(chair, -60, -48, 12, 48, '#6b4226'); sR(chair, 48, -48, 12, 48, '#6b4226');
    const d = { g, body, chair, kind, legs: [], arms: [], eyes: [], mouths: [], brows: [], tears: [], drops: [], fy: -258, sc: 1, top: -310 };
    const add = f => ['legs', 'arms', 'eyes', 'mouths', 'brows', 'tears', 'drops'].forEach(k => d[k].push(...f[k]));
    if (kind === 'robot') {
      [-22, 22].forEach(x => { const l = el('line', { x1: x, y1: -100, x2: x, y2: -8, stroke: '#5b6b80', 'stroke-width': 16, 'stroke-linecap': 'round' }, body); l._px = x; l._s = x < 0 ? -1 : 1; d.legs.push(l); });
      sR(body, -48, -215, 96, 120, '#8ecae6', { rx: 22 }); sC(body, 0, -160, 14, '#ffd166');
      [-1, 1].forEach(sd => { const a = el('line', { x1: sd * 48, y1: -195, x2: sd * 70, y2: -125, stroke: '#5b6b80', 'stroke-width': 14, 'stroke-linecap': 'round' }, body); a._px = sd * 48; a._s = sd; d.arms.push(a); });
      el('line', { x1: 0, y1: -300, x2: 0, y2: -325, stroke: '#5b6b80', 'stroke-width': 6 }, body); sC(body, 0, -330, 9, '#ffd166');
      sR(body, -52, -300, 104, 82, '#e9f5fb', { rx: 20, stroke: '#5b6b80', 'stroke-width': 5 });
      const face = el('g', {}, body); d.fy = -262; [-16, 16].forEach(x => d.eyes.push(sC(face, x, d.fy, 6, '#0d1b2a')));
      d.brows.push(sP(face, '', 'none', { stroke: '#0d1b2a', 'stroke-width': 5, 'stroke-linecap': 'round' })); d.mouths.push(sP(face, '', 'none', { stroke: '#0d1b2a', 'stroke-width': 5, 'stroke-linecap': 'round' }));
      const tears = el('g', { opacity: 0 }, face); d.tears.push(tears); [-20, 20].forEach(x => d.drops.push(sP(tears, `M${x} ${d.fy + 4} q-14 22 0 32 q14 -10 0 -32Z`, '#4cc3f5')));
      d.top = -340; d.hand = el('g', { transform: 'translate(76,-122)' }, body);
    } else if (String(kind).startsWith('animal:')) {
      { const a = kind.slice(7), nm = /^[0-9a-f-]+$/.test(a) ? LIBX().fromEmoji(a) || 'dog' : a; cardIcon(el('g', { transform: 'translate(0,-90) scale(1.3)' }, body), nm); } d.top = -180; d.fy = -110; d.hand = el('g', { transform: 'translate(70,-60) scale(.7)' }, body); d.animal = 1;
    } else if (kind === 'group') {
      [[-92, 'child', .72], [86, 'man', .9], [0, 'woman', .95]].forEach(([x, k, s], i) => { const b = el('g', { transform: `translate(${x},0) scale(${s})` }, body); add(figure(b, k, idx + i + 1)); });
      d.hand = el('g', { transform: 'translate(150,-110)' }, body); d.top = -300;
    } else { const L = LOOK[kind] || LOOK.person, fg = figure(body, kind in LOOK ? kind : 'person', idx, sex); add(fg); d.dress = fg.dress; d.sc = L.sc || 1; d.hand = el('g', { transform: 'translate(64,-118)' }, body); }
    d.ride = el('g', { opacity: 0 }, g); d.sym = el('g', { opacity: 0 }, g); d.bub = el('g', { opacity: 0 }, g);
    return d;
  }
  // ---------------------------------------------------------------- places to stand in: rooms and buildings, drawn flat, behind the characters
  // The floor line is at y 740, characters stand at y 840. Busy props sit at the sides or high up so the middle stays clear.
  const INSIDE = ['study', 'meeting', 'bathroom', 'hall', 'home', 'kitchen', 'office', 'cafe', 'restaurant', 'shop', 'supermarket', 'bank', 'hospital', 'school', 'airport', 'station', 'factory', 'farm'];
  const BACKDROPS = ['city', 'park', 'beach', 'mountain'].concat(INSIDE);
  function room(root, wall, floor, ctx) {
    const gw = el('linearGradient', { id: 'rw' + ctx.uid + wall.slice(1), x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
    el('stop', { offset: 0, 'stop-color': wall }, gw); el('stop', { offset: 1, 'stop-color': mix(wall, '#000000', .1) }, gw);
    el('rect', { width: W, height: 740, fill: `url(#rw${ctx.uid}${wall.slice(1)})` }, root);
    el('rect', { y: 740, width: W, height: 340, fill: floor }, root);
    el('rect', { y: 728, width: W, height: 14, fill: mix(floor, '#000000', .25) }, root);
    for (let k = 1; k < 4; k++) el('line', { x1: 0, y1: 740 + k * 80, x2: W, y2: 740 + k * 80, stroke: mix(floor, '#000000', .12), 'stroke-width': 3 }, root);
  }
  const sR = (p, x, y, w, h, fill, more) => el('rect', Object.assign({ x, y, width: w, height: h, fill }, more || {}), p);
  const sC = (p, cx, cy, r, fill, more) => el('circle', Object.assign({ cx, cy, r, fill }, more || {}), p);
  const sP = (p, d, fill, more) => el('path', Object.assign({ d, fill }, more || {}), p);
  const emo = (p, file, x, y, s) => drawEmoji(el('g', { transform: `translate(${x},${y}) scale(${s})` }, p), file);
  function windowPane(p, x, y, w, h, night) {
    sR(p, x - 10, y - 10, w + 20, h + 20, '#ffffff'); sR(p, x, y, w, h, night ? '#1d2b53' : '#bfe6ff');
    if (night) { for (let k = 0; k < 9; k++) sC(p, x + ((k * 97) % w), y + ((k * 61) % (h * .8)) + 8, 2.5 + (k % 2), '#ffffff', { opacity: .85 }); sC(p, x + w * .76, y + h * .26, 26, '#f8f3d4'); sC(p, x + w * .76 + 12, y + h * .26 - 8, 22, '#1d2b53'); }
    if (!night) [[x + w * .3, y + h * .35, 30], [x + w * .7, y + h * .25, 22]].forEach(([cx, cy, r]) => { sC(p, cx, cy, r, '#ffffff', { opacity: .9 }); sC(p, cx + r, cy + 6, r * .8, '#ffffff', { opacity: .9 }); });
    el('line', { x1: x + w / 2, y1: y, x2: x + w / 2, y2: y + h, stroke: '#ffffff', 'stroke-width': 10 }, p); el('line', { x1: x, y1: y + h / 2, x2: x + w, y2: y + h / 2, stroke: '#ffffff', 'stroke-width': 10 }, p);
  }
  function shelfRow(p, x, y, w, n, seed) {
    const cols = ['#e63946', '#f4a261', '#2a9d8f', '#457b9d', '#e9c46a', '#8d99ae', '#ff8fab', '#90be6d'];
    sR(p, x, y + 70, w, 12, '#8b5e3c');
    for (let i = 0; i < n; i++) { const bw = w / n - 8, bh = 40 + ((i * 7 + seed) % 4) * 8; sR(p, x + 4 + i * (w / n), y + 70 - bh, bw, bh, cols[(i + seed) % cols.length], { rx: 4 }); }
  }
  function counter(p, x, w, top, front) { sR(p, x, 560, w, 26, top, { rx: 6 }); sR(p, x + 10, 586, w - 20, 160, front); for (let k = 1; k < 4; k++) el('line', { x1: x + 10 + k * (w - 20) / 4, y1: 600, x2: x + 10 + k * (w - 20) / 4, y2: 730, stroke: mix(front, '#000000', .2), 'stroke-width': 4 }, p); }
  function signBoard(p, x, y, w, h, label, ink) { sR(p, x, y, w, h, '#ffd166', { rx: 14 }); txt(p, x + w / 2, y + h / 2 + 16, label, 46, 800, ink || '#0d1b2a', { max: w - 30, attrs: { 'letter-spacing': 4 } }); }
  // ---------------------------------------------------------------- lit rooms: a window with a view, things on the wall, lamps that glow, soft dark corners
  function cityView(p, x, y, w, h, night, ctx, id) {
    const cp = el('clipPath', { id: 'cv' + ctx.uid + id }, ctx.defs); sR(cp, x, y, w, h);
    const v = el('g', { 'clip-path': `url(#cv${ctx.uid}${id})` }, p);
    const sky = el('linearGradient', { id: 'cs' + ctx.uid + id, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
    el('stop', { offset: 0, 'stop-color': night ? '#1c1b4a' : '#7cc3ef' }, sky); el('stop', { offset: 1, 'stop-color': night ? '#5b3a78' : '#d4eefc' }, sky);
    sR(v, x, y, w, h, `url(#cs${ctx.uid}${id})`);
    if (night) for (let k = 0; k < 14; k++) sC(v, x + ((k * 137) % w), y + ((k * 71) % (h * .45)), 1.6 + (k % 3) * .7, '#ffffff', { opacity: .75 });
    else { sC(v, x + w * .25, y + h * .25, 26, '#ffffff', { opacity: .85 }); sC(v, x + w * .25 + 30, y + h * .27, 20, '#ffffff', { opacity: .85 }); }
    let bx = x - 10, k = 0; while (bx < x + w) { const bw = 46 + ((k * 37) % 50), bh = h * (.35 + ((k * 53) % 45) / 100); sR(v, bx, y + h - bh, bw, bh, night ? '#121829' : '#8fa9c4');
      for (let r = 0; r < 9; r++) for (let c = 0; c < 3; c++) if (((k * 7 + r * 3 + c * 5) % 5) < (night ? 1.4 : 0)) sR(v, bx + 8 + c * (bw - 16) / 3, y + h - bh + 14 + r * 24, 7, 9, '#ffd98a');
      bx += bw + 6; k++; }
  }
  function framedWindow(p, x, y, w, h, night, ctx, id, frame) {
    sR(p, x - 16, y - 16, w + 32, h + 32, frame || '#7a5a3a', { rx: 4 }); cityView(p, x, y, w, h, night, ctx, id);
    [[x + w / 2 - 5, y, 10, h], [x, y + h / 2 - 5, w, 10]].forEach(([a, b, c, d]) => sR(p, a, b, c, d, frame || '#7a5a3a'));
    sR(p, x - 28, y + h + 12, w + 56, 14, mix(frame || '#7a5a3a', '#000000', .2), { rx: 4 });
  }
  function framedPicture(p, x, y, w, h, night) {
    sR(p, x, y, w, h, '#c9a227', { rx: 3 }); sR(p, x + 12, y + 12, w - 24, h - 24, night ? '#3c4a6b' : '#a8c5da');
    const cx = x + w / 2, by = y + h - 40; sP(p, `M${cx - 58} ${by - 52} L${cx} ${by - 100} L${cx + 58} ${by - 52} Z`, '#c8553d'); sR(p, cx - 46, by - 54, 92, 54, '#f1e3c8'); sR(p, cx - 10, by - 30, 20, 30, '#6b4226'); [[-32], [18]].forEach(([dx]) => sR(p, cx + dx, by - 44, 14, 12, '#ffd166'));
  }
  function floorLamp(p, x, night) { el('line', { x1: x, y1: 740, x2: x, y2: 470, stroke: '#2b2b2b', 'stroke-width': 8 }, p); sR(p, x - 34, 732, 68, 10, '#2b2b2b', { rx: 4 }); sP(p, `M${x - 50} 470 L${x + 50} 470 L${x + 32} 400 L${x - 32} 400 Z`, night ? '#ffd98a' : '#f4d28a'); }
  function glowDefs(ctx) { const id = 'lg' + ctx.uid; if (!ctx.defs.querySelector('#' + id)) { const rg = el('radialGradient', { id }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#ffd98a', 'stop-opacity': .75 }, rg); el('stop', { offset: .45, 'stop-color': '#ffc46b', 'stop-opacity': .25 }, rg); el('stop', { offset: 1, 'stop-color': '#ffc46b', 'stop-opacity': 0 }, rg); } return `url(#${id})`; }
  function glows(p, ctx, lights, k) { const f = glowDefs(ctx); (lights || []).forEach(([x, y, r]) => el('circle', { cx: x, cy: y, r: r * (k || 1), fill: f }, p)); }
  function vignette(p, ctx, strength) { const id = 'vg' + ctx.uid; if (!ctx.defs.querySelector('#' + id)) { const rg = el('radialGradient', { id, cx: .5, cy: .45, r: .75 }, ctx.defs); el('stop', { offset: .55, 'stop-color': '#000000', 'stop-opacity': 0 }, rg); el('stop', { offset: 1, 'stop-color': '#000000', 'stop-opacity': 1 }, rg); } el('rect', { width: W, height: H, fill: `url(#${id})`, opacity: strength }, p); }
  const LIGHTS = { bathroom: [[1320, 120, 210]], hall: [[700, 380, 330], [1220, 380, 330]], home: [[1250, 320, 240]], cafe: [[600, 170, 170], [960, 170, 170], [1320, 170, 170]], restaurant: [[620, 320, 190], [1320, 320, 190]], study: [[1700, 440, 340]], meeting: [[760, 150, 230], [1160, 150, 230]] };
  function litRoom(root, ctx, kind) {
    const night = !!ctx.night;
    if (kind === 'study') {
      room(root, night ? '#2c3352' : '#e7d8bd', night ? '#2a211d' : '#9c7656', ctx);
      framedWindow(root, 130, 120, 460, 380, night, ctx, 'w');
      framedPicture(root, 1180, 150, 280, 220, night);
      floorLamp(root, 1700, night); emo(root, '1fab4', 170, 650, 1.2);
      el('ellipse', { cx: 960, cy: 880, rx: 620, ry: 70, fill: night ? '#3a2a40' : '#b5835a', opacity: .55 }, root);
    } else {
      room(root, night ? '#2e3a55' : '#dfe6ee', night ? '#262b36' : '#a7b0bd', ctx);
      framedWindow(root, 560, 100, 800, 380, night, ctx, 'm', night ? '#1b2433' : '#ffffff');
      for (let k = 0; k < 7; k++) el('line', { x1: 560, y1: 130 + k * 52, x2: 1360, y2: 130 + k * 52, stroke: night ? '#000000' : '#ffffff', 'stroke-width': 3, opacity: .12 }, root);
      sR(root, 150, 170, 260, 200, '#ffffff', { rx: 4 }); sR(root, 166, 186, 228, 168, night ? '#33415e' : '#e9eef4'); sC(root, 250, 260, 44, '#e76f51', { opacity: .85 }); sC(root, 310, 290, 34, '#2a9d8f', { opacity: .85 }); sR(root, 200, 310, 150, 10, '#264653', { rx: 5 });
      [760, 1160].forEach(x => { el('line', { x1: x, y1: 0, x2: x, y2: 120, stroke: '#1b1b1b', 'stroke-width': 3 }, root); sP(root, `M${x - 55} 150 Q${x} 92 ${x + 55} 150 Z`, '#ffd98a'); });
      emo(root, '1fab4', 1700, 640, 1.4); sR(root, 1560, 520, 140, 220, night ? '#3d4a63' : '#c9d3df', { rx: 8 }); [560, 620, 680].forEach(y => sR(root, 1570, y, 120, 4, night ? '#2b3448' : '#aeb9c6'));
    }
  }
  /** Draws one place behind the action. Returns parts that move (clouds, waves, belt). */
  function scenery(g, ctx, kind) {
    if (['city', 'park', 'beach', 'mountain'].includes(kind)) return outdoor(g, ctx, kind);
    const root = el('g', {}, g), parts = { root, clouds: null, waves: null, sway: [], belt: null, lights: LIGHTS[kind] || null, lit: kind === 'study' || kind === 'meeting' };
    switch (kind) {
      case 'study': case 'meeting': litRoom(root, ctx, kind); break;
      case 'bathroom': {
        room(root, '#e6f2f5', '#c9d4d8', ctx);
        for (let r = 0; r < 8; r++) for (let c = 0; c < 40; c++) sR(root, c * 48 + 2, 356 + r * 48, 44, 44, '#ffffff', { opacity: .5 });
        sR(root, 120, 120, 460, 600, '#bfe3ef'); for (let r = 0; r < 12; r++) for (let c = 0; c < 9; c++) sR(root, 124 + c * 51, 124 + r * 50, 47, 46, '#d6eef6');
        el('line', { x1: 350, y1: 120, x2: 350, y2: 196, stroke: '#9aa8b8', 'stroke-width': 12, 'stroke-linecap': 'round' }, root); sP(root, 'M300 236 Q350 186 400 236 Z', '#b0bec5'); sR(root, 300, 230, 100, 10, '#90a4ae', { rx: 5 });
        sR(root, 110, 704, 480, 36, '#ffffff', { rx: 8, stroke: '#cfd8dc', 'stroke-width': 4 }); sR(root, 576, 110, 14, 620, '#ffffff', { opacity: .9 }); sR(root, 120, 110, 470, 12, '#ffffff', { opacity: .9 });
        sR(root, 1170, 150, 300, 320, '#9aa8b8', { rx: 30 }); sR(root, 1186, 166, 268, 288, '#d8eef6', { rx: 22 }); sP(root, 'M1220 300 L1300 200 M1240 340 L1340 220', 'none', { stroke: '#ffffff', 'stroke-width': 10, 'stroke-linecap': 'round', opacity: .7 });
        sR(root, 1120, 560, 400, 34, '#ffffff', { rx: 10, stroke: '#cfd8dc', 'stroke-width': 4 }); sR(root, 1140, 594, 360, 146, '#90a4ae', { rx: 8 }); sR(root, 1318, 594, 4, 146, '#78909c'); sC(root, 1300, 668, 8, '#cfd8dc'); sC(root, 1340, 668, 8, '#cfd8dc');
        sP(root, 'M1240 560 Q1320 610 1400 560 Z', '#dfe7ea'); sR(root, 1312, 516, 16, 46, '#b0bec5', { rx: 6 }); sR(root, 1312, 516, 40, 12, '#b0bec5', { rx: 6 }); emo(root, '1faa5', 1440, 520, .55);
        sR(root, 1640, 300, 200, 12, '#b0bec5', { rx: 6 }); sR(root, 1656, 310, 168, 240, '#f4a6b7', { rx: 10 }); sR(root, 1656, 470, 168, 14, '#e98aa0'); emo(root, '1fab4', 1790, 650, 1.1); break; }
      case 'hall': {
        const hg = el('linearGradient', { id: 'hl' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#2a1f3d' }, hg); el('stop', { offset: 1, 'stop-color': '#4a2f4f' }, hg);
        sR(root, 0, 0, W, 770, `url(#hl${ctx.uid})`); sR(root, 300, 60, 1320, 710, '#6b2737');
        for (let k = 0; k < 12; k++) sR(root, 300 + k * 110, 60, 50, 710, '#5a1f2e', { opacity: .6 });
        [[0, 1], [W, -1]].forEach(([x0, sd]) => { sP(root, `M${x0} 0 L${x0 + sd * 330} 0 Q${x0 + sd * 250} 380 ${x0 + sd * 300} 770 L${x0} 770 Z`, '#a4161a'); for (let k = 1; k < 4; k++) el('line', { x1: x0 + sd * k * 75, y1: 0, x2: x0 + sd * k * 68, y2: 770, stroke: '#7d1114', 'stroke-width': 8, opacity: .6 }, root); });
        sR(root, 0, 0, W, 54, '#7d1114');
        sR(root, 600, 110, 720, 110, '#ffd166', { rx: 12 }); sR(root, 614, 124, 692, 82, '#13263b', { rx: 8 }); txt(root, 960, 182, 'GRADUATION DAY', 52, 800, '#ffd166', { attrs: { 'letter-spacing': 6 } });
        [[700, 1], [1220, 1]].forEach(([x]) => { sP(root, `M${x - 40} 54 L${x + 40} 54 L${x + 240} 770 L${x - 240} 770 Z`, '#fff3b0', { opacity: .07 }); });
        sR(root, 0, 770, W, 90, '#8b5e3c'); sR(root, 0, 770, W, 8, '#a47148'); for (let k = 0; k < 16; k++) el('line', { x1: k * 128, y1: 778, x2: k * 128 - 30, y2: 860, stroke: '#7a5232', 'stroke-width': 3 }, root);
        sR(root, 0, 860, W, 220, '#3b2618'); sR(root, 0, 860, W, 10, '#2a1a10');
        const pod = el('g', { transform: 'translate(1640,840)' }, root); sP(pod, 'M-80 -190 L80 -190 L64 0 L-64 0 Z', '#6b4226'); sR(pod, -92, -206, 184, 20, '#8b5e3c', { rx: 6 }); sC(pod, 0, -110, 30, '#ffd166'); sC(pod, 0, -110, 20, '#c9a227'); el('line', { x1: 40, y1: -206, x2: 10, y2: -270, stroke: '#2b2d42', 'stroke-width': 6 }, pod); sC(pod, 8, -276, 10, '#2b2d42');
        for (let r = 0; r < 2; r++) for (let c = 0; c < 15; c++) { const x = 40 + c * 132 + (r ? 66 : 0), y = 1010 + r * 60; sP(root, `M${x - 52} ${y + 70} Q${x} ${y - 6} ${x + 52} ${y + 70} Z`, r ? '#1a1226' : '#251a33'); sC(root, x, y - 20, 30, r ? '#1a1226' : '#251a33'); }
        break; }
      case 'home': {
        room(root, '#f3e6cc', '#c8996b', ctx);
        windowPane(root, 720, 150, 480, 340, ctx.night); sR(root, 660, 130, 80, 420, '#e07a5f', { rx: 10 }); sR(root, 1180, 130, 80, 420, '#e07a5f', { rx: 10 }); sR(root, 640, 120, 640, 16, '#8b5e3c', { rx: 8 });
        sR(root, 260, 210, 220, 160, '#8b5e3c', { rx: 6 }); sR(root, 276, 226, 188, 128, '#a8dadc'); sP(root, 'M276 354 L340 270 L390 320 L420 290 L464 354 Z', '#457b9d');
        const so = el('g', { transform: 'translate(1560,0)' }, root); sR(so, -260, 560, 520, 140, '#5c7aa8', { rx: 30 }); sR(so, -280, 620, 560, 120, '#4a6794', { rx: 30 }); sR(so, -300, 600, 70, 150, '#4a6794', { rx: 26 }); sR(so, 230, 600, 70, 150, '#4a6794', { rx: 26 }); sR(so, -240, 740, 20, 30, '#3b2412'); sR(so, 220, 740, 20, 30, '#3b2412');
        el('line', { x1: 1250, y1: 340, x2: 1250, y2: 740, stroke: '#3b2412', 'stroke-width': 8 }, root); sP(root, 'M1200 340 L1300 340 L1275 260 L1225 260 Z', '#ffd8a8'); sC(root, 1250, 340, 70, '#fff3b0', { opacity: .25 });
        emo(root, '1fab4', 120, 640, 1.5); break; }
      case 'kitchen': {
        room(root, '#dff1e8', '#d9c9b0', ctx);
        for (let r = 0; r < 3; r++) for (let c = 0; c < 26; c++) sR(root, c * 48, 420 + r * 48, 44, 44, '#ffffff', { opacity: .55 });
        sR(root, 60, 110, 820, 200, '#7fb7a4', { rx: 10 }); [0, 1, 2, 3].forEach(k => { sR(root, 76 + k * 200, 126, 184, 168, '#8fc7b4', { rx: 8 }); sC(root, 250 + k * 200, 210, 8, '#3b2412'); });
        counter(root, 0, 1240, '#e9e2d0', '#7fb7a4'); windowPane(root, 960, 140, 300, 220, ctx.night);
        sR(root, 1480, 240, 260, 500, '#eef3f5', { rx: 24, stroke: '#c9d3df', 'stroke-width': 6 }); el('line', { x1: 1480, y1: 420, x2: 1740, y2: 420, stroke: '#c9d3df', 'stroke-width': 6 }, root); sR(root, 1500, 300, 12, 80, '#a3b6c9', { rx: 6 }); sR(root, 1500, 450, 12, 120, '#a3b6c9', { rx: 6 });
        emo(root, '1f373', 300, 520, .8); emo(root, '1fad6', 700, 515, .8); break; }
      case 'office': {
        room(root, '#e4ebf2', '#9aa8b8', ctx);
        sR(root, 150, 90, 1620, 420, '#cfe8ff'); [[0, 260], [140, 330], [260, 220], [420, 300], [560, 240], [720, 340], [880, 260], [1040, 320], [1200, 230], [1360, 300], [1500, 260]].forEach(([x, h]) => sR(root, 160 + x, 510 - h, 110, h, '#9cb8d6'));
        for (let k = 0; k <= 4; k++) sR(root, 150 + k * 395, 90, 14, 420, '#ffffff'); sR(root, 150, 90, 1634, 14, '#ffffff'); sR(root, 150, 500, 1634, 14, '#ffffff');
        const desk = x => { sR(root, x, 620, 420, 22, '#8b5e3c', { rx: 6 }); sR(root, x + 20, 642, 16, 100, '#5a3e2b'); sR(root, x + 384, 642, 16, 100, '#5a3e2b'); sR(root, x + 140, 500, 150, 100, '#1b2433', { rx: 8 }); sR(root, x + 152, 512, 126, 76, '#4cc9f0', { rx: 4 }); sR(root, x + 205, 600, 20, 20, '#1b2433'); };
        desk(80); desk(1420); sC(root, 960, 60, 0, 'none'); emo(root, '1fab4', 1340, 660, 1.2); break; }
      case 'cafe': {
        room(root, '#f4d9b4', '#a0704a', ctx);
        sR(root, 200, 130, 560, 320, '#8b5e3c', { rx: 10 }); sR(root, 220, 150, 520, 280, '#2f3e36'); txt(root, 480, 220, 'MENU', 52, 800, '#fdf0d5', { attrs: { 'letter-spacing': 6 } }); [270, 320, 370].forEach((y, k) => { el('line', { x1: 270, y1: y, x2: 560, y2: y, stroke: '#fdf0d5', 'stroke-width': 5, opacity: .7 }, root); sC(root, 660, y, 10, '#fdf0d5', { opacity: .7 }); });
        [600, 960, 1320].forEach(x => { el('line', { x1: x, y1: 0, x2: x, y2: 110, stroke: '#3b2412', 'stroke-width': 4 }, root); sP(root, `M${x - 50} 160 Q${x} 90 ${x + 50} 160 Z`, '#ffd166'); sC(root, x, 165, 40, '#fff3b0', { opacity: .3 }); });
        counter(root, 1150, 770, '#d4a373', '#8b5e3c'); sR(root, 1300, 440, 160, 120, '#6c757d', { rx: 12 }); sR(root, 1340, 470, 80, 40, '#1b2433', { rx: 6 }); emo(root, '2615', 1560, 515, .7);
        sR(root, 680, 650, 200, 16, '#5a3e2b', { rx: 6 }); sR(root, 772, 666, 16, 80, '#5a3e2b'); emo(root, '2615', 780, 615, .5); break; }
      case 'restaurant': {
        room(root, '#7b2d26', '#5a3e2b', ctx); sR(root, 0, 470, W, 270, '#5a1f1a');
        [[360, 110], [960, 110], [1560, 110]].forEach(([x, y]) => { sP(root, `M${x - 150} ${y + 300} V${y + 100} A150 150 0 0 1 ${x + 150} ${y + 100} V${y + 300} Z`, '#ffffff'); sP(root, `M${x - 136} ${y + 290} V${y + 100} A136 136 0 0 1 ${x + 136} ${y + 100} V${y + 290} Z`, '#253f6b'); sC(root, x + 60, y + 90, 26, '#fff3b0'); });
        [[620, 650], [1320, 650]].forEach(([x, y]) => { sP(root, `M${x - 150} ${y} H${x + 150} L${x + 170} ${y + 90} H${x - 170} Z`, '#ffffff'); sR(root, x - 10, y + 90, 20, 0, '#3b2412'); emo(root, '1f35d', x, y - 20, .55); });
        [620, 1320].forEach(x => { el('line', { x1: x, y1: 0, x2: x, y2: 300, stroke: '#2b1a10', 'stroke-width': 3 }, root); sP(root, `M${x - 40} 330 Q${x} 280 ${x + 40} 330 Z`, '#ffd166'); }); break; }
      case 'shop': {
        room(root, '#fdf0d5', '#c9b79c', ctx);
        sR(root, 0, 0, W, 90, '#ffd166'); for (let k = 0; k < 16; k++) sP(root, `M${k * 120} 90 h120 l-20 50 h-80 Z`, k % 2 ? '#ffd166' : '#ffffff');
        [200, 330, 460].forEach((y, k) => shelfRow(root, 120, y, 1000, 12, k * 3));
        counter(root, 1340, 540, '#d4a373', '#8b5e3c'); sR(root, 1520, 470, 140, 90, '#1b2433', { rx: 10 }); sR(root, 1540, 486, 100, 40, '#90be6d', { rx: 4 });
        sR(root, 1400, 200, 300, 120, '#2a9d8f', { rx: 14 }); txt(root, 1550, 278, 'OPEN', 56, 800, '#ffffff', { attrs: { 'letter-spacing': 6 } }); break; }
      case 'supermarket': {
        room(root, '#f4f6f2', '#d7dde2', ctx);
        for (let k = 0; k < 4; k++) sR(root, 100 + k * 460, 40, 300, 18, '#ffffff', { rx: 9, opacity: .9 });
        [[0, 520], [700, 520], [1400, 520]].forEach(([x, w], u) => { sR(root, x + 20, 150, w - 40, 600, '#adb5bd', { rx: 8 }); [170, 300, 430, 560].forEach((y, k) => shelfRow(root, x + 40, y, w - 80, 9, u * 4 + k)); });
        [[350, 'FRUIT'], [1050, 'BAKERY'], [1650, 'DRINKS']].forEach(([x, l]) => { sR(root, x - 110, 70, 220, 60, '#2a9d8f', { rx: 10 }); txt(root, x, 112, l, 30, 800, '#ffffff', { attrs: { 'letter-spacing': 3 } }); });
        emo(root, '1f6d2', 1180, 690, 1.1); break; }
      case 'bank': {
        room(root, '#ece6da', '#b8a99a', ctx);
        sR(root, 0, 90, W, 30, '#d6ccbd'); [180, 620, 1300, 1740].forEach(x => { sR(root, x - 45, 120, 90, 610, '#f7f3ec'); sR(root, x - 60, 110, 120, 24, '#d6ccbd'); sR(root, x - 60, 712, 120, 24, '#d6ccbd'); for (let k = -1; k <= 1; k++) el('line', { x1: x + k * 22, y1: 140, x2: x + k * 22, y2: 700, stroke: '#e2dacb', 'stroke-width': 5 }, root); });
        signBoard(root, 760, 150, 400, 100, 'BANK');
        counter(root, 700, 520, '#8d99ae', '#5c677d'); for (let k = 0; k < 3; k++) { sR(root, 720 + k * 170, 330, 150, 230, '#cfe8ff', { opacity: .55, stroke: '#ffffff', 'stroke-width': 6 }); }
        sC(root, 1520, 420, 130, '#9aa5b1', { stroke: '#6c757d', 'stroke-width': 14 }); sC(root, 1520, 420, 40, '#6c757d'); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; el('line', { x1: 1520, y1: 420, x2: 1520 + Math.cos(a) * 100, y2: 420 + Math.sin(a) * 100, stroke: '#6c757d', 'stroke-width': 10 }, root); } break; }
      case 'hospital': {
        room(root, '#e6f3fa', '#cfdde6', ctx);
        sR(root, 820, 140, 280, 200, '#ffffff', { rx: 20 }); sR(root, 925, 165, 70, 150, '#2a9d8f', { rx: 10 }); sR(root, 885, 205, 150, 70, '#2a9d8f', { rx: 10 });
        el('line', { x1: 1150, y1: 80, x2: 1900, y2: 80, stroke: '#a3b6c9', 'stroke-width': 8 }, root); sP(root, 'M1700 84 Q1740 300 1700 520 Q1760 300 1800 520 Q1840 300 1880 520 V84 Z', '#a8dadc', { opacity: .8 });
        const bed = el('g', {}, root); sR(bed, 1200, 560, 520, 90, '#ffffff', { rx: 20 }); sR(bed, 1200, 640, 520, 40, '#a3b6c9', { rx: 8 }); sR(bed, 1180, 460, 30, 290, '#6c757d', { rx: 10 }); sR(bed, 1710, 520, 30, 230, '#6c757d', { rx: 10 }); sR(bed, 1230, 520, 150, 60, '#f1faee', { rx: 26 }); sR(bed, 1380, 560, 330, 70, '#a8dadc', { rx: 14 });
        sR(root, 260, 220, 260, 180, '#1b2433', { rx: 14 }); sP(root, 'M280 320 H350 L370 270 L395 360 L420 300 L440 320 H500', 'none', { stroke: '#57cc99', 'stroke-width': 6, 'stroke-linejoin': 'round' }); el('line', { x1: 390, y1: 400, x2: 390, y2: 740, stroke: '#6c757d', 'stroke-width': 10 }, root); break; }
      case 'school': {
        room(root, '#fbf1c7', '#c8996b', ctx);
        sR(root, 500, 120, 920, 380, '#8b5e3c', { rx: 12 }); sR(root, 520, 140, 880, 340, '#2d5a3d'); if (!ctx.blank) { txt(root, 960, 260, 'A B C', 80, 800, '#f1faee', { attrs: { opacity: .9 } }); txt(root, 960, 390, '1 + 2 = 3', 64, 700, '#f1faee', { attrs: { opacity: .8 } }); } else sP(root, 'M560 450 q120 -14 240 -4 M1180 180 q90 -8 180 2', 'none', { stroke: '#f1faee', 'stroke-width': 5, opacity: .18, 'stroke-linecap': 'round' }); sR(root, 520, 480, 880, 16, '#d4a373');
        sC(root, 1650, 200, 70, '#ffffff', { stroke: '#2b2d42', 'stroke-width': 8 }); el('line', { x1: 1650, y1: 200, x2: 1650, y2: 155, stroke: '#2b2d42', 'stroke-width': 6 }, root); el('line', { x1: 1650, y1: 200, x2: 1685, y2: 215, stroke: '#2b2d42', 'stroke-width': 6 }, root);
        [[300, 640], [1600, 640]].forEach(([x, y]) => { sR(root, x - 130, y, 260, 20, '#d4a373', { rx: 6 }); sR(root, x - 120, y + 20, 14, 90, '#8b5e3c'); sR(root, x + 106, y + 20, 14, 90, '#8b5e3c'); });
        cardIcon(el('g', { transform: 'translate(1600,588) scale(.75)' }, root), 'globe'); break; }
      case 'airport': {
        room(root, '#dfe9f1', '#b9c6d2', ctx);
        const sky = el('linearGradient', { id: 'as' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#5aa9e6' }, sky); el('stop', { offset: 1, 'stop-color': '#d7efff' }, sky);
        sR(root, 60, 70, 1300, 500, `url(#as${ctx.uid})`); sR(root, 60, 470, 1300, 100, '#8d99ae'); el('line', { x1: 60, y1: 520, x2: 1360, y2: 520, stroke: '#ffffff', 'stroke-width': 6, 'stroke-dasharray': '40 30' }, root);
        const pl = el('g', { transform: 'translate(760,330) scale(2.2) rotate(-12)' }, root); cardIcon(pl, 'plane'); parts.plane = pl;
        for (let k = 0; k <= 5; k++) sR(root, 60 + k * 260, 70, 12, 500, '#ffffff'); sR(root, 60, 70, 1312, 12, '#ffffff');
        sR(root, 1440, 110, 400, 300, '#1b2433', { rx: 12 }); txt(root, 1640, 160, 'DEPARTURES', 32, 800, '#ffd166', { attrs: { 'letter-spacing': 3 } }); for (let k = 0; k < 5; k++) { sR(root, 1470, 190 + k * 42, 200, 24, '#ffd166', { opacity: .7, rx: 3 }); sR(root, 1690, 190 + k * 42, 120, 24, '#a3b6c9', { opacity: .6, rx: 3 }); }
        for (let k = 0; k < 4; k++) { sR(root, 1420 + k * 110, 640, 96, 70, '#457b9d', { rx: 14 }); sR(root, 1430 + k * 110, 600, 76, 50, '#457b9d', { rx: 12 }); } sR(root, 1410, 710, 450, 12, '#6c757d'); break; }
      case 'station': {
        const sky = el('linearGradient', { id: 'ss' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#7cc4e4' }, sky); el('stop', { offset: 1, 'stop-color': '#e9f5fb' }, sky);
        sR(root, 0, 0, W, 740, `url(#ss${ctx.uid})`); sR(root, 0, 0, W, 110, '#46546a'); for (let k = 0; k < 6; k++) sR(root, 120 + k * 340, 110, 26, 630, '#5c677d');
        const tr = el('g', {}, root); parts.train = tr; sR(tr, -40, 360, 1700, 330, '#c1121f', { rx: 40 }); sR(tr, -40, 610, 1700, 30, '#ffd166'); for (let k = 0; k < 8; k++) sR(tr, 40 + k * 200, 410, 140, 130, '#cfe8ff', { rx: 14 }); [200, 600, 1000, 1400].forEach(x => { sC(tr, x, 700, 34, '#2b2d42'); });
        sR(root, 0, 740, W, 340, '#9aa5b1'); sR(root, 0, 740, W, 24, '#ffd166'); el('line', { x1: 0, y1: 800, x2: W, y2: 800, stroke: '#8d99ae', 'stroke-width': 4 }, root);
        sC(root, 1760, 230, 60, '#ffffff', { stroke: '#2b2d42', 'stroke-width': 8 }); el('line', { x1: 1760, y1: 110, x2: 1760, y2: 170, stroke: '#2b2d42', 'stroke-width': 6 }, root); el('line', { x1: 1760, y1: 230, x2: 1760, y2: 195, stroke: '#2b2d42', 'stroke-width': 6 }, root); el('line', { x1: 1760, y1: 230, x2: 1790, y2: 240, stroke: '#2b2d42', 'stroke-width': 6 }, root); break; }
      case 'factory': {
        room(root, '#9aa7b4', '#6c757d', ctx);
        for (let k = 0; k < 6; k++) { sR(root, 80 + k * 310, 80, 220, 150, '#cfe8ff', { opacity: .8 }); el('line', { x1: 190 + k * 310, y1: 80, x2: 190 + k * 310, y2: 230, stroke: '#9aa7b4', 'stroke-width': 8 }, root); }
        sR(root, 0, 280, W, 26, '#5c677d'); sR(root, 1700, 280, 26, 460, '#5c677d'); sC(root, 1713, 293, 26, '#5c677d');
        [[300, 420, 1.6], [470, 470, 1.1]].forEach(([x, y, s]) => cardIcon(el('g', { transform: `translate(${x},${y}) scale(${s})` }, root), 'gear'));
        sR(root, 640, 620, 1060, 40, '#343a40', { rx: 20 }); for (let k = 0; k < 12; k++) sC(root, 670 + k * 90, 640, 14, '#adb5bd'); sR(root, 700, 660, 20, 80, '#343a40'); sR(root, 1620, 660, 20, 80, '#343a40');
        const belt = el('g', {}, root); parts.belt = belt; for (let k = 0; k < 6; k++) { const b = el('g', { transform: `translate(${720 + k * 180},540)` }, belt); sR(b, -45, -10, 90, 80, '#d4a373', { stroke: '#8b5e3c', 'stroke-width': 4, rx: 6 }); el('line', { x1: -45, y1: 20, x2: 45, y2: 20, stroke: '#8b5e3c', 'stroke-width': 4 }, b); }
        for (let k = 0; k < 24; k++) sP(root, `M${k * 80} 1080 l40 -40 h40 l-40 40 Z`, k % 2 ? '#ffd166' : '#2b2d42', { opacity: .7 }); break; }
      case 'farm': {
        const sky = el('linearGradient', { id: 'fs' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs); el('stop', { offset: 0, 'stop-color': '#3fa7d6' }, sky); el('stop', { offset: 1, 'stop-color': '#cdeffd' }, sky);
        sR(root, 0, 0, W, H, `url(#fs${ctx.uid})`); const sun = el('g', { transform: 'translate(300,200)' }, root); sC(sun, 0, 0, 120, '#fff3b0', { opacity: .35 }); sC(sun, 0, 0, 80, '#fff3b0'); parts.sun = sun;
        sP(root, 'M0 620 Q480 540 960 600 T1920 580 V1080 H0 Z', '#95d5b2'); for (let k = 0; k < 8; k++) sP(root, `M0 ${660 + k * 26} Q960 ${600 + k * 30} 1920 ${640 + k * 26}`, 'none', { stroke: k % 2 ? '#e9c46a' : '#b5e48c', 'stroke-width': 10, opacity: .7 });
        sP(root, 'M0 800 Q600 740 1200 790 T1920 780 V1080 H0 Z', '#52b788');
        const barn = el('g', { transform: 'translate(1520,760)' }, root); sR(barn, -190, -260, 380, 260, '#c1121f'); sP(barn, 'M-220 -250 L0 -400 L220 -250 Z', '#8d0801'); sR(barn, -70, -150, 140, 150, '#ffffff'); sP(barn, 'M-70 -150 L70 0 M70 -150 L-70 0', 'none', { stroke: '#c1121f', 'stroke-width': 10 }); sR(barn, -40, -330, 80, 60, '#ffffff');
        for (let k = 0; k < 10; k++) sR(root, 40 + k * 100, 780, 14, 80, '#ffffff'); sR(root, 30, 800, 1000, 12, '#ffffff'); sR(root, 30, 836, 1000, 12, '#ffffff');
        emo(root, '1f404', 700, 720, 1.1); emo(root, '1f69c', 1180, 760, 1); break; }
    }
    // light: lamps glow, corners fall into soft shadow, so the middle (where people stand) reads first
    if (ctx.night && INSIDE.includes(kind) && kind !== 'farm' && kind !== 'station') { el('rect', { width: W, height: H, fill: '#0a1238', opacity: parts.lit ? .08 : .26 }, root); parts.nightBaked = true; } // drawn for night: the room itself is dim, so a later place change keeps the right light
    if (parts.lights) glows(root, ctx, parts.lights, ctx.night ? 1.15 : .8);
    vignette(root, ctx, parts.lit ? (ctx.night ? .55 : .3) : .22);
    return parts;
  }
  /** Night and weather drawn over a place (behind the characters). */
  function skyLayer(g, ctx, night, weather, inside, bg) {
    const root = el('g', {}, g), parts = { root, rain: null };
    if (night) { el('rect', { width: W, height: H, fill: '#0a1238', opacity: inside ? (bg && bg.nightBaked ? 0 : bg && bg.lit ? .08 : .32) : .5 }, root); if (inside && bg && bg.lights && !bg.nightBaked) glows(root, ctx, bg.lights, .9); // lamps still light the room at night
    if (!inside) { const m = el('g', { transform: 'translate(1560,200)' }, root); sC(m, 0, 0, 120, '#fff3b0', { opacity: .15 }); sC(m, 0, 0, 70, '#f8f3d4'); sC(m, 26, -16, 60, '#0a1238', { opacity: .5 }); for (let k = 0; k < 30; k++) sC(root, (k * 397) % W, (k * 131) % 520, 2 + (k % 3), '#ffffff', { opacity: .8 }); } }
    if ((weather === 'rain' || weather === 'snow') && !inside) { if (!night) el('rect', { width: W, height: H, fill: '#5c677d', opacity: inside ? 0 : .28 }, root); const r = el('g', {}, root); parts.rain = r; parts.kind = weather;
      for (let k = 0; k < 90; k++) { const x = (k * 211) % (W + 200) - 100, y = (k * 137) % H; if (weather === 'rain') el('line', { x1: x, y1: y, x2: x - 14, y2: y + 46, stroke: '#cfe8ff', 'stroke-width': 4, opacity: .7, 'stroke-linecap': 'round' }, r); else sC(r, x, y, 5 + (k % 3) * 2, '#ffffff', { opacity: .9 }); } }
    return parts;
  }
  const MOUTH = { happy: y => `M-18 ${y + 22} Q0 ${y + 40} 18 ${y + 22}`, love: y => `M-18 ${y + 22} Q0 ${y + 40} 18 ${y + 22}`, sad: y => `M-16 ${y + 34} Q0 ${y + 20} 16 ${y + 34}`, cry: y => `M-16 ${y + 36} Q0 ${y + 18} 16 ${y + 36}`, angry: y => `M-16 ${y + 32} Q0 ${y + 24} 16 ${y + 32}`, worried: y => `M-16 ${y + 30} q8 -6 16 0 q8 6 16 0`, sleep: y => `M-6 ${y + 28} a6 5 0 1 0 12 0 a6 5 0 1 0 -12 0`, tired: y => `M-14 ${y + 29} Q-7 ${y + 25} 0 ${y + 29} Q7 ${y + 33} 14 ${y + 29}`, confused: y => `M-14 ${y + 28} L14 ${y + 24}`, surprised: y => `M-7 ${y + 28} a7 9 0 1 0 14 0 a7 9 0 1 0 -14 0`, '': y => `M-14 ${y + 27} Q0 ${y + 31} 14 ${y + 27}` };
  function moodSymbol(sym, mood) {
    while (sym.firstChild) sym.removeChild(sym.firstChild);
    if (mood === 'sad' || mood === 'cry') { el('ellipse', { cx: 0, cy: 0, rx: 52, ry: 26, fill: '#8a9bb0' }, sym); el('ellipse', { cx: -26, cy: -14, rx: 28, ry: 22, fill: '#8a9bb0' }, sym); [-22, 0, 22].forEach((x, k) => el('line', { x1: x, y1: 30 + k * 4, x2: x - 6, y2: 50 + k * 4, stroke: '#8ecae6', 'stroke-width': 6, 'stroke-linecap': 'round' }, sym)); }
    else if (mood === 'happy') [[-50, -10, 16], [0, -40, 22], [48, -6, 14]].forEach(([x, y, r]) => el('path', { d: `M${x} ${y - r} L${x + r * .3} ${y - r * .3} L${x + r} ${y} L${x + r * .3} ${y + r * .3} L${x} ${y + r} L${x - r * .3} ${y + r * .3} L${x - r} ${y} L${x - r * .3} ${y - r * .3}Z`, fill: '#ffd166' }, sym));
    else if (mood === 'confused') txt(sym, 0, 20, '?', 96, 800, '#ffd166');
    else if (mood === 'surprised') txt(sym, 0, 20, '!', 96, 800, '#ffd166');
    else if (EMOOD[mood]) { const [f, x, y, s] = EMOOD[mood]; drawEmoji(el('g', { transform: `translate(${x},${y}) scale(${s})` }, sym), f); }
  }
  const EMOOD = { sleep: ['1f4a4', 60, 10, .95], angry: ['1f4a2', 70, 70, .8], worried: ['1f4a6', 72, 80, .7], love: ['1f495', 0, 0, 1], tired: ['1f62e-200d-1f4a8', 70, 50, .75] }, KEEP_MOOD = { sleep: 1, cry: 1, love: 1, tired: 1 };
  const BROWS = { tired: y => `M-30 ${y - 13} L-6 ${y - 18} M30 ${y - 13} L6 ${y - 18}`, angry: y => `M-30 ${y - 22} L-6 ${y - 12} M30 ${y - 22} L6 ${y - 12}`, worried: y => `M-30 ${y - 12} L-6 ${y - 22} M30 ${y - 12} L6 ${y - 22}`, sad: y => `M-30 ${y - 13} L-6 ${y - 19} M30 ${y - 13} L6 ${y - 19}`, cry: y => `M-30 ${y - 12} L-6 ${y - 22} M30 ${y - 12} L6 ${y - 22}` };
  function setBubble(b, text, think, icon) {
    while (b.firstChild) b.removeChild(b.firstChild);
    const ls = text ? wrapWords(text, 36, 440).slice(0, 3) : [], w = text ? Math.min(500, Math.max(160, Math.max(...ls.map(l => l.length)) * 19 + 60)) : 150, h = text ? ls.length * 44 + 40 : 140;
    b._w = w; el('rect', { x: 40, y: -430 - h, width: w, height: h, rx: think ? h / 2.2 : 26, fill: '#ffffff', stroke: '#0d1b2a', 'stroke-width': 4 }, b);
    if (think) [[40, -400, 14], [22, -370, 9]].forEach(([x, y, r]) => el('circle', { cx: x, cy: y, r, fill: '#fff', stroke: '#0d1b2a', 'stroke-width': 4 }, b));
    else el('path', { d: `M70 ${-432} l-30 40 l60 -40`, fill: '#fff', stroke: '#0d1b2a', 'stroke-width': 4, 'stroke-linejoin': 'round' }, b);
    if (text) ls.forEach((l, k) => txt(b, 40 + w / 2, -430 - h + 54 + k * 44, l, 36, 700, '#0d1b2a', { max: w - 30 }));
    else if (icon) cardIcon(el('g', { transform: `translate(${40 + w / 2},${-430 - h / 2}) scale(.75)` }, b), icon);
  }

  const BATH_ACTS = { shower: 350, brush: 1320, wash: 1320 };
  const DO_DUR = { wash: 1.4, work: 1.8, eat: 1.8, drink: 1.3, brush: 1.4, shower: 1.6, dress: 1.3 };
  const DUR = { wake: 1.2, bed: 1.4, wear: .9, clock: .6, table: .8, ontable: .6, lean: .5, reach: .9, shake: 1.4, setting: .1, weather: .1, sky: .1, stroll: 1.6, text: .4, here: .1, walk: 1.3, enter: 1.1, leave: 1, mood: .5, say: .5, think: .5, carry: .5, pay: 1, tick: .5, jump: .6, wave: .6, popup: .35, clear: .3, place: .4, mover: .5, talk: 1.6, meet: 1.1, give: 1.6, point: .9, sit: .5, call: 1.2 };
  const opDur = o => o.k === 'popup' ? DUR.popup * Math.max(1, o.items.length) : o.k === 'do' ? DO_DUR[o.act] || 1.4 : DUR[o.k] || .5;
  const RIDES = { car: '1f697', bike: '1f6b2', scooter: '1f6f4', motorbike: '1f3cd', horse: '1f40e', bus: '1f68c', taxi: '1f695', train: '1f686' };
  /** "Sam: woman" lines -> { sam: 'woman' }. Kinds: the cast kinds, a role word (nurse, cashier...) or an animal. */
  function castOf(lines) {
    const out = {}, sex = {}; (Array.isArray(lines) ? lines : String(lines || '').split(/\n|,(?=\s*[A-Za-z]+\s*[:(-])/)).forEach(l => {
      let tk = '', sx = ''; l = String(l).replace(/^\s*(Dr|Doctor|Nurse|Mr|Mrs|Ms|Miss|Mx|Prof|Professor|Sir|Dame|Lord|Coach)\.?\s+(?=[A-Za-z])/i, (m, t) => { tk = TITLE_KIND[t.toLowerCase()] || ''; sx = TITLE_SEX[t.toLowerCase()] || ''; return ''; });
      if (/\b(male|man|gentleman|he)\b/i.test(String(l).split(/[:(-]/).slice(1).join(' '))) sx = 'm'; else if (/\b(female|woman|lady|she)\b/i.test(String(l).split(/[:(-]/).slice(1).join(' '))) sx = sx || 'f';
      const m = String(l).match(/^\s*([A-Za-z][A-Za-z'-]{0,20})\s*(?::|-|–|\(|is a|is an|the)\s*(?:a |an |the )?([A-Za-z ]{2,30}?)\s*\)?\s*$/); if (!m) return;
      const nm = m[1].toLowerCase(), w = m[2].toLowerCase().trim(); if (ROLE[nm] || /^(robot|agent|ai)$/.test(nm)) return;
      let kind = /robot|agent|\bai\b|bot/.test(w) ? 'robot' : ROLE[w] || (KINDS.includes(w) ? w : '');
      if (!kind && new RegExp('^(' + ANIMALS + ')$').test(w)) { const e = animalPic(w); kind = e ? 'animal:' + e : 'person'; }
      out[nm] = kind || tk || 'person'; if (sx) sex[nm] = sx; });
    Object.defineProperty(out, 'sex', { value: sex, enumerable: false }); /* "Mr Shah: teacher" is a man */
    return out;
  }
  SCENES.act = {
    label: 'Story: type what happens on each line (people, places, popups)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top (optional)' },
      { k: 'acts', per: 'lang', kind: 'acts', label: 'What happens on each line, in plain words' },
      { k: 'cast', per: 'lang', kind: 'lines', label: 'Characters with names (optional), one per line as Name: kind, for example Sam: woman, Raj: shopkeeper, Max: dog. Kinds: person, man, woman, child, older person, worker, doctor, shopkeeper, chef, teacher, adviser (suit and tie), group, robot, or an animal (dog, cat, horse...).' },
      { k: 'backdrop', per: 'data', kind: 'select', options: [['', 'None (plain brand background)'], ['study', 'Cosy room (window view, picture, lamp glow)'], ['meeting', 'Meeting room (city window, lights)'], ['bathroom', 'Bathroom (shower, sink, mirror)'], ['hall', 'Graduation or event hall (stage, banner, audience)'], ['home', 'Home (living room)'], ['kitchen', 'Kitchen'], ['office', 'Office'], ['cafe', 'Cafe'], ['restaurant', 'Restaurant'], ['shop', 'Shop'], ['supermarket', 'Supermarket'], ['bank', 'Bank'], ['hospital', 'Hospital'], ['school', 'School'], ['airport', 'Airport'], ['station', 'Train station'], ['factory', 'Factory'], ['farm', 'Farm'], ['city', 'City street'], ['park', 'Park'], ['beach', 'Beach'], ['mountain', 'Mountains']], label: 'Place (backdrop) for the whole scene. A line can still change it, for example "in the kitchen".' },
      { k: 'sky', per: 'data', kind: 'select', options: [['day', 'Day'], ['night', 'Night']], label: 'Time of day' },
      { k: 'view', per: 'data', kind: 'select', options: [['auto', 'Automatic: side-on when people sit at a desk, reach or hand things over'], ['side', 'Side-on (seen from the side)'], ['front', 'Facing you']], label: 'How people are seen' },
      { k: 'weather', per: 'data', kind: 'select', options: [['', 'Clear'], ['rain', 'Rain'], ['snow', 'Snow']], label: 'Weather' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per beat)' },
    ],
    defaults: { data: { backdrop: '', sky: 'day', weather: '', view: 'auto' }, lang: { heading: '', cast: [], acts: ['show detergent, soap, milk and cheese, then they disappear', 'person visits two shops and looks disappointed, says "Such a hassle"', 'robot comes in, goes to shop 1 then shop 2, ticks, person smiles'], lines: ['Detergent, soap, milk and cheese.', 'Visiting two shops is such a hassle.', 'What if an AI agent did it for us?'] } },
    /** Seconds the actions need when they are played at a natural speed (so steps never have to rush). */
    need(s, lang) { const L = sceneLang(s, lang), lines = (L.lines || []).filter(x => String(x).trim()), st = { cast: castOf(L.cast) }; let t = 0; lines.forEach((x, j) => { t += Math.max(1.4, parseDirection((L.acts || [])[j], st).ops.reduce((a, o) => a + opDur(o), 0) + .5); }); return Math.ceil(t * 2) / 2 + .5; },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading, 175);
      const lines = (S.L.lines || []).filter(x => String(x).trim()), nL = Math.max(1, lines.length), acts = S.L.acts || [];
      const LT = lineTimesOf(S, ctx), real = LT.n > 0, total = real ? ctx.dur : this.base;
      const ls = j => real && LT.st[j] != null ? LT.st[j] : j * total / nL, le = j => real && LT.en[j] != null ? LT.en[j] : (j + 1) * total / nL;
      // 1. read every line, and find the places in order of first mention
      const cast0 = castOf(S.L.cast), st = { cast: cast0, kinds: {}, sex: Object.assign({}, cast0.sex) }, parsed = Array.from({ length: nL }, (_, j) => parseDirection(acts[j], st).ops);
      const places = [], cnt = {}, placeId = pl => { if (!pl) return null; if (pl.key === 'home') { if (!places.find(p => p.id === 'home')) places.unshift({ id: 'home', key: 'home', label: 'Home' }); return 'home'; }
        let n = pl.n; if (n < 0) n = (cnt[pl.key] || 0) + 1; if (!n) n = 1; const id = pl.key + '#' + n; if (!places.find(p => p.id === id)) { places.push({ id, key: pl.key, n, word: pl.word }); cnt[pl.key] = Math.max(cnt[pl.key] || 0, n); } return id; };
      parsed.forEach(ops => ops.forEach(o => { if (o.place) o.pid = placeId(o.place); }));
      const multi = {}; places.forEach(p => { if (p.key !== 'home') multi[p.key] = (multi[p.key] || 0) + 1; });
      places.forEach(p => { if (!p.label) { const nm = !CARD_ICONS.includes(p.key) ? String(p.word || p.key || 'Place').replace(/s$/, '') : p.key; p.label = nm.charAt(0).toUpperCase() + nm.slice(1) + (multi[p.key] > 1 || p.n > 1 ? ' ' + p.n : ''); } });
      const out = places.filter(p => p.id !== 'home'), hasHome = places.some(p => p.id === 'home'), m = out.length;
      out.forEach((p, i) => { p.x = m === 1 ? 1100 : 640 + i * (900 / (m - 1)); }); if (hasHome) places.find(p => p.id === 'home').x = 240;
      const ground = el('rect', { x: 0, y: 840, width: W, height: 240, fill: '#0b1522', opacity: .55 }, g);
      const pg = places.map(p => { const q = el('g', { transform: `translate(${p.x},560)`, opacity: 0 }, g); el('circle', { cx: 0, cy: 0, r: 150, fill: '#ffd166', opacity: .08 }, q); cardIcon(el('g', { transform: 'scale(2.1)' }, q), p.key); const w = Math.max(150, p.label.length * 26 + 50); el('rect', { x: -w / 2, y: 175, width: w, height: 56, rx: 28, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 3 }, q); txt(q, 0, 213, p.label, 34, 700, '#fff', { max: w - 20 }); p.g = q; p.at = 1e9; p.occ = []; return p; });
      // 2. the cast: everyone who is named (or needed) gets a place to stand
      const ids = []; parsed.forEach(ops => ops.forEach(o => [o.a, o.b].forEach(id => { if (id && !ids.includes(id)) ids.push(id); })));
      const SLOTS = [hasHome ? 240 : ids.length === 1 && !places.length ? 760 : ids.length === 2 && !places.length ? 640 : 260, ids.length === 2 && !places.length ? 1280 : 1400, 700, 1100, 480, 1620], free = SLOTS.slice(), act = {};
      ids.forEach((id, i) => { const kind = st.kinds[id] || (id === 'robot' ? 'robot' : 'person'); const slot = kind === 'robot' && !Object.values(act).some(a => a.kind === 'robot') ? 1780 : free.shift() || 960;
        act[id] = { id, kind, sex: (st.sex || {})[id] || '', idx: i, slot, x: slot, vis: 1e9, moves: [], moods: [{ t: 0, mood: '' }], bubbles: [], carry: [], jumps: [], waves: [], points: [], sits: [{ t: 0, on: false }], calls: [], rides: [], reaches: [], leans: [], acts: [], wears: [], lies: [], stretch: [] }; });
      // side-on people for sitting, reaching and handing over; seats either side of the desk
      const VIEW = (S.data || {}).view || 'auto', allOps = parsed.flat(), hasTable = allOps.some(o => o.k === 'table' || o.k === 'ontable');
      const sideIds = new Set(VIEW === 'front' ? [] : ids.filter(id => VIEW === 'side' || hasTable || allOps.some(o => ['table', 'give', 'reach', 'shake', 'lean', 'ontable'].includes(o.k) && (o.a === id || o.b === id))));
      const ZOOM = hasTable ? 1.3 : ids.length && ids.length <= 2 && !places.length && !S.L.heading && !allOps.some(o => o.k === 'popup' && o.items.length > 2) ? 1.35 : 1, SEATS = [{ x: 960 - 282 * ZOOM, face: 1 }, { x: 960 + 282 * ZOOM, face: -1 }, { x: 960 - 520 * ZOOM, face: 1 }, { x: 960 + 520 * ZOOM, face: -1 }]; // at a desk the camera is closer
      allOps.forEach(o => { if (o.k !== 'table' || !act[o.a] || act[o.a].seat) return; const s2 = SEATS.find(q => !q.who); if (!s2) return; s2.who = o.a; Object.assign(act[o.a], { seat: s2, slot: s2.x, x: s2.x }); });
      let tableAt = hasTable ? 1e9 : 1e9, bed = null; const tItems = [];
      const firstT = {}; let cursor = 0; const sets = [], skies = [], weathers = [], texts = [], pops = [], pays = [], ticks = [], movers = [], flyers = [];
      const placeAt = id => places.find(p => p.id === id);
      const standX = (A, p) => { if (!p.occ.includes(A.id)) p.occ.push(A.id); const k = p.occ.indexOf(A.id); if (p.id === 'home') return p.x + 175 + k * 150; const offs = A.kind === 'robot' ? [170, -170, 320, -320] : [-170, 170, -320, 320]; return p.x + offs[k % 4]; };
      const moveTo = (A, t, d, x1, extra) => { A.moves.push(Object.assign({ t0: t, t1: t + d, x0: A.x, x1 }, extra || {})); A.x = x1; A.sits.push({ t, on: false }); };
      const nearX = (A, B) => { const side = A.x <= B.x ? -1 : 1; let x = B.x + side * 210; if (x < 140 || x > 1780) x = B.x - side * 210; return Math.max(140, Math.min(1780, x)); };
      const appear = (A, t, k) => { if (A.vis <= t) return 0; A.vis = t; if (t < .3 && A.kind !== 'robot') return 0; const fromR = A.slot > 960; A.moves.push({ t0: t, t1: t + .9 * k, x0: fromR ? 2150 : -230, x1: A.slot }); A.x = A.slot; return .9 * k; };
      // 3. lay the steps out in time: one after another, in the order written; a line that has more to do than time runs on into the next
      parsed.forEach((ops, j) => {
        const a0 = ls(j) + .15, a1 = le(j) - .1; let t = Math.max(a0, cursor); const need = ops.reduce((s, o) => s + opDur(o), 0), k = need > 0 ? Math.max(.6, Math.min(1, (a1 - t) * .92 / need)) : 1;
        ops.forEach((o, oi) => { const d = opDur(o) * k, A = o.a ? act[o.a] : null, B = o.b ? act[o.b] : null;
          if (A && A.autoBack && !(o.k === 'do' && BATH_ACTS[o.act]) && o.k !== 'mood') { sets.push({ t, kind: A.autoBack }); A.moves.push({ t0: t, t1: t, x0: A.preX, x1: A.preX }); A.x = A.preX; A.autoBack = null; } /* washed: back where they were */
          if (A && A.vis > t && o.k !== 'enter') t += appear(A, t, k); if (B && B.vis > t) t += appear(B, t, k) * .5;
          if (o.k === 'walk' && A) { const p = placeAt(o.pid); if (p) { if (p.at > t) p.at = t; const dd = o.fast ? d * .65 : d; moveTo(A, t, dd, standX(A, p), { ride: o.ride, fast: o.fast }); if (o.ride) A.rides.push({ t0: t, t1: t + dd + .4, kind: o.ride }); A.at = p; } }
          else if (o.k === 'enter' && A) { A.vis = Math.min(A.vis, t); const fromR = A.slot > 960; A.moves.push({ t0: t, t1: t + d, x0: fromR ? 2150 : -230, x1: A.slot }); A.x = A.slot; }
          else if (o.k === 'leave' && A) { moveTo(A, t, d, A.x > 960 ? 2250 : -260); }
          else if (o.k === 'mood' && A) A.moods.push({ t, mood: o.mood });
          else if ((o.k === 'say' || o.k === 'think') && A) A.bubbles.push({ t0: t, t1: Math.max(t + 1.4, a1), text: o.text || '', think: o.k === 'think', icon: o.icon });
          else if (o.k === 'carry' && A) A.carry.push({ t, icon: o.icon, label: o.label });
          else if (o.k === 'jump' && A) { if (o.rep) for (let q = t; q < Math.max(t + .1, a1 - .6); q += .75) A.jumps.push(q); else A.jumps.push(t); }
          else if (o.k === 'wave' && A) A.waves.push([t, Math.max(1.2, Math.min(3, a1 - t))]);
          else if (o.k === 'point' && A) A.points.push([t, Math.max(1, Math.min(2.6, a1 - t))]);
          else if (o.k === 'sit' && A) A.sits.push({ t, on: true });
          else if (o.k === 'call' && A) { const t1 = Math.max(t + 1.6, a1); A.calls.push([t, t1]); if (B) B.calls.push([t + .3, t1]); }
          else if ((o.k === 'meet' || o.k === 'talk' || o.k === 'give') && A && B) {
            let tt = t; if (o.k === 'give' && !(A.carry.length && A.carry[A.carry.length - 1].icon === o.icon)) A.carry.push({ t: tt, icon: o.icon, label: o.label });
            if (!(A.seat && B.seat) && (Math.abs(A.x - B.x) > 300 || o.k === 'meet')) { const dd = Math.min(1.1, d * .55); moveTo(A, tt, dd, nearX(A, B), { fast: o.fast }); tt += dd; }
            if (o.k === 'talk') { A.bubbles.push({ t0: tt, t1: Math.max(tt + 1.6, a1), text: o.text || '…', think: false }); if (!o.text) B.bubbles.push({ t0: tt + .8, t1: Math.max(tt + 2, a1), text: '…', think: false }); }
            if (o.k === 'give') { flyers.push({ t0: tt, t1: tt + .6, A, B, icon: o.icon, label: o.label }); A.reaches.push([tt - .35, tt + .45]); B.reaches.push([tt + .1, tt + .8]); A.carry.push({ t: tt, icon: null }); B.carry.push({ t: tt + .6, icon: o.icon, label: o.label }); B.moods.push({ t: tt + .7, mood: 'happy' }); } }
          else if (o.k === 'table' && A) { tableAt = Math.min(tableAt, t); const s2 = A.seat; if (s2) { if (Math.abs(A.x - s2.x) > 5) { const dd = Math.min(1.2, d); moveTo(A, t, dd, s2.x); A.sits.push({ t: t + dd, on: true }); } else A.sits.push({ t, on: true }); } }
          else if (o.k === 'ontable') { tableAt = Math.min(tableAt, t); tItems.push({ t, icon: o.icon, label: o.label, price: o.price }); if (A) A.reaches.push([t - .15, t + .55]); }
          else if (o.k === 'do' && A && BATH_ACTS[o.act]) { const cur = sets.length ? sets[sets.length - 1].kind : (S.data || {}).backdrop, spot = BATH_ACTS[o.act] * (ZOOM > 1 ? 1 : 1);
            if (cur !== 'bathroom') { sets.push({ t: !sets.length && j === 0 && t < ls(0) + .4 ? 0 : t, kind: 'bathroom' }); A.carry.push({ t, icon: null }); if (cur) { A.autoBack = cur; A.preX = A.x; } A.moves.push({ t0: t, t1: t, x0: spot, x1: spot }); A.x = spot; A.sits.push({ t, on: false }); }
            else if (Math.abs(A.x - spot) > 5) { const dd = Math.min(.9, d * .4); moveTo(A, t, dd, spot); }
            const lastOp = !ops.slice(oi + 1).some(o2 => o2.a === o.a && o2.k !== 'mood'), cut = A.moves.length && A.moves[A.moves.length - 1].t0 === t && A.moves[A.moves.length - 1].t1 === t && t > .1; A.acts.push({ t0: cut ? t + .45 : t, t1: lastOp ? Math.max(t + d, a1) : t + d, act: o.act, icon: o.icon, inBath: 1 }); } /* after a cut, start once the bathroom has faded in */
          else if (o.k === 'do' && A) { const lastOp = !ops.slice(oi + 1).some(o2 => o2.a === o.a && o2.k !== 'mood'), t1 = lastOp ? Math.max(t + d, a1) : t + d, cur = sets.length ? sets[sets.length - 1].kind : (S.data || {}).backdrop;
            const icon = o.act !== 'work' ? o.icon : ['factory', 'farm', 'station'].includes(cur) || A.kind === 'worker' ? 'wrench' : ['kitchen', 'restaurant', 'cafe'].includes(cur) || A.kind === 'chef' ? 'pan' : 'laptop';
            A.acts.push({ t0: t, t1, act: o.act, icon, hard: o.hard }); if (o.wear) A.wears.push({ t: t1 - .25, kind: o.wear }); }
          else if (o.k === 'wear' && A) A.wears.push({ t: t + .2, kind: o.outfit });
          else if (o.k === 'bed' && A) { const cur = sets.length ? sets[sets.length - 1].kind : (S.data || {}).backdrop; if (cur && !['home', 'hospital', 'study'].includes(cur)) { const ls2 = sets[sets.length - 1]; if (ls2 && Math.abs(ls2.t - t) < .05) ls2.kind = 'home'; else sets.push({ t: !sets.length && j === 0 && t < ls(0) + .4 ? 0 : t, kind: 'home' }); } /* a bed is at home */ const bx = Math.max(540, Math.min(1500, A.x)); A.carry.push({ t, icon: null }); if (!bed) bed = { t, x: bx, kind: sets.length ? sets[sets.length - 1].kind : (S.data || {}).backdrop }; const tx = bed.x - 10 * ZOOM; if (Math.abs(A.x - tx) > 5) { const dd = Math.min(1, d * .55); moveTo(A, t, dd, tx); A.lies.push({ t: t + dd, on: true }); } else { A.sits.push({ t, on: false }); A.lies.push({ t, on: true }); } }
          else if (o.k === 'wake' && A) { if (!A.lies.length && !A.moves.length && t < ls(0) + 1) { bed = bed || { t: 0, x: Math.max(540, Math.min(1500, A.x)), kind: sets.length ? sets[sets.length - 1].kind : (S.data || {}).backdrop }; bed.t = 0; A.x = bed.x - 10 * ZOOM; A.slot = A.x; A.lies.push({ t: 0, on: true }); A.moods.push({ t: 0, mood: 'sleep' }); } const tw = t + (A.lies.length === 1 && A.lies[0].t === 0 ? d * .45 : 0); /* seen in bed for a moment first */ if (A.lies.length && A.lies[A.lies.length - 1].on) A.lies.push({ t: tw, on: false }); A.moods.push({ t: tw, mood: '' }); A.stretch.push([tw + .45, t + d + .3]); }
          else if (o.k === 'clock') pops.push({ t0: t, step: DUR.popup * k, t1: a1 + .1, items: [{ icon: 'clock', label: o.label || '', ring: o.ring }] });
          else if (o.k === 'lean' && A) A.leans.push({ t, a: o.back ? -10 : 14 });
          else if (o.k === 'reach' && A) A.reaches.push([t, t + Math.max(d, Math.min(2.2, a1 - t))]);
          else if (o.k === 'shake' && A) { let tt = t; if (B && !(A.seat && B.seat) && Math.abs(A.x - B.x) > 240) { const dd = Math.min(1.1, d * .5), sd = A.x <= B.x ? -1 : 1; moveTo(A, t, dd, Math.max(140, Math.min(1780, B.x + sd * 190))); tt += dd; } A.reaches.push([tt, tt + .95, 1]); A.moods.push({ t: tt + .5, mood: 'happy' }); if (B) { B.reaches.push([tt, tt + .95, 1]); B.moods.push({ t: tt + .5, mood: 'happy' }); } }
          else if (o.k === 'pay' && A) { const p = A.at || out[out.length - 1]; if (p) { pays.push({ t0: t, t1: t + d * .8, A, p }); ticks.push({ t: t + d * .8, x: p.x + 110, y: 400 }); } else { const x = A.x + (A.x > 1000 ? -300 : 300); pays.push({ t0: t, t1: t + d * .8, A, p: { x } }); ticks.push({ t: t + d * .8, x, y: 440 }); } }
          else if (o.k === 'tick') { const p = A && A.at; ticks.push({ t, x: p ? p.x + 110 : A ? A.x + 70 : 960, y: p ? 400 : A ? 480 : 520, big: !A }); }
          else if (o.k === 'mover') movers.push({ t0: t, t1: t + Math.max(1.6, a1 - t + .2), icon: o.icon, fly: o.fly, fast: o.fast });
          else if (o.k === 'setting') { if (!sets.length || sets[sets.length - 1].kind !== o.kind) { sets.push({ t: !sets.length && j === 0 ? 0 : t, kind: o.kind }); if (t > 1) Object.values(act).forEach(B => { B.carry.push({ t, icon: null }); }); /* somewhere else now: hands are empty */ } }
          else if (o.k === 'sky') skies.push({ t: skies.length ? t : (j === 0 ? 0 : t), kind: o.kind });
          else if (o.k === 'weather') weathers.push({ t: j === 0 && !weathers.length ? 0 : t, kind: o.kind });
          else if (o.k === 'stroll' && A) { const dir = A.x > 1300 ? -1 : 1, x1 = Math.max(160, Math.min(1760, A.x + dir * (o.fast || o.ride ? 1100 : 700))), lastOp = oi === ops.length - 1, dd = lastOp ? Math.max(d, (a1 - t) * .9) : d * (o.fast ? .7 : 1); moveTo(A, t, dd, x1, { ride: o.ride, fast: o.fast }); if (o.ride) A.rides.push({ t0: t, t1: t + dd + .4, kind: o.ride }); }
          else if (o.k === 'here' && A) { /* on stage from now on */ }
          else if (o.k === 'text') texts.push({ t0: t, t1: a1 + .1, text: o.text });
          else if (o.k === 'popup') pops.push({ t0: t, step: DUR.popup * k, t1: o.go ? a1 + .1 : 1e9, items: o.items });
          else if (o.k === 'clear') pops.forEach(q => { if (q.t1 > t) q.t1 = t + .3; });
          else if (o.k === 'place') { const p = placeAt(o.pid); if (p && p.at > t) p.at = t; }
          t += d; });
        cursor = t;
      });
      // the scene's own place, time of day and weather (a line can change them)
      const D = S.data || {}; if (D.backdrop && BACKDROPS.includes(D.backdrop) && !(sets.length && sets[0].t === 0)) sets.unshift({ t: 0, kind: D.backdrop }); else if (sets.length) sets[0].t = 0; /* no place chosen: the first one named is there from the start */
      if (D.sky === 'night' && !(skies.length && skies[0].t === 0)) skies.unshift({ t: 0, kind: 'night' });
      if ((D.weather === 'rain' || D.weather === 'snow') && !(weathers.length && weathers[0].t === 0)) weathers.unshift({ t: 0, kind: D.weather });
      pg.forEach(p => { if (p.at === 1e9 && p.id === 'home') p.at = 0; });
      const solo = !ids.length;
      // 4. draw: places behind, then night/weather, popups, the cast, cards and ticks
      const popG = pops.map(q => { const n = q.items.length, sc = solo ? (n > 3 ? 1.3 : 1.7) : 1, sp = Math.min(solo ? 440 : 260, 1500 / Math.max(1, n)), y = solo ? (S.L.heading ? 540 : 490) : (S.L.heading ? 330 : 270); return q.items.map((it, i) => { const e = el('g', { opacity: 0 }, g), inn = el('g', { transform: `scale(${sc})` }, e);
        let hands = null; if (it.icon === 'clock') { el('circle', { cx: 0, cy: 0, r: 86, fill: '#fffdf5', stroke: '#13263b', 'stroke-width': 10 }, inn); for (let k = 0; k < 12; k++) { const a = k * 30 * RAD; el('line', { x1: Math.sin(a) * 62, y1: -Math.cos(a) * 62, x2: Math.sin(a) * 74, y2: -Math.cos(a) * 74, stroke: '#13263b', 'stroke-width': k % 3 ? 4 : 8, 'stroke-linecap': 'round' }, inn); } hands = [el('line', { x1: 0, y1: 8, x2: 0, y2: -38, stroke: '#13263b', 'stroke-width': 10, 'stroke-linecap': 'round' }, inn), el('line', { x1: 0, y1: 10, x2: 0, y2: -60, stroke: '#e63946', 'stroke-width': 6, 'stroke-linecap': 'round' }, inn)]; sC(inn, 0, 0, 9, '#13263b'); if (it.label) { const w = Math.max(140, it.label.length * 22 + 44); el('rect', { x: -w / 2, y: 102, width: w, height: 52, rx: 26, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 3 }, inn); txt(inn, 0, 138, it.label, 32, 800, '#fff', { max: w - 16 }); } }
        else if (it.icon === 'item') { const w = Math.min(1600 / sc / Math.max(1, n) - 20, Math.max(180, String(it.label).length * 25 + 70)); el('rect', { x: -w / 2, y: -56, width: w, height: 112, rx: 56, fill: '#13263b', stroke: '#ffd166', 'stroke-width': 4 }, inn); txt(inn, 0, 15, it.label, 44, 800, '#ffd166', { max: w - 40 }); }
        else { el('circle', { cx: 0, cy: 0, r: 82, fill: '#13263b', stroke: '#ffd166', 'stroke-width': 4 }, inn); cardIcon(el('g', { transform: 'scale(.85)' }, inn), it.icon); const w = Math.max(120, it.label.length * 20 + 40); el('rect', { x: -w / 2, y: 92, width: w, height: 46, rx: 23, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 2 }, inn); txt(inn, 0, 124, it.label, 28, 700, '#fff', { max: w - 16 }); }
        return { e, inn, sc, hands, ring: it.ring, x: 960 + (i - (n - 1) / 2) * sp, y, a: q.t0 + i * q.step, b: q.t1 }; }); }).flat();
      const moverG = movers.map(q => { const e = el('g', { opacity: 0 }, g); cardIcon(el('g', { transform: 'scale(1.7)' }, e), q.icon); return Object.assign(q, { e }); });
      const tableG = tableAt < 1e9 ? drawTable(g, ['restaurant', 'cafe', 'kitchen', 'home'].includes((sets.filter(q => q.t <= tableAt + .05).pop() || {}).kind)) : null; if (tableG) tableG.setAttribute('transform', `translate(960,840) scale(${ZOOM}) translate(-960,-840)`); tItems.forEach((it, i) => Object.assign(it, { e: tableItem(g, it), x: 960 + (i - (tItems.length - 1) / 2) * 170 * ZOOM, y: 840 - 140 * ZOOM }));
      const bedG = bed ? drawBed(g, bed.x, ZOOM) : null;
      const actors = ids.map(id => Object.assign(act[id], { d: drawActor(g, act[id].kind, act[id].idx, sideIds.has(id), act[id].sex) })); if (ZOOM !== 1) actors.forEach(A => { A.d.sc *= ZOOM; });
      const blanket = bed ? drawBlanket(g, bed.x, ZOOM) : null, endOf = t0 => (sets.find(q => q.t > t0 + .05) || { t: 1e9 }).t, kindAt = tt => (sets.filter(q => q.t <= tt + .001).pop() || sets[0] || {}).kind, tableKind = kindAt(tableAt);
      actors.forEach(A => { A.d.prop = el('g', {}, A.d.g); A.acts.forEach(q => { q.e = actProp(A.d.prop, q); }); if (A.wears.length) { A.spark = el('g', { opacity: 0 }, A.d.prop); drawEmoji(el('g', { transform: 'translate(70,-250) scale(.8)' }, A.spark), '2728'); } });
      actors.forEach(A => { const lastRide = {}; A.rides.forEach(r => { if (!lastRide[r.kind]) { lastRide[r.kind] = el('g', {}, A.d.ride); if (r.kind === 'car') cardIcon(el('g', { transform: 'translate(0,-50) scale(1.9)' }, lastRide[r.kind]), 'car'); else drawEmoji(el('g', { transform: `translate(0,${r.kind === 'bike' || r.kind === 'scooter' || r.kind === 'motorbike' || r.kind === 'horse' ? -40 : -70}) scale(${r.kind === 'bus' || r.kind === 'train' ? 2.2 : 1.4})` }, lastRide[r.kind]), RIDES[r.kind] || RIDES.car); } r.g = lastRide[r.kind]; }); });
      const payG = pays.map(q => { const e = el('g', { opacity: 0 }, g); cardIcon(el('g', { transform: 'scale(.55)' }, e), 'card'); return Object.assign(q, { e }); });
      const tickG = ticks.map(q => { const e = el('g', { opacity: 0 }, g); cardIcon(el('g', { transform: `scale(${q.big ? 1.6 : .7})` }, e), 'tick'); return Object.assign(q, { e }); });
      const flyG = flyers.map(q => { const e = el('g', { opacity: 0 }, g); cardIcon(el('g', { transform: 'scale(.8)' }, e), q.icon || 'item'); return Object.assign(q, { e }); });
      actors.forEach(A => { A.lastMood = null; A.lastBub = null; A.lastCarry = null; });
      const nightAt = tt => { let n = false; skies.slice().sort((a, b) => a.t - b.t).forEach(s2 => { if (s2.t <= tt + .05) n = s2.kind === 'night'; }); return n; };
      const setG = []; sets.slice(0, 5).forEach((q, k) => { let gk = setG.find(x => x.kind === q.kind); if (!gk) { const holder = el('g', { opacity: 0 }, g); g.insertBefore(holder, g.childNodes[2] || ground); /* behind the brand name (middleBg draws background, dots, brand) */ const bg = scenery(holder, { uid: ctx.uid + 's' + k, defs: ctx.defs, night: nightAt(q.t), blank: parsed.some(L => L.some(o => o.k === 'popup')) }, q.kind); /* pictures pop up on a clean board */ gk = { kind: q.kind, holder, bg }; setG.push(gk); } q.gk = gk; });
      if (setG.length) ground.setAttribute('opacity', 0);
      const setEnd = (() => { let lastH = null; for (const n of g.childNodes) if (setG.some(x => x.holder === n)) lastH = n; return lastH ? lastH.nextSibling : null; })(); /* the first thing above every place */
      const skyLast = setG.length ? setEnd : g.childNodes[2]; let shownSet = null;
      const skyKinds = []; [...skies.map(s => ({ t: s.t, night: s.kind === 'night', w: null })), ...weathers.map(w => ({ t: w.t, night: null, w: w.kind }))].sort((a, b) => a.t - b.t).reduce((cur, ch) => { const nx = { t: ch.t, night: ch.night == null ? cur.night : ch.night, w: ch.w == null ? cur.w : (ch.w === 'clear' ? '' : ch.w) }; skyKinds.push(nx); return nx; }, { night: false, w: '' });
      const skyG = skyKinds.filter(q => q.night || q.w).slice(0, 4).map(q => { const holder = el('g', { opacity: 0 }, g); g.insertBefore(holder, skyLast || ground); const cs = sets.filter(s => s.t <= q.t).pop() || {}, inside = cs.kind; return Object.assign(q, { holder, parts: skyLayer(holder, ctx, q.night, q.w, INSIDE.includes(inside) && !['farm', 'station'].includes(inside), cs.gk && cs.gk.bg) }); });
      const textG = texts.map(q => { const e = el('g', { opacity: 0 }, g), ls = wrapWords(q.text, 100, 1640).slice(0, 3), y0 = 540 - (ls.length - 1) * 60; ls.forEach((l, k) => txt(e, 0, y0 + k * 120 - 540, l, 100, 800, '#fff6dc', { max: 1700, attrs: { stroke: '#0b1522', 'stroke-width': 6, 'paint-order': 'stroke' } })); return Object.assign(q, { e }); });
      const hideAt = t => texts.reduce((h, q) => Math.max(h, ease(prog(t, q.t0 - .05, q.t0 + .3)) * (1 - ease(prog(t, q.t1, q.t1 + .3)))), 0);
      const handXY = A => A.d.side && A.hx != null ? { x: A.hx, y: A.hy } : ({ x: A.cx + 64 * A.d.sc, y: (A.cy || 840) - 118 * A.d.sc });
      return u => {
        const t = real ? u * ctx.dur : u * this.base, hd = hideAt(t), sh = 1 - hd;
        if (setG.length) { const cur = sets.filter(q => q.gk && q.t <= t).pop() || sets.find(q => q.gk), ci = sets.indexOf(cur), prv = ci > 0 ? sets[ci - 1].gk : null, fin = cur ? ease(prog(t, cur.t, cur.t + .6)) : 1;
          if (cur && cur.gk !== shownSet) { shownSet = cur.gk; g.insertBefore(cur.gk.holder, (skyG[0] && skyG[0].holder) || setEnd); } /* the new place fades in over the old one, never through the dark */
          setG.forEach(x => { const on = cur && cur.gk === x, f = on ? fin : x === prv && fin < 1 ? 1 : 0; x.holder.setAttribute('opacity', (cur && cur.t === 0 && on ? 1 : f).toFixed(3)); if (x.bg.clouds) x.bg.clouds.setAttribute('transform', `translate(${(-60 * u).toFixed(1)},0)`); if (x.bg.waves) x.bg.waves.setAttribute('transform', `translate(${(Math.sin(t * 1.3) * 30).toFixed(1)},0)`); if (x.bg.belt) x.bg.belt.setAttribute('transform', `translate(${((t * 90) % 180).toFixed(1)},0)`); if (x.bg.plane) x.bg.plane.setAttribute('transform', `translate(${(760 + ((t * 60) % 900) - 300).toFixed(1)},${(330 - ((t * 25) % 375) * .4).toFixed(1)}) scale(2.2) rotate(-12)`); }); }
        { const cur = skyG.filter(q => q.t <= t).pop(); skyG.forEach(q => { const on = q === cur; q.holder.setAttribute('opacity', on ? (q.t === 0 ? 1 : ease(prog(t, q.t, q.t + .8))).toFixed(3) : 0); if (on && q.parts.rain) q.parts.rain.setAttribute('transform', `translate(${q.parts.kind === 'rain' ? ((t * 180) % 211).toFixed(1) * -.3 : (Math.sin(t) * 20).toFixed(1)},${((t * (q.parts.kind === 'rain' ? 900 : 120)) % 137).toFixed(1)})`); }); }
        head.setAttribute('opacity', ease(prog(t, 0, .5)));
        textG.forEach(q => { const f = prog(t, q.t0, q.t0 + .5), op = (t < q.t0 ? 0 : ease(Math.min(1, f * 2))) * (1 - ease(prog(t, q.t1, q.t1 + .3))); q.e.setAttribute('opacity', op.toFixed(3)); q.e.setAttribute('transform', `translate(960,540) scale(${(t < q.t0 ? .8 : lerp(.8, 1, backOut(f))).toFixed(3)})`); });
        pg.forEach(p => { const f = prog(t, p.at, p.at + .5); p.g.setAttribute('opacity', (ease(Math.min(1, f * 2)) * sh).toFixed(3)); p.g.setAttribute('transform', `translate(${p.x},560) scale(${(t < p.at ? 0 : Math.max(.01, backOut(f))).toFixed(3)})`); });
        popG.forEach(o => { const f = prog(t, o.a, o.a + .45), gone = 1 - ease(prog(t, o.b, o.b + .35)); o.e.setAttribute('opacity', (t < o.a ? 0 : ease(Math.min(1, f * 2)) * gone * sh).toFixed(3)); o.e.setAttribute('transform', `translate(${o.x},${(o.y + Math.sin(t * 2 + o.x) * 5).toFixed(1)}) scale(${Math.max(.01, backOut(f)).toFixed(3)})`); if (o.hands) { const run = Math.max(0, t - o.a); o.hands[0].setAttribute('transform', `rotate(${(run * 50).toFixed(1)})`); o.hands[1].setAttribute('transform', `rotate(${(run * 600).toFixed(1)})`); if (o.ring) o.inn.setAttribute('transform', `scale(${o.sc}) rotate(${(Math.sin(t * 40) * 7).toFixed(1)})`); } });
        actors.forEach(A => { const d = A.d;
          if (t < A.vis || sh <= .001) { d.g.setAttribute('opacity', 0); if (t < A.vis) return; } else d.g.setAttribute('opacity', sh.toFixed(3));
          let x = A.moves.length ? A.moves[0].x0 : A.slot, walking = 0, fast = 0, ride = null; A.moves.forEach(mv => { if (t >= mv.t1) x = mv.x1; else if (t >= mv.t0) { x = lerp(mv.x0, mv.x1, ease(prog(t, mv.t0, mv.t1))); walking = 1; fast = mv.fast ? 1 : 0; } });
          const rd = A.rides.find(r => t >= r.t0 - .2 && t < r.t1); A.rides.forEach(r => { if (r.g) r.g.setAttribute('opacity', r === rd ? 1 : 0); }); d.ride.setAttribute('opacity', rd ? 1 : 0); if (rd) { ride = rd.kind; walking = 0; }
          const sit = (A.sits.filter(q => q.t <= t).pop() || {}).on && !walking && !ride;
          let y = 840; A.jumps.forEach(jt => { const f = prog(t, jt, jt + .6); if (f > 0 && f < 1) y -= Math.sin(Math.PI * f) * 90; });
          if (ride === 'bus' || ride === 'train') y -= 20; else if (ride) y -= 30;
          const ph = walking ? Math.sin(t * (fast ? 18 : 11)) : 0, legA = ride ? 0 : ph * (fast ? 32 : 22);
          d.legs.forEach(l => l.setAttribute('transform', sit ? `translate(0,-95) scale(1,.45) translate(0,95)` : `rotate(${(legA * l._s).toFixed(1)} ${l._px} -95)`));
          let wv = 0; A.waves.forEach(([wt, wd]) => { const f = prog(t, wt, wt + wd); if (f > 0 && f < 1) wv = Math.sin(f * Math.PI * 6 * wd / 1.2) * 30 - 60; });
          const pt = A.points.some(([p0, pd]) => t >= p0 && t < p0 + pd), call = A.calls.some(([c0, c1]) => t >= c0 && t < c1 + .2);
          const ac = A.acts.find(q => t >= q.t0 && t < q.t1), stz = A.stretch.some(([s0, s1]) => t >= s0 && t < s1), lq = A.lies.filter(q => q.t <= t).pop(), lf = lq ? (lq.on ? ease(prog(t, lq.t, lq.t + .5)) : 1 - ease(prog(t, lq.t, lq.t + .5))) : 0; A.lf = lf; A.sitNow = sit;
          const AV = stz ? [-165, 165] : ac ? actArms(ac, t) : null;
          d.arms.forEach(l => { const a = AV ? (l._s > 0 ? AV[0] : AV[1]) : l._s > 0 ? (call ? -150 : pt ? -95 : wv || -ph * 18) : ph * 18; l.setAttribute('transform', `rotate(${a.toFixed(1)} ${l._px} -190)`); });
          { const wq = A.wears.filter(q => q.t <= t).pop(), wk = wq ? wq.kind : ''; if (wk !== A.lastWear) { A.lastWear = wk; if (d.dress) d.dress(wk); } if (A.spark) { const sp = A.wears.reduce((m, q) => Math.max(m, t >= q.t - .3 && t < q.t + .6 ? Math.sin(Math.PI * prog(t, q.t - .3, q.t + .6)) : 0), 0); A.spark.setAttribute('opacity', sp.toFixed(3)); A.spark.setAttribute('transform', `scale(${(.7 + sp * .5).toFixed(3)})`); } }
          const mood = A.moods.filter(q => q.t <= t).pop() || { mood: '', t: 0 };
          if (A.lastMood !== mood) { A.lastMood = mood; const MO = d.side ? SIDE_MOUTH : MOUTH, BR = d.side ? SIDE_BROW : BROWS; d.mouths.forEach(mo => mo.setAttribute('d', (MO[mood.mood] || MO[''])(d.fy))); moodSymbol(d.sym, mood.mood);
            d.eyes.forEach(e => { if (mood.mood === 'sleep' || mood.mood === 'tired') e.setAttribute('transform', `translate(0,${d.fy}) scale(1,${mood.mood === 'sleep' ? .18 : .45}) translate(0,${-d.fy})`); else e.removeAttribute('transform'); });
            d.brows.forEach(b => b.setAttribute('d', BR[mood.mood] ? BR[mood.mood](d.fy) : '')); d.tears.forEach(tg => tg.setAttribute('opacity', mood.mood === 'cry' ? 1 : 0)); }
          const sf = mood.mood ? ease(prog(t, mood.t, mood.t + .3)) * (KEEP_MOOD[mood.mood] ? 1 : 1 - ease(prog(t, mood.t + 2.6, mood.t + 3))) : 0; d.sym.setAttribute('opacity', sf.toFixed(3)); d.sym.setAttribute('transform', `translate(0,${(d.top - 62 + Math.sin(t * 3) * 6 - (mood.mood === 'sleep' ? ((t * .6) % 1) * 30 : 0)).toFixed(1)})`);
          if (mood.mood === 'cry') d.drops.forEach((p, k) => { const f = (t * 1.1 + k * .5) % 1; p.setAttribute('transform', `translate(0,${(f * 38).toFixed(1)})`); p.setAttribute('opacity', Math.min(1, (1 - f) * 2.5).toFixed(2)); });
          const droop = mood.mood === 'sad' || mood.mood === 'cry' ? ease(prog(t, mood.t, mood.t + .4)) : mood.mood === 'tired' ? ease(prog(t, mood.t, mood.t + .5)) * (1.1 + Math.sin(t * 1.6) * .15) : mood.mood === 'sleep' ? ease(prog(t, mood.t, mood.t + .6)) * (1.4 + Math.sin(t * 2) * .2) : 0;
          d.chair.setAttribute('opacity', sit && !d.animal ? 1 : 0);
          const bob = walking ? -Math.abs(ph) * (d.animal ? 14 : 6) : 0; d.body.setAttribute('transform', `translate(0,${(bob + (sit ? 48 : 0)).toFixed(1)}) rotate(${(droop * 5 + (d.animal && walking ? ph * 4 : 0)).toFixed(1)} 0 -100) scale(1,${(1 - droop * .03).toFixed(3)})`);
          const bb = A.bubbles.filter(q => t >= q.t0 && t < q.t1 + .3).pop(); if (bb !== A.lastBub) { A.lastBub = bb; if (bb) setBubble(d.bub, bb.text, bb.think, bb.icon); }
          d.bub.setAttribute('opacity', bb ? (ease(prog(t, bb.t0, bb.t0 + .3)) * (1 - ease(prog(t, bb.t1, bb.t1 + .3)))).toFixed(3) : 0);
          let cr = A.carry.filter(q => q.t <= t).pop(); if (cr && !cr.icon) cr = null; if (call) cr = { icon: 'phone', call: 1 };
          const ck = cr ? cr.icon + (cr.call ? 'c' : '') + (cr.label || '') : ''; if (ck !== A.lastCarry) { A.lastCarry = ck; while (d.hand.firstChild) d.hand.removeChild(d.hand.firstChild); if (cr) { const hg = el('g', { transform: cr.call ? (d.side ? 'translate(4,-12) scale(.42) rotate(-12)' : 'translate(-6,-132) scale(.45) rotate(-12)') : 'translate(12,-10) scale(.85)' }, d.hand); cardIcon(hg, cr.icon); if (cr.icon === 'item' && cr.label) txt(hg, 0, 10, String(cr.label).slice(0, 10), 22, 800, '#3b2412', { max: 92 }); } }
          d.hand.setAttribute('opacity', cr ? (cr.call ? 1 : ease(prog(t, (A.carry.filter(q => q.t <= t).pop() || { t: 0 }).t, (A.carry.filter(q => q.t <= t).pop() || { t: 0 }).t + .3))).toFixed(3) : 0);
          const by = d.top + 310; if (x > 1250 && d.bub.firstChild) d.bub.setAttribute('transform', `translate(${-(d.bub._w || 500) - 90},${by})`); else d.bub.setAttribute('transform', `translate(0,${by})`);
          if (d.side) { // side-on: face where they go or who they are with, then pose arms, lean and legs
            let face = A.lastFace || (x < 960 ? 1 : -1); const mv = A.moves.find(m => t >= m.t0 && t < m.t1);
            if (mv) face = mv.x1 > mv.x0 ? 1 : -1; else if (sit && A.seat) face = A.seat.face; else { const o = actors.filter(B => B !== A && t >= B.vis && B.cx != null).sort((p, q) => Math.abs(p.cx - x) - Math.abs(q.cx - x))[0]; if (o) face = o.cx > x ? 1 : -1; else if (tableG) face = x < 960 ? 1 : -1; }
            A.lastFace = face;
            const bump = (a, b) => ease(Math.min(1, Math.max(0, prog(t, a, a + .3) * (1 - prog(t, b - .3, b)))));
            let rf = 0, shk = 0; A.reaches.forEach(([a, b, s2]) => { const v = bump(a, b); if (v > rf) { rf = v; shk = s2 ? 1 : 0; } });
            flyers.forEach(q => { if (q.A === A) rf = Math.max(rf, bump(q.t0 - .35, q.t1 + .15)); if (q.B === A) rf = Math.max(rf, bump(q.t0 + .1, q.t1 + .45)); });
            const atDesk = sit && A.seat && tableG, talking = A.bubbles.some(q => t >= q.t0 && t < q.t1), waving = A.waves.some(([wt, wd]) => t >= wt && t < wt + wd);
            let aF = walking ? [-ph * 22, 14] : atDesk ? [26, 64] : [6, 14], aB = walking ? [ph * 22, 12] : atDesk ? [22, 58] : [-4, 12];
            if (talking && !walking) aF = [28 + Math.sin(t * 5) * 9, 46 + Math.sin(t * 3.3) * 10];
            if (cr && !cr.call) aF = [22, 76]; if (waving) aF = [158, 24 + Math.sin(t * 14) * 22]; if (pt) aF = [86, 2]; if (call) aF = [34, 146];
            if (stz) { aF = [172, 4]; aB = [166, 6]; } else if (ac) { const s2 = actArms(ac, t, 1); aF = s2[0]; if (s2[1]) aB = s2[1]; }
            if (rf > 0) aF = [lerp(aF[0], 84, rf), lerp(aF[1], 4, rf) + (shk ? Math.sin(t * 16) * 7 * rf : 0)];
            const ln = A.leans.filter(q => q.t <= t).pop(); let lean = (talking ? 5 : 0) + (ln ? ln.a * ease(prog(t, ln.t, ln.t + .4)) : 0) + rf * 6 + (atDesk ? 4 : 0);
            const hp = d.pose({ walk: walking, ph, sit, lean, aF, aB, tilt: droop * 12 });
            d.flip.setAttribute('transform', `scale(${face},1)`); const sy = bob + (sit ? 48 : 0); d.body.setAttribute('transform', `translate(0,${sy.toFixed(1)})`);
            d.hand.setAttribute('transform', `translate(${(face * hp.x).toFixed(1)},${(hp.y + sy).toFixed(1)})`); A.hx = x + face * hp.x * d.sc; A.hy = y + (hp.y + sy) * d.sc; A.hand = { x: face * hp.x, y: hp.y + sy, face };
          }
          if (!d.side) { const aR = AV ? AV[0] : (call ? -150 : pt ? -95 : wv || -ph * 18), r0 = aR * RAD, by0 = bob + (sit ? 48 : 0); A.hand = { x: 40 + 18 * Math.cos(r0) - 70 * Math.sin(r0), y: -190 + 18 * Math.sin(r0) + 70 * Math.cos(r0) + by0, face: 1 }; }
          A.acts.forEach(q => placeProp(q, q === ac, A, t, d));
          if (lf > 0) { y = lerp(y, 840 - 125 * ZOOM, lf); if (lf > .5) d.sym.setAttribute('transform', `translate(150,-255) rotate(90)`); }
          d.g.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})${d.sc !== 1 ? ` scale(${d.sc})` : ''}${lf > 0 ? ` rotate(${(-90 * lf).toFixed(1)})` : ''}`); A.cx = x; A.cy = y; });
        if (bedG) { const on = t >= bed.t - .01 && (!bed.kind || kindAt(t) === bed.kind); bedG.setAttribute('opacity', on ? (bed.t < .3 ? 1 : ease(prog(t, bed.t, bed.t + .4))).toFixed(3) : 0); blanket.setAttribute('opacity', (on ? Math.max(0, ...actors.map(A => A.lf || 0)) : 0).toFixed(3)); }
        if (tableG) { const gone = t >= tableAt - .01 && kindAt(t) !== tableKind ? 0 : 1; tableG.setAttribute('opacity', (gone * (tableAt < .3 ? 1 : ease(prog(t, tableAt, tableAt + .4)))).toFixed(3)); tItems.forEach(it => { const f = prog(t, it.t, it.t + .45); it.e.setAttribute('opacity', (t < it.t ? 0 : sh * gone).toFixed(3)); it.e.setAttribute('transform', `translate(${it.x},${it.y}) scale(${(ZOOM * (t < it.t ? .01 : Math.max(.01, backOut(f)))).toFixed(3)})`); }); }
        flyG.forEach(q => { const f = prog(t, q.t0, q.t1); q.e.setAttribute('opacity', f > 0 && f < 1 ? sh : 0); if (f > 0 && f < 1) { const a = handXY(q.A), b = handXY(q.B); q.e.setAttribute('transform', `translate(${lerp(a.x, b.x, f).toFixed(1)},${(lerp(a.y, b.y, f) - Math.sin(Math.PI * f) * 90).toFixed(1)})`); } });
        moverG.forEach(q => { const f = prog(t, q.t0, q.t1), x = lerp(2120, -200, f), y = q.fly ? 400 + Math.sin(t * 2.2) * 30 : 760 - Math.abs(Math.sin(t * (q.fast ? 14 : 9))) * 36; q.e.setAttribute('opacity', f > 0 && f < 1 ? sh : 0); q.e.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`); });
        payG.forEach(q => { const f = prog(t, q.t0, q.t1), x0 = (q.A.cx || 0) + 64, y0 = 720, x1 = q.p.x, y1 = 520; q.e.setAttribute('opacity', (f > 0 && f < 1 ? sh : 0)); q.e.setAttribute('transform', `translate(${lerp(x0, x1, f).toFixed(1)},${(lerp(y0, y1, f) - Math.sin(Math.PI * f) * 160).toFixed(1)}) rotate(${(f * 360).toFixed(0)})`); });
        tickG.forEach(q => { const f = prog(t, q.t, q.t + .45); q.e.setAttribute('opacity', t < q.t ? 0 : sh); q.e.setAttribute('transform', `translate(${q.x},${q.y}) scale(${(t < q.t ? 0 : Math.max(.01, backOut(f))).toFixed(3)})`); });
      };
    },
  };

  /** A picture from the library as a small SVG (for the picture chooser). */
  const iconCache = {};
  function iconSVG(name) { name = String(name || ''); if (name.startsWith('emoji:')) name = LIBX().fromEmoji(name.slice(6)) || 'item'; if (iconCache[name]) return iconCache[name]; const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '-75 -75 150 150'); s.setAttribute('aria-hidden', 'true'); cardIcon(el('g', {}, s), name); return (iconCache[name] = s.outerHTML); }

  SCENES.resort = {
    label: 'Travel: hotel and beach (with features)', base: 8, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top (for example Your hotel)' },
      { k: 'features', per: 'lang', kind: 'lines', label: 'Features, 2 to 5, one per line, as: picture | words (for example pool | Pool with sea view). Optional 3rd part: the spoken line it appears with.' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom (optional)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: {}, lang: { heading: 'Your hotel', features: ['beach | On the beach', 'pool | Big pool', 'food | Breakfast included'], note: '', lines: ['A hotel right on the beach.', 'A big pool.', 'And breakfast is included.'] } },
    build(g, S, ctx) {
      const bg = outdoor(g, ctx, 'beach');
      const hotel = el('g', { transform: 'translate(560,840)' }, g);
      el('rect', { x: -260, y: -520, width: 520, height: 520, rx: 14, fill: '#f8f4e9' }, hotel); el('rect', { x: -280, y: -540, width: 560, height: 40, rx: 12, fill: '#e76f51' }, hotel);
      const lights = []; for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) { const w = el('rect', { x: -220 + c * 74, y: -480 + r * 70, width: 46, height: 44, rx: 6, fill: '#8ecae6' }, hotel); lights.push(w); el('rect', { x: -224 + c * 74, y: -432 + r * 70, width: 54, height: 6, fill: '#c9d3df' }, hotel); }
      el('rect', { x: -60, y: -90, width: 120, height: 90, rx: 8, fill: '#1b3a5c' }, hotel);
      const signW = Math.min(480, 60 + String(ctx.channelName).length * 22); el('rect', { x: -signW / 2, y: -600, width: signW, height: 50, rx: 12, fill: '#0b1522' }, hotel); txt(hotel, 0, -565, 'HOTEL', 34, 800, '#ffd166', { attrs: { 'letter-spacing': 6 } });
      brandPill(g, ctx);
      const head = S.L.heading ? txt(g, 1380, 210, S.L.heading, 84, 800, '#ffffff', { max: 900, attrs: { stroke: '#0b1522', 'stroke-width': 8, 'paint-order': 'stroke' } }) : null;
      const feats = (S.L.features || []).map(splitParts).filter(a => a[0]).slice(0, 5).map(a => a.length > 1 ? { pic: a[0].toLowerCase(), text: a[1], line: a[2] } : { pic: 'tick', text: a[0], line: '' });
      const n = Math.max(1, feats.length);
      const rows = feats.map((f, i) => { const y = 310 + i * 110, q = el('g', {}, g); el('rect', { x: 980, y: y - 45, width: 820, height: 90, rx: 45, fill: '#0b1522', opacity: .85, stroke: '#ffd166', 'stroke-width': 3 }, q); const ic = el('g', { transform: `translate(1030,${y}) scale(.55)` }, q); cardIcon(ic, f.pic); txt(q, 1090, y + 15, f.text || '', 42, 700, '#fff', { anchor: 'start', max: 680 }); return { q, y }; });
      const note = txt(g, 960, 900, S.L.note || '', 28, 500, '#0b1522', { max: 1700 });
      const T = partTimes(S, ctx, n, feats.map(f => f.line), this.base, feats.map(f => f.text));
      return u => { const t = T.lines ? u * ctx.dur : u * this.base;
        bg.clouds.setAttribute('transform', `translate(${(-80 * u).toFixed(1)},0)`); if (bg.waves) bg.waves.setAttribute('transform', `translate(${(Math.sin(t * 1.3) * 30).toFixed(1)},0)`);
        bg.sway.forEach((q, i) => q.setAttribute('transform', `rotate(${(Math.sin(t * 1.6 + i) * 3).toFixed(2)})`));
        lights.forEach((w, i) => w.setAttribute('fill', ((i * 7) % 11) / 11 < prog(t, 0, this.base * .6) ? '#ffd98a' : '#8ecae6'));
        if (head) head.setAttribute('opacity', ease(prog(t, 0, .5)));
        rows.forEach((r, i) => { const a = T.at[i], f = easeOut(prog(t, a, a + .5)); r.q.setAttribute('opacity', ease(prog(t, a, a + .3))); r.q.setAttribute('transform', `translate(${((1 - f) * 120).toFixed(1)},0)`); });
        note.setAttribute('opacity', ease(prog(t, T.at[n - 1] + .4, T.at[n - 1] + .9))); };
    },
  };

  SCENES.booking = {
    label: 'Travel: booking steps on a phone', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top (for example Booking is easy)' },
      { k: 'steps', per: 'lang', kind: 'lines', label: 'Steps, 2 to 5, one per line, as: picture | title | small words (for example pin | Pick a place | Beach, city or mountains). Optional 4th part: the spoken line it appears with.' },
      { k: 'done', per: 'lang', kind: 'text', label: 'Words on the phone at the end (for example Booked!)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: {}, lang: { heading: 'Booking is easy', steps: ['pin | Pick a place | Beach, city or mountains', 'calendar | Choose dates | When suits you', 'card | Pay safely | Card or bank', 'ticket | Get your tickets | Straight to your phone'], done: 'Booked!', lines: ['Pick a place.', 'Choose your dates.', 'Pay safely.', 'And your tickets come straight to your phone.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading, 180);
      const steps = (S.L.steps || []).map(splitParts).filter(a => a[0]).slice(0, 5), n = Math.max(1, steps.length);
      const px = 560, py = 590, ph = el('g', {}, g); // phone
      el('rect', { x: px - 190, y: py - 340, width: 380, height: 680, rx: 50, fill: '#0b1522', stroke: '#c9d3df', 'stroke-width': 8 }, ph); el('rect', { x: px - 160, y: py - 300, width: 320, height: 600, rx: 26, fill: '#e9f5fb' }, ph); el('rect', { x: px - 50, y: py - 326, width: 100, height: 12, rx: 6, fill: '#3a4a60' }, ph);
      const screens = steps.map(([pic, title], i) => { const q = el('g', {}, g); const ic = el('g', { transform: `translate(${px},${py - 80}) scale(1.4)` }, q); cardIcon(ic, String(pic).toLowerCase()); txt(q, px, py + 80, title || '', 40, 800, '#0d1b2a', { max: 290 }); el('rect', { x: px - 120, y: py + 150, width: 240, height: 64, rx: 32, fill: '#0d1b2a' }, q); txt(q, px, py + 192, i + 1 < n ? 'Next' : 'Done', 30, 800, '#ffffff'); return q; });
      const doneS = el('g', {}, g); cardIcon(el('g', { transform: `translate(${px},${py - 60}) scale(1.4)` }, doneS), 'tick'); txt(doneS, px, py + 110, S.L.done || '', 56, 800, '#0d1b2a', { max: 300 });
      const bar = el('rect', { x: px - 140, y: py - 280, width: 0, height: 12, rx: 6, fill: '#2a9d8f' }, g); el('rect', { x: px - 140, y: py - 280, width: 280, height: 12, rx: 6, fill: '#c9d3df', opacity: .5 }, ph);
      const tap = el('circle', { r: 30, fill: 'none', opacity: 0, stroke: '#2a9d8f', 'stroke-width': 6 }, g);
      const rows = steps.map(([pic, title, small], i) => { const y = 330 + i * (560 / n), q = el('g', {}, g); el('circle', { cx: 900, cy: y, r: 34, fill: '#ffd166' }, q); txt(q, 900, y + 13, String(i + 1), 38, 800, '#0b1522'); txt(q, 960, y + 4, title || '', 46, 800, '#ffffff', { anchor: 'start', max: 860 }); txt(q, 960, y + 50, small || '', 32, 500, '#cfe3ff', { anchor: 'start', max: 860 }); return q; });
      const T = partTimes(S, ctx, n, steps.map(a => a[3]), this.base, steps.map(a => a[1])), { LT, real } = sceneT(S, ctx), fin = real ? Math.max(T.at[n - 1] + 1.2, Math.min((LT.en[LT.n - 1] || 0) - .8, ctx.dur * .85)) : this.base * .85;
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        let cur = -1; T.at.forEach((a, i) => { if (t >= a) cur = i; });
        screens.forEach((q, i) => { const a = T.at[i], b = i + 1 < n ? T.at[i + 1] : fin; q.setAttribute('opacity', (ease(prog(t, a, a + .3)) * (1 - ease(prog(t, b - .2, b + .1)))).toFixed(3)); });
        doneS.setAttribute('opacity', ease(prog(t, fin, fin + .3))); popIn(doneS, t, fin, px, py);
        rows.forEach((q, i) => { const a = T.at[i]; q.setAttribute('opacity', (t < a ? 0 : i === cur && t < fin ? 1 : .55) * ease(prog(t, a, a + .3))); });
        bar.setAttribute('width', (280 * (t >= fin ? 1 : Math.max(0, cur + 1) / (n + 1))).toFixed(1));
        const nextAt = cur + 1 < n ? T.at[cur + 1] : fin, k = prog(t, nextAt - .45, nextAt - .05); tap.setAttribute('cx', px); tap.setAttribute('cy', py + 182); tap.setAttribute('opacity', (k > 0 && k < 1 && cur >= 0 ? .5 * Math.sin(Math.PI * k) : 0).toFixed(3)); };
    },
  };

  // ---------------------------------------------------------------- animated like / share / subscribe end scene
  // ---------------------------------------------------------------- fuel pump flow and hotel front desk (calm brand background, one focal step at a time)
  // Steps are written as "step | line": the step starts on that spoken line (several on one line share it in order).
  function pfSteps(S, ctx, steps) {
    const lines = (S.L.lines || []).filter(x => String(x).trim()), nL = Math.max(1, lines.length), LT = lineTimesOf(S, ctx), real = LT.n > 0, total = ctx.dur || 8;
    const ls = j => real && LT.st[j] != null ? LT.st[j] : j * total / nL, le = j => real && LT.en[j] != null ? LT.en[j] : (j + 1) * total / nL;
    const list = (steps || []).map((s0, i) => { const a = String(s0).split('|').map(x => x.trim()); let ln = parseInt(a[1], 10); if (!(ln >= 1)) ln = Math.min(nL, 1 + Math.floor(i * nL / Math.max(1, steps.length))); return { k: a[0].toLowerCase(), ln: Math.min(nL, ln) }; });
    const per = {}; list.forEach(s => { per[s.ln] = (per[s.ln] || 0) + 1; }); const seen = {};
    list.forEach(s => { const j = s.ln - 1, n = per[s.ln], k = seen[s.ln] = (seen[s.ln] || 0) + 1; s.t = ls(j) + (le(j) - ls(j)) * (k - 1) / n + .15; s.te = ls(j) + (le(j) - ls(j)) * k / n; });
    const at = {}; list.forEach(s => { if (at[s.k] == null) at[s.k] = s; });
    return { at, has: k => at[k] != null, t0: k => at[k] ? at[k].t : 1e9, t1: k => at[k] ? at[k].te : 1e9 };
  }
  function pfBubble(parent, w, text, fill, col) { const q = el('g', { opacity: 0 }, parent); el('rect', { x: -w / 2, y: -34, width: w, height: 68, rx: 34, fill, stroke: '#05101c', 'stroke-width': 3 }, q); txt(q, 0, 13, text, 34, 800, col, { max: w - 30 }); return q; }
  const pfPop = (q, t, t0, x, y, k = 1) => { const a = prog(t, t0, t0 + .45); q.setAttribute('opacity', Math.min(1, a * 3)); q.setAttribute('transform', `translate(${x},${y}) scale(${(a <= 0 ? .3 : lerp(.3, 1, bounce(a))) * k})`); };
  const pfPumpDef = ['arrive | 1', 'tap | 1', 'check | 2', 'ok | 2', 'fill | 3', 'bill | 4'];
  SCENES.pump = {
    label: 'Fuel pump flow: car, card check with the bank, filling up, the bill or a hold', base: 10, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'steps', per: 'data', kind: 'lines', label: 'Steps, one per line as: step | spoken line. Steps: arrive, tap, check, ok, fill, bill, stamp, question, hold, partial, stopfill, release' },
      { k: 'fillTo', per: 'data', kind: 'number', label: 'Fill up to (amount on the pump)' },
      { k: 'stopAt', per: 'data', kind: 'number', label: 'Stop at (with partial approval)' },
      { k: 'cur', per: 'lang', kind: 'text', label: 'Currency sign on the pump' },
      { k: 'balance', per: 'lang', kind: 'text', label: 'Bank balance shown' },
      { k: 'check', per: 'lang', kind: 'text', label: 'What the pump asks the bank (small check)' },
      { k: 'okText', per: 'lang', kind: 'text', label: 'Bank answer' },
      { k: 'okNote', per: 'lang', kind: 'text', label: 'Small note with the answer' },
      { k: 'bill', per: 'lang', kind: 'text', label: 'The bill sent later' },
      { k: 'after', per: 'lang', kind: 'text', label: 'Balance after the bill' },
      { k: 'stamp', per: 'lang', kind: 'text', label: 'Stamp word' },
      { k: 'hold', per: 'lang', kind: 'text', label: 'What the pump asks the bank (hold)' },
      { k: 'partial', per: 'lang', kind: 'text', label: 'Bank answer to the hold' },
      { k: 'release', per: 'lang', kind: 'text', label: 'Words when the rest is released' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note or source at the bottom (optional)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: { steps: pfPumpDef, fillTo: 70, stopAt: 40 }, lang: { heading: 'Pay at the pump', cur: '£', balance: 'Balance £1.05', check: '£1 check?', okText: 'Card OK ✓', okNote: 'Only checks the card is real', bill: 'Bill: £70', after: 'Balance −£68.95', stamp: 'No longer works', hold: 'Hold £100?', partial: 'OK up to £40', release: 'Rest released', lines: ['You pay at the pump.', 'The pump checks your card with your bank.', 'You fill up.', 'The bill comes later.'] } },
    need(s) { const d = sceneData(s); return Math.max(6, (d.steps || pfPumpDef).length * 1.8 + 1); },
    build(g, S, ctx) {
      middleBg(g, ctx); headingOf(g, ctx, S.L.heading, 175); if (S.L.note) txt(g, 960, NOTE_Y, S.L.note, 24, 400, '#6c7f93', { max: 1700, attrs: { 'font-style': 'italic' } });
      const D = S.data, L = S.L, ST = pfSteps(S, ctx, D.steps || pfPumpDef), cur = L.cur || '£', fillTo = +D.fillTo || 70, stopAt = +D.stopAt || 40;
      el('rect', { x: 120, y: 812, width: 1680, height: 10, rx: 5, fill: '#1b3a5c' }, g); // the forecourt
      // pump
      const pump = el('g', { transform: 'translate(1120,0)' }, g);
      el('rect', { x: -10, y: 380, width: 240, height: 26, rx: 10, fill: '#35577d' }, pump); el('rect', { x: 10, y: 400, width: 200, height: 412, rx: 22, fill: '#13263b', stroke: '#ffd166', 'stroke-width': 5 }, pump);
      el('rect', { x: 36, y: 432, width: 148, height: 92, rx: 12, fill: '#0b1522', stroke: '#35577d', 'stroke-width': 3 }, pump);
      const scrTop = txt(pump, 110, 466, 'PAY AT PUMP', 22, 700, '#8ecae6', { max: 140 }), scrNum = txt(pump, 110, 508, cur + '0.00', 36, 800, '#ffd166', { max: 140 });
      el('rect', { x: 60, y: 548, width: 100, height: 62, rx: 10, fill: '#1b3a5c', stroke: '#9fb3c8', 'stroke-width': 3 }, pump); el('rect', { x: 78, y: 566, width: 64, height: 8, rx: 4, fill: '#9fb3c8' }, pump);
      txt(pump, 110, 640, 'CARD', 22, 700, '#9fb3c8'); const fuelIco = el('g', { transform: 'translate(110,720) scale(.55)' }, pump); cardIcon(fuelIco, 'fuel');
      const holster = el('g', {}, pump); el('rect', { x: 206, y: 470, width: 30, height: 70, rx: 8, fill: '#35577d' }, holster);
      // car (side view, calm colours), tank flap on the right
      const car = el('g', {}, g); el('path', { d: 'M-250 -40 v-50 q0 -22 22 -26 l70 -12 l60 -70 q10 -10 26 -10 h170 q16 0 26 12 l60 70 q30 4 44 26 v60 z', fill: '#35577d' }, car);
      el('path', { d: 'M-140 -128 l50 -56 h100 v56 z M30 -128 v-56 h70 l46 56 z', fill: '#8ecae6', opacity: .55 }, car); [-150, 120].forEach(x => { el('circle', { cx: x, cy: -30, r: 42, fill: '#0b1522' }, car); el('circle', { cx: x, cy: -30, r: 16, fill: '#9fb3c8' }, car); });
      el('rect', { x: 196, y: -104, width: 22, height: 26, rx: 5, fill: '#1b3a5c', stroke: '#9fb3c8', 'stroke-width': 2 }, car);
      const gauge = el('g', { transform: 'translate(-60,-160)' }, car); el('rect', { x: -60, y: -12, width: 120, height: 24, rx: 12, fill: '#0b1522', stroke: '#9fb3c8', 'stroke-width': 2 }, gauge); const gFill = el('rect', { x: -56, y: -8, width: 8, height: 16, rx: 8, fill: '#52b788' }, gauge);
      // hose and nozzle
      const hose = el('path', { d: '', fill: 'none', stroke: '#9fb3c8', 'stroke-width': 9, 'stroke-linecap': 'round' }, g), drops = el('g', {}, g);
      for (let i = 0; i < 6; i++) el('circle', { r: 6, fill: '#ffd166' }, drops);
      const nozzle = el('g', {}, g); el('rect', { x: -20, y: -14, width: 46, height: 28, rx: 8, fill: '#e76f51' }, nozzle); el('rect', { x: -44, y: -6, width: 30, height: 12, rx: 4, fill: '#9fb3c8' }, nozzle);
      // Sam
      const pw = el('g', {}, g), P = makePerson(pw, { shirt: '#4cc9f0', shirtB: '#3a9bbd' });
      const card = el('g', { opacity: 0 }, g); { const w2 = el('g', { transform: 'scale(.42)' }, card); cardIcon(w2, 'card'); }
      // bank (top right) with balance
      const bank = el('g', { opacity: 0 }, g); el('circle', { cx: 0, cy: 0, r: 78, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 5 }, bank); { const w2 = el('g', { transform: 'scale(.72)' }, bank); cardIcon(w2, 'bank'); } txt(bank, 0, 116, 'Your bank', 30, 700, '#cfe3ff', { max: 260 });
      const bal = el('g', {}, bank); const balR = el('rect', { x: -150, y: 138, width: 300, height: 52, rx: 26, fill: '#13263b', stroke: '#35577d', 'stroke-width': 3 }, bal), balT = txt(bal, 0, 175, L.balance || '', 28, 800, '#ffd166', { max: 280 });
      const BX = 1640, BY = 400;
      const link = el('path', { d: `M1230 420 Q1430 250 ${BX - 80} ${BY}`, fill: 'none', stroke: '#35577d', 'stroke-width': 4, 'stroke-dasharray': '10 12', opacity: 0 }, g);
      const ask = pfBubble(g, 290, L.check || '', '#ffffff', '#1b2433'), yes = pfBubble(g, 280, L.okText || '', '#16a34a', '#ffffff'), note = pfBubble(g, 560, L.okNote || '', '#264653', '#ffffff');
      const hold = pfBubble(g, 290, L.hold || '', '#ffffff', '#1b2433'), part = pfBubble(g, 300, L.partial || '', '#ffd166', '#1b2433'), rel = pfBubble(g, 320, L.release || '', '#264653', '#ffffff');
      const bill = el('g', { opacity: 0 }, g); { const w2 = el('g', { transform: 'scale(.6)' }, bill); cardIcon(w2, 'receipt'); } const billP = pfBubble(bill, 240, L.bill || '', '#ffffff', '#1b2433'); billP.setAttribute('opacity', 1); billP.setAttribute('transform', 'translate(0,70) scale(.8)');
      const think = el('g', { opacity: 0 }, g); el('circle', { cx: 0, cy: 0, r: 56, fill: '#ffffff', stroke: '#05101c', 'stroke-width': 3 }, think); el('circle', { cx: -46, cy: 62, r: 12, fill: '#ffffff' }, think); el('circle', { cx: -66, cy: 88, r: 7, fill: '#ffffff' }, think); txt(think, 0, 26, '?', 74, 800, '#1b2433');
      const stamp = el('g', { opacity: 0 }, g); el('rect', { x: -330, y: -62, width: 660, height: 124, rx: 18, fill: 'none', stroke: '#e63946', 'stroke-width': 10 }, stamp); txt(stamp, 0, 24, (L.stamp || '').toUpperCase(), 62, 800, '#e63946', { max: 620 });
      const flyAlong = (q, t, t0, d, x0, y0, x1, y1, arc) => { const f = prog(t, t0, t0 + d); if (f <= 0 || f >= 1) { q.setAttribute('opacity', 0); return f >= 1; } q.setAttribute('opacity', 1); q.setAttribute('transform', `translate(${lerp(x0, x1, ease(f))},${lerp(y0, y1, ease(f)) - Math.sin(f * Math.PI) * (arc || 0)})`); return false; };
      return u => {
        const t = u * (ctx.dur || 8), A = ST.t0('arrive'), carIn = ST.has('arrive') ? ease(prog(t, A, A + 1.3)) : 1;
        car.setAttribute('transform', `translate(${lerp(-420, 660, carIn)},812)`);
        // Sam gets out and walks to the pump
        const tap = ST.t0('tap'), samW = ST.has('arrive') ? prog(t, A + 1.2, Math.min(tap, A + 2.6)) : 1, sx = lerp(760, 1010, ease(samW)), wk = samW > 0 && samW < 1 ? walk(t) : {};
        const fillT = Math.min(ST.t0('fill'), ST.t0('stopfill')), fillOn = t >= fillT, armF = t >= tap && t < tap + 1.1 ? -70 * Math.sin(prog(t, tap, tap + 1.1) * Math.PI) : fillOn ? -60 : 0;
        const q = ST.t0('question'), moodQ = t >= q ? -.6 : 1; P.set(fillOn ? lerp(sx, 900, ease(prog(t, fillT, fillT + .6))) : sx, 812, .78, Object.assign({ op: ST.has('arrive') ? ease(prog(t, A + 1, A + 1.4)) : 1, mood: moodQ, tilt: t >= q ? 8 : 0 }, wk, { armF: wk.armF != null && samW < 1 ? wk.armF : armF }));
        // card to the pump
        const cd = prog(t, tap, tap + .8); if (cd > 0 && cd < 1) { card.setAttribute('opacity', 1); card.setAttribute('transform', `translate(${lerp(1010, 1230, ease(cd))},${lerp(640, 580, ease(cd)) - Math.sin(cd * Math.PI) * 60})`); } else card.setAttribute('opacity', 0);
        // screen words
        const okT = ST.t0('ok'), partT = ST.t0('partial'), chk = Math.min(ST.t0('check'), ST.t0('hold'));
        let top = 'PAY AT PUMP', topC = '#8ecae6'; if (t >= tap + .8) { top = 'CHECKING…'; topC = '#ffd166'; } if (t >= okT + .4 || (!ST.has('ok') && !ST.has('partial') && fillOn)) { top = 'UNLOCKED'; topC = '#52b788'; } if (t >= partT + .4) { top = 'MAX ' + cur + stopAt; topC = '#ffd166'; }
        // the bank and the questions
        const bankOn = Math.min(chk, ST.has('bill') ? ST.t0('bill') : 1e9, ST.has('arrive') ? 1e9 : 0); const bk = ease(prog(t, bankOn - .3, bankOn + .3)); bank.setAttribute('opacity', bk); bank.setAttribute('transform', `translate(${BX},${BY}) scale(${lerp(.7, 1, bk)})`); link.setAttribute('opacity', bk * .9);
        const askT = ST.t0('check'); if (ST.has('check')) { if (t < okT) pfPop(ask, t, askT, lerp(1290, 1460, ease(prog(t, askT, askT + 1))), lerp(470, 300, ease(prog(t, askT, askT + 1)))); else ask.setAttribute('opacity', 0); }
        if (ST.has('ok')) { pfPop(yes, t, okT, lerp(1460, 1330, ease(prog(t, okT, okT + 1))), lerp(300, 330, ease(prog(t, okT, okT + 1)))); if (ST.has('fill') && t > ST.t0('fill') + 1.5) yes.setAttribute('opacity', 0); if (L.okNote) { pfPop(note, t, okT + .8, 1360, 250, .9); if (t > Math.min(ST.t0('fill'), ST.t0('bill')) + .2) note.setAttribute('opacity', 0); } }
        const hT = ST.t0('hold'); if (ST.has('hold')) { if (t < partT) pfPop(hold, t, hT, lerp(1290, 1460, ease(prog(t, hT, hT + 1))), lerp(470, 300, ease(prog(t, hT, hT + 1)))); else hold.setAttribute('opacity', 0); }
        if (ST.has('partial')) pfPop(part, t, partT, lerp(1460, 1330, ease(prog(t, partT, partT + 1))), lerp(300, 330, ease(prog(t, partT, partT + 1))));
        if (ST.has('release')) pfPop(rel, t, ST.t0('release'), 1640, 640, 1);
        // filling: hose to the tank, drops along it, the pump counts up (to the limit, or to the approved amount and stop)
        const stopping = ST.has('stopfill') && t >= ST.t0('stopfill'), goal = stopping ? stopAt : fillTo, fEnd = stopping ? ST.t1('stopfill') : (ST.has('fill') ? ST.t1('fill') : 1e9), f0 = fillOn ? prog(t, fillT + .6, Math.max(fillT + 2.2, fEnd - .4)) : 0;
        const nzx = fillOn ? lerp(1350, 660 + 220, ease(prog(t, fillT, fillT + .6))) : 1350, nzy = fillOn ? lerp(505, 718, ease(prog(t, fillT, fillT + .6))) : 505; nozzle.setAttribute('transform', `translate(${nzx},${nzy}) rotate(${fillOn ? 160 : 90})`);
        hose.setAttribute('d', `M1330 720 C1330 820 ${(nzx + 1330) / 2} ${Math.max(nzy, 760) + 90} ${nzx + (fillOn ? 18 : 0)} ${nzy + (fillOn ? 4 : 18)}`);
        const flowing = f0 > 0 && f0 < 1; [...drops.childNodes].forEach((c, i) => { const k = ((t * .9 + i / 6) % 1); c.setAttribute('opacity', flowing ? .9 : 0); c.setAttribute('cx', lerp(1330, nzx, k)); c.setAttribute('cy', lerp(760, nzy, k) + Math.sin(k * Math.PI) * 70); });
        const amt = goal * ease(f0); scrNum.textContent = cur + amt.toFixed(2); if (stopping && f0 >= 1) { top = 'STOPPED'; topC = '#e76f51'; } else if (flowing) { top = 'FILLING'; topC = '#52b788'; } else if (f0 >= 1) { top = 'FULL TANK'; topC = '#52b788'; }
        scrTop.textContent = top; scrTop.setAttribute('fill', topC); gFill.setAttribute('width', 8 + 104 * ease(f0) * (goal / Math.max(fillTo, goal)));
        // the bill arrives later, and the balance goes below zero
        const bT = ST.t0('bill'), bdone = ST.has('bill') && flyAlong(bill, t, bT + .2, 1.3, 1230, 470, BX, BY - 160, 80);
        if (bdone) { bill.setAttribute('opacity', 1); bill.setAttribute('transform', `translate(${BX - 200},${BY - 40}) scale(.85)`); }
        const after = bdone && L.after; balT.textContent = after ? L.after : (L.balance || ''); balT.setAttribute('fill', after ? '#e76f51' : '#ffd166'); balR.setAttribute('stroke', after ? '#e76f51' : '#35577d');
        if (ST.has('stamp')) { const s = prog(t, ST.t0('stamp'), ST.t0('stamp') + .4); stamp.setAttribute('opacity', Math.min(1, s * 2)); stamp.setAttribute('transform', `translate(700,340) rotate(-6) scale(${s <= 0 ? 1.6 : lerp(1.6, 1, easeOut(s))})`); }
        if (ST.has('question')) pfPop(think, t, q, sx + 120, 380, 1);
      };
    },
  };

  const pfDeskDef = ['arrive | 1', 'unknown | 2', 'card | 2', 'check | 2', 'key | 2'];
  SCENES.frontDesk = {
    label: 'Hotel front desk: you hand over your card, it is checked, you get your key', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'steps', per: 'data', kind: 'lines', label: 'Steps, one per line as: step | spoken line. Steps: arrive, unknown, card, check, key' },
      { k: 'sign', per: 'lang', kind: 'text', label: 'Sign above the desk' },
      { k: 'unknown', per: 'lang', kind: 'text', label: 'What the desk does not know yet' },
      { k: 'checkText', per: 'lang', kind: 'text', label: 'What the card reader shows' },
      { k: 'checkNote', per: 'lang', kind: 'text', label: 'Small note with the check' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note or source at the bottom (optional)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: { steps: pfDeskDef }, lang: { heading: 'The hotel front desk', sign: 'RECEPTION', unknown: 'Room service? Not known yet', checkText: 'Card OK ✓', checkNote: 'Is it real and active?', lines: ['Think of it like checking into a hotel.', 'They check your card up front.'] } },
    need(s) { const d = sceneData(s); return Math.max(6, (d.steps || pfDeskDef).length * 1.6 + 1); },
    build(g, S, ctx) {
      middleBg(g, ctx); headingOf(g, ctx, S.L.heading, 175); if (S.L.note) txt(g, 960, NOTE_Y, S.L.note, 24, 400, '#6c7f93', { max: 1700, attrs: { 'font-style': 'italic' } });
      const D = S.data, L = S.L, ST = pfSteps(S, ctx, D.steps || pfDeskDef);
      // back wall panel, sign, key board, plant: quiet brand colours
      el('rect', { x: 760, y: 250, width: 960, height: 420, rx: 26, fill: '#13263b', stroke: '#1b3a5c', 'stroke-width': 4 }, g);
      el('rect', { x: 1030, y: 278, width: 420, height: 70, rx: 14, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 4 }, g); txt(g, 1240, 326, L.sign || 'RECEPTION', 40, 800, '#ffd166', { max: 380, attrs: { 'letter-spacing': 6 } });
      const kb = el('g', { transform: 'translate(1500,380)' }, g); el('rect', { x: 0, y: 0, width: 170, height: 200, rx: 12, fill: '#0b1522', stroke: '#35577d', 'stroke-width': 3 }, kb);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { el('circle', { cx: 34 + c * 51, cy: 40 + r * 60, r: 5, fill: '#9fb3c8' }, kb); el('rect', { x: 26 + c * 51, y: 48 + r * 60, width: 16, height: 22, rx: 4, fill: r === 1 && c === 2 ? 'none' : '#ffd166' }, kb); }
      // Maya behind the desk
      const mw = el('g', {}, g), M = makePerson(mw, { shirt: '#2a9d8f', shirtB: '#21867a', skin: '#8d5a3b', hair: '#1b1b1b' });
      // the desk (front), bell and card reader
      el('rect', { x: 860, y: 600, width: 760, height: 210, rx: 18, fill: '#1b3a5c', stroke: '#35577d', 'stroke-width': 4 }, g); el('rect', { x: 840, y: 584, width: 800, height: 28, rx: 10, fill: '#35577d' }, g);
      el('path', { d: 'M1500 584 a34 30 0 0 1 68 0 z', fill: '#ffd166' }, g); el('rect', { x: 1494, y: 580, width: 80, height: 8, rx: 4, fill: '#9fb3c8' }, g); el('circle', { cx: 1534, cy: 548, r: 6, fill: '#9fb3c8' }, g);
      const rd = el('g', { transform: 'translate(1110,512)' }, g); el('rect', { x: 0, y: 0, width: 110, height: 74, rx: 12, fill: '#0b1522', stroke: '#9fb3c8', 'stroke-width': 3 }, rd); const rdS = el('rect', { x: 12, y: 10, width: 86, height: 34, rx: 6, fill: '#1b3a5c' }, rd); const rdT = txt(rd, 55, 34, '', 18, 800, '#ffffff', { max: 80 });
      // Sam with a suitcase
      const sw = el('g', {}, g), P = makePerson(sw, { shirt: '#4cc9f0', shirtB: '#3a9bbd' }), bag = el('g', {}, g); el('rect', { x: -38, y: -110, width: 76, height: 110, rx: 12, fill: '#e76f51' }, bag); el('rect', { x: -16, y: -130, width: 32, height: 24, rx: 8, fill: 'none', stroke: '#9fb3c8', 'stroke-width': 6 }, bag);
      const card = el('g', { opacity: 0 }, g); { const w2 = el('g', { transform: 'scale(.42)' }, card); cardIcon(w2, 'card'); }
      const key = el('g', { opacity: 0 }, g); el('rect', { x: -44, y: -28, width: 88, height: 56, rx: 10, fill: '#ffd166', stroke: '#05101c', 'stroke-width': 3 }, key); txt(key, 0, 10, 'KEY', 24, 800, '#1b2433');
      const think = el('g', { opacity: 0 }, g); el('rect', { x: -260, y: -46, width: 520, height: 92, rx: 46, fill: '#ffffff', stroke: '#05101c', 'stroke-width': 3 }, think); el('circle', { cx: 150, cy: 66, r: 13, fill: '#ffffff' }, think); el('circle', { cx: 175, cy: 96, r: 8, fill: '#ffffff' }, think);
      { const iw = el('g', { transform: 'translate(-200,0) scale(.42)' }, think); cardIcon(iw, 'food'); } txt(think, 30, 12, L.unknown || '', 32, 800, '#1b2433', { max: 400 });
      const ok = pfBubble(g, 300, L.checkText || '', '#16a34a', '#ffffff'), nt = pfBubble(g, 440, L.checkNote || '', '#264653', '#ffffff');
      return u => {
        const t = u * (ctx.dur || 8), A = ST.t0('arrive'), w0 = ST.has('arrive') ? prog(t, A, A + 2) : 1, sx = lerp(180, 700, ease(w0)), wk = w0 > 0 && w0 < 1 ? walk(t) : {};
        const cT = ST.t0('card'), handing = t >= cT && t < cT + 1.2;
        P.set(sx, 812, .8, Object.assign({}, wk, { armF: handing ? -80 * Math.sin(prog(t, cT, cT + 1.2) * Math.PI) : (wk.armF || 0), mood: 1 }));
        bag.setAttribute('transform', `translate(${sx - 70},812)`);
        M.set(1280, 640, .72, { mood: t >= ST.t0('check') ? 1 : .4, armF: t >= ST.t0('key') && t < ST.t0('key') + 1 ? -70 : 0 });
        const cd = prog(t, cT, cT + 1); if (cd > 0 && cd < 1) { card.setAttribute('opacity', 1); card.setAttribute('transform', `translate(${lerp(sx + 60, 1165, ease(cd))},${lerp(620, 548, ease(cd)) - Math.sin(cd * Math.PI) * 70})`); } else if (cd >= 1 && t < ST.t0('key') + .2) { card.setAttribute('opacity', 1); card.setAttribute('transform', 'translate(1165,548)'); } else card.setAttribute('opacity', 0);
        const chT = ST.t0('check'), on = t >= cT + 1; rdT.textContent = t >= chT + .3 ? '✓ OK' : on ? '…' : ''; rdS.setAttribute('fill', t >= chT + .3 ? '#16a34a' : '#1b3a5c');
        if (ST.has('check')) { pfPop(ok, t, chT + .3, 1165, 440, 1); pfPop(nt, t, chT + .8, 1165, 372, .9); }
        if (ST.has('unknown')) { const uT = ST.t0('unknown'); pfPop(think, t, uT, 980, 420, 1); if (t > chT) think.setAttribute('opacity', Math.max(0, 1 - prog(t, chT, chT + .4))); }
        if (ST.has('key')) { const kT = ST.t0('key'), k = prog(t, kT, kT + 1); key.setAttribute('opacity', k > 0 ? 1 : 0); key.setAttribute('transform', `translate(${lerp(1240, sx + 90, ease(k))},${lerp(560, 640, ease(k)) - Math.sin(k * Math.PI) * 50})`); }
      };
    },
  };

  const pfShopDef = ['arrive | 1', 'scan | 1', 'pay | 1', 'ok | 1', 'pumpq | 2'];
  SCENES.checkout = {
    label: 'Shop checkout: basket, cashier scans each item, a fixed total, card paid (then the pump question)', base: 10, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'steps', per: 'data', kind: 'lines', label: 'Steps, one per line as: step | spoken line. Steps: arrive, scan, pay, ok, pumpq' },
      { k: 'items', per: 'data', kind: 'lines', label: 'Items scanned, one per line as: picture | price (up to 4)' },
      { k: 'cur', per: 'lang', kind: 'text', label: 'Currency sign' },
      { k: 'sign', per: 'lang', kind: 'text', label: 'Shop sign' },
      { k: 'ask', per: 'lang', kind: 'text', label: 'What the till asks the bank' },
      { k: 'okText', per: 'lang', kind: 'text', label: 'Bank answer' },
      { k: 'pumpAsk', per: 'lang', kind: 'text', label: 'The pump question' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note or source at the bottom (optional)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: { steps: pfShopDef, items: ['milk | 1.40', 'bread | 1.20', 'cheese | 3.50', 'apple | 0.90'] }, lang: { heading: 'At the shop', cur: '£', sign: 'CORNER SHOP', ask: 'Exactly £7.00?', okText: 'Yes ✓', pumpAsk: '£5 or £80?', lines: ['At a shop, the total is known before you pay.', 'At a pump, it is not.'] } },
    need(s) { const d = sceneData(s); return Math.max(7, (d.steps || pfShopDef).length * 1.8 + 1); },
    build(g, S, ctx) {
      middleBg(g, ctx); headingOf(g, ctx, S.L.heading, 175); if (S.L.note) txt(g, 960, NOTE_Y, S.L.note, 24, 400, '#6c7f93', { max: 1700, attrs: { 'font-style': 'italic' } });
      const D = S.data, L = S.L, ST = pfSteps(S, ctx, D.steps || pfShopDef), cur = L.cur || '£';
      const items = (D.items || []).slice(0, 4).map(x => { const a = String(x).split('|').map(y => y.trim()); return { pic: a[0] || 'item', price: +a[1] || 0 }; }), total = items.reduce((a, b) => a + b.price, 0);
      const shopG = el('g', {}, g);
      // back wall: sign and shelves with goods, all in quiet brand colours
      el('rect', { x: 150, y: 250, width: 1620, height: 560, rx: 26, fill: '#13263b', stroke: '#1b3a5c', 'stroke-width': 4 }, shopG);
      el('rect', { x: 210, y: 276, width: 420, height: 64, rx: 14, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 4 }, shopG); txt(shopG, 420, 321, L.sign || 'SHOP', 36, 800, '#ffd166', { max: 380, attrs: { 'letter-spacing': 5 } });
      const goods = ['#e76f51', '#8ecae6', '#ffd166', '#52b788', '#9fb3c8', '#f4a261'];
      [430, 540, 650].forEach((y, r) => { el('rect', { x: 210, y, width: 560, height: 12, rx: 6, fill: '#35577d' }, shopG); for (let k = 0; k < 9; k++) { const h = 44 + ((k * 7 + r * 3) % 4) * 10; el('rect', { x: 226 + k * 60, y: y - h, width: 42, height: h, rx: 6, fill: goods[(k + r * 2) % goods.length], opacity: .55 }, shopG); } });
      // Raj the cashier, behind the counter
      const rw = el('g', {}, shopG), R = makePerson(rw, { shirt: '#2a9d8f', shirtB: '#21867a', skin: '#8d5a3b', hair: '#1b1b1b' });
      // counter with belt, scanner, till screen and card reader
      el('rect', { x: 860, y: 640, width: 820, height: 170, rx: 16, fill: '#1b3a5c', stroke: '#35577d', 'stroke-width': 4 }, shopG);
      const belt = el('rect', { x: 870, y: 616, width: 520, height: 26, rx: 13, fill: '#0b1522' }, shopG); void belt; const beltLines = el('g', {}, shopG); for (let k = 0; k < 12; k++) el('rect', { x: 880 + k * 44, y: 624, width: 4, height: 10, fill: '#35577d' }, beltLines);
      el('rect', { x: 1390, y: 600, width: 90, height: 42, rx: 8, fill: '#35577d' }, shopG); const beam = el('rect', { x: 1396, y: 590, width: 78, height: 6, rx: 3, fill: '#e63946', opacity: 0 }, shopG);
      const till = el('g', { transform: 'translate(1500,470)' }, shopG); el('rect', { x: 0, y: 0, width: 170, height: 110, rx: 14, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 4 }, till); el('rect', { x: 70, y: 110, width: 30, height: 40, fill: '#35577d' }, till);
      txt(till, 85, 38, 'TOTAL', 22, 700, '#8ecae6'); const tillT = txt(till, 85, 84, cur + '0.00', 40, 800, '#ffd166', { max: 150 });
      const rd = el('g', { transform: 'translate(1560,640)' }, shopG); el('rect', { x: -40, y: -70, width: 80, height: 70, rx: 10, fill: '#0b1522', stroke: '#9fb3c8', 'stroke-width': 3 }, rd); const rdS = el('rect', { x: -30, y: -62, width: 60, height: 26, rx: 5, fill: '#1b3a5c' }, rd);
      // Sam with a basket
      const sw = el('g', {}, shopG), P = makePerson(sw, { shirt: '#4cc9f0', shirtB: '#3a9bbd' }), bask = el('g', {}, shopG); { const w2 = el('g', { transform: 'scale(.6)' }, bask); cardIcon(w2, 'basket'); }
      const its = items.map(it => { const q = el('g', { opacity: 0 }, shopG); const w2 = el('g', { transform: 'scale(.42)' }, q); cardIcon(w2, it.pic); return q; });
      const card = el('g', { opacity: 0 }, shopG); { const w2 = el('g', { transform: 'scale(.4)' }, card); cardIcon(w2, 'card'); }
      // the bank, and the exact-amount question
      const bank = el('g', { opacity: 0 }, g); el('circle', { r: 70, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 5 }, bank); { const w2 = el('g', { transform: 'scale(.64)' }, bank); cardIcon(w2, 'bank'); } txt(bank, 0, 104, 'Your bank', 28, 700, '#cfe3ff', { max: 240 });
      const ask = pfBubble(g, 300, L.ask || '', '#ffffff', '#1b2433'), yes = pfBubble(g, 200, L.okText || '', '#16a34a', '#ffffff');
      // the pump question: the shop fades back, a pump between a scooter and a truck
      const pq = el('g', { opacity: 0 }, g);
      { const p0 = el('g', { transform: 'translate(960,640) scale(1.4)' }, pq); el('circle', { r: 90, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 5 }, p0); cardIcon(el('g', { transform: 'scale(.9)' }, p0), 'fuel'); }
      { const s0 = el('g', { transform: 'translate(560,660) scale(1.3)' }, pq); cardIcon(s0, 'scooter'); txt(pq, 560, 800, cur + '5?', 44, 800, '#cfe3ff'); }
      { const c0 = el('g', { transform: 'translate(1360,660) scale(1.4)' }, pq); cardIcon(c0, 'car'); txt(pq, 1360, 800, cur + '80?', 44, 800, '#cfe3ff'); }
      const pqAsk = pfBubble(g, 320, L.pumpAsk || '', '#ffd166', '#1b2433');
      return u => {
        const t = u * (ctx.dur || 8), A = ST.t0('arrive'), w0 = ST.has('arrive') ? prog(t, A, A + 1.8) : 1, sx = lerp(120, 760, ease(w0)), wk = w0 > 0 && w0 < 1 ? walk(t) : {};
        const scT = ST.t0('scan'), scE = Math.min(ST.t1('scan'), ST.t0('pay')), pT = ST.t0('pay'), oT = ST.t0('ok'), qT = ST.t0('pumpq');
        const handing = t >= pT && t < pT + 1.1;
        P.set(sx, 812, .8, Object.assign({}, wk, { armF: handing ? -80 * Math.sin(prog(t, pT, pT + 1.1) * Math.PI) : wk.armF != null ? wk.armF : -20, mood: 1 }));
        bask.setAttribute('transform', `translate(${sx + 58},${640})`);
        R.set(1330, 640, .72, { mood: 1, armF: t >= scT && t < scE ? -60 + Math.sin(t * 9) * 12 : 0 });
        // each item: basket -> belt -> scanner (beep) -> the total goes up
        const n = items.length, span = Math.max(.6, (scE - scT) / Math.max(1, n)); let sum = 0;
        its.forEach((q, i) => { const a = scT + i * span, f1 = prog(t, a, a + span * .35), f2 = prog(t, a + span * .35, a + span * .8);
          if (t < a) { q.setAttribute('opacity', 0); return; } q.setAttribute('opacity', t > a + span * .95 ? 0 : 1);
          const x = f2 > 0 ? lerp(960, 1435, ease(f2)) : lerp(sx + 58, 960, ease(f1)), y = f2 > 0 ? 600 : lerp(620, 600, ease(f1)) - Math.sin(f1 * Math.PI) * 80; q.setAttribute('transform', `translate(${x},${y})`);
          if (t >= a + span * .8) sum += items[i].price; });
        const beep = its.some((q, i) => { const a = scT + i * span + span * .78; return t >= a && t < a + .18; }); beam.setAttribute('opacity', beep ? .95 : 0);
        beltLines.setAttribute('transform', `translate(${t >= scT && t < scE ? (t * 60) % 44 : 0},0)`);
        tillT.textContent = cur + (t >= scE ? total : sum).toFixed(2);
        // pay: card to the reader, the till asks the bank for that exact amount, the bank says yes
        const cd = prog(t, pT, pT + .9); if (cd > 0 && cd < 1) { card.setAttribute('opacity', 1); card.setAttribute('transform', `translate(${lerp(sx + 60, 1560, ease(cd))},${lerp(620, 600, ease(cd)) - Math.sin(cd * Math.PI) * 90})`); } else card.setAttribute('opacity', 0);
        rdS.setAttribute('fill', t >= oT + .3 ? '#16a34a' : t >= pT + .9 ? '#ffd166' : '#1b3a5c');
        const bk = ST.has('pay') ? ease(prog(t, pT + .5, pT + 1)) * (1 - ease(prog(t, qT - .2, qT + .3))) : 0; bank.setAttribute('opacity', bk); bank.setAttribute('transform', `translate(1760,400) scale(${lerp(.7, 1, bk)})`);
        if (ST.has('pay')) { if (t < oT) pfPop(ask, t, pT + .9, lerp(1560, 1640, ease(prog(t, pT + .9, pT + 1.8))), lerp(450, 300, ease(prog(t, pT + .9, pT + 1.8)))); else ask.setAttribute('opacity', 0); }
        if (ST.has('ok')) { pfPop(yes, t, oT, 1640, 300); if (t > qT - .2) yes.setAttribute('opacity', Math.max(0, 1 - prog(t, qT - .2, qT + .3))); }
        if (ST.has('pumpq')) { const k = ease(prog(t, qT, qT + .6)); shopG.setAttribute('opacity', 1 - k * .82); pq.setAttribute('opacity', k); pq.setAttribute('transform', `translate(0,${(1 - k) * 30})`); pfPop(pqAsk, t, qT + .6, 960, 400, 1.1); }
      };
    },
  };

  SCENES.outro = {
    label: 'Like, share, subscribe (animated end scene)', base: 10, captions: true,
    fields: [
      { k: 'head1', per: 'lang', kind: 'text', label: 'Heading while the first line is spoken (robot shopping)' },
      { k: 'head2', per: 'lang', kind: 'text', label: 'Heading while the second line is spoken (comments)' },
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading for the like, share and subscribe part' },
      { k: 'likeLabel', per: 'lang', kind: 'text', label: 'Word under the like button' },
      { k: 'shareLabel', per: 'lang', kind: 'text', label: 'Word under the share button' },
      { k: 'subLabel', per: 'lang', kind: 'text', label: 'Subscribe button word' },
      { k: 'subbedLabel', per: 'lang', kind: 'text', label: 'Word after it is tapped' },
      { k: 'small', per: 'lang', kind: 'text', label: 'Small print at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: {}, lang: { heading: 'Want complex things in simple language?', likeLabel: 'Like', shareLabel: 'Share', subLabel: 'Subscribe', subbedLabel: 'Subscribed', small: '', lines: ['Please like, share and subscribe.'] } },
    build(g, S, ctx) {
      const grd = el('linearGradient', { id: 'og' + ctx.uid, x1: 0, y1: 0, x2: 1, y2: 1 }, ctx.defs);
      el('stop', { offset: 0, 'stop-color': '#0d1b2a' }, grd); el('stop', { offset: 1, 'stop-color': '#10294a' }, grd);
      el('rect', { width: W, height: H, fill: `url(#og${ctx.uid})` }, g);
      const dots = el('g', { opacity: .14 }, g); for (let i = 0; i < 26; i++) el('circle', { cx: (i * 337) % W, cy: (i * 211) % H, r: 3 + (i % 4) * 2, fill: '#ffd166' }, dots);
      const brand = el('g', {}, g);
      const lg = bulb(brand, 760, 150, 1.5, true);
      txt(brand, 840, 178, ctx.channelName, 96, 800, '#fff6dc', { anchor: 'start', max: 960 });
      const head = txt(g, 960, 330, S.L.heading || '', 62, 700, '#cfe3ff', { max: 1700 });
      const gold = '#ffd166', ink = '#0d1b2a', cy = 600;
      // like
      const like = el('g', {}, g), likeIn = el('g', {}, like);
      el('circle', { r: 112, fill: '#13263b', stroke: gold, 'stroke-width': 7 }, likeIn);
      const thumb = el('g', { transform: 'scale(1.55)' }, likeIn);
      el('rect', { x: -60, y: -8, width: 28, height: 62, rx: 7, fill: gold }, thumb);
      el('path', { d: 'M-24 54 V-4 L6 -52 Q20 -62 28 -46 L20 -12 H54 Q66 -10 62 4 L52 44 Q48 56 36 56 H-24 Z', fill: gold }, thumb);
      txt(like, 0, 186, S.L.likeLabel || '', 46, 800, '#fff', { max: 260 });
      const burst = el('g', {}, like), rays = []; for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; rays.push(el('line', { x1: 0, y1: 0, x2: 0, y2: 0, stroke: gold, 'stroke-width': 8, 'stroke-linecap': 'round', 'data-a': a }, burst)); }
      const plus = txt(like, 80, -90, '+1', 52, 800, '#52b788');
      // share
      const share = el('g', {}, g), shareIn = el('g', {}, share);
      el('circle', { r: 112, fill: '#13263b', stroke: gold, 'stroke-width': 7 }, shareIn);
      const nodes = [[-46, 0], [40, -50], [40, 50]];
      nodes.slice(1).forEach(([x, y]) => el('line', { x1: nodes[0][0], y1: nodes[0][1], x2: x, y2: y, stroke: '#8ecae6', 'stroke-width': 8 }, shareIn));
      nodes.forEach(([x, y]) => el('circle', { cx: x, cy: y, r: 20, fill: gold }, shareIn));
      const travel = nodes.slice(1).map(() => el('circle', { r: 9, fill: '#fff' }, shareIn));
      txt(share, 0, 186, S.L.shareLabel || '', 46, 800, '#fff', { max: 260 });
      // subscribe button and bell
      const sub = el('g', {}, g), subBtn = el('rect', { x: -220, y: -64, width: 440, height: 128, rx: 64, fill: '#e62117' }, sub);
      const subTxt = txt(sub, 0, 22, S.L.subLabel || '', 62, 800, '#fff', { max: 380 });
      const bell = el('g', {}, g);
      el('circle', { r: 112, fill: '#13263b', stroke: gold, 'stroke-width': 7 }, bell);
      const bellIn = el('g', {}, bell);
      const bb = el('g', { transform: 'translate(0,6) scale(1.5)' }, bellIn);
      el('path', { d: 'M0 -50 q-34 0 -34 40 v22 l-12 16 h92 l-12 -16 v-22 q0 -40 -34 -40 z', fill: gold, transform: 'translate(-0,0)' }, bb);
      el('circle', { cx: 0, cy: 36, r: 9, fill: gold, transform: 'translate(0,12)' }, bb);
      const arcs = [0, 1].map(i => [el('path', { d: `M${-50 - i * 14} -22 q-${8 + i * 6} 22 0 44`, fill: 'none', stroke: '#fff', 'stroke-width': 6, 'stroke-linecap': 'round' }, bell), el('path', { d: `M${50 + i * 14} -22 q${8 + i * 6} 22 0 44`, fill: 'none', stroke: '#fff', 'stroke-width': 6, 'stroke-linecap': 'round' }, bell)]);
      const cur = el('g', {}, g); el('path', { d: 'M0 0 L0 44 L12 34 L21 54 L31 49 L22 30 L38 30 Z', fill: '#fff', stroke: '#05101c', 'stroke-width': 3, 'stroke-linejoin': 'round' }, cur);
      const spark = el('g', {}, g), sp = []; for (let i = 0; i < 6; i++) sp.push(el('path', { d: 'M0 -16 l4 12 l12 4 l-12 4 l-4 12 l-4 -12 l-12 -4 l12 -4z', fill: '#fff6dc' }, spark));
      txt(g, 960, 880, S.L.small || '', 28, 500, '#8fa6bd', { max: 1700 });
      // three spoken lines -> three scenes of animation: a robot shopping, comments, then like / share / subscribe
      const lt = (() => { let lines = (S.L.lines || []).filter(x => String(x).trim()); if (lines.length < 3) { const se = lines.join(' ').match(/[^.!?]+[.!?]+/g); if (se && se.length >= 3) lines = se.map(x => x.trim()); } const tk = S.L.take, spanT = tk ? tk.out - tk.in : ctx.dur, offT = tk ? LEAD - .15 : 0; const st = relStarts(lines, tk, spanT, S.L.lineAt).map(x => offT + x); return { n: lines.length, st, en: st.map((x, j) => j + 1 < st.length ? st[j + 1] : offT + spanT + .35) }; })();
      const PH = lt.n >= 3, ic = (par, name, k) => { const q = el('g', {}, par); cardIcon(el('g', { transform: `scale(${k})` }, q), name); return q; };
      const rob = el('g', { opacity: 0 }, g), cmt = el('g', { opacity: 0 }, g);
      el('rect', { x: 150, y: 770, width: 1620, height: 12, rx: 6, fill: '#3a4a60' }, rob);
      { const sx = 1280; el('rect', { x: sx, y: 480, width: 300, height: 290, fill: '#e9edf2' }, rob); el('rect', { x: sx, y: 462, width: 300, height: 30, fill: '#c9d2dc' }, rob);
        for (let i = 0; i < 6; i++) el('path', { d: `M${sx + i * 50} 492 h50 v36 q-25 20 -50 0 z`, fill: i % 2 ? '#fff' : '#2a9d8f' }, rob);
        el('rect', { x: sx + 20, y: 405, width: 260, height: 50, rx: 10, fill: '#264653' }, rob); txt(rob, sx + 150, 441, 'SHOP', 34, 800, '#ffd166', { max: 220 });
        el('rect', { x: sx + 30, y: 560, width: 150, height: 120, rx: 8, fill: '#bde0fe', stroke: '#264653', 'stroke-width': 6 }, rob); el('rect', { x: sx + 210, y: 600, width: 70, height: 170, fill: '#264653' }, rob); }
      const rbt = el('g', {}, rob); el('circle', { r: 80, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 6 }, rbt); ic(rbt, 'agent', .95);
      const bkt = el('g', {}, rob); el('circle', { r: 58, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 5 }, bkt); ic(bkt, 'basket', .75);
      const paidTag = el('g', {}, rob); el('rect', { x: -150, y: -34, width: 300, height: 68, rx: 34, fill: '#2a9d8f', stroke: '#05101c', 'stroke-width': 3 }, paidTag); txt(paidTag, 0, 12, 'Paid ✓', 38, 800, '#fff', { max: 260 });
      el('rect', { x: 360, y: 650, width: 1200, height: 110, rx: 55, fill: '#f1f5fb' }, cmt);
      el('circle', { cx: 432, cy: 705, r: 36, fill: '#ffd166' }, cmt); el('circle', { cx: 432, cy: 695, r: 12, fill: '#0d1b2a' }, cmt); el('path', { d: 'M410 726 q22 -22 44 0', fill: '#0d1b2a' }, cmt);
      const ph = txt(cmt, 496, 718, 'Add a comment…', 38, 600, '#7d8aa0', { anchor: 'start', max: 600 });
      const typed = [0, 1, 2].map(i => el('rect', { x: 496 + i * 250, y: 695, width: 0, height: 20, rx: 10, fill: '#52617a' }, cmt)), caret = el('rect', { x: 496, y: 684, width: 4, height: 42, fill: '#0d1b2a' }, cmt);
      const bub = [[540, 480], [1100, 520], [820, 405]].map(([bx, by], i) => { const q = el('g', {}, cmt); el('rect', { x: 0, y: 0, width: 520, height: 120, rx: 30, fill: '#13263b', stroke: '#ffd166', 'stroke-width': 5 }, q); el('circle', { cx: 62, cy: 60, r: 34, fill: ['#2a9d8f', '#f4a261', '#8ecae6'][i] }, q); el('rect', { x: 120, y: 34, width: 300, height: 18, rx: 9, fill: '#8fa6bd' }, q); el('rect', { x: 120, y: 66, width: 220 - i * 30, height: 18, rx: 9, fill: '#5d7188' }, q); return { q, bx, by }; });
      const dn = el('g', {}, cmt); el('path', { d: 'M-34 -30 h68 v34 h34 l-68 66 l-68 -66 h34 z', fill: '#ffd166', stroke: '#05101c', 'stroke-width': 4, 'stroke-linejoin': 'round' }, dn);
      const LX = 330, SX = 640, BX = 1190, BLX = 1560;
      return u => {
        const tt = u * ctx.dur, p3 = PH ? lt.st[2] + (lt.en[2] - lt.st[2]) * .36 : 0;
        const ts = PH ? (tt < p3 ? 3.0 : 3.9 + clamp((tt - p3) / Math.max(1.5, lt.en[2] + .3 - p3)) * 5.9) : u * this.base, ez = ease, b = bounce;
        if (PH) { // robot shopping while line 1 is spoken, comments for line 2
          const ph1 = tt < lt.st[1], ph2 = tt >= lt.st[1] && tt < lt.st[2], hs = ph1 ? 0 : ph2 ? 1 : 2, h0 = lt.st[hs], want = hs === 0 ? (S.L.head1 || '') : hs === 1 ? (S.L.head2 || '') : (S.L.heading || '');
          if (head.textContent !== want) { head.textContent = want; fit(head, 1700); }
          head.setAttribute('opacity', ez(prog(tt, h0 - .05, h0 + .45))); brand.setAttribute('opacity', 1);
          const a1 = prog(tt, lt.st[0], lt.st[0] + .5) * (1 - prog(tt, lt.st[1] - .3, lt.st[1] + .1)); rob.setAttribute('opacity', a1);
          const w1 = clamp((tt - lt.st[0]) / Math.max(1.5, lt.en[0] - lt.st[0] - .2)), go = clamp(w1 / .55), back = clamp((w1 - .62) / .38), rx = w1 < .55 ? lerp(240, 1190, ez(go)) : lerp(1190, 700, ez(back));
          rbt.setAttribute('transform', `translate(${rx},${690 - Math.abs(Math.sin(tt * 7)) * (w1 < .55 || w1 > .62 ? 14 : 0)})`);
          const bp = prog(tt, lt.st[0] + (lt.en[0] - lt.st[0]) * .55, lt.st[0] + (lt.en[0] - lt.st[0]) * .55 + .4); bkt.setAttribute('opacity', Math.min(1, bp * 3)); bkt.setAttribute('transform', `translate(${w1 < .62 ? 1430 : rx + 120},${w1 < .62 ? 570 - (1 - bounce(bp)) * 40 : 640}) scale(${lerp(.3, 1, bounce(bp))})`);
          const pp = prog(tt, lt.st[0] + (lt.en[0] - lt.st[0]) * .78, lt.st[0] + (lt.en[0] - lt.st[0]) * .78 + .4); paidTag.setAttribute('opacity', Math.min(1, pp * 3)); paidTag.setAttribute('transform', `translate(960,${520 - (1 - bounce(pp)) * 30}) scale(${lerp(.4, 1, bounce(pp))})`);
          const c1 = prog(tt, lt.st[1] + .1, lt.st[1] + .6) * (1 - prog(tt, lt.st[2] - .3, lt.st[2] + .05)); cmt.setAttribute('opacity', c1);
          const L2 = Math.max(1.5, lt.en[1] - lt.st[1]), tq = (tt - lt.st[1]) / L2;
          bub.forEach((o, i) => { const k = prog(tq, .1 + i * .18, .3 + i * .18); o.q.setAttribute('opacity', Math.min(1, k * 3)); o.q.setAttribute('transform', `translate(${o.bx},${o.by + (1 - bounce(k)) * 30}) scale(${lerp(.6, 1, bounce(k))})`); });
          const ty = clamp((tq - .35) / .45); typed.forEach((r, i) => r.setAttribute('width', 200 * clamp(ty * 3 - i))); ph.setAttribute('opacity', ty > 0 ? 0 : 1); caret.setAttribute('x', 496 + (ty > 0 ? Math.min(3, ty * 3) * 200 + Math.floor(Math.min(2, ty * 3)) * 50 : 0)); caret.setAttribute('opacity', Math.sin(tt * 9) > 0 ? 1 : .2);
          dn.setAttribute('transform', `translate(960,${822 + Math.sin(tt * 6) * 12})`); dn.setAttribute('opacity', prog(tq, .5, .7));
        } else brand.setAttribute('opacity', ez(prog(ts, 0, .6))); lg.setAttribute('transform', `translate(760,${150 + Math.sin(ts * 3) * 5}) scale(${1.5 + .04 * Math.sin(ts * 3)})`);
        if (!PH) head.setAttribute('opacity', ez(prog(ts, .4, 1.2)));
        // like: pops in, thumb tilts, rays burst, +1 floats up
        const lp = prog(ts, 3.9, 4.5); like.setAttribute('opacity', ez(lp)); like.setAttribute('transform', `translate(${LX},${cy}) scale(${lerp(.3, 1, b(lp))})`);
        const tilt = ts > 4.3 && ts < 5.2 ? -22 * Math.sin(prog(ts, 4.3, 5.2) * Math.PI) : 0; thumb.setAttribute('transform', `scale(1.55) rotate(${tilt})`);
        const bu = prog(ts, 4.4, 5.3); rays.forEach(r => { const a = +r.getAttribute('data-a'), r0 = 130 + bu * 20, r1 = r0 + 36 * Math.sin(bu * Math.PI); r.setAttribute('x1', Math.cos(a) * r0); r.setAttribute('y1', Math.sin(a) * r0); r.setAttribute('x2', Math.cos(a) * (r0 + r1 - r0)); r.setAttribute('y2', Math.sin(a) * (r0 + r1 - r0)); r.setAttribute('opacity', bu > 0 && bu < 1 ? 1 - bu * .6 : 0); });
        const pl = prog(ts, 4.5, 5.6); plus.setAttribute('opacity', pl > 0 && pl < 1 ? Math.sin(pl * Math.PI) : 0); plus.setAttribute('transform', `translate(0,${-pl * 60})`);
        // share: pops in, dots travel from the left node to the two others
        const sp0 = prog(ts, 4.8, 5.4); share.setAttribute('opacity', ez(sp0)); share.setAttribute('transform', `translate(${SX},${cy}) scale(${lerp(.3, 1, b(sp0))})`);
        travel.forEach((d, i) => { const q = prog((ts - i * .25) % 1.1, 0, .8), on = ts > 5.4 && ts < 8.6; d.setAttribute('cx', lerp(nodes[0][0], nodes[i + 1][0], q)); d.setAttribute('cy', lerp(nodes[0][1], nodes[i + 1][1], q)); d.setAttribute('opacity', on ? 1 : 0); });
        // subscribe: slides up, a cursor taps it, it turns grey, then the bell pops and rings
        const bp = prog(ts, 5.6, 6.3); sub.setAttribute('opacity', ez(bp));
        const tap = prog(ts, 7.05, 7.3), pressed = ts >= 7.15, sc = ts > 7.05 && ts < 7.4 ? 1 - .06 * Math.sin(prog(ts, 7.05, 7.4) * Math.PI) : 1;
        sub.setAttribute('transform', `translate(${BX},${cy + lerp(60, 0, b(bp))}) scale(${sc})`);
        subBtn.setAttribute('fill', pressed ? '#33475f' : '#e62117'); const want = pressed ? (S.L.subbedLabel || '') : (S.L.subLabel || ''); if (subTxt.textContent !== want) { subTxt.textContent = want; fit(subTxt, 380); }
        const cp = prog(ts, 6.35, 7.05); cur.setAttribute('opacity', ez(prog(ts, 6.35, 6.6)) * (1 - ez(prog(ts, 7.6, 8.0))));
        cur.setAttribute('transform', `translate(${lerp(BX + 520, BX + 60, ez(cp))},${lerp(cy + 330, cy + 30, ez(cp)) + (tap > 0 && tap < 1 ? 6 : 0)})`);
        const bl = prog(ts, 7.25, 7.8); bell.setAttribute('opacity', ez(bl)); bell.setAttribute('transform', `translate(${BLX},${cy}) scale(${lerp(.3, 1, b(bl))})`);
        const ring = ts > 7.5 ? 24 * Math.exp(-(ts - 7.5) * 1.1) * Math.sin((ts - 7.5) * 16) : 0; bellIn.setAttribute('transform', `rotate(${ring} 0 -50)`);
        arcs.forEach((pair, i) => pair.forEach(a => a.setAttribute('opacity', ts > 7.5 && ts < 9.8 ? .5 + .5 * Math.sin((ts - 7.5) * 16 - i) : 0)));
        sp.forEach((e, i) => { const a = i * 1.05 + 1, q = prog(ts, 7.2 + i * .06, 8.4 + i * .06), r = 150 + q * 90; e.setAttribute('opacity', q > 0 && q < 1 ? Math.sin(q * Math.PI) : 0); e.setAttribute('transform', `translate(${BX + Math.cos(a) * r * 1.6},${cy + Math.sin(a) * r * .8}) scale(${.5 + .5 * Math.sin(q * Math.PI)})`); });
      };
    },
  };

  // ---------------------------------------------------------------- episode helpers
  function langOf(ep, lang) {
    const L = Object.assign({ name: lang, currency: '', locale: 'en-GB', decimals: 2 }, (ep.languages || {})[lang] || {});
    return L;
  }
  function moneyFn(L) {
    return (v, full) => {
      v = +v || 0;
      const d = full ? (+L.decimals || 0) : (Math.abs(v - Math.round(v)) > 1e-6 ? (+L.decimals || 0) : 0);
      let s;
      try { s = v.toLocaleString(L.locale || 'en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }); } catch (e) { s = v.toFixed(d); }
      return (L.currency || '') + s;
    };
  }
  /** Scene text for one language: that language's block, falling back to English, then to the scene defaults. */
  function sceneLang(scene, lang) {
    const def = (SCENES[scene.type] || {}).defaults || { lang: {} };
    const l = scene.lang || {};
    const out = Object.assign({}, def.lang, l.en || {}, l[lang] || {});
    out.take = takeOf(scene, lang); // a recording belongs to one language only: never borrowed from English
    if (!out.take) delete out.take;
    return out;
  }
  /** This language's recording for a scene, if it has a usable one. */
  function takeOf(scene, lang) {
    const t = ((scene.lang || {})[lang] || {}).take;
    if (!t || !t.file) return null;
    const dur = +t.dur || 0, a = Math.max(0, +t.in || 0), b = Math.min(dur || Infinity, t.out == null ? dur : +t.out);
    return b - a > 0.2 ? Object.assign({}, t, { in: a, out: b }) : null;
  }
  /** A short fingerprint of one language's recording timings: "Make video" checks the build used the same ones. */
  function takeSig(ep, lang) {
    const tl = timeline(ep, lang);
    return tl.scenes.filter(o => o.take).map(o => `${o.i}:${o.take.file}:${o.take.in.toFixed(2)}-${o.take.out.toFixed(2)}`).join('|') + `#${tl.duration.toFixed(2)}`;
  }
  /** Scene length when it follows a recording. */
  const takeLength = t => (t.out - t.in) + LEAD + TAIL;
  function sceneData(scene) { const def = (SCENES[scene.type] || {}).defaults || { data: {} }; return Object.assign({}, def.data, scene.data || {}); }

  // ==== education pack start ====

  // ---------------------------------------------------------------- education pack (Nov 2026, service studio)
  // Science processes, world map, maths board, graph, molecules and labelled diagrams. All drawn from scratch.
  // Each step comes in when its spoken line starts (same timing as the captions), or is spread across the scene with no lines.
  function stepClock(S, ctx, n, base) {
    const LT = lineTimesOf(S, ctx);
    if (!LT.n) { const at = Array.from({ length: n }, (_, i) => .4 + i * (base - 1.4) / Math.max(1, n)); return { at, end: base, T: u => u * base, real: false }; }
    const end = LT.en[LT.n - 1];
    const at = LT.n >= n ? Array.from({ length: n }, (_, i) => LT.st[Math.floor(i * LT.n / n)]) // more lines than steps: each step on its own line, spread
      : Array.from({ length: n }, (_, i) => LT.st[0] + i * (end - LT.st[0]) / n); // fewer lines than steps: steps spread evenly while you talk
    at[0] = Math.min(at[0], .3);
    return { at, end, T: u => u * ctx.dur, real: true };
  }
  /** How far the process has got: 0 at the first step, 1 when step 2 has finished changing, and so on. */
  let CLIPN = 0; // clip ids must be unique on the page (several previews can be open at once)
  const stageOf = (t, at, end, len = 2) => at.slice(1).reduce((k, a, i) => k + ease(prog(t, a, Math.min(a + len, at[i + 2] != null ? at[i + 2] : end + .5, a + len))), 0);
  const subDigits = s => String(s).replace(/(\d+)/g, m => m.split('').map(d => '₀₁₂₃₄₅₆₇₈₉'[d]).join(''));
  const prand = i => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  /** The step name chip at the bottom: number, words, and dots for the steps. */
  function stepChip(g, n, y = 862) {
    const q = el('g', {}, g), box = el('rect', { x: 560, y: y - 52, width: 800, height: 92, rx: 46, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 4, opacity: .94 }, q);
    const num = el('circle', { cx: 0, cy: y - 6, r: 30, fill: '#ffd166' }, q), nt = txt(q, 0, y + 6, '1', 34, 800, '#0b1522'), word = txt(q, 0, y + 9, '', 42, 800, '#fff', { anchor: 'start', max: 640 });
    const dots = Array.from({ length: n }, (_, i) => el('circle', { cx: 960 - (n - 1) * 15 + i * 30, cy: y + 58, r: 8, fill: '#9fb3c8' }, q));
    let last = -1;
    return (i, words, op = 1) => { q.setAttribute('opacity', op); if (i === last) return; last = i; word.textContent = words || ''; let w = 600; try { word.setAttribute('font-size', 42); fit(word, 640); w = word.getComputedTextLength(); } catch (e) {}
      const tw = Math.max(260, w + 120), x0 = 960 - tw / 2; box.setAttribute('x', x0); box.setAttribute('width', tw); num.setAttribute('cx', x0 + 52); nt.setAttribute('x', x0 + 52); nt.textContent = String(i + 1); word.setAttribute('x', x0 + 96);
      dots.forEach((d, j) => { d.setAttribute('fill', j === i ? '#ffd166' : j < i ? '#e9c46a' : '#9fb3c8'); d.setAttribute('r', j === i ? 11 : 8); }); };
  }
  /** Thermometer: set(degrees). Shows -10 to 110 °C. */
  function thermometer(g, x, y, h = 420) {
    const q = el('g', { transform: `translate(${x},${y})` }, g);
    el('rect', { x: -26, y: -h, width: 52, height: h + 10, rx: 26, fill: '#ffffff', stroke: '#4a5a6a', 'stroke-width': 5 }, q);
    el('circle', { cx: 0, cy: 30, r: 46, fill: '#ffffff', stroke: '#4a5a6a', 'stroke-width': 5 }, q);
    el('circle', { cx: 0, cy: 30, r: 34, fill: '#e63946' }, q);
    const top = -h + 30, bot = 0, T = d => bot + (top - bot) * (d + 10) / 120;
    [0, 50, 100].forEach(d => { el('line', { x1: 26, x2: 46, y1: T(d), y2: T(d), stroke: '#cfd8e3', 'stroke-width': 4 }, q); txt(q, 54, T(d) + 11, d + '°', 30, 700, '#cfd8e3', { anchor: 'start' }); });
    const col = el('rect', { x: -13, y: 0, width: 26, height: 40, rx: 13, fill: '#e63946' }, q), lab = txt(q, 0, 130, '', 40, 800, '#fff');
    return d => { const yy = T(d); col.setAttribute('y', yy); col.setAttribute('height', 40 - yy); lab.textContent = Math.round(d) + ' °C'; };
  }
  /** "Up close" circle: particles packed in rows (solid), sliding past each other (liquid) or far apart and fast (gas). state 0..2. */
  function particleView(g, ctx, cx, cy, r, title, colour = '#4cc9f0') {
    const q = el('g', {}, g), pid = 'pv' + (++CLIPN), cp = el('clipPath', { id: pid }, ctx.defs); el('circle', { cx, cy, r }, cp);
    el('circle', { cx, cy, r: r + 10, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 6 }, q);
    const inner = el('g', { 'clip-path': `url(#${pid})` }, q);
    const head = txt(q, cx, cy - r - 30, title || 'Up close', 36, 800, '#ffd166', { max: 2 * r + 80 }), word = txt(q, cx, cy + r + 62, '', 36, 700, '#fff', { max: 2 * r + 120 });
    const N = 36, cols = 6, sp = r * .26, ps = [];
    for (let i = 0; i < N; i++) {
      const gx = cx + ((i % cols) - (cols - 1) / 2) * sp, gy = cy + r * .5 - Math.floor(i / cols) * sp * .92 - sp * .3, rows = Math.ceil(N / cols);
      const lx = cx + (prand(i) - .5) * r * 1.55, ly = cy + r * .55 - prand(i + 50) * r * 1.05;
      ps.push({ c: el('circle', { r: sp * .42, fill: colour, stroke: '#ffffff', 'stroke-width': 2, opacity: .95 }, inner), gx, gy, lx, ly, ph: prand(i + 9) * 6.28, w: 1.4 + prand(i + 3) * 1.6, rows });
    }
    return (state, t, words) => {
      word.textContent = words || '';
      ps.forEach((p, i) => {
        const v = Math.min(1, state), gas = clamp(state - 1);
        const jx = Math.sin(t * 14 + p.ph) * 3, jy = Math.cos(t * 13 + p.ph) * 3; // solids still wiggle in place
        let x = lerp(p.gx + jx, p.lx + Math.sin(t * .9 * p.w + p.ph) * r * .12, ease(v)), y = lerp(p.gy + jy, p.ly + Math.cos(t * .8 * p.w + p.ph) * r * .06, ease(v));
        if (gas > 0) { const gxp = cx + Math.sin(t * 1.7 * p.w + p.ph) * r * .78, gyp = cy + Math.cos(t * 1.3 * p.w + p.ph * 1.7) * r * .78; x = lerp(x, gxp, ease(gas)); y = lerp(y, gyp, ease(gas)); }
        p.c.setAttribute('cx', x.toFixed(1)); p.c.setAttribute('cy', y.toFixed(1)); p.c.setAttribute('r', (sp * .42 * (1 - .25 * gas)).toFixed(1));
      });
    };
  }
  function glass(g, x, bottom, w, h) { // a clear glass; returns the water shape to move
    const q = el('g', {}, g), top = bottom - h, inset = w * .08;
    const water = el('path', { fill: '#4cc9f0', opacity: .55 }, q);
    el('path', { d: `M${x - w / 2} ${top} L${x - w / 2 + inset} ${bottom} Q${x} ${bottom + 14} ${x + w / 2 - inset} ${bottom} L${x + w / 2} ${top}`, fill: 'none', stroke: '#e6f4ff', 'stroke-width': 8, 'stroke-linejoin': 'round', opacity: .9 }, q);
    el('path', { d: `M${x - w / 2 + 26} ${top + 30} L${x - w / 2 + inset + 22} ${bottom - 30}`, stroke: '#ffffff', 'stroke-width': 8, 'stroke-linecap': 'round', opacity: .35 }, q);
    return { q, level: lv => { const yy = bottom - lv, k = (yy - top) / h, xl = x - w / 2 + inset * k + 5, xr = x + w / 2 - inset * k - 5; water.setAttribute('d', `M${xl} ${yy} L${x - w / 2 + inset + 4} ${bottom - 2} Q${x} ${bottom + 10} ${x + w / 2 - inset - 4} ${bottom - 2} L${xr} ${yy} Z`); return yy; } };
  }
  function iceCube(g, s = 150) {
    const q = el('g', {}, g), b = el('g', {}, q);
    el('rect', { x: -s / 2, y: -s / 2, width: s, height: s, rx: s * .16, fill: '#dff6ff', stroke: '#9ad7ef', 'stroke-width': 5 }, b);
    el('path', { d: `M${-s * .3} ${-s * .32} L${s * .18} ${-s * .32}`, stroke: '#ffffff', 'stroke-width': 10, 'stroke-linecap': 'round' }, b);
    el('path', { d: `M${-s * .32} ${-s * .2} L${-s * .32} ${s * .15}`, stroke: '#ffffff', 'stroke-width': 8, 'stroke-linecap': 'round', opacity: .8 }, b);
    el('path', { d: `M${s * .05} ${s * .05} l${s * .18} ${s * .16} M${s * .1} ${s * .2} l${s * .12} -${s * .06}`, stroke: '#b5e4f5', 'stroke-width': 4, 'stroke-linecap': 'round' }, b);
    return q;
  }
  const cloudShape = (g, s, fill) => { const c = el('g', {}, g); [[-70, 10, 55], [-20, -25, 70], [45, -10, 62], [90, 18, 45], [0, 25, 60]].forEach(([x, y, r]) => el('circle', { cx: x * s, cy: y * s, r: r * s, fill }, c)); return c; };

  const SCI = {
    melt: { label: 'Ice melts into water', steps: ['Solid ice', 'Into warm water', 'It melts at 0 °C', 'All liquid water'], states: [0, 0, .6, 1], zoom: 'Water up close' },
    freeze: { label: 'Water freezes into ice', steps: ['Liquid water', 'Make it colder', 'It freezes at 0 °C', 'Solid ice'], states: [1, 1, .5, 0], zoom: 'Water up close' },
    boil: { label: 'Water boils into steam', steps: ['Liquid water', 'Heat it up', 'It boils at 100 °C', 'Water vapour (a gas)'], states: [1, 1, 1.5, 2], zoom: 'Water up close' },
    condense: { label: 'Steam turns back into water', steps: ['Water vapour rises', 'It meets a cold lid', 'It cools into droplets', 'Liquid water again'], states: [2, 2, 1.4, 1], zoom: 'Water up close' },
    watercycle: { label: 'The water cycle (how rain forms)', steps: ['Evaporation: the sun warms the sea', 'Condensation: vapour cools into clouds', 'Precipitation: rain falls', 'Collection: rivers flow back to the sea'] },
    dissolve: { label: 'Sugar dissolves in water', steps: ['Sugar and water', 'Stir it in', 'The sugar dissolves', 'A clear sugar solution'], zoom: 'Up close' },
    fall: { label: 'A ball falls (gravity)', steps: ['Hold the ball up', 'Let go', 'Gravity pulls it faster and faster', 'It hits the ground'] },
    pendulum: { label: 'A pendulum swings', steps: ['Pull it to one side', 'Let go', 'It swings back and forth', 'Air and friction slow it down'] },
  };
  SCENES.science = {
    label: 'Science in action (ice melting, boiling, the water cycle, dissolving, gravity...)', base: 10, captions: true,
    need: s => 2.6 * ((SCI[(s.data || {}).process] || SCI.melt).steps.length),
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'process', per: 'data', kind: 'select', options: Object.keys(SCI).map(k => [k, SCI[k].label]), label: 'What happens' },
      { k: 'steps', per: 'lang', kind: 'lines', label: 'Words for each step, one per line (leave empty for the usual words). Steps come in with your spoken lines, in order.' },
      { k: 'zoom', per: 'data', kind: 'select', options: [['yes', 'Show the particles up close'], ['no', 'No close-up']], label: 'Close-up circle (for melting, freezing, boiling, steam and dissolving)' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per step works best)' },
    ],
    defaults: { data: { process: 'melt', zoom: 'yes' }, lang: { heading: 'Ice becomes water', steps: [], note: '', lines: ['This ice cube is solid water.', 'We drop it into warm water.', 'The warmth melts it.', 'Now it is all liquid water.'] } },
    build(g, S, ctx) {
      const kind = SCI[S.data.process] ? S.data.process : 'melt', P = SCI[kind], own = (S.L.steps || []).filter(x => String(x).trim());
      const words = P.steps.map((w, i) => own[i] || w), n = words.length, cyc = kind === 'watercycle';
      let paint = null;
      if (cyc) paint = waterCycle(g, ctx, words); else middleBg(g, ctx);
      if (cyc && S.L.heading) el('rect', { x: 0, y: 108, width: W, height: 110, fill: '#0b1522', opacity: .45 }, g); // keeps the heading readable on the sky
      const head = headingOf(g, ctx, S.L.heading, cyc ? 190 : 190);
      const zoom = P.zoom && S.data.zoom !== 'no', cx = zoom ? 700 : 960;
      const chip = cyc ? null : stepChip(g, n);
      if (!cyc) { const pg = el('g', { transform: `translate(${cx},500) scale(.86) translate(${-cx},-500)` }, g); // leaves room for the step name and the captions
        paint = ({ melt: sciMelt, freeze: sciFreeze, boil: sciBoil, condense: sciCondense, dissolve: sciDissolve, fall: sciFall, pendulum: sciPendulum })[kind](pg, ctx, cx); }
      const pv = zoom ? (kind === 'dissolve' ? dissolveView(g, ctx, 1480, 520, 210) : particleView(g, ctx, 1480, 520, 210, P.zoom)) : null;
      const STATE_W = ['Solid: packed in rows', 'Liquid: close, sliding past', 'Gas: far apart, fast'];
      if (cyc) brandPill(g, ctx);
      txt(g, 960, cyc ? 1050 : NOTE_Y, S.L.note || '', 28, 500, cyc ? '#0b1522' : '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const C = stepClock(S, ctx, n, this.base);
      return u => {
        const t = C.T(u), k = stageOf(t, C.at, C.end, 1.6), i = Math.min(n - 1, C.at.filter(a => t >= a).length - 1 < 0 ? 0 : C.at.filter(a => t >= a).length - 1);
        head.setAttribute('opacity', ease(prog(t, 0, .5)));
        paint(k, t, i, C);
        if (chip) chip(i, words[i], ease(prog(t, C.at[0], C.at[0] + .4)));
        if (pv) { if (kind === 'dissolve') pv(k, t); else { const st = lerp(P.states[Math.floor(k)], P.states[Math.min(n - 1, Math.floor(k) + 1)], k - Math.floor(k)); pv(st, t, STATE_W[Math.round(st)]); } }
      };
    },
  };
  function sciMelt(g, ctx, cx) {
    const cube = iceCube(g, 150), G = glass(g, cx, 800, 440, 420), drops = el('g', {}, g), sp = el('g', {}, g), tag = el('g', {}, g);
    for (let i = 0; i < 7; i++) el('circle', { r: 9 + (i % 3) * 3, fill: '#4cc9f0', opacity: .8 }, sp);
    for (let i = 0; i < 5; i++) el('path', { d: 'M0 -14 Q9 0 0 8 Q-9 0 0 -14Z', fill: '#4cc9f0' }, drops);
    el('rect', { x: cx + 160, y: 330, width: 290, height: 64, rx: 32, fill: '#e63946' }, tag); txt(tag, cx + 305, 374, 'Melts at 0 °C', 34, 800, '#fff', { max: 260 });
    const steam = el('g', { opacity: 0 }, g); [-60, 0, 60].forEach(dx => el('path', { d: `M${cx + dx} 360 q-14 -26 0 -52 t0 -52`, stroke: '#ffffff', 'stroke-width': 6, fill: 'none', 'stroke-linecap': 'round', opacity: .5 }, steam));
    return (k, t) => {
      const drop = ease(prog(k, 0, .55)), melt = clamp(k - 1), lv = 210 + 40 * melt, wy = G.level(lv);
      const size = 1 - .85 * ease(melt), y = drop < 1 ? lerp(250 + Math.sin(t * 2.2) * 8, wy + 45, drop * drop) : wy + 45 * size + Math.sin(t * 2) * 3; // ice floats with most of it under the water
      cube.setAttribute('transform', `translate(${cx + (k < 1 ? 0 : -40 * melt)},${y}) rotate(${lerp(0, 12, drop) + Math.sin(t * 1.6) * 2 * drop}) scale(${size})`);
      cube.setAttribute('opacity', melt > .97 ? 0 : 1);
      const sk = prog(k, .5, .95); sp.childNodes.forEach((c, i) => { const a = -2.6 + i * .7, d = 140 * sk; c.setAttribute('cx', cx + Math.cos(a) * d); c.setAttribute('cy', wy - 10 + Math.sin(a) * d * .9 + 300 * sk * sk); c.setAttribute('opacity', sk > 0 && sk < 1 ? 1 - sk : 0); });
      drops.childNodes.forEach((c, i) => { const ph = (t * .9 + i / 5) % 1; c.setAttribute('transform', `translate(${cx - 40 * melt + (i - 2) * 26 * size},${y + 75 * size + ph * 60})`); c.setAttribute('opacity', melt > 0 && melt < .95 ? (1 - ph) * .9 : 0); });
      tag.setAttribute('opacity', ease(prog(k, 1.05, 1.4)) * (1 - ease(prog(k, 2.4, 2.8))));
      steam.setAttribute('opacity', .25 * (1 - ease(prog(k, 1.5, 2.5))) * ease(prog(k, .6, 1)));
    };
  }
  function sciFreeze(g, ctx, cx) {
    const box = el('g', {}, g); // freezer: a cold box behind the glass
    el('rect', { x: cx - 330, y: 270, width: 660, height: 590, rx: 30, fill: '#e8f4fb', opacity: .12, stroke: '#cfe9f7', 'stroke-width': 5 }, box);
    const G = glass(g, cx, 800, 400, 400), ice = el('g', {}, g), frost = el('g', {}, g), flakes = el('g', {}, g), th = thermometer(g, cx - 430, 790, 420);
    const block = el('rect', { x: cx - 180, y: 560, width: 360, height: 238, rx: 22, fill: '#dff6ff', stroke: '#9ad7ef', 'stroke-width': 5 }, ice);
    el('path', { d: `M${cx - 120} 600 l160 0 M${cx - 140} 640 l0 90`, stroke: '#ffffff', 'stroke-width': 10, 'stroke-linecap': 'round', opacity: .7 }, ice);
    for (let i = 0; i < 14; i++) { const a = i / 14 * 6.28, x = cx + Math.cos(a) * 150, y = 680 + Math.sin(a) * 100; el('path', { d: `M${x - 14} ${y} l28 0 M${x} ${y - 14} l0 28 M${x - 10} ${y - 10} l20 20 M${x + 10} ${y - 10} l-20 20`, stroke: '#ffffff', 'stroke-width': 4, 'stroke-linecap': 'round' }, frost); }
    for (let i = 0; i < 10; i++) el('path', { d: 'M-14 0 L14 0 M0 -14 L0 14 M-10 -10 L10 10 M10 -10 L-10 10', stroke: '#ffffff', 'stroke-width': 4, 'stroke-linecap': 'round' }, flakes);
    return (k, t) => {
      G.level(240); const fr = clamp(k - 1);
      th(k < 1 ? lerp(20, 2, ease(k)) : k < 2 ? lerp(2, 0, k - 1) : -6 * ease(clamp(k - 2))); ice.setAttribute('opacity', ease(fr)); frost.setAttribute('opacity', ease(prog(fr, .1, .6)) * (1 - ease(prog(fr, .7, 1))));
      frost.setAttribute('transform', `translate(${cx},680) scale(${lerp(1.2, .7, fr)}) translate(${-cx},-680)`);
      flakes.childNodes.forEach((f, i) => { const y = 280 + ((t * 60 + prand(i + 4) * 560) % 560); f.setAttribute('transform', `translate(${cx - 300 + prand(i) * 600},${y}) rotate(${t * 40 + i * 20})`); f.setAttribute('opacity', .6 * ease(prog(k, .1, .6))); });
      block.setAttribute('fill', mix('#bfe6f7', '#dff6ff', fr));
    };
  }
  function sciBoil(g, ctx, cx) {
    const hob = el('g', {}, g);
    el('rect', { x: cx - 300, y: 840, width: 600, height: 40, rx: 12, fill: '#3a4654' }, hob);
    const flame = el('g', {}, g); [-120, -60, 0, 60, 120].forEach(dx => el('path', { d: `M${cx + dx} 838 q-26 -30 0 -70 q26 40 0 70z`, fill: '#ff8c42' }, flame));
    [-120, -60, 0, 60, 120].forEach(dx => el('path', { d: `M${cx + dx} 838 q-12 -16 0 -36 q12 20 0 36z`, fill: '#ffd23f' }, flame));
    const pan = el('g', {}, g), water = el('rect', { x: cx - 250, y: 600, width: 500, height: 150, fill: '#4cc9f0', opacity: .75 }, pan);
    el('path', { d: `M${cx - 260} 500 L${cx - 260} 760 Q${cx - 260} 790 ${cx - 230} 790 L${cx + 230} 790 Q${cx + 260} 790 ${cx + 260} 760 L${cx + 260} 500`, fill: 'none', stroke: '#b8c4cf', 'stroke-width': 14, 'stroke-linejoin': 'round' }, pan);
    el('rect', { x: cx + 258, y: 540, width: 160, height: 26, rx: 13, fill: '#3a4654' }, pan);
    const bub = el('g', {}, g); for (let i = 0; i < 16; i++) el('circle', { r: 8 + prand(i) * 10, fill: 'none', stroke: '#ffffff', 'stroke-width': 4 }, bub);
    const steam = el('g', {}, g); for (let i = 0; i < 6; i++) el('path', { d: 'M0 0 q-24 -40 0 -80 t0 -80', stroke: '#ffffff', 'stroke-width': 14, fill: 'none', 'stroke-linecap': 'round' }, steam);
    const th = thermometer(g, cx - 460, 780, 420);
    return (k, t) => {
      const heat = ease(prog(k, 0, 1)), boil = ease(prog(k, 1, 1.6)), gas = clamp(k - 2);
      flame.setAttribute('opacity', heat); flame.setAttribute('transform', `translate(0,${(1 - heat) * 30}) translate(${cx},838) scale(1,${(.4 + .6 * heat) * (1 + Math.sin(t * 18) * .06)}) translate(${-cx},-838)`);
      th(lerp(20, 100, ease(clamp(k / 1.3)))); const top = 600 + 40 * gas; water.setAttribute('y', top); water.setAttribute('height', 750 - top + 38);
      bub.childNodes.forEach((b, i) => { const ph = (t * (1.1 + prand(i + 2)) + prand(i)) % 1, on = boil > prand(i + 7) * .9; b.setAttribute('cx', cx - 220 + prand(i + 1) * 440 + Math.sin(t * 5 + i) * 6); b.setAttribute('cy', 780 - ph * (780 - top)); b.setAttribute('opacity', on ? .85 * (1 - ph * .5) : 0); });
      steam.childNodes.forEach((s, i) => { const ph = (t * .45 + i / 6) % 1; s.setAttribute('transform', `translate(${cx - 200 + i * 80},${top - 30 - ph * 220}) scale(${.7 + ph * .6})`); s.setAttribute('opacity', (boil * .45 + gas * .4) * Math.sin(ph * Math.PI)); });
    };
  }
  function sciCondense(g, ctx, cx) {
    const cup = el('g', {}, g);
    el('path', { d: `M${cx - 170} 640 L${cx - 140} 860 Q${cx} 880 ${cx + 140} 860 L${cx + 170} 640 Z`, fill: '#e76f51' }, cup);
    el('ellipse', { cx, cy: 640, rx: 170, ry: 26, fill: '#7a3b2b' }, cup); el('ellipse', { cx, cy: 642, rx: 150, ry: 18, fill: '#4cc9f0', opacity: .7 }, cup);
    el('path', { d: `M${cx + 168} 680 q90 10 70 90 q-12 40 -84 50`, stroke: '#e76f51', 'stroke-width': 22, fill: 'none' }, cup);
    const lid = el('g', {}, g); el('rect', { x: cx - 300, y: 300, width: 600, height: 44, rx: 14, fill: '#cfe9f7', stroke: '#ffffff', 'stroke-width': 4 }, lid);
    const cold = el('g', {}, lid); txt(cold, cx, 286, 'Cold lid', 34, 800, '#cfe9f7');
    const steam = el('g', {}, g); for (let i = 0; i < 6; i++) el('path', { d: 'M0 0 q-20 -36 0 -72 t0 -72', stroke: '#ffffff', 'stroke-width': 12, fill: 'none', 'stroke-linecap': 'round' }, steam);
    const drops = el('g', {}, g); for (let i = 0; i < 12; i++) el('path', { d: 'M0 -12 Q10 4 0 12 Q-10 4 0 -12Z', fill: '#4cc9f0' }, drops);
    return (k, t) => {
      const li = ease(prog(k, 0, .5)); lid.setAttribute('opacity', li); lid.setAttribute('transform', `translate(0,${-60 * (1 - li)})`);
      const reach = k < .3 ? 520 : 360, wet = clamp(k - 1);
      steam.childNodes.forEach((s, i) => { const ph = (t * .5 + i / 6) % 1, y = 610 - ph * (610 - reach); s.setAttribute('transform', `translate(${cx - 150 + i * 60},${y}) scale(${.6 + ph * .3},${Math.min(1, (y - 340) / 160)})`); s.setAttribute('opacity', .5 * Math.sin(ph * Math.PI) * (1 - .6 * clamp(k - 2))); });
      drops.childNodes.forEach((d, i) => { const x = cx - 270 + i * 49, grow = ease(prog(wet, prand(i) * .5, prand(i) * .5 + .3)), fall = i % 3 === 0 ? (t * .6 + prand(i)) % 1 : 0;
        const y = 356 + 10 * grow + (k > 2.1 && i % 3 === 0 ? fall * 280 : 0); d.setAttribute('transform', `translate(${x},${y}) scale(${grow})`); d.setAttribute('opacity', grow > 0 ? (k > 2.1 && i % 3 === 0 ? 1 - fall : 1) : 0); });
    };
  }
  function sciDissolve(g, ctx, cx) {
    const G = glass(g, cx, 800, 440, 420), sugar = el('g', {}, g), spoon = el('g', {}, g), cloud = el('g', {}, g);
    for (let i = 0; i < 26; i++) el('rect', { width: 16, height: 16, rx: 3, fill: '#ffffff', stroke: '#e0e6ee', 'stroke-width': 2 }, sugar);
    el('rect', { x: -8, y: -330, width: 16, height: 300, rx: 8, fill: '#c0c8d0' }, spoon); el('ellipse', { cx: 0, cy: -20, rx: 34, ry: 22, fill: '#c0c8d0' }, spoon);
    const haze = el('ellipse', { cx, cy: 720, rx: 160, ry: 60, fill: '#ffffff', opacity: 0 }, cloud);
    return (k, t) => {
      const wy = G.level(250), stir = clamp(k), gone = clamp(k - 1);
      sugar.childNodes.forEach((c, i) => { const ph = prog(t, .3 + prand(i) * .8, 1.6 + prand(i) * 1.2), sx = cx - 60 + prand(i + 3) * 120, ex = cx - 150 + prand(i + 5) * 300;
        let x = lerp(sx, ex, ph), y = lerp(300, 780 - prand(i + 8) * 30, ph * ph); if (y > wy) y = Math.min(782, y);
        if (stir > 0) { const a = t * 4 + i, rr = 120 * prand(i + 1) * (1 - gone); x = cx + Math.cos(a) * rr; y = lerp(y, 700 + Math.sin(a) * 50, ease(Math.min(1, stir * 2))); }
        c.setAttribute('x', x - 8); c.setAttribute('y', y - 8); c.setAttribute('opacity', (k < 1 && ph <= 0 ? 0 : 1) * (1 - ease(gone)));
        c.setAttribute('transform', `rotate(${t * 90 + i * 40} ${x} ${y})`); });
      const sa = t * 4, inn = ease(prog(k, 0, .3)); spoon.setAttribute('transform', `translate(${cx + Math.cos(sa) * 110 * inn + 120 * (1 - inn)},${lerp(300, 760 + Math.sin(sa) * 18, inn)}) rotate(${lerp(-50, 12, inn)})`);
      spoon.setAttribute('opacity', k <= 0 ? 0 : 1 - ease(prog(k, 2, 2.4)));
      haze.setAttribute('opacity', .25 * Math.sin(clamp(k / 2) * Math.PI));
    };
  }
  function dissolveView(g, ctx, cx, cy, r) { // water particles (blue) and sugar particles (white) mixing
    const q = el('g', {}, g), id = 'dv' + (++CLIPN), cp = el('clipPath', { id }, ctx.defs); el('circle', { cx, cy, r }, cp);
    el('circle', { cx, cy, r: r + 10, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 6 }, q); txt(q, cx, cy - r - 30, 'Up close', 36, 800, '#ffd166');
    const inner = el('g', { 'clip-path': `url(#${id})` }, q), word = txt(q, cx, cy + r + 62, '', 36, 700, '#fff', { max: 2 * r + 120 });
    const W1 = [], S1 = [];
    for (let i = 0; i < 30; i++) W1.push({ c: el('circle', { r: 20, fill: '#4cc9f0', opacity: .9 }, inner), x: cx + (prand(i) - .5) * r * 1.7, y: cy + (prand(i + 40) - .5) * r * 1.7, ph: prand(i + 2) * 6.3 });
    for (let i = 0; i < 9; i++) S1.push({ c: el('rect', { width: 30, height: 30, rx: 6, fill: '#ffffff', stroke: '#9fb3c8', 'stroke-width': 2 }, inner), gx: cx - 40 + (i % 3) * 32, gy: cy - 40 + Math.floor(i / 3) * 32, ex: cx + (prand(i + 70) - .5) * r * 1.4, ey: cy + (prand(i + 90) - .5) * r * 1.4, ph: prand(i + 5) * 6.3 });
    return (k, t) => { const sp = ease(clamp(k - .6, 0, 1.4) / 1.4);
      word.textContent = k < .8 ? 'Sugar sticks together' : k < 1.9 ? 'Water pulls it apart' : 'Sugar spread through the water';
      W1.forEach(p => { p.c.setAttribute('cx', p.x + Math.sin(t * 1.2 + p.ph) * 14); p.c.setAttribute('cy', p.y + Math.cos(t + p.ph) * 14); });
      S1.forEach(p => { const x = lerp(p.gx, p.ex, sp) + Math.sin(t * 1.4 + p.ph) * 10 * sp, y = lerp(p.gy, p.ey, sp) + Math.cos(t * 1.1 + p.ph) * 10 * sp; p.c.setAttribute('x', x - 15); p.c.setAttribute('y', y - 15); }); };
  }
  function sciFall(g, ctx, cx) {
    const ground = 840, top = 380;
    el('rect', { x: 200, y: ground, width: 1520, height: 24, rx: 12, fill: '#52b788' }, g);
    const ruler = el('g', {}, g); for (let i = 0; i <= 10; i++) { const y = top + (ground - top) * i / 10; el('line', { x1: cx - 230, x2: cx - (i % 5 ? 205 : 190), y1: y, y2: y, stroke: '#9fb3c8', 'stroke-width': 3 }, ruler); }
    el('line', { x1: cx - 230, x2: cx - 230, y1: top, y2: ground, stroke: '#9fb3c8', 'stroke-width': 3 }, ruler);
    const hand = el('g', {}, g); el('path', { d: `M${cx - 70} ${top - 120} q70 -40 140 0 l0 40 q-70 30 -140 0z`, fill: '#c68b59' }, hand);
    const ghosts = el('g', {}, g), N = 6; for (let i = 0; i < N; i++) el('circle', { cx, r: 48, fill: 'none', stroke: '#ffd166', 'stroke-width': 4, 'stroke-dasharray': '10 8', opacity: 0 }, ghosts);
    const ball = el('g', {}, g); el('circle', { r: 50, fill: '#e63946' }, ball); el('circle', { cx: -16, cy: -18, r: 14, fill: '#ffffff', opacity: .45 }, ball);
    const arrow = el('g', {}, g); el('path', { d: 'M0 0 L0 110 M-26 82 L0 112 L26 82', stroke: '#ffd166', 'stroke-width': 12, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, arrow); txt(arrow, 40, 70, 'Gravity', 38, 800, '#ffd166', { anchor: 'start' });
    const thud = el('ellipse', { cx, cy: ground + 4, rx: 90, ry: 14, fill: '#ffffff', opacity: 0 }, g);
    const yAt = f => top - 20 + (ground - 50 - top + 20) * f * f; // distance grows with the square of time
    ghosts.childNodes.forEach((c, i) => c.setAttribute('cy', yAt((i + 1) / (N + 1))));
    return (k, t) => {
      const f = clamp((k - .2) / 1.9), y = k < .2 ? top - 20 + Math.sin(t * 2) * 4 * (1 - k * 5) : yAt(f), L0 = 2.1;
      const land = k >= L0, bounceY = land ? -Math.abs(Math.sin(clamp((k - L0) / .9) * Math.PI * 2)) * 90 * (1 - clamp((k - L0) / .9)) : 0;
      ball.setAttribute('transform', `translate(${cx},${y + bounceY}) scale(${land && bounceY > -4 ? 1.06 : 1},${land && bounceY > -4 ? .94 : 1})`);
      hand.setAttribute('opacity', 1 - ease(prog(k, .05, .4))); hand.setAttribute('transform', `translate(0,${-40 * ease(prog(k, .05, .4))})`);
      ghosts.childNodes.forEach((c, i) => c.setAttribute('opacity', f > (i + 1) / (N + 1) ? .7 * ease(prog(k, 1, 1.4)) : 0));
      arrow.setAttribute('opacity', ease(prog(k, .3, .7)) * (1 - ease(prog(k, 2.2, 2.6)))); arrow.setAttribute('transform', `translate(${cx + 90},${y - 40}) scale(${1 + .5 * f})`);
      thud.setAttribute('opacity', land ? .5 * (1 - clamp((k - L0) * 2)) : 0); thud.setAttribute('rx', 60 + 80 * clamp((k - L0) * 2));
    };
  }
  function sciPendulum(g, ctx, cx) {
    const px = cx, py = 330, L = 440;
    el('rect', { x: px - 220, y: py - 30, width: 440, height: 30, rx: 10, fill: '#6b4226' }, g);
    const trail = el('path', { fill: 'none', stroke: '#ffd166', 'stroke-width': 5, 'stroke-dasharray': '12 10', opacity: 0 }, g);
    const arm = el('g', {}, g); el('line', { x1: 0, y1: 0, x2: 0, y2: L, stroke: '#cfd8e3', 'stroke-width': 6 }, arm);
    el('circle', { cx: 0, cy: L, r: 56, fill: '#ffd166', stroke: '#b88a1f', 'stroke-width': 6 }, arm); el('circle', { cx: -18, cy: L - 18, r: 14, fill: '#ffffff', opacity: .5 }, arm);
    el('circle', { cx: px, cy: py, r: 12, fill: '#4a5a6a' }, g);
    const A0 = 40;
    const pt = a => `${px + Math.sin(a * Math.PI / 180) * L} ${py + Math.cos(a * Math.PI / 180) * L}`;
    trail.setAttribute('d', `M${pt(-A0)} A${L} ${L} 0 0 0 ${pt(A0)}`);
    return (k, t, i, C) => {
      const t1 = C.at[1] != null ? C.at[1] : 1e9; let a;
      if (t < t1) a = -A0 * ease(prog(t, C.at[0] + .2, C.at[0] + 1.2)); // pulled to one side, held
      else { const s = t - t1, damp = 1 - .85 * ease(clamp(k - 2)); a = -A0 * Math.cos(s * Math.PI / 1.1) * damp; } // one swing each way about every 1.1 s; slows in the last step
      arm.setAttribute('transform', `translate(${px},${py}) rotate(${-a})`);
      trail.setAttribute('opacity', .6 * ease(prog(k, 1, 1.4)));
    };
  }
  function waterCycle(g, ctx, words) {
    const sky = el('linearGradient', { id: 'wc' + ctx.uid, x1: 0, y1: 0, x2: 0, y2: 1 }, ctx.defs);
    el('stop', { offset: 0, 'stop-color': '#4ba3e3' }, sky); el('stop', { offset: 1, 'stop-color': '#cdeeff' }, sky);
    el('rect', { width: W, height: H, fill: `url(#wc${ctx.uid})` }, g);
    const sun = el('g', { transform: 'translate(250,330)' }, g); el('circle', { r: 120, fill: '#fff3b0', opacity: .45 }, sun); el('circle', { r: 80, fill: '#ffd23f' }, sun);
    const rays = el('g', {}, sun); for (let i = 0; i < 12; i++) el('line', { x1: 0, y1: -100, x2: 0, y2: -135, stroke: '#ffd23f', 'stroke-width': 8, 'stroke-linecap': 'round', transform: `rotate(${i * 30})` }, rays);
    el('path', { d: 'M820 1080 L820 760 Q1000 740 1060 700 L1380 380 L1520 520 L1600 450 L1920 760 L1920 1080 Z', fill: '#5b8c51' }, g);
    el('path', { d: 'M1380 380 L1320 440 L1360 432 L1392 456 L1420 420 Z', fill: '#ffffff' }, g);
    el('path', { d: 'M0 780 Q300 770 600 790 Q760 800 900 790 L900 1080 L0 1080 Z', fill: '#1d7fb8' }, g);
    const waves = el('g', {}, g); for (let r = 0; r < 3; r++) el('path', { d: `M-120 ${820 + r * 60} q40 -14 80 0 t80 0 t80 0 t80 0 t80 0 t80 0 t80 0 t80 0 t80 0 t80 0 t80 0 t80 0 t80 0`, stroke: '#7fc8f8', 'stroke-width': 5, fill: 'none', opacity: .7 }, waves);
    const river = el('path', { d: 'M1380 470 Q1300 600 1200 640 Q1080 700 1000 780 Q940 830 860 840', stroke: '#4cc9f0', 'stroke-width': 26, fill: 'none', 'stroke-linecap': 'round', 'stroke-dasharray': '1200', 'stroke-dashoffset': 1200 }, g);
    const flow = el('path', { d: 'M1380 470 Q1300 600 1200 640 Q1080 700 1000 780 Q940 830 860 840', stroke: '#ffffff', 'stroke-width': 6, fill: 'none', 'stroke-dasharray': '24 60', opacity: 0 }, g);
    const vap = el('g', {}, g); for (let i = 0; i < 7; i++) el('path', { d: 'M0 0 q-16 -30 0 -60 t0 -60 t0 -60', stroke: '#ffffff', 'stroke-width': 7, fill: 'none', 'stroke-linecap': 'round' }, vap);
    const cloudG = el('g', { transform: 'translate(1240,350)' }, g), cl = cloudShape(cloudG, 1.6, '#ffffff');
    const rain = el('g', {}, g); for (let i = 0; i < 26; i++) el('line', { x1: 0, y1: 0, x2: -8, y2: 34, stroke: '#2f6fd6', 'stroke-width': 6, 'stroke-linecap': 'round' }, rain);
    const arc = el('path', { d: 'M560 620 Q700 300 1040 320', stroke: '#ffffff', 'stroke-width': 8, fill: 'none', 'stroke-dasharray': '18 14', opacity: 0 }, g);
    const tags = [[480, 690], [1650, 310], [1690, 640], [1350, 830]].map(([x, y], i) => { const q = el('g', { transform: `translate(${x},${y})` }, g), lab = String(words[i] || ''), [a, b] = lab.split(/:\s*/);
      const w = Math.min(560, Math.max(260, (b ? Math.max(a.length * 26, b.length * 18) : a.length * 24) + 80));
      const box = el('rect', { x: -w / 2, y: -46, width: w, height: b ? 110 : 80, rx: 24, fill: '#0b1522', opacity: .9, stroke: '#ffd166', 'stroke-width': 4 }, q);
      el('circle', { cx: -w / 2, cy: -46, r: 26, fill: '#ffd166' }, q); txt(q, -w / 2, -35, String(i + 1), 30, 800, '#0b1522');
      txt(q, 0, 4, a, 40, 800, '#ffd166', { max: w - 40 }); if (b) txt(q, 0, 48, b, 30, 600, '#fff', { max: w - 40 }); return { q, box, x, y }; });
    return (k, t, i, C) => {
      const s = (a, b) => ease(prog(k, a, b));
      rays.setAttribute('transform', `rotate(${t * 12})`); waves.setAttribute('transform', `translate(${(t * 30) % 80},0)`);
      const a0 = C.at[0], ev = ease(prog(t, a0, a0 + 1));
      vap.childNodes.forEach((v, j) => { const ph = (t * .4 + j / 7) % 1; v.setAttribute('transform', `translate(${200 + j * 95},${780 - ph * 260})`); v.setAttribute('opacity', .55 * Math.sin(ph * Math.PI) * ev); });
      arc.setAttribute('opacity', .8 * s(.05, .5)); arc.setAttribute('stroke-dashoffset', -t * 40);
      const grow = s(.1, 1); cloudG.setAttribute('transform', `translate(${1240 + Math.sin(t * .5) * 10},350) scale(${lerp(.35, 1, grow)})`);
      cloudG.setAttribute('opacity', lerp(.2, 1, grow)); cl.childNodes.forEach(c => c.setAttribute('fill', mix('#ffffff', '#8a97a8', s(1, 1.5))));
      const rn = s(1.2, 1.6) * (1 - .4 * s(2.6, 3)); rain.childNodes.forEach((d, j) => { const ph = (t * 1.6 + prand(j)) % 1; d.setAttribute('transform', `translate(${1100 + prand(j + 3) * 300},${400 + ph * 230})`); d.setAttribute('opacity', rn * (1 - ph * .4)); });
      river.setAttribute('stroke-dashoffset', 1200 * (1 - s(2, 2.6))); flow.setAttribute('opacity', .7 * s(2.4, 2.8)); flow.setAttribute('stroke-dashoffset', -t * 90);
      tags.forEach((q, j) => { const a = j ? s(j - 1, j - .75) : ev; q.q.setAttribute('opacity', a); q.q.setAttribute('transform', `translate(${q.x},${q.y}) scale(${(lerp(.85, 1, a) * (i === j ? 1.06 : 1)).toFixed(3)})`); q.box.setAttribute('stroke-width', i === j ? 8 : 3); });
    };
  }

  // ---- world map: real country shapes (Natural Earth, public domain, via world-atlas, ISC) from worldmap.json, loaded only when a map scene is used.
  // Places: about 200 cities and landmarks below (latitude, longitude), any country by name, or "lat, lon" typed in.
  const PLACES = 'London 51.51 -0.13|Manchester 53.48 -2.24|Birmingham 52.49 -1.89|Liverpool 53.41 -2.98|Leeds 53.8 -1.55|Bristol 51.45 -2.59|Newcastle 54.98 -1.61|Edinburgh 55.95 -3.19|Glasgow 55.86 -4.25|Cardiff 51.48 -3.18|Belfast 54.6 -5.93|Oxford 51.75 -1.26|Cambridge 52.2 0.12|' +
    'England 52.5 -1.5|Scotland 56.8 -4.2|Wales 52.3 -3.7|Northern Ireland 54.6 -6.7|Dublin 53.35 -6.26|Paris 48.86 2.35|Lyon 45.76 4.84|Marseille 43.3 5.37|Nice 43.7 7.27|Berlin 52.52 13.4|Munich 48.14 11.58|Frankfurt 50.11 8.68|Hamburg 53.55 9.99|Amsterdam 52.37 4.9|Brussels 50.85 4.35|' +
    'Madrid 40.42 -3.7|Barcelona 41.39 2.17|Seville 37.39 -5.98|Malaga 36.72 -4.42|Lisbon 38.72 -9.14|Porto 41.15 -8.61|Rome 41.9 12.5|Milan 45.46 9.19|Venice 45.44 12.32|Florence 43.77 11.26|Naples 40.85 14.27|Athens 37.98 23.73|Vienna 48.21 16.37|Zurich 47.38 8.54|Geneva 46.2 6.14|' +
    'Prague 50.08 14.44|Warsaw 52.23 21.01|Krakow 50.06 19.94|Budapest 47.5 19.04|Copenhagen 55.68 12.57|Stockholm 59.33 18.07|Oslo 59.91 10.75|Helsinki 60.17 24.94|Reykjavik 64.15 -21.94|Moscow 55.76 37.62|Kyiv 50.45 30.52|Istanbul 41.01 28.98|Ankara 39.93 32.86|' +
    'Bucharest 44.43 26.1|Sofia 42.7 23.32|Belgrade 44.79 20.45|Zagreb 45.81 15.98|Dubrovnik 42.65 18.09|Malta 35.9 14.51|Monaco 43.74 7.42|Luxembourg 49.61 6.13|Cyprus 35.13 33.43|Tenerife 28.29 -16.63|Majorca 39.57 2.65|Crete 35.24 24.81|' +
    'Dubai 25.2 55.27|Abu Dhabi 24.45 54.38|Doha 25.29 51.53|Bahrain 26.07 50.56|Riyadh 24.71 46.68|Jeddah 21.49 39.19|Mecca 21.39 39.86|Medina 24.47 39.61|Tel Aviv 32.09 34.78|Jerusalem 31.77 35.21|Amman 31.95 35.93|Beirut 33.89 35.5|Tehran 35.69 51.39|Baghdad 33.31 44.36|Kuwait City 29.38 47.99|Muscat 23.59 58.41|' +
    'Cairo 30.04 31.24|Lagos 6.52 3.38|Abuja 9.08 7.4|Accra 5.6 -0.19|Nairobi -1.29 36.82|Mombasa -4.04 39.67|Addis Ababa 9.03 38.74|Johannesburg -26.2 28.05|Cape Town -33.92 18.42|Durban -29.86 31.02|Casablanca 33.57 -7.59|Marrakesh 31.63 -8.01|Tunis 36.81 10.18|Algiers 36.75 3.06|' +
    'Dakar 14.72 -17.47|Kinshasa -4.44 15.27|Luanda -8.84 13.23|Dar es Salaam -6.79 39.21|Zanzibar -6.16 39.19|Kampala 0.35 32.58|Kigali -1.95 30.06|Harare -17.83 31.05|Lusaka -15.39 28.32|Khartoum 15.5 32.56|Mauritius -20.16 57.5|Seychelles -4.62 55.45|' +
    'Delhi 28.61 77.21|New Delhi 28.61 77.21|Mumbai 19.08 72.88|Bengaluru 12.97 77.59|Bangalore 12.97 77.59|Chennai 13.08 80.27|Kolkata 22.57 88.36|Hyderabad 17.39 78.49|Pune 18.52 73.86|Ahmedabad 23.02 72.57|Jaipur 26.91 75.79|Agra 27.18 78.01|Goa 15.5 73.83|Kochi 9.93 76.27|' +
    'Visakhapatnam 17.69 83.22|Vijayawada 16.51 80.65|Amritsar 31.63 74.87|Varanasi 25.32 83.01|Karachi 24.86 67|Lahore 31.55 74.34|Islamabad 33.68 73.05|Dhaka 23.81 90.41|Kathmandu 27.72 85.32|Colombo 6.93 79.86|Maldives 4.18 73.51|Kabul 34.56 69.21|Tashkent 41.3 69.24|Almaty 43.24 76.89|' +
    'Beijing 39.9 116.41|Shanghai 31.23 121.47|Hong Kong 22.32 114.17|Shenzhen 22.54 114.06|Guangzhou 23.13 113.26|Taipei 25.03 121.57|Tokyo 35.68 139.69|Osaka 34.69 135.5|Kyoto 35.01 135.77|Seoul 37.57 126.98|Bangkok 13.76 100.5|Phuket 7.88 98.39|Singapore 1.35 103.82|' +
    'Kuala Lumpur 3.14 101.69|Jakarta -6.21 106.85|Bali -8.65 115.22|Manila 14.6 120.98|Hanoi 21.03 105.85|Ho Chi Minh City 10.82 106.63|Yangon 16.87 96.2|Phnom Penh 11.56 104.92|' +
    'Sydney -33.87 151.21|Melbourne -37.81 144.96|Brisbane -27.47 153.03|Perth -31.95 115.86|Adelaide -34.93 138.6|Auckland -36.85 174.76|Wellington -41.29 174.78|Christchurch -43.53 172.64|Suva -18.14 178.44|Honolulu 21.31 -157.86|' +
    'New York 40.71 -74.01|Washington 38.91 -77.04|Boston 42.36 -71.06|Philadelphia 39.95 -75.17|Chicago 41.88 -87.63|Los Angeles 34.05 -118.24|San Francisco 37.77 -122.42|Seattle 47.61 -122.33|Las Vegas 36.17 -115.14|Miami 25.76 -80.19|Orlando 28.54 -81.38|' +
    'Houston 29.76 -95.37|Dallas 32.78 -96.8|Atlanta 33.75 -84.39|Denver 39.74 -104.99|Anchorage 61.22 -149.9|Toronto 43.65 -79.38|Vancouver 49.28 -123.12|Montreal 45.5 -73.57|Ottawa 45.42 -75.7|Mexico City 19.43 -99.13|Cancun 21.16 -86.85|Havana 23.11 -82.37|' +
    'Kingston 17.97 -76.79|Nassau 25.05 -77.35|Barbados 13.1 -59.62|Bogota 4.71 -74.07|Lima -12.05 -77.04|Quito -0.18 -78.47|Caracas 10.48 -66.9|Santiago -33.45 -70.67|Buenos Aires -34.6 -58.38|Sao Paulo -23.55 -46.63|Rio de Janeiro -22.91 -43.17|Brasilia -15.79 -47.88|' +
    'Mount Everest 27.99 86.93|Amazon rainforest -3.47 -62.2|Sahara 23.4 13|Great Barrier Reef -18.29 147.7|Niagara Falls 43.08 -79.07|Grand Canyon 36.11 -112.11|Mount Kilimanjaro -3.07 37.35|North Pole 84 0|Equator 0 0|Greenwich 51.48 0';
  const PLACE_AT = {}; PLACES.split('|').forEach(r => { const m = r.match(/^(.+) (-?[\d.]+) (-?[\d.]+)$/); if (m) PLACE_AT[m[1].toLowerCase()] = [+m[2], +m[3]]; });
  const COUNTRY_ALIAS = { usa: 'united states of america', us: 'united states of america', 'united states': 'united states of america', america: 'united states of america', uk: 'united kingdom', britain: 'united kingdom', 'great britain': 'united kingdom',
    'czech republic': 'czechia', 'ivory coast': "côte d'ivoire", 'cote divoire': "côte d'ivoire", 'north macedonia': 'macedonia', bosnia: 'bosnia and herz.', 'bosnia and herzegovina': 'bosnia and herz.', swaziland: 'eswatini', holland: 'netherlands', uae: 'united arab emirates',
    'south sudan': 's. sudan', 'central african republic': 'central african rep.', 'dominican republic': 'dominican rep.', 'solomon islands': 'solomon is.', 'falkland islands': 'falkland is.', 'equatorial guinea': 'eq. guinea', 'western sahara': 'w. sahara',
    drc: 'dem. rep. congo', 'dr congo': 'dem. rep. congo', 'democratic republic of the congo': 'dem. rep. congo', burma: 'myanmar', 'east timor': 'timor-leste', korea: 'south korea', 'republic of ireland': 'ireland', turkiye: 'turkey', 'türkiye': 'turkey' };
  const normPlace = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/^the\s+/, '').replace(/[^a-z0-9.,' -]/g, '').replace(/\s+/g, ' ').trim();
  const lonLatXY = (lat, lon) => [(lon + 180) * 10, (84 - clamp(lat, -60, 84)) * 10];
  let WMAP = null, WFAIL = false; const WWAIT = [];
  function worldMap(cb) {
    if (WMAP) { cb(WMAP); return; } WWAIT.push(cb);
    if (EPEND.__worldmap || typeof fetch !== 'function') return;
    EPEND.__worldmap = fetch('worldmap.json').then(r => r.ok ? r.json() : Promise.reject(new Error('missing'))).then(j => {
      if (!j || !Array.isArray(j.c)) throw new Error('bad map'); WMAP = j; WFAIL = false; WWAIT.splice(0).forEach(f => { try { f(j); } catch (e) { console.error(e); } });
    }).catch(() => { WFAIL = true; WWAIT.splice(0).forEach(f => { try { f(null); } catch (e) {} }); delete EPEND.__worldmap; }); // tries again next time
  }
  /** Where a place is: { xy:[x,y] in map units, country: name or '' } or null. */
  function findPlace(name, map) {
    const raw = String(name || '').trim(), ll = raw.match(/^(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)$/);
    if (ll && Math.abs(+ll[1]) <= 90 && Math.abs(+ll[2]) <= 180) return { xy: lonLatXY(+ll[1], +ll[2]), country: '' };
    const k = normPlace(raw).replace(/,/g, '').replace(/ d\.?c\.?$/, ''); if (!k) return null;
    const c = PLACE_AT[k] || PLACE_AT[k.replace(/\bst\b/g, 'saint')] || PLACE_AT[k.replace(/ city$/, '')]; if (c) return { xy: lonLatXY(c[0], c[1]), country: '' };
    if (!map) return undefined; // not known yet: the map is still loading
    const want = COUNTRY_ALIAS[k] || k, hit = map.c.find(x => normPlace(x.n) === want) || map.c.find(x => normPlace(x.n).replace(/[.]/g, '') === want.replace(/[.]/g, ''));
    return hit && hit.c ? { xy: hit.c, country: hit.n } : null;
  }
  SCENES.map = {
    label: 'World map (pins on real places, zoom, travel lines)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'places', per: 'lang', kind: 'lines', label: 'Places, one per line, as: place | words on the pin. A place can be a city (London, Mumbai, New York), a country (India, Brazil: it lights up), or a position as latitude, longitude (for example 51.5, -0.1). Optional 3rd part: the spoken line it appears with.' },
      { k: 'style', per: 'data', kind: 'select', options: [['pins', 'Pins that drop in one by one'], ['route', 'A journey: lines join the places in order']], label: 'Style' },
      { k: 'zoom', per: 'data', kind: 'select', options: [['fit', 'Zoom in to the places'], ['world', 'Whole world']], label: 'View' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per place works best)' },
    ],
    defaults: { data: { style: 'route', zoom: 'fit' }, lang: { heading: 'Our journey', places: ['London | Start here', 'Dubai | Stop 1', 'Singapore | Stop 2'], note: '', lines: ['We start in London.', 'Then we fly to Dubai.', 'And on to Singapore.'] } },
    build(g, S, ctx) {
      const items = (S.L.places || []).map(splitParts).filter(a => a[0]).slice(0, 12), n = Math.max(1, items.length), route = S.data.style === 'route', fitV = S.data.zoom !== 'world';
      el('rect', { width: W, height: H, fill: '#0b1522' }, g);
      const mapG = el('g', {}, g), grat = el('g', { opacity: .35 }, mapG), land = el('g', {}, mapG), hiG = el('g', {}, mapG);
      for (let lon = -150; lon <= 150; lon += 30) el('line', { x1: (lon + 180) * 10, x2: (lon + 180) * 10, y1: 0, y2: 1440, stroke: '#13263b', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }, grat);
      for (let lat = -60; lat <= 60; lat += 30) el('line', { x1: 0, x2: 3600, y1: (84 - lat) * 10, y2: (84 - lat) * 10, stroke: lat ? '#13263b' : '#1b3a5c', 'stroke-width': lat ? 2 : 3, 'vector-effect': 'non-scaling-stroke' }, grat);
      const legs = el('g', {}, g), pinsG = el('g', {}, g);
      const band = el('g', {}, g); el('rect', { width: W, height: 260, fill: '#0b1522', opacity: .55 }, band);
      middleBrand(g, ctx); const head = headingOf(g, ctx, S.L.heading, 190);
      const note = txt(g, 960, 1050, S.L.note || '', 26, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } }); void note;
      const msg = txt(g, 960, 560, '', 40, 700, '#ffd166', { max: 1600 });
      const P = items.map(([name, words]) => ({ name, words: words || name, at: null, hi: null }));
      P.forEach(p => { p.q = el('g', { opacity: 0 }, pinsG); p.pin = el('g', {}, p.q);
        el('path', { d: 'M0 0 C-10 -22 -30 -34 -30 -58 A30 30 0 1 1 30 -58 C30 -34 10 -22 0 0Z', fill: '#ffd166', stroke: '#0b1522', 'stroke-width': 5 }, p.pin); el('circle', { cx: 0, cy: -58, r: 11, fill: '#0b1522' }, p.pin);
        p.lab = el('g', {}, p.q); p.box = el('rect', { height: 64, rx: 32, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 3, opacity: .92 }, p.lab); p.tx = txt(p.lab, 0, 0, p.words, 36, 800, '#fff', { max: 460 }); });
      const resolve = map => { const miss = []; P.forEach(p => { if (p.at) return; const f = findPlace(p.name, map); if (f) { p.at = f.xy; p.country = f.country; } else if (f === null) miss.push(p.name); });
        if (map) { const want = new Set(P.filter(p => p.country).map(p => p.country)); map.c.forEach(c => { const e = el('path', { d: c.d, fill: '#1b3a5c', stroke: '#0d1b2a', 'stroke-width': 1.2, 'vector-effect': 'non-scaling-stroke' }, want.has(c.n) ? hiG : land); P.forEach(p => { if (p.country === c.n) p.hi = e; }); }); }
        else if (WFAIL) msg.textContent = 'The map could not load. Check your connection and open this video again.';
        if (miss.length && ctx.preview) msg.textContent = 'Not found on the map: ' + miss.join(', ') + '. Try a city, a country, or latitude, longitude.'; };
      resolve(null); worldMap(resolve);
      const T = partTimes(S, ctx, n, items.map(a => a[2]), this.base, items.map(a => a[0])), FLY = 1.4;
      const pinAt = i => T.at[i] + (route && i ? FLY : 0); // on a journey, the pin drops when the line arrives
      const legEls = P.slice(1).map(() => { const e = el('g', {}, legs); return { path: el('path', { fill: 'none', stroke: '#ffd166', 'stroke-width': 7, 'stroke-dasharray': '18 12', 'stroke-linecap': 'round' }, e), plane: el('g', {}, e) }; });
      legEls.forEach(L => cardIcon(el('g', { transform: 'scale(.42)' }, L.plane), 'plane'));
      const world = { s: 1920 / 3600, x: 960, y: 600 }; // centre of the map (map units 1800, 720) goes to the screen centre
      const fitView = () => { const pts = P.filter(p => p.at).map(p => p.at); if (!pts.length || !fitV) return world;
        let x0 = Math.min(...pts.map(p => p[0])), x1 = Math.max(...pts.map(p => p[0])), y0 = Math.min(...pts.map(p => p[1])), y1 = Math.max(...pts.map(p => p[1]));
        const w = Math.max(280, x1 - x0 + 160), h = Math.max(170, y1 - y0 + 200), s = clamp(Math.min(1640 / w, 560 / h), world.s, 6);
        return { s, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 - 15 / s }; };
      return u => {
        const t = T.lines ? u * ctx.dur : u * this.base, F = fitView(), z = ease(prog(t, .2, Math.max(1.4, T.at[0] + .6)));
        const s = Math.exp(lerp(Math.log(world.s), Math.log(F.s), z)), mcx = lerp(1800, F.cx != null ? F.cx : 1800, z), mcy = lerp(720, F.cy != null ? F.cy : 720, z);
        const tx = 960 - mcx * s, ty = 600 - mcy * s, SX = xy => [xy[0] * s + tx, xy[1] * s + ty];
        mapG.setAttribute('transform', `translate(${tx.toFixed(1)},${ty.toFixed(1)}) scale(${s.toFixed(4)})`);
        head.setAttribute('opacity', ease(prog(t, 0, .5)));
        const placed = [], pinsAll = P.map((p, i) => p.at && !p.country && t >= pinAt(i) ? SX(p.at) : null);
        P.forEach((p, i) => { if (!p.at) { p.q.setAttribute('opacity', 0); return; } const a = pinAt(i), d = prog(t, a, a + .45), [x, y] = SX(p.at);
          p.q.setAttribute('opacity', ease(prog(t, a, a + .25)));
          p.pin.setAttribute('transform', `translate(0,${-90 * (1 - bounce(d))})`); p.pin.setAttribute('opacity', p.country ? 0 : 1);
          if (p.hi) p.hi.setAttribute('fill', mix('#1b3a5c', '#ffd166', ease(prog(t, a, a + .5))));
          let w = 200; try { w = p.tx.getComputedTextLength(); } catch (e) {} const bw = w + 50, up = p.country ? 0 : 1;
          const hit = (lx, ly) => placed.some(q => Math.abs(q[0] - (x + lx)) < (bw + q[2]) / 2 + 8 && Math.abs(q[1] - (y + ly)) < 70) || pinsAll.slice(0, i + 1).some(q => q && Math.abs(q[0] - (x + lx)) < bw / 2 + 24 && q[1] - 100 < y + ly + 30 && q[1] > y + ly - 30);
          const tries = up ? [[0, -128], [bw / 2 + 40, -50], [-bw / 2 - 40, -50], [0, 40], [0, -200], [0, 110]] : [[0, 0], [0, 70], [0, -70]]; // above the pin, then beside it, then below
          const [lx, ly] = tries.find(([a, b]) => !hit(a, b)) || tries[0]; placed.push([x + lx, y + ly, bw]);
          p.box.setAttribute('x', lx - bw / 2); p.box.setAttribute('width', bw); p.box.setAttribute('y', ly - 44); p.tx.setAttribute('x', lx); p.tx.setAttribute('y', ly + 1);
          p.q.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`); });
        legEls.forEach((L, i) => { const A = P[i].at, B = P[i + 1].at; if (!route || !A || !B) { L.path.setAttribute('d', ''); L.plane.setAttribute('opacity', 0); return; }
          const a = T.at[i + 1], f = prog(t, a, a + FLY), e = ease(f), [ax, ay] = SX(A), [bx, by] = SX(B), dist = Math.hypot(bx - ax, by - ay), mx = (ax + bx) / 2, my = (ay + by) / 2 - Math.min(260, dist * .3);
          const pt = v => [(1 - v) * (1 - v) * ax + 2 * (1 - v) * v * mx + v * v * bx, (1 - v) * (1 - v) * ay + 2 * (1 - v) * v * my + v * v * by];
          const pts = []; for (let j = 0; j <= 24; j++) pts.push(pt(e * j / 24)); L.path.setAttribute('d', f > 0 ? 'M' + pts.map(p => p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' L') : '');
          const [px, py] = pt(e), [qx, qy] = pt(Math.min(1, e + .02)), ang = Math.atan2(qy - py, qx - px) * 180 / Math.PI;
          L.plane.setAttribute('transform', `translate(${px.toFixed(1)},${py.toFixed(1)}) rotate(${ang.toFixed(1)})`); L.plane.setAttribute('opacity', f > 0 && f < 1 ? 1 : 0); });
      };
    },
  };
  function middleBrand(g, ctx) { const br = el('g', {}, g); el('rect', { x: 40, y: 24, width: 440, height: 80, rx: 40, fill: '#0b1522', opacity: .88, stroke: '#ffd166', 'stroke-width': 2 }, br); bulb(br, 92, 68, .85, false); txt(br, 138, 81, ctx.channelName, 40, 800, '#fff6dc', { anchor: 'start', max: 320 }); }
  const COMMON_COUNTRIES = 'india|pakistan|bangladesh|sri lanka|nepal|china|japan|south korea|indonesia|thailand|vietnam|malaysia|philippines|australia|new zealand|france|germany|spain|portugal|italy|greece|ireland|netherlands|belgium|switzerland|austria|poland|sweden|norway|denmark|finland|iceland|russia|ukraine|turkey|egypt|morocco|nigeria|ghana|kenya|ethiopia|south africa|tanzania|uganda|brazil|argentina|chile|peru|colombia|mexico|canada|united states|usa|uk|united kingdom|britain|great britain|saudi arabia|united arab emirates|uae|qatar|oman|iran|iraq|israel|jordan|afghanistan|kazakhstan|mongolia|greenland|madagascar|cuba|jamaica';
  /** Place names found in some words, in the order they are said (cities and landmarks from the list above, and common countries). */
  function placesIn(text) {
    const s = ' ' + normPlace(text).replace(/[^a-z' ]/g, ' ') + ' ', hits = [];
    const keys = Object.keys(PLACE_AT).concat(COMMON_COUNTRIES.split('|')).concat(WMAP ? WMAP.c.map(c => normPlace(c.n)) : []).filter((k, i, a) => a.indexOf(k) === i && k.length > 2 && !/^(equator|north pole|greenwich)$/.test(k)).sort((a, b) => b.length - a.length);
    let rest = s; keys.forEach(k => { const re = new RegExp(' ' + k.replace(/[.]/g, '\\.') + ' '); const m = rest.match(re); if (m) { hits.push([m.index, k]); rest = rest.slice(0, m.index) + ' ' + '#'.repeat(k.length) + ' ' + rest.slice(m.index + m[0].length); } });
    return hits.sort((a, b) => a[0] - b[0]).map(h => h[1].replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/^(Uk|Usa|Uae)$/, x => x.toUpperCase()));
  }

  // ---- maths board: each step is written on, lined up on the = sign
  const SUPS = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', n: 'ⁿ', x: 'ˣ', '+': '⁺', '-': '⁻' };
  const mathPretty = s => String(s || '').replace(/->/g, '→').replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/!=/g, '≠').replace(/\+-/g, '±').replace(/\bsqrt\s*/g, '√').replace(/\bpi\b/g, 'π')
    .replace(/(\d)\s*\*\s*(\d)/g, '$1 × $2').replace(/\*/g, '×').replace(/\^\(?([0-9nx+-]+)\)?/g, (m, d) => d.split('').map(c => SUPS[c] || c).join('')).replace(/_(\d+)/g, (m, d) => subDigits(d));
  const BOARDS = { chalk: ['#24443a', '#f4f1e8', '#ffd166', '#6b4f2e'], white: ['#f7f7f2', '#1b2433', '#d62828', '#b0b8c4'], brand: ['#13263b', '#ffffff', '#ffd166', '#1b3a5c'] };
  SCENES.equation = {
    label: 'Maths board (working written out step by step)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'steps', per: 'lang', kind: 'lines', label: 'Steps, 1 to 6, one per line, as: working | small note. For example: 2x + 3 = 11 | take 3 from both sides. Write powers as x^2, times as *, square root as sqrt. Optional 3rd part: the spoken line it appears with.' },
      { k: 'board', per: 'data', kind: 'select', options: [['chalk', 'Chalkboard'], ['white', 'Whiteboard'], ['brand', 'My brand colours']], label: 'Board' },
      { k: 'box', per: 'data', kind: 'select', options: [['yes', 'Put a box round the answer (the last step)'], ['no', 'No box']], label: 'Answer' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (one line per step works best)' },
    ],
    defaults: { data: { board: 'chalk', box: 'yes' }, lang: { heading: 'Solve for x', steps: ['2x + 3 = 11', '2x = 8 | take 3 from both sides', 'x = 4 | divide both sides by 2'], note: '', lines: ['Here is our equation.', 'First, take 3 from both sides.', 'Then divide by 2. So x is 4.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading);
      const [bg, ink, hi, frame] = BOARDS[S.data.board] || BOARDS.chalk, bx = 160, by = 250, bw = 1600, bh = 640;
      el('rect', { x: bx - 14, y: by - 14, width: bw + 28, height: bh + 28, rx: 30, fill: frame }, g); el('rect', { x: bx, y: by, width: bw, height: bh, rx: 20, fill: bg }, g);
      if (S.data.board !== 'white') for (let i = 0; i < 18; i++) el('circle', { cx: bx + 60 + prand(i) * (bw - 120), cy: by + 40 + prand(i + 30) * (bh - 80), r: 30 + prand(i + 7) * 60, fill: '#ffffff', opacity: .025 }, g); // chalk dust
      const rows = (S.L.steps || []).map(splitParts).filter(a => a[0]).slice(0, 6), n = Math.max(1, rows.length);
      const rowH = Math.min(120, (bh - 60) / n), fs = Math.min(76, rowH * .62), y0 = by + 30 + (bh - 60 - rowH * n) / 2;
      const OP = /\s*(=|≤|≥|≠|≈|<|>)\s*/, parts = rows.map(([w, note]) => { const p = mathPretty(w), m = p.match(OP); return m ? { l: p.slice(0, m.index), op: m[1], r: p.slice(m.index + m[0].length), note } : { l: '', op: '', r: p, note, free: true }; });
      const cw = fs * .56, eqX = clamp(bx + 90 + Math.max(0, ...parts.map(p => p.l.length)) * cw, bx + 260, 1000);
      const R = parts.map((p, i) => {
        const y = y0 + i * rowH + rowH * .7, q = el('g', {}, g), id = 'eq' + (++CLIPN), cp = el('clipPath', { id }, ctx.defs), cr = el('rect', { x: bx, y: y - rowH, width: 0, height: rowH * 1.4 }, cp);
        const w = el('g', { 'clip-path': `url(#${id})` }, q), x0 = p.free ? bx + 80 : eqX - p.l.length * cw - fs * .45;
        if (p.free) txt(w, bx + 80, y, p.r, fs, 700, ink, { anchor: 'start', max: bw - 160 });
        else { txt(w, eqX - fs * .45, y, p.l, fs, 700, ink, { anchor: 'end', max: eqX - bx - 100 }); txt(w, eqX, y, p.op, fs, 700, ink); txt(w, eqX + fs * .45, y, p.r, fs, 700, ink, { anchor: 'start', max: bx + bw - eqX - 120 }); }
        const endX = p.free ? bx + 80 + p.r.length * cw : eqX + fs * .45 + p.r.length * cw, nt = p.note ? txt(q, bx + bw - 50, y - fs * .1, '← ' + p.note, Math.min(36, fs * .55), 600, hi, { anchor: 'end', max: Math.max(220, bx + bw - 50 - endX - 50), attrs: { 'font-style': 'italic' } }) : null;
        return { q, cr, x0: Math.min(x0, bx + 60), x1: Math.min(bx + bw, endX + 40), y, nt, len: (p.l + p.op + p.r).length };
      });
      const last = R[R.length - 1], boxOn = S.data.box !== 'no' && rows.length > 0 && !parts[parts.length - 1].free;
      const box = boxOn ? el('rect', { x: eqX - parts[parts.length - 1].l.length * cw - 60, y: last.y - fs * .95, width: (parts[parts.length - 1].l.length + parts[parts.length - 1].r.length + 2) * cw + 90, height: fs * 1.35, rx: 18, fill: 'none', stroke: hi, 'stroke-width': 6 }, g) : null;
      if (box) { const L = 2 * (+box.getAttribute('width') + +box.getAttribute('height')); box.setAttribute('stroke-dasharray', L); box.dataset.l = L; }
      txt(g, 960, NOTE_Y, S.L.note || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const T = partTimes(S, ctx, n, rows.map(a => a[2]), this.base, null);
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        R.forEach((r, i) => { const a = T.at[i], wt = clamp(.5 + r.len * .045, .7, 1.8), f = prog(t, a, a + wt);
          r.cr.setAttribute('x', r.x0); r.cr.setAttribute('width', Math.max(0, (r.x1 - r.x0) * f));
          const next = T.at[i + 1]; r.q.setAttribute('opacity', next != null && t > next ? lerp(1, .55, ease(prog(t, next, next + .4))) : 1);
          if (r.nt) r.nt.setAttribute('opacity', ease(prog(t, a + wt * .8, a + wt + .3))); });
        if (box) { const a = T.at[n - 1] + clamp(.5 + last.len * .045, .7, 1.8); box.setAttribute('stroke-dashoffset', +box.dataset.l * (1 - ease(prog(t, a, a + .7)))); }
      };
    },
  };

  // ---- graph: a line that draws itself, or bars that grow, one point per spoken line
  function niceTicks(lo, hi) { if (hi <= lo) hi = lo + 1; const raw = (hi - lo) / 5, p = Math.pow(10, Math.floor(Math.log10(raw))), st = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) || p * 10;
    const a = Math.floor(lo / st) * st, b = Math.ceil(hi / st) * st, out = []; for (let v = a; v <= b + st * 1e-6; v += st) out.push(+v.toFixed(10)); return out; }
  SCENES.graph = {
    label: 'Graph (a line that draws itself, or bars that grow)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'points', per: 'lang', kind: 'lines', label: 'Points, 2 to 12, one per line, as: label | number. For example: 2020 | 12. Add ! after the number to highlight it (15!). Optional 3rd part: the spoken line it appears with.' },
      { k: 'kind', per: 'data', kind: 'select', options: [['line', 'Line'], ['bar', 'Bars']], label: 'Kind of graph' },
      { k: 'unit', per: 'lang', kind: 'text', label: 'Unit for the numbers (for example %, £, kg, °C). Leave empty for plain numbers.' },
      { k: 'yTitle', per: 'lang', kind: 'text', label: 'What the numbers are (side of the graph)' },
      { k: 'xTitle', per: 'lang', kind: 'text', label: 'What the labels are (under the graph)' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Source (please say where the numbers come from)' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say' },
    ],
    defaults: { data: { kind: 'line' }, lang: { heading: 'How it changed', points: ['2021 | 10', '2022 | 14', '2023 | 13', '2024 | 18!'], unit: '', yTitle: '', xTitle: '', note: 'Example numbers: add your source', lines: ['In 2021 it was 10.', 'It rose in 2022,', 'dipped a little in 2023,', 'and reached 18 in 2024.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading);
      const pts = (S.L.points || []).map(splitParts).map(a => { const m = String(a[1] || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? { lab: a[0], v: +m[0], hi: /!/.test(a[1]), line: a[2] } : null; }).filter(Boolean).slice(0, 12);
      const n = Math.max(1, pts.length), bar = S.data.kind === 'bar', unit = String(S.L.unit || '').trim(), pre = /^[£$€¥₹]$/.test(unit);
      const fmt = v => { const d = Math.abs(v) < 10 && v % 1 ? 1 : v % 1 ? 1 : 0, s = Math.abs(v) >= 1000 ? v.toLocaleString('en-GB', { maximumFractionDigits: d }) : v.toFixed(d); return pre ? (v < 0 ? '-' + unit + s.slice(1) : unit + s) : unit ? s + (/^[%°]/.test(unit) ? '' : ' ') + unit : s; };
      const X0 = 330, X1 = 1680, Y0 = 820, Y1 = 300, vs = pts.map(p => p.v), ticks = niceTicks(Math.min(0, ...vs), Math.max(0, ...vs, 1e-9)), lo = ticks[0], hi = ticks[ticks.length - 1];
      const Y = v => Y0 - (v - lo) / (hi - lo) * (Y0 - Y1), slot = (X1 - X0) / n, X = i => X0 + slot * (i + .5);
      ticks.forEach(v => { el('line', { x1: X0, x2: X1, y1: Y(v), y2: Y(v), stroke: v === 0 ? '#9fb3c8' : '#1b3a5c', 'stroke-width': v === 0 ? 3 : 2 }, g); txt(g, X0 - 20, Y(v) + 10, fmt(v), 28, 600, '#9fb3c8', { anchor: 'end' }); });
      const step = Math.ceil(n / 8); pts.forEach((p, i) => { if (i % step === 0 || i === n - 1) txt(g, X(i), Y0 + 48, p.lab, 30, 700, '#cfe3ff', { max: slot * step - 10 }); });
      if (S.L.yTitle) txt(g, 110, 560, S.L.yTitle, 32, 700, '#cfe3ff', { max: 520, attrs: { transform: 'rotate(-90 110 560)' } });
      if (S.L.xTitle) txt(g, (X0 + X1) / 2, Y0 + 100, S.L.xTitle, 32, 700, '#cfe3ff', { max: 1200 });
      const anyHi = pts.some(p => p.hi), z = Y(Math.max(lo, Math.min(hi, 0)));
      const bars = bar ? pts.map(p => el('rect', { x: 0, width: slot * .62, rx: 6, fill: !anyHi || p.hi ? '#ffd166' : '#9fb3c8', opacity: !anyHi || p.hi ? 1 : .7 }, g)) : [];
      const path = bar ? null : el('path', { fill: 'none', stroke: '#ffd166', 'stroke-width': 7, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, g);
      const dots = bar ? [] : pts.map(p => el('circle', { cx: 0, cy: 0, r: p.hi ? 15 : 11, fill: '#ffd166', stroke: '#0d1b2a', 'stroke-width': 4 }, g));
      const vl = pts.map(p => { const q = el('g', {}, g); const r = el('rect', { height: 54, rx: 27, fill: '#0b1522', stroke: p.hi ? '#ffd166' : '#1b3a5c', 'stroke-width': 3 }, q); const tt = txt(q, 0, 0, fmt(p.v), 34, 800, '#fff'); return { q, r, tt }; });
      txt(g, 960, NOTE_Y, S.L.note || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const T = partTimes(S, ctx, n, pts.map(p => p.line), this.base, pts.map(p => p.lab)), GROW = .8;
      const showVal = i => bar ? (n <= 8 || pts[i].hi || i === n - 1) : (pts[i].hi || i === n - 1 || i === 0); // a few labels, not a number on every point
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        let d = '', lastI = -1; const cur = T.at.filter(a => t >= a).length - 1;
        pts.forEach((p, i) => { const a = T.at[i], f = ease(prog(t, a, a + GROW)), x = X(i), y = Y(p.v);
          if (bar) { const yy = lerp(z, y, f); bars[i].setAttribute('x', x - slot * .31); bars[i].setAttribute('y', Math.min(z, yy)); bars[i].setAttribute('height', Math.abs(z - yy)); }
          else { if (t >= a) { if (i === 0) d = `M${x} ${y}`; else { const px = X(i - 1), py = Y(pts[i - 1].v); d += ` L${lerp(px, x, f).toFixed(1)} ${lerp(py, y, f).toFixed(1)}`; } lastI = i; }
            dots[i].setAttribute('cx', x); dots[i].setAttribute('cy', y); dots[i].setAttribute('opacity', ease(prog(t, a + GROW * .8, a + GROW + .1))); }
          const on = bar ? showVal(i) : (i === 0 || p.hi || i === cur || i === n - 1), vy = (p.v < 0 ? y + 50 : y - 46), w = 40 + fmt(p.v).length * 19;
          vl[i].r.setAttribute('x', x - w / 2); vl[i].r.setAttribute('width', w); vl[i].r.setAttribute('y', vy - 39); vl[i].tt.setAttribute('x', x); vl[i].tt.setAttribute('y', vy);
          vl[i].q.setAttribute('opacity', on ? ease(prog(t, a + GROW * .7, a + GROW + .2)) : 0); });
        if (path) path.setAttribute('d', d);
      };
    },
  };

  // ---- molecules: atoms come in, join up; or a reaction where the atoms swap partners
  const ELEM = { H: ['#ffffff', 36, 'Hydrogen'], C: ['#3d3d3d', 54, 'Carbon'], N: ['#3a86ff', 52, 'Nitrogen'], O: ['#e63946', 52, 'Oxygen'], Cl: ['#52b788', 58, 'Chlorine'], Na: ['#9b5de5', 60, 'Sodium'], S: ['#f9c74f', 58, 'Sulfur'],
    Mg: ['#8ac926', 58, 'Magnesium'], Ca: ['#adb5bd', 60, 'Calcium'], K: ['#7b2cbf', 62, 'Potassium'], Fe: ['#d08c60', 58, 'Iron'], Cu: ['#c97b3a', 56, 'Copper'], F: ['#90e0ef', 46, 'Fluorine'], P: ['#ff9f1c', 56, 'Phosphorus'], He: ['#ffc8dd', 40, 'Helium'] };
  const DARK_TXT = { H: 1, S: 1, Mg: 1, Ca: 1, F: 1, He: 1, Cl: 1 };
  const MOLS = { // shape in units (about one bond long), and bonds [atom, atom, how many lines]. 'ion' = held by charge, no shared bond
    H2: [[['H', -.55, 0], ['H', .55, 0]], [[0, 1, 1]], 'Hydrogen gas'], O2: [[['O', -.62, 0], ['O', .62, 0]], [[0, 1, 2]], 'Oxygen gas'], N2: [[['N', -.62, 0], ['N', .62, 0]], [[0, 1, 3]], 'Nitrogen gas'], Cl2: [[['Cl', -.7, 0], ['Cl', .7, 0]], [[0, 1, 1]], 'Chlorine gas'],
    H2O: [[['O', 0, -.2], ['H', -.85, .45], ['H', .85, .45]], [[0, 1, 1], [0, 2, 1]], 'Water'], CO2: [[['O', -1.2, 0], ['C', 0, 0], ['O', 1.2, 0]], [[0, 1, 2], [1, 2, 2]], 'Carbon dioxide'], CO: [[['C', -.6, 0], ['O', .6, 0]], [[0, 1, 3]], 'Carbon monoxide'],
    CH4: [[['C', 0, 0], ['H', 0, -1.05], ['H', 1.05, 0], ['H', 0, 1.05], ['H', -1.05, 0]], [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1]], 'Methane'], NH3: [[['N', 0, -.15], ['H', -.95, .5], ['H', .95, .5], ['H', 0, -1.15]], [[0, 1, 1], [0, 2, 1], [0, 3, 1]], 'Ammonia'],
    HCl: [[['H', -.6, 0], ['Cl', .62, 0]], [[0, 1, 1]], 'Hydrogen chloride'], NaCl: [[['Na', -.7, 0], ['Cl', .7, 0]], 'ion', 'Sodium chloride (salt)'], MgO: [[['Mg', -.7, 0], ['O', .65, 0]], 'ion', 'Magnesium oxide'], O3: [[['O', -1, .35], ['O', 0, -.25], ['O', 1, .35]], [[0, 1, 2], [1, 2, 1]], 'Ozone'],
    H2O2: [[['H', -1.2, -.5], ['O', -.55, .1], ['O', .55, -.1], ['H', 1.2, .5]], [[0, 1, 1], [1, 2, 1], [2, 3, 1]], 'Hydrogen peroxide'], SO2: [[['O', -1.05, .35], ['S', 0, -.2], ['O', 1.05, .35]], [[0, 1, 2], [1, 2, 2]], 'Sulfur dioxide'],
    C2H6: [[['C', -.6, 0], ['C', .6, 0], ['H', -1.2, -.85], ['H', -1.55, .35], ['H', -.9, 1], ['H', 1.2, .85], ['H', 1.55, -.35], ['H', .9, -1]], [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1], [1, 5, 1], [1, 6, 1], [1, 7, 1]], 'Ethane'],
    He: [[['He', 0, 0]], [], 'Helium'], Fe: [[['Fe', 0, 0]], [], 'Iron'], C: [[['C', 0, 0]], [], 'Carbon'], Mg: [[['Mg', 0, 0]], [], 'Magnesium'], Na: [[['Na', 0, 0]], [], 'Sodium'], Cu: [[['Cu', 0, 0]], [], 'Copper'], S: [[['S', 0, 0]], [], 'Sulfur'] };
  function parseFormula(f) { f = String(f || '').replace(/[\s₀-₉]/g, c => c.trim() ? String('₀₁₂₃₄₅₆₇₈₉'.indexOf(c)) : ''); const out = []; let rest = f;
    rest = rest.replace(/([A-Z][a-z]?)(\d*)/g, (m, e, d) => { if (!ELEM[e]) return m; for (let i = 0; i < (+d || 1); i++) out.push(e); return ''; }); return rest || !out.length || out.length > 24 ? null : out; }
  /** Shape for a formula: a known one, or a simple star around the middle atom (marked as a simple picture). */
  function molShape(f) {
    const key = String(f || '').replace(/\s/g, '').replace(/[₀-₉]/g, c => '₀₁₂₃₄₅₆₇₈₉'.indexOf(c)); if (MOLS[key]) { const [a, b, nm] = MOLS[key]; return { atoms: a.map(x => x.slice()), bonds: b === 'ion' ? [] : b, ion: b === 'ion', name: nm, f: key }; }
    const at = parseFormula(key); if (!at) return null;
    const counts = {}; at.forEach(e => { counts[e] = (counts[e] || 0) + 1; }); const mid = Object.keys(counts).find(e => e !== 'H' && counts[e] === 1);
    if (mid && at.length <= 9) { const others = at.filter((e, i) => !(e === mid && i === at.indexOf(mid))); return { atoms: [[mid, 0, 0]].concat(others.map((e, i) => [e, Math.cos(i / others.length * 6.283 - 1.57) * 1.15, Math.sin(i / others.length * 6.283 - 1.57) * 1.15])), bonds: others.map((e, i) => [0, i + 1, 1]), simple: true, f: key, name: '' }; }
    const c = Math.ceil(Math.sqrt(at.length)); return { atoms: at.map((e, i) => [e, (i % c - (c - 1) / 2) * 1.1, (Math.floor(i / c) - (Math.ceil(at.length / c) - 1) / 2) * 1.1]), bonds: [], simple: true, f: key, name: '' };
  }
  const molWidth = m => { const xs = m.atoms.map(a => a[1]); return Math.max(...xs) - Math.min(...xs) + 1.3; }, molHeight = m => { const ys = m.atoms.map(a => a[2]); return Math.max(...ys) - Math.min(...ys) + 1.3; };
  function atomNode(parent, e, R) { const q = el('g', {}, parent), [col, r] = ELEM[e] || ['#cccccc', 50], rr = r * R / 100;
    el('circle', { r: rr, fill: col, stroke: '#0b1522', 'stroke-width': 4 }, q); el('circle', { cx: -rr * .32, cy: -rr * .35, r: rr * .28, fill: '#ffffff', opacity: .35 }, q);
    txt(q, 0, rr * .36, e, rr * .95, 800, DARK_TXT[e] ? '#1b2433' : '#ffffff'); return q; }
  SCENES.molecule = {
    label: 'Molecules (atoms join up, or a chemical reaction)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'formula', per: 'data', kind: 'text', label: 'A formula (H2O, CO2, CH4, NH3, NaCl, O2...) or a reaction with an arrow, for example: 2H2 + O2 -> 2H2O, or CH4 + 2O2 -> CO2 + 2H2O' },
      { k: 'name', per: 'lang', kind: 'text', label: 'Name shown at the end (for example Water). Leave empty for the usual name.' },
      { k: 'key', per: 'data', kind: 'select', options: [['yes', 'Show what each colour means (H = Hydrogen...)'], ['no', 'No key']], label: 'Key' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (3 lines works well: the atoms, they join, what it is)' },
    ],
    defaults: { data: { formula: 'H2O', key: 'yes' }, lang: { heading: 'What is water made of?', name: '', note: '', lines: ['Water is made of tiny atoms.', 'One oxygen atom joins two hydrogen atoms.', 'Together they make one water molecule: H2O.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading);
      const raw = String(S.data.formula || 'H2O').trim().slice(0, 80), sides = raw.split(/\s*(?:->|→|=>|=)\s*/), react = sides.length === 2;
      const msg = txt(g, 960, 960, '', 34, 700, '#ffd166', { max: 1700 });
      const terms = s => s.split(/\s+\+\s+|\s*\+\s*/).map(x => x.trim()).filter(Boolean).flatMap(x => { const m = x.match(/^(\d+)\s*(.+)$/), k = m ? Math.min(6, +m[1]) : 1, f = m ? m[2] : x, sh = molShape(f); return sh ? Array.from({ length: k }, () => molShape(f)) : [null]; });
      const L = react ? terms(sides[0]) : [], Rt = react ? terms(sides[1]) : [molShape(raw)];
      if ([...L, ...Rt].some(x => !x) || !Rt.length || (react && !L.length)) { msg.textContent = 'Could not read "' + raw + '". Try a formula like H2O, or a reaction like 2H2 + O2 -> 2H2O.'; return u => head.setAttribute('opacity', 1); }
      const layout = (ms, cx, span) => { const tw = ms.reduce((a, m) => a + molWidth(m), 0) + (ms.length - 1) * .7, U = Math.min(react ? 130 : 190, span / tw, 420 / Math.max(...ms.map(molHeight))); let x = cx - tw * U / 2;
        return { U, pos: ms.map(m => { const w = molWidth(m), xs = m.atoms.map(a => a[1]), mx = x + (w / 2 - (Math.max(...xs) + Math.min(...xs)) / 2 + 0) * U - (w / 2) * U + w * U / 2; const c = x + w * U / 2; x += (w + .7) * U; return { c, off: c - ((Math.max(...xs) + Math.min(...xs)) / 2) * U, mx }; }) }; };
      const CY = 560, LA = react ? layout(L, 470, 800) : null, RA = react ? layout(Rt, 1450, 800) : layout(Rt, 960, 1100);
      const bondsG = el('g', {}, g), atomsG = el('g', {}, g), labG = el('g', {}, g);
      const placeAtoms = (ms, A) => ms.flatMap((m, mi) => m.atoms.map(([e, x, y], ai) => ({ e, m: mi, ai, x: A.pos[mi].off + x * A.U, y: CY + y * A.U, U: A.U })));
      const PL = react ? placeAtoms(L, LA) : [], PR = placeAtoms(Rt, RA);
      const bondEls = (ms, P) => ms.flatMap((m, mi) => m.bonds.map(([a, b, k]) => { const A = P.find(p => p.m === mi && p.ai === a), B = P.find(p => p.m === mi && p.ai === b), q = el('g', {}, bondsG), dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
        for (let j = 0; j < k; j++) { const o = (j - (k - 1) / 2) * 16; el('line', { x1: A.x + nx * o, y1: A.y + ny * o, x2: B.x + nx * o, y2: B.y + ny * o, stroke: '#cfd8e3', 'stroke-width': 9, 'stroke-linecap': 'round' }, q); } return { q, A, B }; }));
      const BL = react ? bondEls(L, PL) : [], BR = bondEls(Rt, PR);
      // which atom goes where: same element, in order. A reaction that does not balance is shown as before and after, with a note.
      let move = null;
      if (react) { const pool = {}; PR.forEach((p, i) => { (pool[p.e] = pool[p.e] || []).push(i); }); const cnt = {}; PL.forEach(p => { cnt[p.e] = (cnt[p.e] || 0) + 1; });
        const ok = Object.keys(pool).length === Object.keys(cnt).length && Object.keys(pool).every(e => pool[e].length === cnt[e]);
        if (ok) { const used = {}; move = PL.map(p => { const j = pool[p.e][used[p.e] = (used[p.e] || 0)]; used[p.e]++; return j; }); }
        else if (ctx.preview) msg.textContent = 'The two sides do not balance (count the atoms of each kind). Shown as before and after.'; }
      const src = react ? PL : PR.map((p, i) => ({ e: p.e, x: clamp(960 + (p.x - 960) * 2.1 + (prand(i) - .5) * 120, 200, 1720), y: clamp(CY + (p.y - CY) * 1.9 + (prand(i + 9) - .5) * 160, 330, 800), U: p.U }));
      const nodesA = src.map(p => atomNode(atomsG, p.e, p.U)), ION = { NaCl: ['+', '−'], MgO: ['2+', '2−'] }, chg = !react && ION[Rt[0].f] ? ION[Rt[0].f] : null, nodesB = react && !move ? PR.map(p => atomNode(atomsG, p.e, p.U)) : [];
      if (chg) nodesA.forEach((q, i) => { const r = (ELEM[src[i].e] || [0, 50])[1] * src[i].U / 100; txt(q, r * .8, -r * .7, chg[i] || '', r * .6, 800, '#ffd166'); }); // ions: held together by opposite charges
      const fText = m => m.f.replace(/(\d+)/g, d => subDigits(d)), name = String(S.L.name || '').trim();
      const formulaUnder = (ms, A, P) => ms.map((m, mi) => { const ys = P.filter(p => p.m === mi).map(p => p.y), q = txt(labG, A.pos[mi].c, Math.max(...ys) + A.U * .55 + 50, fText(m), react ? 40 : 56, 800, '#fff'); return q; });
      const fL = react ? formulaUnder(L, LA, PL) : [], fR = formulaUnder(Rt, RA, PR);
      const plus = (ms, A) => A.pos.slice(1).map((p, i) => txt(labG, (A.pos[i].c + p.c) / 2, CY + 18, '+', 56, 800, '#9fb3c8'));
      const pL = react ? plus(L, LA) : [], pR = react ? plus(Rt, RA) : [];
      const arrow = react ? el('path', { d: 'M895 560 L1025 560 M995 532 L1027 560 L995 588', stroke: '#ffd166', 'stroke-width': 10, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g) : null;
      const fy = Math.max(0, ...fR.map(q => +q.getAttribute('y'))), by = Math.min(940, Math.max(860, fy + 80)), big = txt(g, 960, by, react ? '' : (name || Rt[0].name || ''), 60, 800, '#ffd166', { max: 1600 });
      const simple = Rt.concat(L).some(m => m.simple), sn = simple ? txt(g, 960, Math.min(990, by + 60), 'Simple picture: the real shape is different', 28, 600, '#9fb3c8') : null;
      const els = [...new Set(PR.map(p => p.e))], key = S.data.key !== 'no' ? el('g', {}, g) : null;
      if (key) { const kw = 250, kx = 960 - (els.length * kw) / 2 + kw / 2; els.forEach((e, i) => { const q = el('g', { transform: `translate(${kx + i * kw},285)` }, key); el('circle', { cx: -70, cy: -10, r: 20, fill: ELEM[e][0], stroke: '#0b1522', 'stroke-width': 3 }, q); txt(q, -40, 0, e + ' = ' + ELEM[e][2], 28, 700, '#cfe3ff', { anchor: 'start', max: kw - 40 }); }); }
      txt(g, 960, NOTE_Y, S.L.note || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const C = stepClock(S, ctx, 3, this.base);
      return u => { const t = C.T(u), k = stageOf(t, C.at, C.end, 1.8), a0 = ease(prog(t, C.at[0], C.at[0] + .6)); head.setAttribute('opacity', ease(prog(t, 0, .5)));
        if (key) key.setAttribute('opacity', a0);
        if (!react) { const j = ease(clamp(k)), bob = Math.sin(t * 1.4) * 6 * clamp(k - 1);
          nodesA.forEach((q, i) => { const s = src[i], d = PR[i], x = lerp(s.x + Math.sin(t * 1.3 + i) * 10 * (1 - j), d.x, j), y = lerp(s.y + Math.cos(t * 1.1 + i) * 10 * (1 - j), d.y, j) + bob; q.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)}) scale(${lerp(.6, 1, ease(prog(t, C.at[0] + i * .08, C.at[0] + .5 + i * .08)))})`); q.setAttribute('opacity', ease(prog(t, C.at[0] + i * .08, C.at[0] + .4 + i * .08))); });
          BR.forEach(b => { b.q.setAttribute('opacity', ease(prog(k, .75, 1))); b.q.setAttribute('transform', `translate(0,${bob.toFixed(1)})`); });
          fR.forEach(q => q.setAttribute('opacity', ease(prog(k, 1, 1.4)))); big.setAttribute('opacity', ease(prog(k, 1.2, 1.7))); if (sn) sn.setAttribute('opacity', ease(prog(k, 1.2, 1.7)));
          return; }
        // reaction: 0 = what we start with, 1 = bonds break and atoms move, 2 = new bonds and the new molecules
        const br = ease(prog(k, 0, .3)), mv = ease(prog(k, .25, 1)), nb = ease(prog(k, .9, 1.25)) * (k >= .9 ? 1 : 0);
        arrow.setAttribute('opacity', a0); BL.forEach(b => b.q.setAttribute('opacity', a0 * (1 - br))); fL.concat(pL).forEach(q => q.setAttribute('opacity', a0 * (move ? 1 - br : 1)));
        if (move) nodesA.forEach((q, i) => { const s = PL[i], d = PR[move[i]], lift = Math.sin(mv * Math.PI) * -120 * (i % 2 ? 1 : -.6); q.setAttribute('transform', `translate(${lerp(s.x, d.x, mv).toFixed(1)},${(lerp(s.y, d.y, mv) + lift).toFixed(1)}) scale(${lerp(1, d.U / s.U, mv).toFixed(3)})`); q.setAttribute('opacity', a0); });
        else { nodesA.forEach((q, i) => { q.setAttribute('transform', `translate(${PL[i].x},${PL[i].y})`); q.setAttribute('opacity', a0); }); nodesB.forEach((q, i) => { q.setAttribute('transform', `translate(${PR[i].x},${PR[i].y})`); q.setAttribute('opacity', mv); }); }
        BR.forEach(b => b.q.setAttribute('opacity', nb)); fR.concat(pR).forEach(q => q.setAttribute('opacity', nb));
        big.textContent = name; big.setAttribute('opacity', ease(prog(k, 1.2, 1.7))); if (sn) sn.setAttribute('opacity', ease(prog(k, 1.2, 1.7)));
      };
    },
  };

  // ---- labelled diagrams: a drawing with labels that point at each part, one per spoken line
  const DIAGRAMS = {
    plant: { label: 'A plant', parts: { flower: [960, 375, /flower|petal|bloom/], leaf: [850, 600, /lea(f|ves)/], stem: [970, 660, /stem|stalk/], roots: [955, 820, /root/], soil: [1180, 850, /soil|ground|earth/], sun: [1290, 330, /sun|light/] },
      draw(g) { el('circle', { cx: 1290, cy: 330, r: 70, fill: '#ffd23f' }, g); for (let i = 0; i < 10; i++) el('line', { x1: 1290, y1: 240, x2: 1290, y2: 215, stroke: '#ffd23f', 'stroke-width': 8, 'stroke-linecap': 'round', transform: `rotate(${i * 36} 1290 330)` }, g);
        el('rect', { x: 640, y: 720, width: 640, height: 190, rx: 20, fill: '#7f5539' }, g); el('rect', { x: 640, y: 712, width: 640, height: 22, rx: 11, fill: '#52b788' }, g);
        ['M960 720 q-10 50 -60 90 q-30 26 -40 60', 'M960 720 q14 60 70 96 q24 20 30 50', 'M960 720 q0 80 -6 150', 'M930 790 q-40 0 -70 -20', 'M1000 780 q40 6 60 -10'].forEach(d => el('path', { d, stroke: '#f1e3c6', 'stroke-width': 7, fill: 'none', 'stroke-linecap': 'round' }, g));
        el('path', { d: 'M960 720 Q950 560 962 410', stroke: '#2d6a4f', 'stroke-width': 16, fill: 'none', 'stroke-linecap': 'round' }, g);
        el('path', { d: 'M956 610 Q860 540 790 610 Q860 660 956 610Z', fill: '#40916c' }, g); el('path', { d: 'M956 610 L820 606', stroke: '#2d6a4f', 'stroke-width': 4 }, g);
        el('path', { d: 'M962 520 Q1060 450 1130 520 Q1060 570 962 520Z', fill: '#40916c' }, g); el('path', { d: 'M962 520 L1100 518', stroke: '#2d6a4f', 'stroke-width': 4 }, g);
        for (let i = 0; i < 7; i++) el('ellipse', { cx: 960, cy: 330, rx: 30, ry: 56, fill: '#ff6b9a', transform: `rotate(${i * 51.4} 960 385)` }, g); el('circle', { cx: 960, cy: 385, r: 30, fill: '#ffd23f' }, g); } },
    earth: { label: 'Inside the Earth', parts: { crust: [1172, 380, /crust|surface/], mantle: [740, 640, /mantle/], 'outer core': [1060, 600, /outer core|liquid/], 'inner core': [935, 560, /inner core|solid|centre|center/], atmosphere: [1180, 300, /atmos|air/] },
      draw(g) { el('circle', { cx: 960, cy: 590, r: 318, fill: '#90e0ef', opacity: .25 }, g); el('circle', { cx: 960, cy: 590, r: 300, fill: '#8d6e63' }, g); el('circle', { cx: 960, cy: 590, r: 284, fill: '#e76f51' }, g);
        el('circle', { cx: 960, cy: 590, r: 230, fill: '#f08a4b', opacity: .6 }, g); el('circle', { cx: 960, cy: 590, r: 165, fill: '#f9c74f' }, g); el('circle', { cx: 960, cy: 590, r: 80, fill: '#fff3b0' }, g);
        [[-60, 8], [40, 12], [150, 10], [230, 9]].forEach(([a, w]) => el('path', { d: `M${960 + Math.cos(a * Math.PI / 180) * 300} ${590 + Math.sin(a * Math.PI / 180) * 300} A300 300 0 0 1 ${960 + Math.cos((a + 40) * Math.PI / 180) * 300} ${590 + Math.sin((a + 40) * Math.PI / 180) * 300}`, stroke: '#52b788', 'stroke-width': w * 2, fill: 'none' }, g)); } },
    volcano: { label: 'A volcano', parts: { 'ash cloud': [960, 300, /ash|smoke|cloud|gas/], crater: [960, 400, /crater|top|mouth/], vent: [960, 560, /vent|pipe/], lava: [1130, 560, /lava/], 'magma chamber': [960, 830, /magma/], 'rock layers': [720, 760, /rock|layer/] },
      draw(g, ctx) { el('rect', { x: 600, y: 640, width: 720, height: 260, rx: 16, fill: '#6d4c41' }, g); [690, 760, 830].forEach((y, i) => el('rect', { x: 600, y, width: 720, height: 26, fill: i % 2 ? '#5d4037' : '#8d6e63' }, g));
        el('path', { d: 'M620 650 L900 400 L1020 400 L1300 650 Z', fill: '#795548' }, g); el('path', { d: 'M700 650 L905 470 L1015 470 L1220 650 Z', fill: '#8d6e63', opacity: .6 }, g);
        el('ellipse', { cx: 960, cy: 830, rx: 190, ry: 62, fill: '#e85d04' }, g); el('ellipse', { cx: 960, cy: 830, rx: 120, ry: 34, fill: '#ffba08', opacity: .7 }, g);
        el('path', { d: 'M940 790 L944 410 L976 410 L980 790 Z', fill: '#e85d04' }, g); el('path', { d: 'M1000 410 Q1080 470 1110 540 Q1140 600 1180 650', stroke: '#f48c06', 'stroke-width': 26, fill: 'none', 'stroke-linecap': 'round' }, g);
        const ash = el('g', { 'data-ash': 1 }, g); [[960, 330, 50], [910, 300, 40], [1010, 296, 44], [960, 270, 46]].forEach(([x, y, r]) => el('circle', { cx: x, cy: y, r, fill: '#6c757d', opacity: .9 }, ash)); return ash; } },
    body: { label: 'The human body (main organs)', parts: { brain: [960, 300, /brain|head/], lungs: [895, 520, /lung|breath/], heart: [1005, 565, /heart|blood/], liver: [905, 650, /liver/], stomach: [1025, 660, /stomach|food/], intestines: [960, 770, /intestin|gut|bowel/] },
      draw(g) { const sk = '#cfe3ff'; el('circle', { cx: 960, cy: 300, r: 72, fill: sk, opacity: .25, stroke: sk, 'stroke-width': 5 }, g); el('rect', { x: 935, y: 368, width: 50, height: 40, fill: sk, opacity: .25 }, g);
        el('path', { d: 'M820 420 Q960 395 1100 420 Q1140 430 1140 480 L1120 880 Q960 905 800 880 L780 480 Q780 430 820 420Z', fill: sk, opacity: .2, stroke: sk, 'stroke-width': 5 }, g);
        el('path', { d: 'M790 450 Q740 520 735 700 M1130 450 Q1180 520 1185 700', stroke: sk, 'stroke-width': 40, fill: 'none', 'stroke-linecap': 'round', opacity: .2 }, g);
        el('path', { d: 'M915 300 q-15 -50 45 -52 q60 2 45 52 q-5 30 -45 26 q-40 4 -45 -26z', fill: '#f4a6b7' }, g); el('path', { d: 'M960 250 L960 326 M930 280 q15 10 30 0 M960 290 q15 10 30 0', stroke: '#d77a8f', 'stroke-width': 4, fill: 'none' }, g);
        el('path', { d: 'M945 450 Q880 440 865 520 Q860 590 935 600 Z', fill: '#ef8a9a' }, g); el('path', { d: 'M975 450 Q1040 440 1055 520 Q1060 590 985 600 Z', fill: '#ef8a9a' }, g);
        el('path', { d: 'M1005 600 q-40 -30 -30 -55 q12 -22 30 -6 q18 -16 30 6 q10 25 -30 55z', fill: '#d62828' }, g);
        el('path', { d: 'M850 620 Q900 600 970 625 Q950 690 860 675 Z', fill: '#8b4a3c' }, g); el('path', { d: 'M995 630 Q1070 610 1075 665 Q1060 715 1005 690 Z', fill: '#f2c49b' }, g);
        el('path', { d: 'M880 720 q80 -20 160 0 q20 30 -20 40 q-60 10 -120 0 q-40 10 -20 40 q80 20 160 0', stroke: '#e5989b', 'stroke-width': 22, fill: 'none', 'stroke-linecap': 'round' }, g); } },
  };
  SCENES.diagram = {
    label: 'Labelled diagram (plant, inside the Earth, volcano, human body)', base: 9, captions: true,
    fields: [
      { k: 'heading', per: 'lang', kind: 'text', label: 'Heading on top' },
      { k: 'subject', per: 'data', kind: 'select', options: Object.keys(DIAGRAMS).map(k => [k, DIAGRAMS[k].label]), label: 'Drawing' },
      { k: 'labels', per: 'lang', kind: 'lines', label: 'Labels, 1 to 6, one per line, as: part | small words. Parts: plant: flower, leaf, stem, roots, soil, sun. Earth: crust, mantle, outer core, inner core, atmosphere. Volcano: ash cloud, crater, vent, lava, magma chamber, rock layers. Body: brain, lungs, heart, liver, stomach, intestines. Optional 3rd part: the spoken line it appears with.' },
      { k: 'note', per: 'lang', kind: 'text', label: 'Small note at the bottom' },
      { k: 'lines', per: 'lang', kind: 'lines', label: 'What you say (each label comes in on the line that names it)' },
    ],
    defaults: { data: { subject: 'plant' }, lang: { heading: 'Parts of a plant', labels: ['roots | Take in water', 'stem | Carries water up', 'leaf | Makes food from sunlight', 'flower | Makes seeds'], note: '', lines: ['The roots take in water from the soil.', 'The stem carries it up.', 'The leaves use sunlight to make food.', 'And the flower makes seeds.'] } },
    build(g, S, ctx) {
      middleBg(g, ctx); const head = headingOf(g, ctx, S.L.heading);
      const D = DIAGRAMS[S.data.subject] || DIAGRAMS.plant, pic = el('g', {}, g), extra = D.draw(pic, ctx);
      const items = (S.L.labels || []).map(splitParts).filter(a => a[0]).slice(0, 6), n = Math.max(1, items.length);
      const L = items.map(([part, small, line]) => { const key = Object.keys(D.parts).find(k => k === part.toLowerCase().trim()) || Object.keys(D.parts).find(k => D.parts[k][2].test(part.toLowerCase())); const at = key ? D.parts[key] : null;
        return { part, small: small || '', line, at, side: at ? (at[0] <= 960 ? 'L' : 'R') : 'R' }; });
      ['L', 'R'].forEach(sd => { const grp = L.filter(l => l.side === sd).sort((a, b) => (a.at ? a.at[1] : 900) - (b.at ? b.at[1] : 900)); let y = 250;
        grp.forEach(l => { l.y = Math.max(y + 0, Math.min(890 - (grp.length - grp.indexOf(l) - 1) * 125, l.at ? l.at[1] : 900)); y = l.y + 125; }); });
      const nodes = L.map(l => { const q = el('g', {}, g), bw = 420, x = l.side === 'L' ? 140 : 1360, edge = l.side === 'L' ? x + bw : x, h = l.small ? 104 : 70;
        const lead = l.at ? el('g', {}, q) : null; if (lead) { el('path', { d: `M${l.at[0]} ${l.at[1]} L${(l.at[0] + edge) / 2} ${l.y} L${edge} ${l.y}`, stroke: '#ffd166', 'stroke-width': 5, fill: 'none' }, lead); el('circle', { cx: l.at[0], cy: l.at[1], r: 12, fill: '#ffd166', stroke: '#0b1522', 'stroke-width': 4 }, lead); }
        el('rect', { x, y: l.y - 40, width: bw, height: h, rx: 22, fill: '#0b1522', stroke: '#ffd166', 'stroke-width': 4, opacity: .95 }, q);
        txt(q, x + bw / 2, l.y + 6, l.part.charAt(0).toUpperCase() + l.part.slice(1), 40, 800, '#ffd166', { max: bw - 40 }); if (l.small) txt(q, x + bw / 2, l.y + 48, l.small, 28, 600, '#fff', { max: bw - 40 });
        const ring = l.at ? el('circle', { cx: l.at[0], cy: l.at[1], r: 30, fill: 'none', stroke: '#ffd166', 'stroke-width': 6 }, g) : null; return { q, ring, x: x + bw / 2, y: l.y }; });
      txt(g, 960, NOTE_Y, S.L.note || '', 28, 500, '#9fb3c8', { max: 1700, attrs: { 'font-style': 'italic' } });
      const T = partTimes(S, ctx, n, L.map(l => l.line), this.base, L.map(l => l.part));
      return u => { const t = T.lines ? u * ctx.dur : u * this.base; head.setAttribute('opacity', ease(prog(t, 0, .5)));
        if (extra) extra.setAttribute('transform', `translate(0,${-((t * 12) % 30)})`); // the ash cloud drifts up
        nodes.forEach((nd, i) => { const a = T.at[i]; nd.q.setAttribute('opacity', ease(prog(t, a, a + .4)));
          if (nd.ring) { const p = prog(t, a, a + 1.4); nd.ring.setAttribute('r', 20 + 50 * p); nd.ring.setAttribute('opacity', p > 0 && p < 1 ? 1 - p : 0); } });
      };
    },
  };
  // ---- for the director's check (before a video is made): what each teaching scene could not use
  /** Places that are not on the map. Resolves after the map file loads (countries need it); with no map, only cities and positions are checked. */
  const placesMissing = names => new Promise(res => worldMap(map => res((names || []).filter(n => { const f = findPlace(n, map); return map ? !f : f === null && false; }))));
  const diagramMissing = (subject, parts) => { const D = DIAGRAMS[subject] || DIAGRAMS.plant; return (parts || []).filter(p => { const k = String(p).toLowerCase().trim(); return !D.parts[k] && !Object.keys(D.parts).some(q => D.parts[q][2].test(k)); }); };
  const diagramParts = subject => Object.keys((DIAGRAMS[subject] || DIAGRAMS.plant).parts);
  function moleculeProblem(raw) {
    raw = String(raw || '').trim(); if (!raw) return 'No formula yet.'; const sides = raw.split(/\s*(?:->|→|=>|=)\s*/);
    const terms = s => s.split(/\s*\+\s*/).map(x => x.trim()).filter(Boolean).map(x => { const m = x.match(/^(\d+)\s*(.+)$/); return { k: m ? +m[1] : 1, sh: molShape(m ? m[2] : x), f: m ? m[2] : x }; });
    const all = sides.flatMap(terms), bad = all.filter(x => !x.sh).map(x => x.f); if (bad.length) return `"${bad.join('", "')}" is not a formula this scene can draw (use symbols like H, O, C, N, Na, Cl, for example H2O).`;
    if (sides.length !== 2) return '';
    const count = side => { const c = {}; terms(side).forEach(x => x.sh.atoms.forEach(a => { c[a[0]] = (c[a[0]] || 0) + x.k; })); return c; }, A = count(sides[0]), B = count(sides[1]);
    const els = [...new Set(Object.keys(A).concat(Object.keys(B)))], off = els.filter(e => (A[e] || 0) !== (B[e] || 0));
    return off.length ? `The two sides do not balance: ${off.map(e => `${e} ${A[e] || 0} on the left, ${B[e] || 0} on the right`).join('; ')}.` : '';
  }
  // ==== education pack end ====
  /** Start/end of every scene, and caption timings. */
  /** Seconds needed to read a scene's lines aloud at a relaxed pace (about 150 words a minute) plus the lead-in and tail. */
  function speechNeed(s, lang) {
    const lines = (sceneLang(s, lang).lines || []).filter(x => String(x).trim());
    const words = lines.reduce((a, x) => a + String(x).trim().split(/\s+/).length, 0);
    return words ? Math.ceil((words * .4 + LEAD + TAIL + .4) * 2) / 2 : 0;
  }
  function timeline(ep, lang) {
    let t = 0;
    const scenes = (ep.scenes || []).map((s, i) => ({ s, i })).filter(x => SCENES[x.s.type]).map(({ s, i }) => {
      const take = takeOf(s, lang);
      const dur = take ? takeLength(take) : Math.max(.5, +s.duration || Math.max(SCENES[s.type].base, speechNeed(s, lang), SCENES[s.type].need ? SCENES[s.type].need(s, lang) : 0));
      const o = { i, scene: s, start: t, end: t + dur, dur, take };
      t += dur; return o;
    });
    const caps = [], cues = [];
    scenes.forEach(o => {
      const T = SCENES[o.scene.type], L = sceneLang(o.scene, lang), lines = (L.lines || []).filter(x => String(x).trim());
      const k = o.dur / T.base;
      (T.cues || []).forEach(c => { if (c.sound) cues.push({ t: o.start + c.at * k, sound: c.sound }); });
      if (!lines.length) return;
      const lc = (T.cues || []).filter(c => c.line != null);
      // with a recording, the lines are spread over the time you are speaking (longer lines get more time)
      const from = o.take ? o.start + LEAD - .15 : o.start, span = o.take ? o.take.out - o.take.in : o.dur, endAt = o.take ? from + span + .35 : o.end;
      let starts;
      if (!o.take && lc.length === lines.length && !(Array.isArray(L.lineAt) && L.lineAt.length === lines.length)) starts = lc.map(c => o.start + c.at * k);
      else starts = relStarts(lines, o.take, span, L.lineAt).map(x => from + x);
      lines.forEach((s, j) => caps.push({ start: starts[j] + .15, end: (j + 1 < lines.length ? starts[j + 1] : endAt) - .1, text: s, show: T.captions !== false && o.scene.captions !== false, scene: o.scene, line: j }));
    });
    return { scenes, captions: caps, cues, duration: t };
  }

  /** Builds the animation into an <svg> and returns { duration, render(t) }. */
  function mount(svg, ep, lang, opts = {}) {
    const channel = opts.channel || {}, brand = opts.brand || null;
    CMAP = themeMap(brand);
    LOGO = brand ? { src: brand.logo || '', initials: initialsOf(brand.name) } : null;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.style.fontFamily = 'var(--ex-font, sans-serif)';
    const defs = el('defs', {}, svg);
    const L = langOf(ep, lang), money = moneyFn(L);
    const channelName = brand ? (brand.name || 'Your brand') : ((channel.names || {})[lang] || channel.name || 'Your brand');
    const tagline = brand ? (brand.tagline || '') : ((channel.taglines || {})[lang] || (channel.taglines || {}).en || '');
    const tl = timeline(ep, lang);
    BETA = opts.motion === 'beta' || (opts.motion == null && ep.motion === 'beta');
    const beta = BETA;
    const built = tl.scenes.map((o, idx) => {
      const g = el('g', { opacity: 0 }, svg), cl = (SCENES[o.scene.type] || {}).camera ? null : CAM_LAYOUTS[sceneData(o.scene).cam];
      let body = g, camG = null;
      if (cl) { // the scene is drawn inside a smaller panel (or in full under a corner bubble), with a gold frame where your video goes
        if (cl.panel) { const bgG = el('linearGradient', { id: 'cb' + idx, x1: 0, y1: 0, x2: 1, y2: 1 }, defs); el('stop', { offset: 0, 'stop-color': '#0d1b2a' }, bgG); el('stop', { offset: 1, 'stop-color': '#10294a' }, bgG); el('rect', { width: W, height: H, fill: `url(#cb${idx})` }, g);
          const cp = el('clipPath', { id: 'cc' + idx }, defs); el('rect', { x: cl.panel.x, y: cl.panel.y, width: W * cl.panel.s, height: H * cl.panel.s, rx: 28 }, cp);
          const clipG = el('g', { 'clip-path': `url(#cc${idx})` }, g); body = el('g', { transform: `translate(${cl.panel.x},${cl.panel.y}) scale(${cl.panel.s})` }, clipG);
          el('rect', { x: cl.panel.x, y: cl.panel.y, width: W * cl.panel.s, height: H * cl.panel.s, rx: 28, fill: 'none', stroke: '#ffd166', 'stroke-width': 5 }, g); }
        camG = cl; }
      const S = { data: sceneData(o.scene), L: sceneLang(o.scene, lang) };
      const ctx = { uid: 's' + idx, defs, L, lang, money, preview: !!opts.preview, channelName, tagline, dur: o.dur };
      let draw = () => {};
      try { draw = SCENES[o.scene.type].build.call(SCENES[o.scene.type], body, S, ctx); } catch (e) { console.error('Scene', idx, o.scene.type, e); txt(g, 960, 540, 'Scene error: ' + e.message, 40, 700, '#d62828'); }
      if (camG) { const r = camG.slot, fr = el('g', {}, g); el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: r.r, fill: '#0b1522', opacity: o.take ? 0 : .55 }, fr); el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, rx: r.r, fill: 'none', stroke: '#ffd166', 'stroke-width': 6 }, fr); if (!o.take) txt(fr, r.x + r.w / 2, r.y + r.h / 2 + 8, r.mode === 'fit' ? 'YOUR SCREEN RECORDING' : 'YOUR CAMERA', 30, 800, '#ffd166', { max: r.w - 40 }); }
      fitAll(g);
      return { o, g, draw, still: !!camG };
    });
    const capG = el('g', { opacity: 0 }, svg);
    const capR = el('rect', { x: 260, y: 935, width: 1400, height: 92, rx: 46, fill: '#000', opacity: .62 }, capG);
    const capT = txt(capG, 960, 996, '', 44, 700, '#fff');
    let lastCap = null;
    function render(t) {
      t = clamp(t, 0, Math.max(0, tl.duration - 1e-3));
      built.forEach((b, i) => {
        const { start, end } = b.o, next = built[i + 1];
        const fadeIn = i === 0 ? 1 : ease(prog(t, start - FADE / 2, start + FADE / 2));
        const visible = t >= start - FADE / 2 && (!next || t < end + FADE / 2);
        b.g.setAttribute('opacity', visible ? fadeIn : 0);
        b.g.style.display = visible ? '' : 'none';
        if (visible) { try { b.draw(clamp((t - start) / (end - start))); } catch (e) { /* keep playing */ } }
        if (beta && !b.still) { // scenes with your video stay still so the gold frame matches your camera
          if (!visible) b.g.removeAttribute('transform');
          else { const u = prog(t, start - FADE / 2, start + FADE / 2), d = prog(t, start, end), x = prog(t, end - FADE / 2, end + FADE / 2);
            const sc = (i === 0 ? 1 : lerp(.965, 1, easeOut(u))) * (1 + .018 * d) * (next ? 1 + .02 * easeOut(x) : 1), dy = i === 0 ? 0 : lerp(16, 0, easeOut(u));
            b.g.setAttribute('transform', `translate(960 ${540 + dy}) scale(${sc.toFixed(4)}) translate(-960 -540)`); } }
        else if (b.g.hasAttribute('transform')) b.g.removeAttribute('transform');
      });
      const c = opts.noCaptions ? null : tl.captions.find(c => c.show && t >= c.start && t < c.end);
      if (!c) { capG.setAttribute('opacity', 0); return; }
      capG.setAttribute('opacity', Math.min(prog(t, c.start, c.start + .2), 1 - prog(t, c.end - .2, c.end)));
      if (beta) { const k = settle(prog(t, c.start, c.start + .35)); capG.setAttribute('transform', `translate(960 996) scale(${(.92 + .08 * k).toFixed(4)}) translate(-960 -996)`); } else capG.removeAttribute('transform');
      if (lastCap !== c) {
        lastCap = c; capT.textContent = c.text; capT.setAttribute('font-size', 44); capT.setAttribute('y', 996); capR.setAttribute('y', 935); capR.setAttribute('height', 92);
        let f = 44, w = 600; try { while (capT.getComputedTextLength() > 1700 && f > 34) { f -= 1; capT.setAttribute('font-size', f); }
          if (capT.getComputedTextLength() > 1700) { // a long line: two rows, split at the space nearest the middle, so the words stay big enough to read on a phone
            const t0 = c.text, mid = t0.length / 2; let cut = -1; for (let k = 0; k < t0.length; k++) if (t0[k] === ' ' && (cut < 0 || Math.abs(k - mid) < Math.abs(cut - mid))) cut = k;
            const rows = cut > 0 ? [t0.slice(0, cut), t0.slice(cut + 1)] : [t0]; capT.textContent = ''; f = 40; capT.setAttribute('font-size', f);
            const sp = rows.map((r0, k) => { const e = document.createElementNS('http://www.w3.org/2000/svg', 'tspan'); e.setAttribute('x', 960); e.setAttribute('dy', k ? '1.2em' : 0); e.textContent = r0; capT.appendChild(e); return e; });
            const wid = () => Math.max(...sp.map(e => e.getComputedTextLength()));
            while (wid() > 1700 && f > 24) { f -= 1; capT.setAttribute('font-size', f); }
            capT.setAttribute('y', 996 - f * .6); capR.setAttribute('y', 935 - f * 1.2); capR.setAttribute('height', 92 + f * 1.2); w = Math.min(1860, Math.max(600, wid() + 120));
          } else w = Math.min(1860, Math.max(600, capT.getComputedTextLength() + 120)); } catch (e) {}
        capR.setAttribute('width', w); capR.setAttribute('x', 960 - w / 2);
      }
    }
    render(0);
    return { duration: tl.duration, render, timeline: tl, refit() { built.forEach(b => fitAll(b.g)); lastCap = null; } };
  }

  function initialsOf(name) { const w = String(name || '').trim().split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase(); }
  const pad = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');
  const srtTime = s => `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)},${pad((s % 1) * 1000, 3)}`;
  /** Subtitle file (SRT) for YouTube. Includes every voiceover line, also ones not shown on screen. */
  function srt(ep, lang) { return timeline(ep, lang).captions.map((c, i) => `${i + 1}\n${srtTime(Math.max(0, c.start))} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n'); }
  /** Plain teleprompter script for one language. */
  function script(ep, lang) {
    const tl = timeline(ep, lang), out = [`${(ep.title || {})[lang] || (ep.title || {}).en || ep.id}  (${langOf(ep, lang).name})`, ''];
    tl.scenes.forEach((o, i) => {
      const L = sceneLang(o.scene, lang);
      out.push(`[Scene ${i + 1}: ${SCENES[o.scene.type].label}, ${o.start.toFixed(1)}s to ${o.end.toFixed(1)}s${o.take ? ', follows your recording' : ''}]`);
      (L.lines || []).forEach(l => out.push(l));
      out.push('');
    });
    return out.join('\n');
  }
  /** Makes a new scene from a library type, with default content copied into every language. */
  function newScene(type, langs) {
    const T = SCENES[type], s = { type, data: JSON.parse(JSON.stringify(T.defaults.data || {})), lang: {} };
    (langs || ['en']).forEach(l => { s.lang[l] = JSON.parse(JSON.stringify(T.defaults.lang || {})); });
    return s;
  }

  Object.keys(SCENES).forEach(k => { const T = SCENES[k]; if (!T.camera && T.fields && !T.fields.some(f => f.k === 'cam')) T.fields.push({ k: 'cam', per: 'data', kind: 'select', options: [['', 'No video of me in this scene']].concat(Object.keys(CAM_LAYOUTS).map(c => [c, CAM_LAYOUTS[c].label])), label: 'My video in this scene (record yourself for it)' }); });
  root.Explainer = { placesIn, placesMissing, diagramMissing, diagramParts, moleculeProblem, castOf, BACKDROPS, emojiFor, emojiSearch, emojiReady, relStarts, lineTimesOf, styleOf, MOTIONS, CARD_ICONS, iconSVG, normBeat, parseDirection, explainDirection, CAM_LAYOUTS, camSlot, SCENES, ITEM_KINDS, mount, timeline, speechNeed, srt, script, newScene, sceneLang, sceneData, langOf, takeOf, takeSig, W, H, LEAD, TAIL, FADE };
})(typeof window !== 'undefined' ? window : globalThis);
