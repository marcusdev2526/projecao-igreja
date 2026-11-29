// Importar letra a partir do link de uma página (sites de letras e cifras).
// Lê só a página que o usuário colou, para uso na biblioteca da própria igreja.
import { parse } from 'node-html-parser';

// Onde a letra costuma ficar em sites conhecidos (o primeiro que existir na página)
const SELECTORS = ['.lyric-original', '.cnt-letra', '.letra', '.lyrics', '[data-lyrics-container]', '.cifra_cnt pre', 'pre', '.song-lyrics', '#lyrics'];

const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

// HTML → texto preservando quebras de linha e estrofes
function htmlToText(html) {
  return decode(
    html
      .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|h\d|li|pre)>/gi, '\n\n')
      .replace(/<[^>]+>/g, '')
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// <pre> (sites de cifra): cada linha já termina com \n; só tira as tags
const preToText = (html) => decode(html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''));

const ORD = { primeira: 1, segunda: 2, terceira: 3, quarta: 4, quinta: 5, sexta: 6 };
// Limpa o texto vindo de sites: caracteres invisíveis, rótulos de cifra, tablaturas, "luga____ar"
export function normalizeImported(text) {
  return String(text)
    .replace(/[\u200b\u200c\u200d\ufeff]/g, '')
    .replace(/\u00a0/g, ' ')
    .split('\n')
    .map((l) => l.replace(/\s+$/, ''))
    // "[Intro] Am7 G F" → rótulo numa linha e acordes na outra
    .flatMap((l) => {
      const m = l.match(/^\s*(\[[^\]]+\])\s+(\S.*)$/);
      return m ? [m[1], m[2]] : [l];
    })
    .map((l) => l.replace(/^\s*\[(primeira|segunda|terceira|quarta|quinta|sexta)\s+parte\]\s*$/i, (_, o) => `[Verso ${ORD[o.toLowerCase()]}]`))
    // tablatura (E|---3---) não vai para o telão
    .filter((l) => !/^\s*[EADGBe]\s*\|[-\d|hpbr\/\\~x\s]*$/.test(l))
    // "luga____ar" → "lugar", "De__eus" → "Deus"; outros "_" saem (são a marcação de itálico do sistema)
    .map((l) => l.replace(/(\p{L})_+\1/gu, '$1').replace(/_+/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Sem seletor conhecido: pega o maior trecho de linhas curtas (cara de letra)
function guessLyrics(text) {
  const lines = text.split('\n');
  let best = [];
  let cur = [];
  let blanks = 0;
  const flush = () => {
    const real = cur.filter(Boolean);
    if (real.length > best.filter(Boolean).length) best = cur;
    cur = [];
  };
  for (const l of lines) {
    if (!l) { blanks++; if (blanks <= 1) cur.push(''); else flush(); continue; }
    blanks = 0;
    if (l.length > 80 || /cookies|copyright|©|compartilhe|inscreva|login|menu/i.test(l)) { flush(); continue; }
    cur.push(l);
  }
  flush();
  return best.join('\n').trim();
}

export function extractFromHtml(html, url = '') {
  const root = parse(html, { comment: false, blockTextElements: { script: false, style: false, pre: true } });
  const meta = (p) => root.querySelector(`meta[property="${p}"]`)?.getAttribute('content') || root.querySelector(`meta[name="${p}"]`)?.getAttribute('content') || '';
  let title = decode(meta('og:title') || root.querySelector('title')?.text || '').trim();
  let artist = '';
  // "Nome da música - Artista - LETRAS.MUS.BR" / "Nome - Artista (Cifra)"
  title = title.replace(/\s*[-|–]\s*(LETRAS\.MUS\.BR|Cifra Club|Letras|Lyrics).*$/i, '').replace(/\s*\((letra|cifra|lyrics)[^)]*\)\s*/i, ' ').trim();
  const parts = title.split(/\s+[-–|]\s+/);
  if (parts.length >= 2) { title = parts[0].trim(); artist = parts[1].trim(); }
  const h1 = root.querySelector('h1')?.text?.trim();
  if (!title && h1) title = h1;

  let lyrics = '';
  for (const sel of SELECTORS) {
    const els = root.querySelectorAll(sel);
    if (!els.length) continue;
    const isPre = sel === 'pre' || sel.endsWith(' pre') || els[0].tagName === 'PRE';
    const txt = els.map((e) => (isPre ? preToText(e.innerHTML) : htmlToText(e.innerHTML))).join('\n\n').trim();
    if (txt.split('\n').filter(Boolean).length >= 3) { lyrics = txt; break; }
  }
  if (!lyrics) lyrics = guessLyrics(htmlToText(root.querySelector('body')?.innerHTML || html));
  lyrics = normalizeImported(lyrics);
  if (!lyrics) throw new Error('Não encontrei a letra nesta página. Copie a letra e cole no campo de texto.');
  const head = [title || 'Sem título'];
  if (artist) head.push('Artista: ' + artist);
  if (url) head.push('Notas: importado de ' + url);
  return head.join('\n') + '\n\n' + lyrics + '\n';
}

export async function fetchLyrics(url, { fetchImpl = fetch } = {}) {
  let u;
  try { u = new URL(url); } catch { throw new Error('Link inválido'); }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Use um link http(s)');
  // não acessa endereços da rede interna
  if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1)/i.test(u.hostname)) throw new Error('Link não permitido');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const r = await fetchImpl(u.href, { signal: ctrl.signal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', accept: 'text/html,application/xhtml+xml', 'accept-language': 'pt-BR,pt;q=0.9' } });
    if (!r.ok) throw new Error(`A página respondeu com erro ${r.status}`);
    const html = await r.text();
    if (html.length > 5_000_000) throw new Error('Página grande demais');
    return extractFromHtml(html, u.href);
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('A página demorou demais para abrir');
    if (/fetch failed|ENOTFOUND/i.test(e.message)) throw new Error('Não consegui abrir o link (sem internet ou site fora do ar)');
    throw e;
  } finally {
    clearTimeout(t);
  }
}

