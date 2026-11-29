import { drawTicks, INTRO_LOGO, COUNT_STEP } from './widgets.js';
// Som do sorteio, feito na hora pelo navegador (Web Audio): nada de arquivo de música, nada de direito autoral.
// Linha do tempo (igual à da tela): logo (whoosh) → 3, 2, 1 (tambor grave) → rufar de caixa crescendo
// enquanto a roleta gira → prato + bumbo + acorde de fanfarra na revelação.
let ctx = null;
const ac = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());

function noiseBuffer(c, secs = 2) {
  const b = c.createBuffer(1, c.sampleRate * secs, c.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
let NOISE = null;

function tom(c, out, t, freq, vol) {
  const o = c.createOscillator(); o.type = 'sine';
  o.frequency.setValueAtTime(freq * 1.8, t); o.frequency.exponentialRampToValueAtTime(freq, t + 0.12);
  const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
  o.connect(g).connect(out); o.start(t); o.stop(t + 0.75);
}
function crash(c, out, t, vol) {
  const n = c.createBufferSource(); n.buffer = NOISE;
  const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 5200;
  const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 1.9);
  n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + 2);
}
function whoosh(c, out, t, dur, vol) {
  const n = c.createBufferSource(); n.buffer = NOISE;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
  f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(3500, t + dur);
  const g = c.createGain(); g.gain.setValueAtTime(0.001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur * 0.7); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  n.connect(f).connect(g).connect(out); n.start(t); n.stop(t + dur);
}


// "tic" da roleta: estalo curto e afinado (madeira), bem mais limpo que o rufar de caixa
function tick(c, out, t, vol, pitch) {
  const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(pitch, t); o.frequency.exponentialRampToValueAtTime(pitch * 0.6, t + 0.05);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.003); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
  o.connect(g).connect(out); o.start(t); o.stop(t + 0.08);
}
function beep(c, out, t, freq, vol, len = 0.35) {
  [1, 2].forEach((m, i) => {
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = freq * m;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol / (i + 1), t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.02);
  });
}
function bells(c, out, t, freqs, step, vol) {
  freqs.forEach((f, i) => {
    const tt = t + i * step;
    const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f;
    const o2 = c.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2.76;
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(vol, tt + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, tt + 1.6);
    const g2 = c.createGain(); g2.gain.value = 0.25;
    o.connect(g).connect(out); o2.connect(g2).connect(g); o.start(tt); o2.start(tt); o.stop(tt + 1.7); o2.stop(tt + 1.7);
  });
}
// acorde de metais (sintetizado): dente de serra filtrado que "abre"
function brass(c, out, t, freqs, vol, len) {
  freqs.forEach((fq, i) => {
    const d = i * 0.012;
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fq;
    const o2 = c.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = fq * 1.004;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.8;
    f.frequency.setValueAtTime(500, t + d); f.frequency.exponentialRampToValueAtTime(2600, t + d + 0.18); f.frequency.exponentialRampToValueAtTime(1400, t + d + len);
    const g = c.createGain(); g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(vol, t + d + 0.06); g.gain.setValueAtTime(vol, t + d + len * 0.55); g.gain.exponentialRampToValueAtTime(0.0001, t + d + len);
    o.connect(f); o2.connect(f); f.connect(g).connect(out); o.start(t + d); o2.start(t + d); o.stop(t + d + len + 0.05); o2.stop(t + d + len + 0.05);
  });
}
// tensão por baixo da roleta: nota grave que sobe devagar (bem baixinha)
function riser(c, out, t, len, vol) {
  const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(65, t); o.frequency.exponentialRampToValueAtTime(130, t + len);
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(200, t); f.frequency.exponentialRampToValueAtTime(900, t + len);
  const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + len * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + len + 0.05);
  o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + len + 0.1);
}

let playing = null;
export function playDrawSound(opts) {
  stopDrawSound();
  const c = ac();
  if (c.state === 'suspended') c.resume().catch(() => {});
  const { out, end, startIn } = scheduleDrawSound(c, opts);
  playing = { out };
  setTimeout(() => { try { out.disconnect(); } catch {} }, Math.max(0, startIn + end + 4000));
}
// Agenda tudo num contexto de áudio (o do telão, ou um OfflineAudioContext para gravar).
// Linha do tempo igual à da tela: vinheta da logo → 3, 2, 1 → roleta (um "tic" por nome) → revelação.
export function scheduleDrawSound(c, { startIn, intro, dur, volume = 0.9 }) {
  if (!NOISE || NOISE.sampleRate !== c.sampleRate || c !== ctx) NOISE = noiseBuffer(c);
  const out = c.createGain(); out.gain.value = volume;
  const comp = c.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3;
  out.connect(comp).connect(c.destination);
  const t0 = c.currentTime + startIn / 1000;
  const at = (ms) => t0 + ms / 1000;
  const now = c.currentTime;
  const ok = (t) => t >= now - 0.02;
  let rollStart = 0;
  if (intro) {
    // vinheta de abertura (~2,6 s): sobe, bate junto com a logo, metais + sininhos
    if (ok(at(0))) whoosh(c, out, Math.max(now, at(0)), 0.6, 0.22);
    const hit = at(560);
    if (ok(hit)) {
      tom(c, out, hit, 55, 0.9);
      crash(c, out, hit, 0.12);
      brass(c, out, hit, [261.63, 329.63, 392.0, 523.25], 0.05, 1.9);
      bells(c, out, hit + 0.25, [1046.5, 1318.5, 1568, 2093], 0.11, 0.06);
    }
    // 3, 2, 1: um bipe por número (o último mais agudo)
    [0, 1, 2].forEach((k) => { const t = at(INTRO_LOGO + k * COUNT_STEP); if (ok(t)) { beep(c, out, t, k === 2 ? 1046.5 : 784, 0.16); tom(c, out, t, 82, 0.35); } });
    rollStart = INTRO_LOGO + 3 * COUNT_STEP;
  }
  // roleta: um "tic" em cada troca de nome (mesmas batidas da tela), ficando mais grave conforme freia
  const ticks = drawTicks(dur);
  ticks.slice(0, -1).forEach((ms, i) => {
    const t = at(rollStart + ms);
    if (!ok(t)) return;
    const x = ms / dur;
    tick(c, out, t, 0.22 - 0.06 * x, 1500 - 500 * x);
  });
  if (ok(at(rollStart))) riser(c, out, Math.max(now, at(rollStart)), dur / 1000, 0.035);
  // revelação: batida grave + prato suave + fanfarra + sininhos
  const end = rollStart + dur;
  const tr = at(end);
  if (ok(tr)) {
    tom(c, out, tr, 55, 0.9);
    crash(c, out, tr, 0.22);
    brass(c, out, tr + 0.02, [261.63, 329.63, 392.0, 523.25, 659.25], 0.055, 2.6);
    bells(c, out, tr + 0.15, [1568, 2093, 2637, 3136], 0.09, 0.05);
  }
  return { out, end, startIn };
}
export function stopDrawSound() {
  const p = playing;
  playing = null;
  if (!p) return;
  try { p.out.gain.setTargetAtTime(0, ac().currentTime, 0.05); setTimeout(() => { try { p.out.disconnect(); } catch {} }, 300); } catch {}
}
