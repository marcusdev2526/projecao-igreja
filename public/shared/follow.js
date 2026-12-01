// Piloto automático: segue a voz de quem canta e passa a letra sozinho.
// O sistema já sabe a letra e a ordem dos trechos; aqui só comparamos as palavras ouvidas
// com as do trecho atual e dos próximos. Não precisa entender tudo: basta achar o ponto da música.
import { norm } from './voice.js';

const STOP = new Set(['e', 'o', 'a', 'os', 'as', 'de', 'do', 'da', 'dos', 'das', 'que', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma', 'me', 'te', 'se', 'eu', 'tu', 'meu', 'teu', 'minha', 'tua', 'pra', 'para', 'com', 'por', 'ao', 'oh', 'o', 'ah', 'eh', 'uh', 'yeah', 'ooh', 'uoh']);
export const words = (s) => norm(String(s || '').replace(/[*_^~|/]/g, ' ')).replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);

function lev1(a, b) { // diferença de no máximo 1 letra?
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
// as palavras "batem"? (o reconhecimento erra letras, plural, acento…)
export function same(a, b) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (a.slice(0, 5) === b.slice(0, 5)) return true;
  return lev1(a, b);
}
// alinha as palavras ouvidas (em ordem) com as do trecho; pode pular algumas (palavra que o reconhecimento perdeu)
export function align(heard, slide, start = 0) {
  let j = start, hits = 0, last = -1, strong = 0;
  for (const h of heard) {
    for (let k = j; k < Math.min(slide.length, j + 4); k++) {
      if (same(h, slide[k])) { hits++; if (!STOP.has(slide[k])) strong++; last = k; j = k + 1; break; }
    }
  }
  return { hits, strong, last };
}

export const LEVELS = { cedo: 0.55, normal: 0.7, tarde: 0.85 };

// slides: lista de textos; devolve um seguidor com hear(texto, id da frase) → decisão
export function makeFollower({ level = 'normal', lookahead = 2 } = {}) {
  let S = [], idx = 0, utt = null, base = 0, lastMove = 0, pos = -1;
  const f = {
    level,
    setSlides(texts, index = 0) { S = texts.map(words); f.setIndex(index, true); },
    setIndex(i, force) { if (i !== idx || force) { idx = i; pos = -1; base = utt ? Infinity : 0; } },
    get index() { return idx; },
    // texto = o que o reconhecimento entendeu até agora nesta frase; id muda a cada frase nova
    hear(text, id, now = Date.now()) {
      const all = words(text);
      if (id !== utt) { utt = id; base = 0; }
      if (base === Infinity) base = all.length; // trocou de trecho no meio da frase: ignora o que já foi ouvido
      const heard = all.slice(base).slice(-16);
      const cur = S[idx];
      if (!cur || !heard.length) return { type: 'idle', idx, prog: 0 };
      const a = align(heard, cur, 0);
      if (a.last > pos) pos = a.last;
      const prog = cur.length ? (pos + 1) / cur.length : 0;
      const out = { type: 'progress', idx, prog, heard: heard.join(' ') };
      if (now - lastMove < 1200) return out;
      const move = (to, why) => { lastMove = now; idx = to; pos = -1; base = all.length; return { type: 'move', to, why, prog, heard: out.heard }; };
      // começou a cantar um trecho à frente (pulou o fim ou o reconhecimento atrasou)
      const tail = heard.slice(-6);
      for (let k = 1; k <= lookahead; k++) {
        const s = S[idx + k];
        if (!s) break;
        const b = align(tail, s.slice(0, 8));
        const need = Math.min(3, s.length);
        // o começo do próximo não pode ser só o fim do atual repetido
        const curTail = align(tail, cur.slice(Math.max(0, cur.length - 8)));
        if (b.hits >= need && b.strong >= Math.min(2, need) && b.hits > curTail.hits) return move(idx + k, k === 1 ? 'começou o próximo' : 'pulou para frente');
      }
      // chegou perto do fim do trecho atual: já passa (o telão leva um instante para trocar)
      const enough = cur.length <= 4 ? a.hits >= Math.max(2, cur.length - 1) : a.hits >= Math.ceil(cur.length * 0.45) && a.strong >= 2;
      if (prog >= (LEVELS[f.level] || LEVELS.normal) && enough && S[idx + 1]) return move(idx + 1, 'fim do trecho');
      return out;
    },
  };
  return f;
}
