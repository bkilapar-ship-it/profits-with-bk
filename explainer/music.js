/*
 * Background music and scene whooshes, made on the device (Web Audio). No music files, no licences, nothing downloaded.
 * A short loop is played into an offline audio graph once (soft synth voices, a small room echo), then repeated to the
 * length of the video, faded in and out, and made quieter while you speak.
 *   Music.MOODS                                   -> [[id, label], ...]
 *   Music.play(ctx, destination, mood, { from, dur, at, voice:[[from,to]...], vol }) -> Promise<source node | null>
 *   Music.whoosh(ctx)                             -> AudioBuffer (a short soft swish for scene changes)
 */
(function (root) {
  'use strict';
  const MOODS = [['', 'No music'], ['calm', 'Calm (soft piano and strings)'], ['bright', 'Bright (light and upbeat)'], ['curious', 'Curious (playful, for how-it-works)'], ['focus', 'Focus (slow and spacious, for learning)']];
  const N = (n => { const f = {}; ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].forEach((k, i) => { for (let o = 1; o < 7; o++) f[k + o] = 440 * Math.pow(2, (i + 12 * (o + 1) - 69) / 12); }); return f; })();
  // chords as notes (voiced close together so the harmony moves smoothly), with the bass note first
  const SONGS = {
    calm: { bpm: 72, beats: 4, chords: [['F2', 'A3', 'C4', 'F4'], ['C2', 'G3', 'C4', 'E4'], ['D2', 'A3', 'D4', 'F4'], ['A#1', 'A#3', 'D4', 'F4'], ['F2', 'A3', 'C4', 'F4'], ['C2', 'G3', 'C4', 'E4'], ['A#1', 'A#3', 'D4', 'F4'], ['C2', 'G3', 'C4', 'E4']], pad: .2, keys: .22, bass: .2, drums: 0, arp: 'broken' },
    bright: { bpm: 104, beats: 4, chords: [['G2', 'B3', 'D4', 'G4'], ['D2', 'A3', 'D4', 'F#4'], ['E2', 'B3', 'E4', 'G4'], ['C2', 'C4', 'E4', 'G4'], ['G2', 'B3', 'D4', 'G4'], ['D2', 'A3', 'D4', 'F#4'], ['C2', 'C4', 'E4', 'G4'], ['D2', 'A3', 'D4', 'F#4']], pad: .1, keys: .2, bass: .24, drums: .22, arp: 'eighths' },
    curious: { bpm: 92, beats: 4, chords: [['A1', 'A3', 'C4', 'E4'], ['F1', 'A3', 'C4', 'F4'], ['C2', 'G3', 'C4', 'E4'], ['G1', 'G3', 'B3', 'D4'], ['A1', 'A3', 'C4', 'E4'], ['F1', 'A3', 'C4', 'F4'], ['D2', 'A3', 'D4', 'F4'], ['E2', 'G#3', 'B3', 'E4']], pad: .08, keys: .26, bass: .2, drums: .12, arp: 'pizz' },
    focus: { bpm: 60, beats: 4, chords: [['D2', 'A3', 'C#4', 'F#4'], ['B1', 'A3', 'D4', 'F#4'], ['G1', 'B3', 'D4', 'F#4'], ['A1', 'A3', 'C#4', 'E4']], pad: .26, keys: .12, bass: .14, drums: 0, arp: 'bell' },
  };
  function impulse(ctx, secs, decay) { const n = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, n, ctx.sampleRate); let s = 7; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 * 2 - 1; };
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = rnd() * Math.pow(1 - i / n, decay); } return b; }
  /** One loop of the song (plus its echo tail), as an AudioBuffer. */
  async function loop(mood, sr) {
    const S = SONGS[mood]; if (!S) return null;
    const beat = 60 / S.bpm, bar = beat * S.beats, L = bar * S.chords.length, TAIL = 2.5;
    const ctx = new OfflineAudioContext(2, Math.ceil((L + TAIL) * sr), sr);
    const master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination);
    const verb = ctx.createConvolver(); verb.buffer = impulse(ctx, 2.2, 3); const wet = ctx.createGain(); wet.gain.value = .28; verb.connect(wet); wet.connect(master);
    const dry = ctx.createGain(); dry.gain.value = .8; dry.connect(master); const send = x => { x.connect(dry); x.connect(verb); };
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = mood === 'bright' ? 4200 : 2600; lp.Q.value = .5; send(lp);
    const voice = (type, f, t, dur, vol, a, r, det = 0, dest = lp) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o.frequency.value = f; o.detune.value = det;
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + a); g.gain.setValueAtTime(vol, Math.max(t + a, t + dur - r * .15)); g.gain.exponentialRampToValueAtTime(.0001, t + dur + r); /* the next chord starts before this one has faded: no gaps */ o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + r + .05); };
    const pluck = (f, t, vol, len = 1.2, type = 'triangle') => { const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain(); o.type = type; o2.type = 'sine'; o.frequency.value = f; o2.frequency.value = f * 2;
      const g2 = ctx.createGain(); g2.gain.value = .25; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + .005); g.gain.exponentialRampToValueAtTime(vol * .3, t + .18); g.gain.exponentialRampToValueAtTime(.0001, t + len);
      o.connect(g); o2.connect(g2); g2.connect(g); g.connect(lp); o.start(t); o2.start(t); o.stop(t + len + .05); o2.stop(t + len + .05); };
    const noise = (() => { const b = ctx.createBuffer(1, sr, sr), d = b.getChannelData(0); let s = 3; for (let i = 0; i < d.length; i++) { s = (s * 16807) % 2147483647; d[i] = s / 2147483647 * 2 - 1; } return b; })();
    const hat = (t, vol) => { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noise; f.type = 'highpass'; f.frequency.value = 7000; g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + .05); s.connect(f); f.connect(g); g.connect(dry); s.start(t, Math.random() * .5, .08); };
    const kick = (t, vol) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(45, t + .12); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + .3); o.connect(g); g.connect(dry); o.start(t); o.stop(t + .35); };
    S.chords.forEach((ch, ci) => {
      const t0 = ci * bar, [bass, ...up] = ch.map(n => N[n]);
      if (S.pad) up.forEach((f, k) => { voice('sawtooth', f, t0, bar, S.pad * .18, .6, .9, -7 + k * 3); voice('triangle', f, t0, bar, S.pad * .5, .5, .9, 6); }); // soft strings
      if (S.bass) for (let b = 0; b < S.beats; b += 2) voice('sine', bass, t0 + b * beat, beat * 1.8, S.bass, .02, .2);
      if (S.arp === 'broken') [0, 1, 2, 3, 2, 1, 3, 2].forEach((k, j) => pluck(up[k % up.length], t0 + j * beat / 2, S.keys * (j % 2 ? .7 : 1), 1.6, 'sine'));
      if (S.arp === 'eighths') for (let j = 0; j < S.beats * 2; j++) pluck(up[[0, 2, 1, 3][j % 4] % up.length] * (j >= 4 && ci % 2 ? 2 : 1), t0 + j * beat / 2, S.keys * (j % 2 ? .6 : .9), .5);
      if (S.arp === 'pizz') [0, 2, 3, 1, 2, 0, 3, 2].forEach((k, j) => { if (j % 4 === 3 && ci % 2) return; pluck(up[k % up.length] * 2, t0 + j * beat / 2, S.keys * (j % 2 ? .55 : .85), .28, 'triangle'); });
      if (S.arp === 'bell') { pluck(up[(ci + 2) % up.length] * 2, t0 + beat, S.keys, 3.2, 'sine'); pluck(up[(ci + 3) % up.length] * 2, t0 + beat * 2.5, S.keys * .6, 3.2, 'sine'); }
      if (S.drums) for (let b = 0; b < S.beats; b++) { if (b % 2 === 0) kick(t0 + b * beat, S.drums); hat(t0 + b * beat + beat / 2, S.drums * .35); if (mood === 'bright') hat(t0 + b * beat, S.drums * .15); }
    });
    const buf = await ctx.startRendering(); return { buf, L, sr };
  }
  const CACHE = {};
  /** The loop made seamless: the echo of its end is folded into its start, so it can repeat forever with no click. Kept, so it is made once per mood. */
  async function seamless(mood, sr) {
    const key = mood + sr; if (CACHE[key]) return CACHE[key];
    const lp = await loop(mood, sr); if (!lp) return null; const Ln = Math.round(lp.L * sr), tmp = new OfflineAudioContext(2, 1, sr), b = tmp.createBuffer(2, Ln, sr);
    let sq = 0; for (let c = 0; c < 2; c++) { const src = lp.buf.getChannelData(c), d = b.getChannelData(c); for (let i = 0; i < Ln; i++) { d[i] = src[i] + (i + Ln < src.length ? src[i + Ln] : 0); if (c === 0 && i % 3 === 0) sq += d[i] * d[i]; } }
    return (CACHE[key] = { buf: b, norm: .1 / (Math.sqrt(sq / (Ln / 3)) || .05) }); // every mood is brought to the same loudness
  }
  /**
   * Plays the music into an audio graph (a live one for the preview, an offline one for the video).
   * o.from: where in the video to start (seconds), o.dur: how long the video is, o.at: when in ctx time, o.voice: [[from, to], ...] where you speak (music goes quieter), o.vol 0..1.
   * Returns the source node (call .stop() to end it early), or null.
   */
  async function play(ctx, dest, mood, o = {}) {
    if (!SONGS[mood] || !(o.dur > 0)) return null; const L = await seamless(mood, ctx.sampleRate); if (!L) return null;
    const from = Math.max(0, o.from || 0), at = o.at != null ? o.at : ctx.currentTime + .05, dur = o.dur, vol = clamp(o.vol == null ? .6 : +o.vol, 0, 1) * L.norm;
    const voice = (o.voice || []).filter(v => v && v[1] > v[0]), DUCK = .3, RAMP = .35, fadeIn = Math.min(1.2, dur / 4), fadeOut = Math.min(2.5, dur / 3);
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = L.buf; s.loop = true; s.connect(g); g.connect(dest);
    const gainAt = t => { let k = 1; for (const [a, b] of voice) if (t > a - RAMP && t < b + RAMP) k = Math.min(k, DUCK + (1 - DUCK) * (t < a ? (a - t) / RAMP : t > b ? (t - b) / RAMP : 0)); return vol * k * Math.min(1, t / fadeIn) * clamp((dur - t) / fadeOut, 0, 1); };
    g.gain.setValueAtTime(gainAt(from), at); for (let t = from + .1; t <= dur + .01; t += .1) g.gain.linearRampToValueAtTime(gainAt(Math.min(t, dur)), at + (t - from)); // the volume, every tenth of a second
    s.start(at, from % L.buf.duration); s.stop(at + Math.max(.05, dur - from)); return s;
  }
  /** An uploaded file, made ready: its loudness is measured so it matches the built-in music. */
  function fromBuffer(buf) { const d = buf.getChannelData(0); let sq = 0, n = 0; for (let i = 0; i < d.length; i += 3) { sq += d[i] * d[i]; n++; } const rms = Math.sqrt(sq / Math.max(1, n)) || .05; return { buf, norm: clamp(.1 / rms, .2, 4) }; }
  /**
   * Music for part of a video: from `start` to `end` (seconds, in the same time as `voice`), fading in and out, quieter where you speak.
   * src: { mood } for a built-in mood or { buf, norm } for an uploaded file. o.from: where the playing starts in that time, o.at: the audio-graph time for it, o.vol 0..1.
   * Returns the source node, or null.
   */
  async function playSeg(ctx, dest, src, o = {}) {
    const start = o.start || 0, end = o.end, from = Math.max(0, o.from || 0); if (!(end > start) || end <= from + .05) return null;
    const L = src.mood ? await seamless(src.mood, ctx.sampleRate) : src; if (!L || !L.buf) return null;
    const t0 = Math.max(start, from), at = (o.at != null ? o.at : ctx.currentTime + .05) + (t0 - from), len = end - start, vol = clamp(o.vol == null ? .6 : +o.vol, 0, 1) * (L.norm || 1);
    const voice = (o.voice || []).filter(v => v && v[1] > v[0]), DUCK = .3, RAMP = .35, fadeIn = Math.max(.05, Math.min(1.2, len / 4)), fadeOut = Math.max(.05, Math.min(1.2, len / 3));
    const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = L.buf; s.loop = true; s.connect(g); g.connect(dest);
    const gainAt = t => { let k = 1; for (const [a, b] of voice) if (t > a - RAMP && t < b + RAMP) k = Math.min(k, DUCK + (1 - DUCK) * (t < a ? (a - t) / RAMP : t > b ? (t - b) / RAMP : 0)); return vol * k * clamp((t - start) / fadeIn, 0, 1) * clamp((end - t) / fadeOut, 0, 1); };
    g.gain.setValueAtTime(gainAt(t0), at); for (let t = t0 + .1; t <= end + .01; t += .1) g.gain.linearRampToValueAtTime(gainAt(Math.min(t, end)), at + (t - t0));
    s.start(at, ((t0 - start) % L.buf.duration + L.buf.duration) % L.buf.duration); s.stop(at + Math.max(.05, end - t0)); return s;
  }
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  /** A soft swish for scene changes: filtered noise that sweeps up and fades. */
  function whoosh(ctx) { const sr = ctx.sampleRate, n = Math.floor(sr * .6), b = ctx.createBuffer(2, n, sr); let s = 11, lp = 0, lp2 = 0;
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; const x = s / 2147483647 * 2 - 1, u = i / n, a = .02 + .25 * u; lp += a * (x - lp); lp2 += a * (lp - lp2); d[i] = lp2 * Math.sin(Math.PI * Math.pow(u, .7)) * .5; } } return b; }
  root.Music = { MOODS, play, playSeg, fromBuffer, whoosh, SONGS };
})(typeof window !== 'undefined' ? window : globalThis);
