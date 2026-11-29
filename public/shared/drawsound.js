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

function snare(c, out, t, vol) {
  const n = c.createBufferSource(); n.buffer = NOISE;
  const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1900; f.Q.value = 0.7;
  const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
  n.connect(f).connect(g).connect(out); n.start(t, Math.random()); n.stop(t + 0.1);
  const o = c.createOscillator(); o.type = 'triangle'; o.frequency.setValueAtTime(190, t);
  const og = c.createGain(); og.gain.setValueAtTime(vol * 0.5, t); og.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
  o.connect(og).connect(out); o.start(t); o.stop(t + 0.07);
}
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
function fanfare(c, out, t, vol) {
  // acorde maior (Dó) em "metais" — dente de serra filtrado, com leve vibrato
  [[523.25, 0], [659.25, 0.02], [783.99, 0.04], [1046.5, 0.06]].forEach(([fq, d]) => {
    const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = fq;
    const lfo = c.createOscillator(); lfo.frequency.value = 5.5; const lg = c.createGain(); lg.gain.value = fq * 0.004; lfo.connect(lg).connect(o.frequency);
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(900, t + d); f.frequency.linearRampToValueAtTime(3200, t + d + 0.15);
    const g = c.createGain(); g.gain.setValueAtTime(0.001, t + d); g.gain.exponentialRampToValueAtTime(vol, t + d + 0.05); g.gain.setValueAtTime(vol, t + d + 0.9); g.gain.exponentialRampToValueAtTime(0.001, t + d + 2.4);
    o.connect(f).connect(g).connect(out); o.start(t + d); lfo.start(t + d); o.stop(t + d + 2.5); lfo.stop(t + d + 2.5);
  });
}

let playing = null;
// startIn: quantos ms faltam para o começo (negativo = já começou); intro: tem logo + 3, 2, 1
export function playDrawSound(opts) {
  stopDrawSound();
  const c = ac();
  if (c.state === 'suspended') c.resume().catch(() => {});
  const { out, end, startIn } = scheduleDrawSound(c, opts);
  playing = { out };
  setTimeout(() => { try { out.disconnect(); } catch {} }, Math.max(0, startIn + end + 3500));
}
// Agenda todos os sons num contexto de áudio (o do telão, ou um OfflineAudioContext para gravar)
export function scheduleDrawSound(c, { startIn, intro, introLogo, introTotal, dur, volume = 0.9 }) {
  if (!NOISE || NOISE.sampleRate !== c.sampleRate || c !== ctx) NOISE = noiseBuffer(c);
  const out = c.createGain(); out.gain.value = volume;
  const comp = c.createDynamicsCompressor(); out.connect(comp).connect(c.destination);
  const t0 = c.currentTime + startIn / 1000; // começo (no relógio do áudio)
  const at = (ms) => t0 + ms / 1000;
  const now = c.currentTime;
  const ok = (t) => t >= now - 0.02;
  let rollStart = 0;
  if (intro) {
    if (ok(at(0))) whoosh(c, out, Math.max(now, at(0)), 1.2, 0.35);
    [0, 1, 2].forEach((k) => { const t = at(introLogo + k * 1000); if (ok(t)) tom(c, out, t, k === 2 ? 110 : 90, 0.9); });
    rollStart = introTotal;
  }
  // rufar: começa espaçado e acelera, ficando mais forte até a revelação
  const end = rollStart + dur;
  for (let ms = rollStart; ms < end; ) {
    const p = (ms - rollStart) / dur;
    const t = at(ms);
    if (ok(t)) snare(c, out, t, 0.12 + 0.38 * p * p);
    ms += 95 - 55 * p;
  }
  const tr = at(end);
  if (ok(tr)) { tom(c, out, tr, 55, 1); crash(c, out, tr, 0.5); fanfare(c, out, tr + 0.05, 0.11); }
  return { out, end, startIn };
}
export function stopDrawSound() {
  const p = playing;
  playing = null;
  if (!p) return;
  try { p.out.gain.setTargetAtTime(0, ac().currentTime, 0.05); setTimeout(() => { try { p.out.disconnect(); } catch {} }, 300); } catch {}
}
