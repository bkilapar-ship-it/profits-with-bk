/*
 * "Copy for AI" for the Oh, I Get It!! editor: your own AI (ChatGPT, Claude, Gemini...) writes the scenes. No server, no key.
 * Ported from OneTake Studio (bkilapar-ship-it/OneTake-studio, aibridge.js) on 29 Nov 2026 and adapted to this engine.
 *   Same as OneTake: extract() (reads messy answers) and the checking of each field by its kind.
 *   Different: the scene types and fields come from this engine (explainer/engine.js SCENES), so the AI is only offered
 *   what this editor can draw; scenes are written for one language at a time; pictures come from Explainer.CARD_ICONS.
 *   A fix to extract() in one copy should be made in the other copy too.
 * 1. prompt() / refine(): the text you paste into your AI.
 * 2. read(): finds the JSON in the answer and turns it into checked scenes, with notes on anything it changed.
 * Nothing is sent anywhere by this file.
 */
(function (root) {
  'use strict';
  const MAXS = 20, MAXL = 12;
  const KINDS = ['text', 'lines', 'number', 'money', 'select'];
  const ALIAS = { talking: 'presenter', presenter: 'presenter', camera: 'presenter', host: 'presenter', intro: 'presenter', talkinghead: 'presenter',
    steps: 'cards', stepcards: 'cards', step_cards: 'cards', story: 'cards', storyboard: 'cards', pictures: 'cards', list: 'cards', bullets: 'cards', points: 'cards',
    end: 'endCard', endcard: 'endCard', title: 'endCard', titlecard: 'endCard', closing: 'endCard', summary: 'endCard',
    likeshare: 'outro', subscribe: 'outro', outro: 'outro', shop: 'walkToShop', walk: 'walkToShop', pay: 'tapToPay', till: 'tapToPay', journey: 'paymentJourney' };
  const PICS = { robot: 'agent', ai: 'agent', bot: 'agent', cash: 'pound', money: 'pound', coin: 'pound', coins: 'pound', price: 'pound', store: 'shop', supermarket: 'shop', check: 'tick', ok: 'tick', yes: 'tick', done: 'tick', password: 'lock', key: 'lock', padlock: 'lock', security: 'shield', safe: 'shield', idea: 'bulb', light: 'bulb', warning: 'alert', danger: 'alert', mobile: 'phone', smartphone: 'phone', cart: 'basket', trolley: 'basket', shopping: 'basket', checklist: 'list', rules: 'list', 'credit card': 'card', 'debit card': 'card', 'id card': 'id', identity: 'id', law: 'scales', fair: 'scales', no: 'stop', block: 'stop', internet: 'network', web: 'network' };
  const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
  const optKey = o => Array.isArray(o) ? o[0] : o;
  /** Fields the AI may write: words and simple settings. Pictures-of-products and recordings stay as they are. */
  const aiFields = T => (T.fields || []).filter(f => KINDS.includes(f.kind) && f.k !== 'cam');
  function fieldSpec(f) {
    const lbl = String(f.label || '').replace(/\s*Pictures:[^.]*\./, '').slice(0, 260);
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
  const animated = E => Object.keys(E.SCENES).filter(t => !['presenter', 'cards', 'endCard', 'outro'].includes(t)).map(t => `"${t}": ${E.SCENES[t].label}`).join('; ');
  function rules(E, o) {
    return `Rules
1. Every scene has "type" (from the list below) and "lines": the exact words I will say in that scene, split into short lines (about 5 to 20 words each). Each line is one caption. Keep my words and their order.
2. This is an educational channel. Do not add facts, numbers, prices, predictions, advice or hype that are not in my script. Any prices are examples only.
3. Start with a "presenter" scene (me on camera, with a short "title"). End with an "outro" (like, share, subscribe) or an "endCard".
4. Show descriptions and everyday analogies as animations: when a part describes a situation or compares the idea to everyday life (going to a shop, paying, a basket of shopping, prices going up, people doing things), use the animated scene type that acts it out (${animated(E)}), or a "presenter" scene with "popups" if none fits. Do not turn an analogy into plain text cards.
5. Show data points as "cards": numbers, facts, steps, rules and lists. One card per point, 2 to 4 cards per scene; split longer lists into more scenes.
6. Pictures: use only these names: ${(E.CARD_ICONS || []).join(', ')}. These are plain drawings (no brand logos). Pick the closest one.
7. In "cards", each item is "picture | title | small words | line number" (the line number of "lines", from 1, that the card appears with). 2 to 4 cards per scene.
8. In "presenter", "popups" are optional pictures that appear behind me: "line number | picture | word".
9. Keep on-screen words short (titles under 8 words, card words under 6 words).
10. ${o.maxScenes || 12} scenes at most.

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
    const icons = E.CARD_ICONS || []; if (!icons.length) return list;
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
        else if (f.kind === 'select') { const keys = f.options.map(optKey); v = String(v).trim(); const hit = keys.find(x => String(x).toLowerCase() === v.toLowerCase()); ok = hit !== undefined; v = hit; if (!ok) note(`"${str(src[f.k], 20)}" is not a choice for ${f.k}, so it was left as it was`); }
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
