/*
 * "Copy for AI" for the Oh, I Get It!! editor: your own AI (ChatGPT, Claude, Gemini...) writes the scenes. No server, no key.
 * Ported from OneTake Studio (bkilapar-ship-it/OneTake-studio, aibridge.js) on 29 Nov 2026 and adapted to this engine.
 *   Same as OneTake: extract() (reads messy answers) and the checking of each field by its kind.
 *   Different: the scene types and fields come from this engine (explainer/engine.js SCENES), so the AI is only offered
 *   what this editor can draw; scenes are written for one language at a time; pictures come from Explainer.CARD_ICONS plus icons.js.
 *   A fix to extract() in one copy should be made in the other copy too.
 * 1. prompt() / refine(): the text you paste into your AI.
 * 2. read(): finds the JSON in the answer and turns it into checked scenes, with notes on anything it changed.
 * Nothing is sent anywhere by this file.
 */
(function (root) {
  'use strict';
  const MAXS = 20, MAXL = 12;
  const KINDS = ['text', 'lines', 'number', 'money', 'select', 'beats', 'acts'];
  const DATA = ['cards', 'bigNumber', 'compare', 'list', 'graph', 'timeline'], TEACH = ['science', 'map', 'equation', 'molecule', 'diagram'];
  const ALIAS = { talking: 'presenter', presenter: 'presenter', camera: 'presenter', host: 'presenter', intro: 'presenter', talkinghead: 'presenter',
    steps: 'cards', stepcards: 'cards', step_cards: 'cards',
    end: 'endCard', endcard: 'endCard', title: 'endCard', titlecard: 'endCard', closing: 'endCard', summary: 'endCard',
    likeshare: 'outro', subscribe: 'outro', outro: 'outro', shop: 'walkToShop', walk: 'walkToShop', pay: 'tapToPay', till: 'tapToPay', journey: 'paymentJourney' };
  Object.assign(ALIAS, { storyboard: 'story', pictures: 'story', title: 'endCard', titlecard: 'endCard', text: 'endCard', end: 'endCard', endcard: 'endCard', closing: 'endCard', number: 'bigNumber', bignumber: 'bigNumber', big_number: 'bigNumber', stat: 'bigNumber', steps: 'cards', stepcards: 'cards', step_cards: 'cards', bullets: 'list', points: 'list', beforeafter: 'compare', before_after: 'compare', acting: 'act', scene: 'act', people: 'act', characters: 'act', destination: 'reveal', plane: 'flight', suitcase: 'packing', hotel: 'resort', phone: 'booking', experiment: 'science', process: 'science', physics: 'science', watercycle: 'science', worldmap: 'map', world_map: 'map', places: 'map', journey: 'map', maths: 'equation', math: 'equation', board: 'equation', chalkboard: 'equation', chart: 'graph', linechart: 'graph', barchart: 'graph', bars: 'graph', atoms: 'molecule', chemistry: 'molecule', reaction: 'molecule', labelled: 'diagram', labels: 'diagram', anatomy: 'diagram' }); // OneTake's names for its scene types (the engine is OneTake's since 29 Nov)
  const PICS = { robot: 'agent', ai: 'agent', bot: 'agent', cash: 'pound', money: 'pound', coin: 'pound', coins: 'pound', price: 'pound', store: 'shop', supermarket: 'shop', check: 'tick', ok: 'tick', yes: 'tick', done: 'tick', password: 'lock', key: 'lock', padlock: 'lock', security: 'shield', safe: 'shield', idea: 'bulb', light: 'bulb', warning: 'alert', danger: 'alert', mobile: 'phone', smartphone: 'phone', cart: 'basket', trolley: 'basket', shopping: 'basket', checklist: 'list', rules: 'list', 'credit card': 'card', 'debit card': 'card', 'id card': 'id', identity: 'id', law: 'scales', fair: 'scales', no: 'stop', block: 'stop', internet: 'network', web: 'network' };
  const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
  const optKey = o => Array.isArray(o) ? o[0] : o;
  /** Fields the AI may write: words and simple settings. Pictures-of-products and recordings stay as they are. */
  const aiFields = T => (T.fields || []).filter(f => KINDS.includes(f.kind) && f.k !== 'cam');
  /** Every picture the engine draws: its own icons plus the picture library (icons.js). */
  const picNames = E => { const lib = (root.ICONLIB && root.ICONLIB.names) || []; return [...new Set([...(E.CARD_ICONS || []).filter(n => n !== 'item'), ...lib])]; };
  function fieldSpec(f) {
    const lbl = String(f.label || '').replace(/\s*Pictures:[^.]*\./, '').slice(0, 260);
    if (f.kind === 'beats') return `"${f.k}": list with one {"pic","word","motion"} per line (pic from the picture names, word = 1 to 4 words, motion from the motions)`;
    if (f.kind === 'acts') return `"${f.k}": list with one plain-English direction per line (see the acting rules)`;
    if (f.kind === 'lines') return `"${f.k}": list of text. ${lbl}`;
    if (f.kind === 'select') return `"${f.k}": one of ${f.options.map(o => JSON.stringify(optKey(o))).join(', ')}. ${lbl}`;
    if (f.kind === 'number' || f.kind === 'money') return `"${f.k}": number. ${lbl}`;
    return `"${f.k}": text. ${lbl}`;
  }
  function typesSpec(E) { return Object.keys(E.SCENES).map(t => { const T = E.SCENES[t]; return `* ${t}: ${T.label}\n  ${aiFields(T).filter(f => f.k !== 'lines').map(fieldSpec).join('\n  ') || '(only "lines")'}`; }).join('\n'); }
  // Asked for twice (top and bottom), because chat apps only show a Copy button for a code block
  const FORMAT = 'Reply with ONLY one JSON code block (start it with ```json and end it with ```), with nothing before or after it, so I can copy it in one tap. Shape: {"scenes":[ {scene}, {scene} ]}';
  const FORMAT_END = 'Answer format (important): ONE code block that starts with ```json and ends with ```. Put the whole JSON inside it: every scene, complete, not cut short. No other words, no notes, no second block.';
  /** Scene types that act something out (everything except the talking, text and closing ones). New animated types in engine.js appear here by themselves. */
  const animated = E => Object.keys(E.SCENES).filter(t => !['presenter', 'endCard', 'outro', 'act', 'story', ...DATA, ...TEACH].includes(t)).map(t => `"${t}": ${E.SCENES[t].label}`).join('; ');
  const has = (E, t) => !!E.SCENES[t];
  function rules(E, o) {
    return `Rules
1. Every scene has "type" (from the list below) and "lines": the exact words I will say in that scene, split into short lines (about 5 to 20 words each). Each line is one caption. Keep my words and their order.
2. This is an educational channel. Do not add facts, numbers, prices, predictions, advice or hype that are not in my script. Any prices are examples only.
3. Start with a "presenter" scene (me on camera, with a short "title"). End with an "outro" (like, share, subscribe) or an "endCard".
4. Show descriptions and everyday analogies as animations, never as plain text cards: when a part describes a situation or compares the idea to everyday life, act it out.${has(E, 'act') ? ' Use "act" most (people, places and actions acted out: the richest scenes), "story" for pictures that move,' : ''} or one of these when it fits exactly: ${animated(E)}.
5. Show data points as cards: numbers, facts, steps, rules and lists. Use "cards" (2 to 4 per scene, one point per card; split longer lists into more scenes)${has(E, 'bigNumber') ? ', "bigNumber" for one key number, "compare" for before and after, "list" for a short list, "timeline" for dates, "graph" only for real numbers in my script (put the source in "note")' : ''}.
6. Pictures: use only these names: ${picNames(E).join(', ')}. These are plain drawings (no emoji, no brand logos). If none fits, pick the closest name (for example "bar chart" for a report); a word that is not on the list shows as a question mark.
7. In "cards", each item is "picture | title | small words | line number" (the line number of "lines", from 1, that the card appears with).
8. In "presenter", "popups" are optional pictures that appear behind me: "line number | picture | word".
9. Keep on-screen words short (titles under 8 words, card words under 6 words).
${E.MOTIONS ? `10. Motions (for "story" beats): ${E.MOTIONS.map(m => m[0]).join(', ')}.\n` : ''}${has(E, 'act') ? `11. "act" scenes act the story out. Each line of "acts" is one plain-English direction, played in order. Use them a lot: they are the richest scenes.
   Characters: nobody is on screen unless named. Use role words (person, customer, man, woman, child, kids, grandma, older person, worker, builder, farmer, doctor, nurse, shopkeeper, cashier, waiter, barista, bank clerk, chef, teacher, adviser, estate agent, lawyer, accountant, boss, family, people, robot or AI agent) or an animal (dog, cat, horse, bird...). To give names, add "cast": ["Sam: woman", "Raj: shopkeeper", "Max: dog"] and then write "Sam walks to Raj". Several characters can be in one scene. he / she / him / her mean the last one named.
   Places: set "backdrop" for the whole scene (study = a cosy lit room with a window view, a framed picture and a glowing lamp; meeting = a meeting room with a city window and hanging lights; bathroom = shower, sink and mirror; hall = a graduation or event hall with a stage, podium, banner and audience; home, kitchen, office, cafe, restaurant, shop, supermarket, bank, hospital, school, airport, station, factory, farm, city, park, beach, mountain), and "sky": "night" or "weather": "rain" / "snow" if it fits (study and meeting look their best at night: lamps glow and the city lights up). A line can change the place with "in the kitchen", "at the bank", "on the streets", "in the park". Places they walk to appear as pictures: shop 1, shop 2, bank, home, hotel, airport, or any picture name.
   Actions: walks to, runs to, drives to, rides a bike, takes the bus / train, comes in, leaves, goes back home, visits two shops, sits, stands; talks to Raj, says "...", tells Raj "...", thinks "...", thinks about money; gives Raj a card, receives a parcel from Sam, points at the chart, calls Raj (on the phone); holds a card, eating an apple, reading a book, typing on a laptop, picks up milk, pays, ticks, books a hotel, jumps, dances, waves; looks happy / disappointed / confused / surprised / angry / worried, cries, sleeps, is in love; a dog runs across, a car goes across; show detergent, soap and milk, then they disappear; title "Some words" (just words, no people).
   At a desk or table (people are then seen from the side, like a real meeting): "Sam and the estate agent sit at the desk", "the adviser puts a house with a £250,000 price tag on the desk" (shows a model house with the tag), "puts the contract on the table", "Sam leans in", "the client reaches across the table", "the agent hands Sam the keys", "Sam shakes hands with the adviser". Set "view": "side" to show everyone side-on, or "front" to keep everyone facing the camera.
   Everyday actions that are acted out: "Sam works hard" (a spanner in a factory, a laptop in an office), "Sam looks tired", "Sam sleeps in bed" (a bed and a blanket), "Sam wakes up", "has a shower", "brushes his teeth", "gets ready" (puts on a tie), "eats a meal at the table", "drinks coffee", "studies", "wears a graduation gown" (gown and cap), "wears a suit", "the teacher hands Sam the certificate", "holds cash", "a clock shows 3 hours" (a clock with spinning hands; "all night" and "overnight" work too).
   Actions go to the right place by themselves: a shower, brushing teeth or washing your face moves to the bathroom and back; sleeping in bed moves to home; a graduation, gown or degree ceremony moves to the hall with a stage, where the certificate is handed over.
   To change place part-way through a scene, start that line's direction with the place: "in the office, Sam ..." or "at home, Sam ...". The scene's own backdrop is used until then. Changing place often makes a scene hard to follow; a new scene for each place is clearer.
   Use the person's name in every direction (not "he" or "she") so the right person acts. Titles are fine: "Dr Khan", "Mr Shah", "Ms Patel" (one person; Dr is a doctor). More roles: nurse, midwife, paramedic, pharmacist, dentist, carer, scientist, trainer, lecturer, developer, patient, pupil; groups: the class, the team, students, patients, everyone.
   Pictures in a scene: "pop up: dashboard, password, sync" shows those pictures (names from the pictures rule), and "pop up: atom, magnet and Mr Shah smiles" also plays the action. Health: "Ava has a fever", "Ava feels unwell", "the nurse gives Sam a vaccine", "Leo washes his hands", "Joe lies in a hospital bed", "Grace has an eye test". Tech: "Priya types on her laptop", "Ava holds a tablet", "Raj looks at the dashboard". Big things (server, blackboard, ambulance, wheelchair) pop up next to the person rather than being held.
   Keep each direction short: 1 to 4 actions. Write them in the order they should happen.\n` : ''}${has(E, 'science') ? `12. Teaching scenes (use them when the script explains how something works):
   "science" shows a process happening, one step per line: process "melt" (ice melts into water), "freeze", "boil", "condense" (steam turns back into water), "watercycle" (how rain forms: evaporation, clouds, rain, rivers), "dissolve", "fall" (gravity), "pendulum". Give 4 lines, one per step, and "steps" with short words for each step if you want different words.
   "map" puts pins on a real world map: "places" like ["London | Our office", "Mumbai", "India"]. Cities, countries (they light up) or "lat, lon". style "route" draws a journey in order.
   "equation" writes maths step by step on a board: "steps" like ["2x + 3 = 11", "2x = 8 | take 3 from both sides", "x = 4"]. Use x^2 for powers, * for times.
   "graph" draws a line or bars: "points" like ["2021 | 10", "2022 | 14!"] (! highlights one). Only use real numbers from my script and put the source in "note".
   "molecule" shows atoms joining: "formula" like "H2O" or a reaction "2H2 + O2 -> 2H2O" (it must balance).
   "diagram" labels a drawing: "subject" plant, earth, volcano or body, and "labels" like ["roots | Take in water"] using the part names listed.
   Only explain things that are true; do not invent numbers.\n` : ''}13. ${o.maxScenes || 12} scenes at most.

`;
  }
  /** The text you paste into your AI. */
  function prompt(E, script, o = {}) {
    return `Please turn my script into scenes for an animated explainer video on my YouTube channel "Oh, I Get It!!" (complex things, explained with everyday life).

${FORMAT}

${rules(E, o)}Scene types and their fields
${typesSpec(E)}

Example
{"scenes":[
 {"type":"presenter","title":"Agentic payments, made simple","lines":["Hello, and welcome to Oh, I Get It!","Today's topic is agentic payments: software that shops and pays for you."],"popups":["2 | agent | AI agent","2 | card | Pays for you"]},
 {"type":"cards","heading":"Step 1: Set up once","arrows":"yes","lines":["Step one: a one-time setup.","You add your card to the agent.","Your bank checks it is really you."],"items":["phone | Add your card | Like a phone wallet | 2","fingerprint | Bank checks it's you | Fingerprint or a code | 3"]},
 {"type":"outro","heading":"Want complex things in simple language?","lines":["If you found this useful, please like, share and subscribe."]}
]}

My script (an empty line starts a new part)
<<<
${String(script || '').trim()}
>>>

${FORMAT_END}`;
  }
  /** The episode's scenes in one language, in the same JSON shape the AI writes (no recordings). */
  function current(E, ep, lang) {
    return { scenes: (ep.scenes || []).filter(s => E.SCENES[s.type]).map(s => { const L = (s.lang || {})[lang] || {}, out = { type: s.type, lines: (L.lines || []).filter(x => String(x).trim()) };
      aiFields(E.SCENES[s.type]).forEach(f => { if (f.k === 'lines') return; const v = f.per === 'data' ? (s.data || {})[f.k] : L[f.k]; if (v == null || v === '' || (Array.isArray(v) && !v.length)) return; out[f.k] = v; });
      return out; }) };
  }
  /** "Change it": the current scenes, your instruction, and the same rules. */
  function refine(E, ep, lang, change, o = {}) {
    return `Here are the scenes of my animated explainer video for my YouTube channel "Oh, I Get It!!". Please change them as I ask, and keep everything else the same (keep my spoken words in "lines" unless I ask to change them).

My change: ${String(change || '').trim().slice(0, 1000)}

${FORMAT} Send back the whole video (every scene), not only the changed part.

${rules(E, o)}Scene types and their fields
${typesSpec(E)}

My scenes now
\`\`\`json
${JSON.stringify(current(E, ep, lang), null, 1)}
\`\`\`

${FORMAT_END}`;
  }
  /** Finds and reads the JSON in an AI answer, however it was wrapped. Throws a plain-words error. (Same as OneTake.) */
  function extract(text) {
    let t = String(text || '').trim(); if (!t) throw new Error('The answer box is empty. Paste the whole answer from your AI.');
    const fences = [...t.matchAll(/```[a-zA-Z]*\s*([\s\S]*?)```/g)].map(m => m[1]).filter(x => /[{[]/.test(x)); if (fences.length) t = fences.filter(x => /"scenes"/.test(x)).pop() || fences.pop();
    else if (/```/.test(t)) t = t.replace(/^[\s\S]*?```[a-zA-Z]*\s*/, ''); /* an unclosed block: take what follows it */
    const a = t.search(/[{[]/), b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
    if (a < 0) throw new Error('No scenes were found in that answer. Ask your AI to "reply with only the JSON", then paste its answer again.');
    if (b <= a) throw new Error('That answer looks cut off. Ask your AI to "send the JSON again in one piece", then paste it here.');
    const j = t.slice(a, b + 1);
    const tries = [s => s, s => s.replace(/,\s*([}\]])/g, '$1'), s => s.replace(/^\s*\/\/.*$/gm, '').replace(/,\s*([}\]])/g, '$1'), s => s.replace(/"((?:[^"\\]|\\.)*)"/g, m => m.replace(/\r?\n/g, '\\n')).replace(/,\s*([}\]])/g, '$1'), s => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/,\s*([}\]])/g, '$1')];
    for (const f of tries) { try { return JSON.parse(f(j)); } catch (e) { /* try the next fix */ } }
    throw new Error('That answer is not complete JSON (it may have been cut off). Ask your AI to "send the JSON again in one piece", then paste it here.');
  }
  const toList = (v, n, each) => (Array.isArray(v) ? v : v == null ? [] : String(v).split(/\n+/)).map(x => typeof x === 'object' && x ? x : str(x, each)).filter(x => x && (typeof x === 'object' || x.length)).slice(0, n);
  /** "picture | ..." lines: an unknown picture becomes the closest-looking known one or a question mark, with a note. */
  function fixPics(list, at, E, note) {
    const icons = picNames(E); if (!icons.length) return list;
    return list.map(x => { const p = x.split('|').map(q => q.trim()); let pic = (p[at] || '').toLowerCase(), bang = '';
      if (pic.endsWith('!')) { bang = '!'; pic = pic.slice(0, -1).trim(); }
      if (!pic || icons.includes(pic)) return x;
      const near = [PICS[pic], icons.find(n => pic.includes(n) || n.includes(pic))].find(n => n && icons.includes(n)) || 'question'; note(`picture "${str(pic, 20)}" is not in the library, so it shows "${near}"`);
      p[at] = near + bang; return p.join(' | '); });
  }
  /** AI answer -> checked scenes for one language: [{ type, lines, data:{...}, lang:{...} }], plus notes on what was adjusted. */
  function read(text, E) {
    const obj = extract(text), arr = Array.isArray(obj) ? obj : (obj && (obj.scenes || (obj.video && obj.video.scenes) || obj.Scenes));
    if (!Array.isArray(arr) || !arr.length) throw new Error('The answer has no "scenes" list. Ask your AI to follow the format in the copied text.');
    const plan = [], notes = [], types = Object.keys(E.SCENES);
    if (arr.length > MAXS) notes.push(`Only the first ${MAXS} scenes were used.`);
    arr.slice(0, MAXS).forEach((sc, k) => {
      if (!sc || typeof sc !== 'object') { notes.push(`Part ${k + 1} was not a scene, so it was skipped.`); return; }
      const lines = toList(sc.lines || sc.say || sc.script || sc.voiceover || sc.text, MAXL, 400).map(x => typeof x === 'object' ? str(x.text || x.line || '', 400) : x).filter(Boolean);
      if (!lines.length) { notes.push(`Scene ${k + 1} had no words to say, so it was skipped.`); return; }
      let ty = String(sc.type || sc.scene || sc.kind || '').trim(); ty = types.find(t => t.toLowerCase() === ty.toLowerCase()) || ALIAS[ty.toLowerCase().replace(/[\s-]+/g, '')] || '';
      if (!ty || !E.SCENES[ty]) { const pick = k === arr.length - 1 ? 'endCard' : k === 0 ? 'presenter' : 'cards'; notes.push(`Scene ${k + 1}: "${str(sc.type || '(none)', 30)}" is not a scene type here, so it became ${E.SCENES[pick].label.split('(')[0].trim()}.`); ty = pick; }
      const out = { type: ty, lines, data: {}, lang: {} }, note = s => notes.push(`Scene ${k + 1}: ${s}.`);
      const src = Object.assign({}, sc.data || {}, sc.lang && !Array.isArray(sc.lang) && typeof sc.lang === 'object' ? (sc.lang.en || sc.lang) : {}, sc);
      aiFields(E.SCENES[ty]).forEach(f => {
        if (f.k === 'lines' || !Object.prototype.hasOwnProperty.call(src, f.k)) return; let v = src[f.k], ok = true;
        if (f.kind === 'text') v = str(typeof v === 'object' ? '' : v, 200);
        else if (f.kind === 'lines') v = toList(v, 12, 240).map(x => typeof x === 'object' ? str(Object.values(x).join(' | '), 240) : x);
        else if (f.kind === 'number' || f.kind === 'money') { const n = String(v).replace(/[^0-9.\-]/g, ''); v = Number(n); ok = n !== '' && isFinite(v); }
        else if (f.kind === 'select') { const keys = f.options.map(o => Array.isArray(o) ? o[0] : o); v = String(v).toLowerCase().trim(); if (f.k === 'view') v = /side|profile/.test(v) ? 'side' : /front|facing|camera/.test(v) ? 'front' : 'auto'; if (f.k === 'backdrop') v = ({ bedroom: 'home', bathroom: 'bathroom', washroom: 'bathroom', 'shower room': 'bathroom', auditorium: 'hall', 'convocation hall': 'hall', 'graduation hall': 'hall', 'assembly hall': 'hall', 'event hall': 'hall', stage: 'hall', ceremony: 'hall', 'graduation ceremony': 'hall', convocation: 'hall', graduation: 'hall', house: 'home', 'living room': 'home', college: 'school', university: 'school', campus: 'school', classroom: 'school', 'fast food': 'restaurant', 'fast food shop': 'restaurant', 'fast food restaurant': 'restaurant', diner: 'restaurant', canteen: 'restaurant', warehouse: 'factory', 'meeting room': 'meeting', boardroom: 'meeting', office_meeting: 'meeting', 'cosy room': 'study', 'cozy room': 'study', den: 'study', 'lit room': 'study', 'living room': 'home', house: 'home', lounge: 'home', street: 'city', streets: 'city', town: 'city', 'coffee shop': 'cafe', café: 'cafe', store: 'shop', 'train station': 'station', mountains: 'mountain', clinic: 'hospital', classroom: 'school', none: '' })[v] ?? v; if (f.k === 'weather' && /clear|none|sun/.test(v)) v = '';
          if (f.k === 'process') v = ({ 'water cycle': 'watercycle', water_cycle: 'watercycle', rain: 'watercycle', melting: 'melt', 'ice melting': 'melt', freezing: 'freeze', boiling: 'boil', evaporation: 'watercycle', condensation: 'condense', steam: 'condense', dissolving: 'dissolve', gravity: 'fall', falling: 'fall', swing: 'pendulum' })[v] ?? v;
          if (f.k === 'subject') v = ({ 'human body': 'body', organs: 'body', 'earth layers': 'earth', 'inside the earth': 'earth', 'layers of the earth': 'earth', flower: 'plant', tree: 'plant' })[v] ?? v;
          if (f.k === 'kind') v = ({ bars: 'bar', 'bar chart': 'bar', column: 'bar', 'line chart': 'line' })[v] ?? v;
          if (f.k === 'board') v = ({ chalkboard: 'chalk', blackboard: 'chalk', whiteboard: 'white' })[v] ?? v; ok = keys.includes(v); if (!ok) { const hit = keys.find(x => String(x).toLowerCase() === v); if (hit !== undefined) { v = hit; ok = true; } else note(`"${str(src[f.k], 20)}" is not a choice for ${f.k}, so it was left as it was`); } }
        else if (f.kind === 'beats') v = toList(v, MAXL, 80).map(b => typeof b === 'object' ? { pic: str(b.pic || b.picture || b.icon || '', 30).toLowerCase(), word: str(b.word || b.words || b.label || b.text || '', 40), motion: str(b.motion || b.animation || '', 12).toLowerCase() } : { pic: '', word: str(b, 40), motion: '' }).map((b, i) => { b.motion = ({ fly: i % 2 ? 'right' : 'left', 'fly-in': i % 2 ? 'right' : 'left', slide: 'left', fade: 'rise', 'fade-in': 'rise', bounce: 'pop', appear: 'pop', grow: 'zoom', wipe: 'draw', wobble: 'shake', fall: 'drop', float: 'rise' })[b.motion] || b.motion; return b; }).map(b => { const n = E.normBeat(b); return { pic: b.pic && n.pic === 'item' ? b.pic : n.pic, word: b.word, motion: n.motion }; });
        else if (f.kind === 'acts') v = toList(v, MAXL, 240).map(x => typeof x === 'object' ? str(x.direction || x.act || x.text || '', 240) : x);
        else ok = false;
        if (ok && f.k === 'items' && ty === 'cards') v = fixPics(v, 0, E, note);
        if (ok && f.k === 'popups') v = fixPics(v, 1, E, note);
        if (ok) (f.per === 'data' ? out.data : out.lang)[f.k] = v;
      });
      plan.push(out);
    });
    if (!plan.length) throw new Error('None of the scenes in that answer had words to say. Ask your AI to include "lines" in every scene.');
    return { plan, notes };
  }
  root.AIBridge = { prompt, refine, current, extract, read };
})(typeof window !== 'undefined' ? window : globalThis);