// ---------- Buscar letra na internet (quando não tem na biblioteca) ----------
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
async function getText(url, ms = 8000, fetchImpl = fetch) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetchImpl(url, { signal: ctrl.signal, headers: { 'user-agent': UA, 'accept-language': 'pt-BR,pt;q=0.9' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}
const jsonLoose = (txt) => { const a = txt.indexOf('{'); const b = txt.lastIndexOf('}'); return JSON.parse(txt.slice(a, b + 1)); };

// Letras.mus.br (busca rápida pública do próprio site)
async function searchLetras(q, fetchImpl) {
  const txt = await getText('https://solr.sscdn.co/letras/m1/?q=' + encodeURIComponent(q) + '&wt=json&rows=12', 8000, fetchImpl);
  const j = jsonLoose(txt);
  const docs = (j.response || j.LetrasSug?.response || {}).docs || [];
  return docs
    .filter((d) => d.dns && d.url && d.txt)
    .map((d) => ({ source: 'Letras.mus.br', title: d.txt, artist: d.art || '', url: `https://www.letras.mus.br/${d.dns}/${d.url}/` }));
}
// lyrics.ovh (bom para louvores em inglês)
async function searchOvh(q, fetchImpl) {
  const j = JSON.parse(await getText('https://api.lyrics.ovh/suggest/' + encodeURIComponent(q), 8000, fetchImpl));
  return (j.data || []).slice(0, 8).map((d) => ({ source: 'lyrics.ovh', title: d.title, artist: d.artist?.name || '', url: `ovh:${d.artist?.name || ''}|${d.title}` }));
}

// LRCLIB (banco de letras aberto e gratuito, com muitos louvores em português e em inglês)
const lrcRow = (d) => ({ source: 'LRCLIB', title: d.trackName || d.name, artist: d.artistName || '', url: 'lrclib:' + d.id });
export async function searchLrclib(q, fetchImpl, params = null) {
  const qs = params ? new URLSearchParams(params).toString() : 'q=' + encodeURIComponent(q);
  const arr = JSON.parse(await getText('https://lrclib.net/api/search?' + qs, 9000, fetchImpl));
  const seen = new Set();
  return (Array.isArray(arr) ? arr : [])
    .filter((d) => d && !d.instrumental && (d.plainLyrics || d.syncedLyrics) && d.id)
    .filter((d) => { const k = (d.trackName + '|' + d.artistName).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 8)
    .map((d) => ({ ...lrcRow(d), lyrics: d.plainLyrics || lrcToPlain(d.syncedLyrics) }));
}
const lrcToPlain = (lrc) => String(lrc || '').split('\n').map((l) => l.replace(/^\s*\[[\d:.]+\]\s*/, '')).join('\n');
// letra sem marcação de tempo → estrofes separadas por linha em branco
const plainLyrics = (t) => normalizeImported(String(t || '').replace(/\r/g, ''));
async function fetchLrclib(id, fetchImpl) {
  const d = JSON.parse(await getText('https://lrclib.net/api/get/' + encodeURIComponent(id), 12000, fetchImpl));
  const lyrics = plainLyrics(d.plainLyrics || lrcToPlain(d.syncedLyrics));
  if (!lyrics) throw new Error('Letra não encontrada');
  return `${d.trackName || d.name}\nArtista: ${d.artistName || ''}\nNotas: importado de lrclib.net\n\n${lyrics}\n`;
}

// Busca por um TRECHO da letra (ex.: um verso do meio da música): procura páginas do Letras.mus.br
// num buscador da web e devolve as músicas encontradas.
const slugName = (s) => decodeURIComponent(s || '').replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
const htmlText = (s) => String(s || '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&nbsp;/g, ' ').trim();
export function letrasLinksFromHtml(html) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html))) {
    let href = m[1].replace(/&amp;/g, '&');
    const ud = href.match(/[?&]uddg=([^&]+)/);
    if (ud) href = decodeURIComponent(ud[1]);
    const u = href.match(/^https?:\/\/(?:www\.)?letras\.mus\.br\/([a-z0-9-]+)\/([a-z0-9-]+)\/?(?:[#?].*)?$/i);
    if (!u || /^(traducao|letras|top[a-z-]*|mais-acessadas|estilos|blog|aulas|cifras?|playlists?|radio)$/i.test(u[1])) continue;
    const url = `https://www.letras.mus.br/${u[1]}/${u[2]}/`;
    if (seen.has(url)) continue;
    seen.add(url);
    const parts = htmlText(m[2]).replace(/\s*[-|]\s*LETRAS\.MUS\.BR.*$/i, '').split(/\s+-\s+/);
    const title = (parts[0] && parts[0].length < 90 ? parts[0] : '') || slugName(u[2]);
    const artist = parts[1] || slugName(u[1]);
    out.push({ source: 'Letras.mus.br · pela letra', title, artist, url, byLyric: true });
  }
  return out;
}
async function searchByLyric(q, fetchImpl) {
  const query = 'site:letras.mus.br ' + q;
  const pages = await Promise.allSettled([
    getText('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(query), 9000, fetchImpl),
    getText('https://www.bing.com/search?setlang=pt-BR&q=' + encodeURIComponent(query), 9000, fetchImpl),
  ]);
  const seen = new Set();
  return pages.flatMap((p) => (p.status === 'fulfilled' ? letrasLinksFromHtml(p.value) : []))
    .filter((r) => (seen.has(r.url) ? false : seen.add(r.url))).slice(0, 8);
}

export async function searchLyricsOnline(q, { fetchImpl = fetch } = {}) {
  q = String(q || '').trim();
  if (q.length < 2) return [];
  // 4 palavras ou mais parece trecho de letra: também procura pela letra
  const lyricLike = q.split(/\s+/).length >= 4;
  const [a, b, c, d] = await Promise.allSettled([searchLetras(q, fetchImpl), searchOvh(q, fetchImpl), lyricLike ? searchByLyric(q, fetchImpl) : Promise.resolve([]), searchLrclib(q, fetchImpl)]);
  const val = (x) => (x.status === 'fulfilled' ? x.value : []);
  const lrc = val(d).map(({ lyrics, ...r }) => r);
  const out = lyricLike ? [...val(c), ...val(a), ...lrc, ...val(b)] : [...val(a), ...lrc, ...val(b)];
  if (!out.length && [a, b, d].every((x) => x.status === 'rejected')) throw new Error('Não consegui buscar na internet (sem conexão ou sites fora do ar)');
  const seen = new Set();
  return out.filter((r) => { const k = (r.title + '|' + r.artist).toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 18);
}

// Baixa a letra de um resultado da busca (link de página ou ovh:artista|título)
export async function fetchOnlineResult(url, { fetchImpl = fetch, title = '', artist = '' } = {}) {
  if (url.startsWith('lrclib:')) return fetchLrclib(url.slice(7), fetchImpl);
  if (/^https?:/i.test(url)) {
    try {
      return await fetchLyrics(url, { fetchImpl });
    } catch (e) {
      // o site recusou (ex.: erro 403) ou está fora do ar: procura a mesma música no LRCLIB
      if (!title) throw e;
      const alt = await findSameSong(title, artist, fetchImpl).catch(() => null);
      if (!alt) throw new Error(e.message + '. Também não achei essa música no LRCLIB: abra o site, copie a letra e cole em Importar › Colar texto.');
      return alt;
    }
  }
  if (url.startsWith('ovh:')) {
    const [artist, title] = url.slice(4).split('|');
    const j = JSON.parse(await getText(`https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`, 12000, fetchImpl));
    const lyrics = normalizeImported(String(j.lyrics || '').replace(/\r/g, '').replace(/^Paroles de la chanson.*\n/i, ''));
    if (!lyrics) throw new Error('Letra não encontrada');
    return `${title}\nArtista: ${artist}\nNotas: importado de lyrics.ovh\n\n${lyrics}\n`;
  }
  return fetchLyrics(url, { fetchImpl });
}

const fold = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
// mesma música (título igual; cantor igual quando dá para conferir) em outra fonte
export async function findSameSong(title, artist, fetchImpl = fetch) {
  const list = await searchLrclib(`${title} ${artist}`.trim(), fetchImpl).catch(() => []);
  const more = list.length ? [] : await searchLrclib(title, fetchImpl).catch(() => []);
  const all = [...list, ...more];
  const t = fold(title), a = fold(artist);
  const hit = all.find((r) => fold(r.title) === t && (!a || fold(r.artist).includes(a.split(' ')[0]) || a.includes(fold(r.artist).split(' ')[0]))) || all.find((r) => fold(r.title) === t);
  if (!hit) return null;
  return `${hit.title}\nArtista: ${hit.artist}\nNotas: importado de lrclib.net\n\n${plainLyrics(hit.lyrics)}\n`;
}
