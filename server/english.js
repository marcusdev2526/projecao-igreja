// Inglês OFICIAL de louvores que são versões (ex.: "Eu Me Rendo" ↔ "I Surrender", "A Bênção" ↔ "The Blessing").
// 1) descobre qual é a música original: título com o nome em inglês entre parênteses, ou a IA (se tiver chave)
// 2) baixa a letra original de fontes abertas (LRCLIB, lyrics.ovh)
// 3) confere que é inglês de verdade; quem encaixa linha a linha é o alignSource do servidor
import { askClaude } from './ai.js';
import { searchLrclib } from './urlimport.js';

const EN_WORDS = new Set('the you your i me my is are and to of in on for with all be we our love lord god jesus king holy praise heart soul will never forever i\'m you\'re it this that so who what how come here there now'.split(' '));
const PT_WORDS = new Set('o a os as que de do da em no na um uma eu tu ele meu minha teu tua deus senhor jesus pra para com não nao é e se te me ti seu sua vem sou'.split(' '));
const words = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z']+/g) || [];

// Proporção de palavras típicas do inglês (e não do português)
export function looksEnglish(text) {
  const w = words(text);
  if (w.length < 12) return false;
  let en = 0, pt = 0;
  for (const x of w) { if (EN_WORDS.has(x)) en++; if (PT_WORDS.has(x)) pt++; }
  return en / w.length > 0.12 && en > pt * 1.5;
}

// "Eu Me Rendo (I Surrender)" → "I Surrender"
export function englishFromTitle(title) {
  const m = String(title || '').match(/\(([^)]{3,60})\)/);
  if (!m) return null;
  const t = m[1].replace(/\b(ao vivo|live|ac[uú]stico|playback|vers[aã]o|feat\.?.*|part\.?.*)\b/gi, '').trim();
  return t && looksEnglishTitle(t) ? t : null;
}
const looksEnglishTitle = (t) => { const w = words(t); return w.length > 0 && w.some((x) => EN_WORDS.has(x) || /^(grace|glory|blessing|surrender|worthy|great|way|maker|alive|goodness|oceans|reckless|build|cornerstone|mighty|amazing|faithful|name|cross|blood|spirit|fire|rain|heaven|light|hallelujah|hosanna)$/.test(x)) && !w.some((x) => PT_WORDS.has(x)); };

// Pergunta à IA qual é a original em inglês (só responde quando tem certeza)
export async function askOriginal({ title, artist, firstLines, conf }) {
  if (!conf?.apiKey) return null;
  const system = 'Você conhece louvores cristãos brasileiros e as músicas originais em inglês das quais muitos são versões (Hillsong, Bethel, Elevation, Maverick City, Jesus Culture, etc.). Responda SOMENTE com JSON. Se o louvor for uma versão em português de uma música em inglês, responda {"title":"<título original>","artist":"<artista original mais conhecido>"}. Se ele for composição original em português, ou se você não tiver certeza, responda {"title":null}. Não invente.';
  const prompt = `Louvor: ${title}\nCantor: ${artist || '—'}\nComeço da letra:\n${firstLines}`;
  const txt = await askClaude({ ...conf, system, prompt, maxTokens: 200 });
  const m = txt.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    return j && j.title ? { title: String(j.title).slice(0, 120), artist: String(j.artist || '').slice(0, 120) } : null;
  } catch { return null; }
}

const fold = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Baixa a letra original em inglês (título + artista); devolve { title, artist, lyrics, from } ou null
export async function fetchEnglishLyrics({ title, artist }, fetchImpl = fetch) {
  const tries = [
    () => searchLrclib('', fetchImpl, { track_name: title, ...(artist ? { artist_name: artist } : {}) }),
    () => searchLrclib(`${title} ${artist || ''}`.trim(), fetchImpl),
    () => searchLrclib(title, fetchImpl),
  ];
  const t = fold(title);
  for (const go of tries) {
    const list = await go().catch(() => []);
    const ok = list.filter((r) => fold(r.title).startsWith(t) && looksEnglish(r.lyrics));
    const a = fold(artist).split(' ')[0];
    const hit = ok.find((r) => a && fold(r.artist).includes(a)) || ok[0];
    if (hit) return { title: hit.title, artist: hit.artist, lyrics: hit.lyrics, from: 'lrclib.net' };
  }
  // lyrics.ovh (precisa do artista)
  if (artist) {
    try {
      const r = await fetchImpl(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`, { headers: { 'user-agent': 'Mozilla/5.0' } });
      if (r.ok) {
        const j = await r.json();
        const lyrics = String(j.lyrics || '').replace(/\r/g, '').replace(/^Paroles de la chanson.*\n/i, '');
        if (looksEnglish(lyrics)) return { title, artist, lyrics, from: 'lyrics.ovh' };
      }
    } catch {}
  }
  return null;
}

// Tudo junto: descobre a original e baixa a letra. Devolve null quando não acha (aí vale a tradução).
export async function findOfficialEnglish({ title, artist, firstLines = '', conf = {}, fetchImpl = fetch }) {
  const cands = [];
  const fromTitle = englishFromTitle(title);
  if (fromTitle) cands.push({ title: fromTitle, artist: '' });
  const ai = await askOriginal({ title, artist, firstLines, conf }).catch(() => null);
  if (ai) cands.push(ai);
  for (const c of cands) {
    const got = await fetchEnglishLyrics(c, fetchImpl);
    if (got) return got;
  }
  return null;
}
