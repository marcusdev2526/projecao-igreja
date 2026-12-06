// Servidor local: API REST + tempo real (Socket.IO) para telão, retorno e celulares.
import express from 'express';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { loadCert } from './tls.js';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import QRCode from 'qrcode';
import { Server } from 'socket.io';
import { openDb, makeRepo } from './db.js';
import { fileToSources, splitSongs } from './importers.js';
import { parseSong, buildSlides, slideMaxLines } from '../public/shared/parser.js';
import { DEMO_SONGS } from './seed.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { parseBibleJson, seedBibles } from './bibleimport.js';
import { makeDecks, convertPresentation } from './decks.js';
import { makeBackup, buildFullZip, applyPendingRestore } from './backup.js';
import { translateLines, keywordChunks, askClaude, alignOfficial, DEFAULT_MODEL } from './ai.js';
import { lyricLines, missingTranslations, insertTranslations, setEnStatus, englishLines, withAutoKeywords } from '../public/shared/enhance.js';
import { fetchLyrics, searchLyricsOnline, fetchOnlineResult, findSameSong } from './urlimport.js';
import { findOfficialEnglish, fetchEnglishLyrics, looksEnglish } from './english.js';
import { makeUpdater, RESTART_CODE } from './updater.js';
import { parseRef, refText } from '../public/shared/bible.js';
import { makeSecurity, safeFetch } from './security.js';
import { BIBLE_CATALOG } from './biblecatalog.js';
import { exportThemes, importThemes } from './themepack.js';
import AdmZip from 'adm-zip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkgVersion = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version; } catch { return ''; } })();

export function startServer({ port = Number(process.env.PORT) || 3000, dataDir = process.env.DATA_DIR || path.join(ROOT, 'data') } = {}) {
  // restauração pedida (levar tudo de outro computador): troca o banco antes de abrir
  const restored = applyPendingRestore(dataDir, path.join(dataDir, 'louvores.db'));
  if (restored) console.log(restored.ok ? `  Restaurado de outro computador (${restored.files} arquivos de mídia)` : '  Não deu para restaurar: ' + restored.error);
  const db = openDb(path.join(dataDir, 'louvores.db'));
  const repo = makeRepo(db);
  seedBibles(repo, path.join(ROOT, 'seed/biblias'));
  const mediaDir = path.join(dataDir, 'media');
  const trashDir = path.join(dataDir, 'lixeira');
  try { // lixeira: apaga de verdade o que está lá há mais de 7 dias
    for (const n of fs.readdirSync(trashDir)) { const p = path.join(trashDir, n); if (Date.now() - fs.statSync(p).mtimeMs > 7 * 864e5) fs.rmSync(p, { recursive: true, force: true }); }
  } catch {}
  fs.mkdirSync(mediaDir, { recursive: true });

  // Primeira execução: louvores de demonstração + culto de hoje
  if (!repo.listSongs().length) {
    const ids = DEMO_SONGS.map((s) => repo.createSong(s));
    const today = new Date().toLocaleDateString('sv-SE');
    const sid = repo.createService('Culto de domingo', today);
    ids.forEach((id) => repo.addItem(sid, { kind: 'song', song_id: id }));
    repo.addItem(sid, { kind: 'text', title: 'Aviso', text: '^bem-vindos^\n*FAMÍLIA*\n~culto de oração quarta, 19h30~' });
  }

  const app = express();
  const server = http.createServer(app);
  const sec = makeSecurity(repo);
  // Socket só aceita conexões de páginas do próprio sistema (nada de site de fora)
  const io = new Server(server, {
    allowRequest: (req, cb) => {
      const o = req.headers.origin;
      let same = true;
      if (o) { try { same = new URL(o).host === req.headers.host; } catch { same = false; } }
      cb(null, sec.hostOk(req.headers.host) && same);
    },
  });

  // ---------------- Segurança ----------------
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    if (!sec.hostOk(req.headers.host)) return res.status(403).type('text').send('Endereço não permitido. Use http://localhost ou o IP deste computador.');
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    if ((unsafe && !sec.originOk(req)) || (req.path.startsWith('/api/') && req.headers['sec-fetch-site'] === 'cross-site')) return res.status(403).json({ error: 'Pedido de origem não permitida' });
    req.level = sec.level(req);
    next();
  });
  // Arquivos enviados nunca rodam como página (evita código escondido em arquivo)
  app.use(['/media', '/decks'], (req, res, next) => { res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'; media-src 'self'"); next(); });
  // Painel e controle pelo celular: pela rede, só com PIN
  const PROTECTED = /^\/(index\.html)?$|^\/remote\.html$|^\/operator\//;
  app.use((req, res, next) => {
    if (req.level || !PROTECTED.test(req.path)) return next();
    if (req.path.startsWith('/operator/')) return res.status(401).end();
    res.redirect('/entrar.html?next=' + encodeURIComponent(req.originalUrl));
  });
  // API: pela rede precisa de PIN; pregador/pedidos só o necessário, com a chave do QR
  const LOCAL_ONLY = /^\/(system|security|update\/(settings|apply)|settings\/ai|settings\/backup|backup\/|export|transfer|save\/)/;
  app.use('/api', (req, res, next) => {
    const p = req.path;
    const m = req.method;
    if (req.level === 'local') return next();
    if (req.level === 'admin') return LOCAL_ONLY.test(p) && (m !== 'GET' || /^\/(security|export|backup\/)/.test(p)) ? res.status(403).json({ error: 'Isso só pode ser mudado no computador da projeção' }) : next();
    if (m === 'GET' && (p === '/info' || /^\/services\/\d+$/.test(p))) return next();
    if (p.startsWith('/auth/') || p.startsWith('/control/')) return next();
    const s = +req.query.s;
    const k = req.query.k || req.headers['x-key'];
    if (s && sec.checkInvite(s, k)) {
      req.guestSid = s;
      if (m === 'GET' && p === '/songs') return next();
      if (m === 'POST' && p === `/services/${s}/items`) { req.guestSongOnly = true; return next(); }
      if (m === 'POST' && (p === '/upload' || p === '/decks')) return next();
    }
    res.status(401).json({ needPin: true, error: sec.hasPin() ? 'Digite o PIN para usar pela rede' : 'Defina um PIN no computador da projeção (Configurações › Segurança) para usar pela rede' });
  });
  app.use(express.json({ limit: '20mb' }));
  app.use(express.static(path.join(ROOT, 'public')));
  app.use('/media', express.static(mediaDir, { maxAge: '1h' }));
  // miniaturas pequenas das mídias (feitas uma vez pelo painel e guardadas): listas leves no painel e no celular
  const thumbDir = path.join(dataDir, 'miniaturas');
  fs.mkdirSync(thumbDir, { recursive: true });
  app.use('/thumbs', express.static(thumbDir, { maxAge: '7d' }));
  const decks = makeDecks(path.join(dataDir, 'decks'));
  const tmpDir = path.join(dataDir, 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  app.use('/decks', express.static(decks.dir, { maxAge: '1h' }));
  app.use('/vendor/pdfjs', express.static(path.join(ROOT, 'node_modules/pdfjs-dist/build')));
  for (const f of ['unbounded', 'instrument-serif', 'inter', 'anton', 'montserrat', 'playfair-display'])
    app.use('/fonts/' + f, express.static(path.join(ROOT, 'node_modules/@fontsource', f)));

  // ---------------- Estado ao vivo ----------------
  const live = {
    mode: repo.getSetting('mode', 'pt'),
    themeId: repo.getSetting('theme', 'adpc'),
    transition: repo.getSetting('transition', 'suave'),
    trSpeed: repo.getSetting('tr_speed', 'normal'),
    black: repo.getSetting('start_screen', 'logo') === 'preto',
    clear: false,
    serviceId: null,
    itemId: null,
    songId: null,
    title: '',
    kind: null,
    slides: [],
    index: -1,
    message: '',
    // ao abrir o sistema o telão começa limpo: logo da igreja (ou espera / preto, nas Configurações)
    logo: repo.getSetting('start_screen', 'logo') === 'logo', // tela só com a logo da igreja
    base: (() => { try { return JSON.parse(repo.getSetting('base', 'null')); } catch { return null; } })(), // cartaz fixo
    showBase: false,
    frozen: false, // telão congelado: o público vê screenSnap enquanto o operador prepara o próximo
    screenSnap: null,
    screenPlayer: null, // vídeo que continua tocando no telão congelado
    waiting: repo.getSetting('start_screen', 'logo') === 'espera', // tela de espera (logo, contagem regressiva, avisos)
    timing: { serviceStart: null, blockId: null, blockStart: null },
    loggedSongs: new Set(),
    bibleMain: repo.getSetting('bible_main', 'BLIVRE'),
    bibleSecond: repo.getSetting('bible_second', 'KJV'),
    bible: null, // { book, chapter }
    biblePer: Math.min(3, Math.max(1, +repo.getSetting('bible_per', '1') || 1)),
    aspect: +repo.getSetting('aspect', '1.7778') || 16 / 9, // formato da tela do telão (largura / altura)
    player: null, // { url, type: 'video'|'audio', name, status: 'playing'|'paused'|'stopped', seq, after, itemId, volume, seek }
    deck: null, // { id, auto, loop }
  };
  let deckTimer = null;
  const jsonOf = (t) => { try { return JSON.parse(t || '{}'); } catch { return {}; } };
  // Corte do vídeo/áudio (início e fim marcados na Mídia): o arquivo original fica intacto, o player respeita o trecho
  const mediaCuts = () => { try { return JSON.parse(repo.getSetting('media_cuts', '{}')); } catch { return {}; } };
  function cutOf(url) {
    const m = String(url || '').match(/^\/media\/([^?#]+)/);
    const c = m && mediaCuts()[decodeURIComponent(m[1])];
    return c ? { cutA: +c.a || 0, cutB: +c.b || 0 } : { cutA: 0, cutB: 0 };
  }
  function setPlayer(p) {
    if (p?.url) p = { ...p, ...cutOf(p.url) };
    // seq nunca repete (o vídeo que continua no telão congelado tem a sua própria contagem)
    const seq = Math.max(live.player?.seq || 0, live.screenPlayer?.seq || 0) + 1;
    live.player = p ? { volume: live.player?.volume ?? 1, ...p, seq } : live.player && { ...live.player, status: 'stopped', seq: live.player.seq + 1 };
  }
  function stopDeckTimer() { clearInterval(deckTimer); deckTimer = null; }
  function startDeckTimer() {
    stopDeckTimer();
    if (!live.deck?.auto) return;
    deckTimer = setInterval(() => {
      if (live.kind !== 'deck') return stopDeckTimer();
      if (live.index < live.slides.length - 1) live.index++;
      else if (live.deck.loop) live.index = 0;
      else return stopDeckTimer();
      live.clear = false;
      broadcast();
    }, live.deck.auto * 1000);
  }
  // Ao trocar de item: para vídeo/áudio de outro item e o carrossel automático
  // começou a projetar algo: sai a logo / tela de espera (e a tela preta da abertura do sistema)
  live.startCover = true;
  function uncover() {
    live.resume = null;
    live.logo = false;
    live.waiting = false;
    if (live.startCover) { live.black = false; live.startCover = false; }
  }
  function leaveItem(newItemId) {
    stopDeckTimer();
    live.deck = null;
    if (live.player && live.player.status !== 'stopped' && live.player.itemId !== newItemId) setPlayer(null);
  }
  const readJson = (k) => { try { return JSON.parse(repo.getSetting(k, '[]')); } catch { return []; } };
  const bibleHistory = readJson('bible_history');
  function pushHistory(book, chapter, verse) {
    const i = bibleHistory.findIndex((h) => h.book === book && h.chapter === chapter && h.verse === verse);
    if (i >= 0) bibleHistory.splice(i, 1);
    bibleHistory.unshift({ book, chapter, verse, at: new Date().toISOString() });
    bibleHistory.length = Math.min(bibleHistory.length, 40);
    repo.setSetting('bible_history', JSON.stringify(bibleHistory));
  }
  const themeDef = (id) => repo.listThemes().find((t) => t.id === id) || null;

  // Capítulo da Bíblia como slides (um versículo por slide), nas duas versões escolhidas
  function bibleSlides(book, chapter) {
    const main = repo.getChapter(live.bibleMain, book, chapter);
    const second = live.bibleSecond ? repo.getChapter(live.bibleSecond, book, chapter) : [];
    const versions = repo.listVersions();
    const langOf = (code) => versions.find((v) => v.code === code)?.lang || 'pt';
    const byVerse = new Map(second.map((v) => [v.verse, v.text]));
    // agrupa N versículos por slide (1, 2 ou 3)
    const per = live.biblePer;
    const groups = [];
    for (let i = 0; i < main.length; i += per) groups.push(main.slice(i, i + per));
    const range = (g) => (g.length > 1 ? `${g[0].verse}-${g[g.length - 1].verse}` : g[0].verse);
    // Versículo longo (1 por tela) vira 2 telas, cortando na pontuação mais perto do meio
    const LONG = 200;
    const out = [];
    for (const g of groups) {
      const v = g[0];
      const en = byVerse.get(v.verse) || '';
      if (g.length === 1 && (v.text.length > LONG || v.text.length + en.length > LONG * 1.7)) {
        const [p1, p2] = splitHalf(v.text);
        const [e1, e2] = en ? splitHalf(en) : ['', ''];
        if (p2) {
          out.push({ g, part: 1, parts: 2, pt: p1, en: e1 });
          out.push({ g, part: 2, parts: 2, pt: p2, en: e2 });
          continue;
        }
      }
      out.push({ g });
    }
    return out.map(({ g, part, parts, pt, en: enPart }, index) => {
      const verses = part ? [{ n: g[0].verse, pt, en: enPart }] : g.map((v) => ({ n: v.verse, pt: v.text, en: byVerse.get(v.verse) || '' }));
      const join = (k) => verses.map((v) => (verses.length > 1 ? `${v.n} ` : '') + v[k]).filter((x) => x.trim()).join(' ');
      return {
        index,
        kind: 'bible',
        code: 'B',
        name: refText(book, chapter, range(g), langOf(live.bibleMain)) + (part ? ` (${part}/${parts})` : ''),
        verse: g[0].verse,
        part,
        parts,
        verses,
        ref: { pt: refText(book, chapter, range(g), langOf(live.bibleMain)), en: refText(book, chapter, range(g), langOf(live.bibleSecond)) },
        versions: { pt: live.bibleMain, en: live.bibleSecond },
        lines: [{ pt: join('pt'), en: verses.some((v) => v.en) ? join('en') : '' }],
      };
    });
  }
  // ---------- Igreja, tela de espera e cronômetro ----------
  function churchInfo() {
    const deckId = repo.getSetting('wait_deck', '');
    const d = deckId && decks.get(deckId);
    return {
      name: repo.getSetting('church_name', ''),
      logo: repo.getSetting('church_logo', '/brand/adpc.png'),
      mark: repo.getSetting('church_mark', '1') === '1',
      start: repo.getSetting('wait_start', '19:00'),
      waitText: repo.getSetting('wait_text', 'O culto já vai começar'),
      deck: d ? { urls: d.urls, auto: d.auto || 8 } : null,
      safe: Math.min(20, Math.max(3, +repo.getSetting('screen_safe', '8') || 8)), // margem do telão (%)
    };
  }
  // bloco (Abertura, Louvor…) em que o item atual está
  function blockOf(svc, itemId) {
    let blk = null, lote = null;
    for (const it of svc.items) {
      if (it.kind === 'block') {
        blk = it;
        lote = null;
        try { const j = JSON.parse(it.text || '{}'); if (j.lote) lote = new Set(j.ids || []); } catch {}
        continue;
      }
      // lote: só os itens que são dele; o primeiro que não é termina o lote
      if (lote && !lote.has(it.id)) { blk = null; lote = null; }
      if (it.id === itemId) return blk;
    }
    return null;
  }
  function currentBlock() {
    const t = live.timing;
    if (!t.blockId || !live.serviceId) return null;
    const svc = repo.getService(live.serviceId);
    const b = svc?.items.find((i) => i.id === t.blockId);
    if (!b) return null;
    let j = {};
    try { j = JSON.parse(b.text || '{}'); } catch {}
    return { id: b.id, title: b.title, minutes: +j.minutes || 0, color: j.color || '' };
  }
  function markTiming(itemId) {
    if (!live.serviceId) return;
    const svc = repo.getService(live.serviceId);
    if (!svc) return;
    const now = Date.now();
    // o relógio do culto só começa quando o operador clica em "Iniciar culto"
    const b = blockOf(svc, itemId);
    const bid = b ? b.id : null;
    if (bid !== live.timing.blockId) { live.timing.blockId = bid; live.timing.blockStart = bid ? now : null; }
  }

  // divide um texto em duas partes, na pontuação mais perto do meio (; : . ! ? antes de vírgula)
  function splitHalf(t) {
    const mid = t.length / 2;
    let best = -1;
    let score = Infinity;
    const re = /([;:.!?])\s|(,)\s/g;
    let m;
    while ((m = re.exec(t))) {
      const pos = m.index + 1;
      const d = Math.abs(pos - mid) * (m[2] ? 1.6 : 1);
      if (pos > t.length * 0.25 && pos < t.length * 0.75 && d < score) { score = d; best = pos; }
    }
    if (best < 0) {
      best = t.indexOf(' ', Math.floor(mid));
      if (best < 0) return [t, ''];
    }
    return [t.slice(0, best).trim(), t.slice(best).trim()];
  }
  function loadBible(book, chapter, verse) {
    const slides = bibleSlides(book, chapter);
    if (!slides.length) return false;
    live.kind = 'bible';
    live.songId = null;
    live.bible = { book, chapter };
    live.title = refText(book, chapter);
    live.slides = slides;
    const v = verse || 1;
    live.index = Math.max(0, slides.findIndex((s) => s.verses.some((x) => x.n === v)));
    live.clear = false;
    uncover();
    pushHistory(book, chapter, v);
    return true;
  }

  function slidesFor(kind, payload) {
    if (kind === 'song') {
      const max = slideMaxLines(live.mode);
      const src = repo.getSetting('auto_kw', '1') === '1' ? withAutoKeywords(payload.source, { title: payload.title || '', max }) : payload.source;
      const p = parseSong(src);
      const slides = buildSlides(p, { maxLines: max });
      if (p.meta?.style) slides.forEach((s) => (s.style = p.meta.style)); // "Estilo:" no louvor vale mais que o padrão
      return slides;
    }
    return String(payload.text || '')
      .split(/\n\s*\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((text, index) => ({ index, kind: 'text', name: payload.title || 'Aviso', code: 'A', text, lines: text.split('\n').map((pt) => ({ pt, en: '' })) }));
  }

  const preview = (s) => (s ? (s.lines || []).map((l) => l.pt).join(' / ') || s.name || '' : '');
  // O que o telão mostra (usado para "congelar": o público continua vendo isto enquanto o operador prepara o próximo)
  function screenView() {
    return {
      slide: live.slides[live.index] || null,
      slides: live.slides,
      index: live.index,
      title: live.title,
      itemId: live.itemId,
      bible: live.kind === 'bible' ? live.bible : null,
      mode: live.mode,
      themeId: live.themeId,
      themeDef: themeDef(live.themeId),
      clear: live.clear,
      black: live.black,
      logo: live.logo,
      waiting: live.waiting,
      base: live.base,
      showBase: live.showBase,
      church: churchInfo(),
      player: live.screenPlayer || live.player,
      transition: live.transition,
      trSpeed: live.trSpeed,
    };
  }
  // Congelar com vídeo no telão: o vídeo segue tocando lá; o painel fica livre para preparar o próximo item
  function holdScreenVideo() {
    const p = live.player;
    if (p?.type === 'video' && p.status !== 'stopped' && p.url) { live.screenPlayer = p; live.player = null; }
  }
  // Soltar: se continua no mesmo vídeo, ele segue de onde está; se preparou outra coisa, o telão passa para ela
  function releaseScreenVideo() {
    const sp = live.screenPlayer;
    live.screenPlayer = null;
    if (!sp || sp.status === 'stopped') return;
    const same = sp.itemId === live.itemId && (live.kind !== 'seq' || sp.seqIndex === live.index);
    // mesmo objeto e mesma contagem: o telão nem percebe a troca e o vídeo não engasga
    if (same && (!live.player || (live.player.url === sp.url && live.player.status !== 'playing'))) live.player = sp;
  }
  // ---------- Sorteio no culto ----------
  const drawPool = (j) => {
    const won = new Set((j.winners || []).map((x) => String(x).toLowerCase()));
    const names = (j.names || []).map((x) => String(x).slice(0, 80)).filter(Boolean);
    return j.remove === false ? names : names.filter((n) => !won.has(n.toLowerCase()));
  };
  function drawReady(item) {
    const j = jsonOf(item.text);
    return cleanWidget({ type: 'draw', phase: 'ready', title: j.title || 'Sorteio', prize: j.prize || '', count: drawPool(j).length, past: j.winners || [] });
  }
  // ▶ sorteia: escolhe no servidor (aleatório criptográfico) e guarda o ganhador no item
  function runDraw() {
    const item = live.itemId && db.prepare('SELECT * FROM service_item WHERE id = ?').get(live.itemId);
    if (!item || item.kind !== 'draw') return false;
    const j = jsonOf(item.text);
    const pool = drawPool(j);
    if (!pool.length) return false;
    const winner = pool[crypto.randomInt(pool.length)];
    // a roleta mostra todos os nomes (até quem já ganhou): gira de verdade mesmo quando sobram poucos
    const all = (j.names || []).map((x) => String(x).slice(0, 80)).filter((n) => n && n !== winner);
    const base = all.length ? all : ['…'];
    const names = [];
    while (names.length < Math.min(60, Math.max(12, base.length))) {
      let n = base[crypto.randomInt(base.length)];
      if (n === names[names.length - 1] && base.length > 1) n = base[(base.indexOf(n) + 1) % base.length];
      names.push(n);
    }
    names.push(winner);
    const dur = Math.max(3000, Math.min(15000, +j.dur || 7000));
    live.slides = [{ ...live.slides[0], widget: cleanWidget({ type: 'draw', phase: 'spin', intro: j.intro !== false, sound: j.sound !== false, title: j.title || 'Sorteio', prize: j.prize || '', count: pool.length, names, winner, dur, spins: Math.round(dur / 55), seed: crypto.randomInt(1000), past: j.winners || [] }) }];
    j.winners = [...(j.winners || []), winner];
    repo.updateItem(item.id, { text: JSON.stringify(j), title: item.title });
    io.emit('service-changed', { id: repo.itemServiceId(item.id), by: 'draw' });
    io.emit('draw-winner', { itemId: item.id, winner, prize: j.prize || '' });
    return true;
  }
  function cleanWidget(w) {
    if (!w || typeof w !== 'object') return null;
    const str = (v, n = 120) => String(v ?? '').slice(0, n);
    const num = (v) => (Number.isFinite(+v) ? +v : 0);
    const now = Date.now();
    if (w.type === 'timer') {
      return { type: 'timer', title: str(w.title), endText: str(w.endText, 80), mode: w.mode === 'up' ? 'up' : 'down', running: !!w.running,
        remaining: Math.max(0, Math.min(864e5, num(w.remaining))), elapsed: Math.max(0, Math.min(864e5, num(w.elapsed))), since: now, at: now };
    }
    if (w.type === 'draw') {
      const names = Array.isArray(w.names) ? w.names.slice(0, 80).map((x) => str(x, 80)) : [];
      return { type: 'draw', intro: !!w.intro, sound: w.sound !== false, logo: w.intro ? churchInfo().logo || '' : '', title: str(w.title), prize: str(w.prize), phase: ['ready', 'spin', 'done'].includes(w.phase) ? w.phase : 'ready', count: Math.max(0, Math.round(num(w.count))),
        names, winner: str(w.winner, 80), past: Array.isArray(w.past) ? w.past.slice(-8).map((x) => str(x, 60)) : [],
        startedAt: now + 150, dur: Math.max(1500, Math.min(20000, num(w.dur) || 6000)), spins: Math.max(10, Math.min(400, Math.round(num(w.spins) || 60))), seed: Math.max(0, Math.round(num(w.seed))) };
    }
    return null;
  }
  function frozenScreen() {
    const snap = live.screenSnap;
    if (!snap) return null;
    // vídeo que estava no telão CONTINUA tocando (live.screenPlayer); playback de áudio (louvor) segue o controle normal
    let player = snap.player;
    if (live.screenPlayer) player = live.screenPlayer;
    else if (player?.type === 'video') player = { ...player, status: 'paused', seq: player.seq + 0.5 };
    else if (live.player?.type === 'audio') player = live.player;
    const { slides: all, ...rest } = snap;
    return {
      ...rest,
      player,
      black: live.black,
      // para o painel/retorno: trechos do que está no telão (dá para continuar passando enquanto prepara o próximo)
      total: all?.length || 0,
      next: all?.[snap.index + 1] || null,
      slides: (all || []).map((x) => ({ index: x.index, name: x.name, code: x.code, part: x.part, parts: x.parts, type: x.type, kind: x.kind, preview: preview(x) })),
      navigable: snapNavigable(),
    };
  }
  // Congelado com letra/Bíblia/aviso no telão: setas, celular e passador continuam passando os trechos NO TELÃO
  function snapNavigable() {
    const sn = live.screenSnap;
    return !!(live.frozen && !live.rehearsal && sn && sn.slides?.length > 1 && sn.slide && sn.slide.kind !== 'media' && !sn.logo && !sn.waiting && !(sn.showBase && sn.base));
  }
  function moveSnap(to) {
    const sn = live.screenSnap;
    const i = Math.max(0, Math.min(sn.slides.length - 1, to));
    if (i === sn.index && !sn.clear) return false;
    sn.index = i;
    sn.slide = sn.slides[i];
    sn.clear = false;
    return true;
  }
  function publicState() {
    const slide = live.slides[live.index] || null;
    return {
      frozen: live.frozen,
      rehearsal: !!live.rehearsal,
      autoKw: repo.getSetting('auto_kw', '1') === '1',
      testGrid: !!live.testGrid,
      lyricStyle: repo.getSetting('lyric_style', 'arte'),
      now: Date.now(),
      resume: live.resume ? { title: live.resume.title, slide: live.resume.slide, at: live.resume.at } : null,
      screen: live.frozen ? frozenScreen() : null,
      mode: live.mode,
      themeId: live.themeId,
      black: live.black,
      clear: live.clear,
      serviceId: live.serviceId,
      itemId: live.itemId,
      songId: live.songId,
      kind: live.kind,
      title: live.title,
      index: live.index,
      total: live.slides.length,
      slide,
      next: live.slides[live.index + 1] || null,
      slides: live.slides.map((s) => ({ index: s.index, name: s.name, code: s.code, part: s.part, parts: s.parts, type: s.type, preview: preview(s), ...(s.verses ? { vs: s.verses.map((v) => v.n) } : {}) })),
      message: live.message,
      logo: live.logo,
      waiting: live.waiting,
      base: live.base,
      showBase: live.showBase,
      church: churchInfo(),
      timing: live.timing,
      block: currentBlock(),
      themeDef: themeDef(live.themeId),
      transition: live.transition,
      trSpeed: live.trSpeed,
      bibleMain: live.bibleMain,
      bibleSecond: live.bibleSecond,
      bible: live.bible,
      biblePer: live.biblePer,
      player: live.screenPlayer || live.player, // congelado com vídeo: os controles mexem no vídeo que está no telão
      screenVideo: !!live.screenPlayer,
      deck: live.deck,
      aspect: live.aspect,
    };
  }
  // Telão de reserva: guarda onde o culto está; se o sistema reabrir, volta para o mesmo ponto
  let saveT = null;
  function saveLive() {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      if (live.resume && !live.kind) return; // ainda não decidiu se continua: guarda o ponto antigo
      const snap = { serviceId: live.serviceId, itemId: live.itemId, songId: live.songId, kind: live.kind, bible: live.bible, index: live.index, showBase: live.showBase, logo: live.logo, waiting: live.waiting, clear: live.clear, at: Date.now() };
      try { repo.setSetting('live_snapshot', JSON.stringify(snap)); } catch {}
    }, 400);
  }
  const broadcast = () => { io.emit('state', publicState()); saveLive(); };

  function loadSong(songId, { itemId = null, index = 0 } = {}) {
    const song = repo.getSong(songId);
    if (!song) return;
    live.kind = 'song';
    live.songId = song.id;
    live.itemId = itemId;
    live.title = song.title;
    live.slides = slidesFor('song', song);
    live.index = Math.min(index, live.slides.length - 1);
    live.clear = false;
    uncover();
    if (song.theme_id) live.themeId = song.theme_id;
    const k = `${live.serviceId}:${song.id}`;
    if (!live.loggedSongs.has(k)) {
      live.loggedSongs.add(k);
      repo.logPlay(song.id, live.serviceId);
    }
  }

  // Tela preta, Sem letra, Logo, Cartaz e Espera: um de cada vez (ligar um desliga os outros)
  const OVERLAYS = ['black', 'clear', 'logo', 'showBase', 'waiting'];
  function onlyOverlay(k) { for (const x of OVERLAYS) if (x !== k) live[x] = false; }
  function handleCmd(c = {}) {
    // no cartaz, a primeira seta só volta para o slide onde estava (não pula)
    if (live.showBase && (c.type === 'next' || c.type === 'prev')) { live.showBase = false; return broadcast(); }
    // qualquer conteúdo novo (ou passar slide) sai do cartaz fixo
    if (['item', 'song', 'bible', 'media', 'deck', 'goto', 'next', 'prev', 'logo', 'waiting'].includes(c.type)) live.showBase = false;
    switch (c.type) {
      // Cartaz fixo: imagem/vídeo de fundo do evento. ESC volta para ele.
      case 'base-set':
        live.base = c.url ? { url: String(c.url), mtype: c.mtype === 'video' ? 'video' : 'image', name: String(c.name || '') } : null;
        repo.setSetting('base', JSON.stringify(live.base));
        if (c.show && live.base) { live.showBase = true; onlyOverlay('showBase'); }
        if (!live.base) live.showBase = false;
        break;
      case 'base-show':
        if (!live.base) return;
        live.showBase = typeof c.value === 'boolean' ? c.value : true;
        if (live.showBase) onlyOverlay('showBase');
        break;
      case 'service':
        if (live.serviceId !== (c.id ?? null)) live.timing = { serviceStart: null, blockId: null, blockStart: null };
        live.serviceId = c.id ?? null;
        queueService(live.serviceId);
        break;
      case 'item': {
        const svc = live.serviceId && repo.getService(live.serviceId);
        const item = svc?.items.find((i) => i.id === c.id) || db.prepare('SELECT * FROM service_item WHERE id = ?').get(c.id);
        if (!item) return;
        if (item.kind === 'block') {
          // bloco: só marca o início dele no cronômetro
          if (live.timing.blockId !== item.id) { live.timing.blockId = item.id; live.timing.blockStart = Date.now(); }
          break;
        }
        uncover();
        live.waiting = false;
        markTiming(item.id);
        leaveItem(item.id);
        if (item.kind === 'song') {
          loadSong(item.song_id, { itemId: item.id, index: c.index || 0 });
          const ij = jsonOf(item.text);
          const audio = ij.audio;
          if (audio && live.player?.itemId !== item.id) setPlayer({ url: audio, type: 'audio', name: 'Playback', status: 'stopped', after: 'stop', itemId: item.id, timings: ij.timings || null, auto: !!ij.timings, rec: false });
        } else if (item.kind === 'media') {
          const m = jsonOf(item.text);
          live.kind = 'media';
          live.songId = null;
          live.itemId = item.id;
          live.title = item.title || m.name || 'Mídia';
          live.slides = [{ index: 0, kind: 'media', mtype: m.type, url: m.url, name: live.title, code: 'M', lines: [] }];
          live.index = 0;
          live.clear = false;
          if (m.type === 'video' || m.type === 'audio') {
            if (live.player?.itemId !== item.id || live.player.status === 'stopped') setPlayer({ url: m.url, type: m.type, name: live.title, status: 'paused', after: m.after || 'tema', itemId: item.id, seek: 0 });
          }
        } else if (item.kind === 'seq') {
          // Sequência: imagens e vídeos na ordem que o pregador pediu
          const j = jsonOf(item.text);
          live.kind = 'seq';
          live.songId = null;
          live.itemId = item.id;
          live.title = item.title || 'Sequência';
          live.slides = (j.items || []).map((m, i) => ({ index: i, kind: 'media', mtype: m.type, url: m.url, name: m.name || `${i + 1}`, code: 'M', lines: [] }));
          live.index = Math.min(c.index || 0, Math.max(0, live.slides.length - 1));
          live.clear = false;
        } else if (item.kind === 'deck') {
          const d = decks.get(jsonOf(item.text).deck);
          if (!d) return;
          live.kind = 'deck';
          live.songId = null;
          live.itemId = item.id;
          live.title = item.title || d.title;
          live.slides = d.urls.map((url, i) => ({ index: i, kind: 'media', mtype: 'image', fit: 'contain', url, name: `Slide ${i + 1}`, code: 'S', lines: [] }));
          live.index = Math.min(c.index || 0, live.slides.length - 1);
          live.clear = false;
          live.deck = { id: d.id, auto: d.auto, loop: d.loop };
          startDeckTimer();
        }
        else if (item.kind === 'draw') {
          // Sorteio preparado no culto: aparece "Sorteio · prêmio · N participantes"; Próximo (ou ▶) sorteia
          const w = drawReady(item);
          live.kind = 'widget';
          live.songId = null;
          live.itemId = item.id;
          live.title = item.title || 'Sorteio';
          live.slides = [{ index: 0, kind: 'widget', widget: w, name: 'Sorteio', code: 'S', lines: [] }];
          live.index = 0;
          live.clear = false;
        }
        else if (item.kind === 'bible') {
          const r = JSON.parse(item.text || '{}');
          if (!loadBible(r.book, r.chapter, r.verse)) return;
          live.itemId = item.id;
          if (c.index) live.index = Math.min(c.index, live.slides.length - 1);
        } else {
          live.kind = 'text';
          live.songId = null;
          live.itemId = item.id;
          live.title = item.title || 'Aviso';
          live.slides = slidesFor('text', item);
          live.index = Math.min(c.index || 0, live.slides.length - 1);
          live.clear = false;
        }
        break;
      }
      case 'song':
        leaveItem(null);
        loadSong(c.id, { index: c.index || 0 });
        break;
      case 'media': {
        // mídia mostrada direto da biblioteca (sem estar no culto)
        leaveItem(null);
        live.kind = 'media';
        live.songId = null;
        live.itemId = null;
        live.title = c.name || 'Mídia';
        live.slides = [{ index: 0, kind: 'media', mtype: c.mtype, url: c.url, name: live.title, code: 'M', lines: [] }];
        live.index = 0;
        uncover();
        live.clear = false;
        if (c.mtype === 'video' || c.mtype === 'audio') setPlayer({ url: c.url, type: c.mtype, name: live.title, status: 'paused', after: 'tema', itemId: null, seek: 0 });
        break;
      }
      case 'widget': {
        // Cronômetro / Sorteio no telão (o painel manda o estado; aqui só confere tamanhos)
        const w = cleanWidget(c.widget);
        if (!w) return;
        if (live.kind === 'widget' && live.slides[0]?.widget?.type === w.type && c.update) {
          live.slides = [{ ...live.slides[0], widget: w }];
          break;
        }
        leaveItem(null);
        live.kind = 'widget';
        live.songId = null;
        live.itemId = null;
        live.title = w.type === 'timer' ? 'Cronômetro' : 'Sorteio';
        live.slides = [{ index: 0, kind: 'widget', widget: w, name: w.title || live.title, code: w.type === 'timer' ? 'T' : 'S', lines: [] }];
        live.index = 0;
        uncover();
        live.clear = false;
        break;
      }
      case 'deck': {
        const d = decks.get(c.id);
        if (!d) return;
        leaveItem(null);
        live.kind = 'deck';
        live.songId = null;
        live.itemId = null;
        live.title = d.title;
        live.slides = d.urls.map((url, i) => ({ index: i, kind: 'media', mtype: 'image', fit: 'contain', url, name: `Slide ${i + 1}`, code: 'S', lines: [] }));
        live.index = 0;
        live.clear = false;
        live.deck = { id: d.id, auto: d.auto, loop: d.loop };
        startDeckTimer();
        break;
      }
      case 'player': {
        const p = live.screenPlayer || live.player;
        if (!p) return;
        const a = c.action;
        if (a === 'toggle') p.status = p.status === 'playing' ? 'paused' : 'playing';
        else if (a === 'play') p.status = 'playing';
        else if (a === 'pause') p.status = 'paused';
        else if (a === 'stop') { p.status = 'stopped'; p.seek = 0; }
        else if (a === 'restart') { p.status = 'playing'; p.seek = 0; }
        else if (a === 'seek') p.seek = Math.max(0, +c.value || 0);
        else if (a === 'skip') p.seek = Math.max(0, (live.playerT || 0) + (+c.value || 0));
        else if (a === 'rate') p.rate = Math.min(2, Math.max(0.25, +c.value || 1));
        else if (a === 'rec') { p.rec = !p.rec; if (p.rec) { p.auto = false; p.timings = { 0: 0 }; } else saveTimings(); }
        else if (a === 'auto') p.auto = !p.auto;
        else if (a === 'volume') p.volume = Math.min(1, Math.max(0, +c.value));
        else if (a === 'after') { if (['tema', 'next', 'loop', 'stop'].includes(c.value)) p.after = c.value; }
        else return;
        if (a !== 'seek' && a !== 'skip' && a !== 'stop' && a !== 'restart') delete p.seek;
        p.seq++;
        break;
      }
      case 'bible':
        leaveItem(null);
        if (!loadBible(+c.book, +c.chapter, +c.verse || 1)) return;
        live.itemId = null;
        break;
      case 'bible-versions': {
        const codes = repo.listVersions().map((v) => v.code);
        if (codes.includes(c.main)) live.bibleMain = c.main;
        live.bibleSecond = codes.includes(c.second) ? c.second : '';
        repo.setSetting('bible_main', live.bibleMain);
        repo.setSetting('bible_second', live.bibleSecond);
        if (live.kind === 'bible' && live.bible) {
          const verse = live.slides[live.index]?.verse;
          const itemId = live.itemId;
          loadBible(live.bible.book, live.bible.chapter, verse);
          live.itemId = itemId;
        }
        break;
      }
      case 'bible-per': {
        live.biblePer = Math.min(3, Math.max(1, +c.value || 1));
        repo.setSetting('bible_per', live.biblePer);
        if (live.kind === 'bible' && live.bible) {
          const verse = live.slides[live.index]?.verse;
          const itemId = live.itemId;
          loadBible(live.bible.book, live.bible.chapter, verse);
          live.itemId = itemId;
        }
        break;
      }
      case 'themes-changed':
        break;
      case 'goto':
        if (c.index >= 0 && c.index < live.slides.length) { live.index = c.index; recTiming(); }
        live.clear = false;
        if (deckTimer) startDeckTimer();
        break;
      case 'resume': {
        const r = live.resume;
        live.resume = null;
        if (r) restoreSnap(r);
        break;
      }
      case 'resume-dismiss':
        live.resume = null;
        break;
      case 'screen-goto':
        if (snapNavigable()) moveSnap(+c.index || 0);
        break;
      case 'screen-bible': {
        // mini Bíblia do telão congelado: troca o capítulo/versículo NO TELÃO sem mexer no que está sendo preparado
        const sn = live.screenSnap;
        if (!live.frozen || live.rehearsal || !sn) break;
        const book = +c.book, chapter = +c.chapter, verse = +c.verse || 1;
        const slides = bibleSlides(book, chapter);
        if (!slides.length) break;
        const i = Math.max(0, slides.findIndex((x) => x.verses?.some((v) => v.n === verse)));
        Object.assign(sn, { slides, index: i, slide: slides[i], title: refText(book, chapter), itemId: `biblia:${book}:${chapter}`, bible: { book, chapter }, clear: false, logo: false, waiting: false, showBase: false, black: false, player: null });
        pushHistory(book, chapter, verse);
        break;
      }
      case 'prep-next':
        if (live.index < live.slides.length - 1) live.index++;
        break;
      case 'prep-prev':
        if (live.index > 0) live.index--;
        break;
      case 'draw-run':
        if (!runDraw()) return;
        live.clear = false;
        break;
      case 'next':
        if (snapNavigable()) { moveSnap(live.screenSnap.index + 1); break; }
        // sorteio do culto esperando: Próximo = ▶ sortear
        if (live.kind === 'widget' && live.slides[0]?.widget?.type === 'draw' && live.slides[0].widget.phase === 'ready' && runDraw()) break;
        if (live.index < live.slides.length - 1) { live.index++; recTiming(); }
        else return nextItem(1);
        live.clear = false;
        break;
      case 'prev':
        if (snapNavigable()) { moveSnap(live.screenSnap.index - 1); break; }
        if (live.index > 0) live.index--;
        else return nextItem(-1);
        live.clear = false;
        break;
      case 'black':
        live.black = typeof c.value === 'boolean' ? c.value : !live.black;
        if (live.black) onlyOverlay('black');
        break;
      case 'test-grid':
        // grade de ajuste no telão: mostra a borda da tela e a área onde a letra fica
        live.testGrid = !!c.value;
        break;
      case 'rehearsal': {
        // Ensaio: o telão fica parado no que está; a equipe passa o culto só na prévia e no retorno
        const on = typeof c.value === 'boolean' ? c.value : !live.rehearsal;
        live.rehearsal = on;
        if (on && !live.frozen) { live.screenSnap = screenView(); live.frozen = true; holdScreenVideo(); }
        break;
      }
      case 'freeze': {
        const wasFrozen = live.frozen;
        const on = typeof c.value === 'boolean' ? c.value : !live.frozen;
        if (on && !live.frozen) { live.screenSnap = screenView(); holdScreenVideo(); }
        if (!on && live.screenSnap && !live.rehearsal && live.screenSnap.itemId === live.itemId && live.screenSnap.slides === live.slides && c.keep !== false && live.index === live.screenSnap.prepIndexAtFreeze) live.index = live.screenSnap.index;
        live.frozen = on;
        if (on && live.screenSnap) live.screenSnap.prepIndexAtFreeze = live.index;
        if (!on) {
          const wasRehearsal = live.rehearsal;
          live.screenSnap = null; live.rehearsal = false;
          releaseScreenVideo();
          // Soltou no telão um vídeo ou playback preparado: já começa tocando, com som
          const p = live.player;
          if (wasFrozen && !wasRehearsal && c.autoplay !== false && p && p.itemId === live.itemId && p.status !== 'playing' && p.url) {
            p.status = 'playing';
            if (p.seek == null && p.type === 'video') p.seek = 0;
            p.seq++;
          }
        }
        break;
      }
      case 'logo':
        live.logo = typeof c.value === 'boolean' ? c.value : !live.logo;
        if (live.logo) onlyOverlay('logo');
        break;
      case 'waiting':
        live.waiting = typeof c.value === 'boolean' ? c.value : !live.waiting;
        if (live.waiting) onlyOverlay('waiting');
        break;
      case 'timer':
        if (c.action === 'start') { live.timing.serviceStart = Date.now(); if (live.timing.blockId) live.timing.blockStart = Date.now(); }
        if (c.action === 'reset') {
          // Encerrar culto: zera o tempo, limpa o telão (fica a logo) e esquece o ponto onde parou
          live.timing = { serviceStart: null, blockId: null, blockStart: null };
          if (c.endService) {
            leaveItem(null);
            Object.assign(live, { kind: null, itemId: null, songId: null, bible: null, title: '', slides: [], index: 0, clear: false, black: false, waiting: false, logo: true, resume: null });
            if (live.frozen) { live.frozen = false; live.screenSnap = null; }
            live.screenPlayer = null;
            setPlayer(null);
          }
        }
        break;
      case 'clear':
        live.clear = typeof c.value === 'boolean' ? c.value : !live.clear;
        if (live.clear) onlyOverlay('clear');
        break;
      case 'mode': {
        if (!['pt', 'pt-en', 'en', 'en-pt'].includes(c.value)) return;
        const cur = live.slides[live.index];
        live.mode = c.value;
        repo.setSetting('mode', c.value);
        queueService(live.serviceId);
        if (live.kind === 'song' && live.songId) {
          const song = repo.getSong(live.songId);
          live.slides = slidesFor('song', song);
          // mantém a posição: procura o slide que contém a mesma primeira linha
          if (cur) {
            const first = cur.lines[0]?.pt;
            const cands = live.slides.filter((s) => s.lines.some((l) => l.pt === first));
            const best = cands.sort((a, b) => Math.abs(a.index - live.index) - Math.abs(b.index - live.index))[0];
            live.index = best ? best.index : Math.min(live.index, live.slides.length - 1);
          }
        }
        break;
      }
      case 'theme':
        live.themeId = c.value;
        repo.setSetting('theme', c.value);
        break;
      case 'lyric-style':
        if (['arte', 'simples'].includes(c.value)) repo.setSetting('lyric_style', c.value);
        break;
      case 'transition':
        if (['suave', 'desfoque', 'subir', 'zoom', 'tema', 'nenhuma'].includes(c.value)) { live.transition = c.value; repo.setSetting('transition', c.value); }
        if (['lenta', 'normal', 'rapida'].includes(c.speed)) { live.trSpeed = c.speed; repo.setSetting('tr_speed', c.speed); }
        break;
      case 'message':
        live.message = String(c.value || '').slice(0, 140);
        break;
      case 'reload-song':
        if (live.kind === 'song' && live.songId === c.id) {
          const idx = live.index;
          loadSong(c.id, { itemId: live.itemId, index: idx });
        }
        break;
      default:
        return;
    }
    syncSeqPlayer();
    broadcast();
  }
  // Letra seguindo o playback: grava o tempo em que cada slide entrou (uma vez) e depois passa sozinho
  function recTiming() {
    const p = live.player;
    if (!p?.rec || p.type !== 'audio' || p.itemId !== live.itemId || p.status !== 'playing') return;
    p.timings = { ...(p.timings || {}), [live.index]: Math.round((live.playerT || 0) * 10) / 10 };
  }
  function saveTimings() {
    const p = live.player;
    if (!p?.itemId || !p.timings) return;
    const it = db.prepare('SELECT * FROM service_item WHERE id = ?').get(p.itemId);
    if (!it) return;
    const j = jsonOf(it.text);
    j.timings = p.timings;
    repo.updateItem(it.id, { text: JSON.stringify(j), title: it.title });
    p.auto = true;
  }
  function followPlayback(t) {
    const p = live.player;
    if (!p?.auto || p.rec || !p.timings || p.type !== 'audio' || p.status !== 'playing' || p.itemId !== live.itemId || live.frozen) return;
    let target = 0;
    for (const [i, at] of Object.entries(p.timings)) if (t + 0.15 >= at && +i > target) target = +i;
    if (target !== live.index && target < live.slides.length) { live.index = target; live.clear = false; broadcast(); }
  }
  // Na sequência, o player acompanha o slide: vídeo entra pausado (▶ para tocar); imagem para o vídeo anterior
  function syncSeqPlayer() {
    if (live.kind !== 'seq') return;
    const sl = live.slides[live.index];
    if (sl?.mtype === 'video') {
      if (live.player?.url !== sl.url || live.player?.itemId !== live.itemId || live.player.seqIndex !== live.index) {
        setPlayer({ url: sl.url, type: 'video', name: sl.name, status: 'paused', after: 'next', itemId: live.itemId, seqIndex: live.index, seek: 0 });
      }
    } else if (live.player?.type === 'video' && live.player.status !== 'stopped') setPlayer(null);
  }

  // Avança para o próximo/anterior item do culto
  function nextItem(dir) {
    if (!live.serviceId || !live.itemId) return;
    const svc = repo.getService(live.serviceId);
    const i = svc.items.findIndex((x) => x.id === live.itemId);
    let k = i + dir;
    while (svc.items[k] && svc.items[k].kind === 'block') k += dir;
    const target = svc.items[k];
    if (!target) return;
    handleCmd({ type: 'item', id: target.id });
    if (dir < 0) {
      live.index = live.slides.length - 1;
      broadcast();
    }
  }

  // Inglês automático: com a IA cadastrada e o telão em PT+EN/EN, traduz sozinho os louvores do culto
  const enQueue = new Set();
  const enFailed = new Set();
  let enBusy = false;
  const emitEn = () => io.emit('en-queue', [...enQueue]);
  function queueEnglish(ids) {
    // sozinho só com a chave da IA (o tradutor gratuito tem limite por dia: fica para o botão Traduzir)
    if (live.mode === 'pt' || !aiConf().apiKey) return;
    let added = false;
    for (const id of ids) {
      const song = id && repo.getSong(id);
      if (song && !song.has_en && !enFailed.has(id) && !enQueue.has(id)) { enQueue.add(id); added = true; }
    }
    if (added) { emitEn(); runEnglish(); }
  }
  const queueService = (sid) => {
    const svc = sid && repo.getService(sid);
    if (svc) queueEnglish(svc.items.filter((i) => i.kind === 'song').map((i) => i.song_id));
  };
  async function runEnglish() {
    if (enBusy) return;
    enBusy = true;
    while (enQueue.size) {
      const id = enQueue.values().next().value;
      try {
        const song = repo.getSong(id);
        // primeiro a letra OFICIAL em inglês (quando o louvor é versão); se não achar, a tradução
        const src = song && !song.has_en && ((await officialSource(song).catch(() => null))?.source || (await autoTranslateSource(song.source)));
        if (src) {
          repo.updateSong(id, src, { theme_id: song.theme_id });
          handleCmd({ type: 'reload-song', id });
        }
      } catch (e) {
        enFailed.add(id);
        console.log('  Tradução automática falhou:', e.message);
        io.emit('en-error', { id, message: e.message });
      }
      enQueue.delete(id);
      io.emit('songs-changed', { id });
      emitEn();
    }
    enBusy = false;
  }

  io.on('connection', (socket) => {
    // pela rede sem PIN: só assiste (telão/retorno em outro computador), não comanda
    socket.data.ok = !!sec.level(socket.request);
    socket.data.role = String(socket.handshake.query?.role || '');
    if (socket.data.role === 'screen') { emitScreens(); socket.on('disconnect', () => setTimeout(emitScreens, 50)); }
    socket.emit('screens', screenCount());
    const allowed = () => socket.data.ok;
    socket.emit('auth', { control: allowed(), hasPin: sec.hasPin() });
    const guard = (fn) => (...a) => { if (allowed()) fn(...a); else socket.emit('auth', { control: false, hasPin: sec.hasPin() }); };
    // Fechar o telão pelo painel (as janelas do telão se fecham sozinhas)
    socket.on('screen-close', guard(() => { for (const so of io.sockets.sockets.values()) if (so.data.role === 'screen') so.emit('screen-close'); }));
    // Telas extras (saídas com recortes): identificar e fechar
    socket.on('output-identify', guard((id) => io.emit('output-identify', String(id || ''))));
    socket.on('output-close', guard((id) => io.emit('output-close', String(id || ''))));
    socket.emit('state', publicState());
    socket.emit('en-queue', [...enQueue]);
    // O telão avisa o tempo do vídeo/áudio e quando terminou
    socket.on('player-time', guard((t) => { if (t && isFinite(t.t)) { live.playerT = +t.t; followPlayback(live.playerT); } socket.broadcast.volatile.emit('player-time', t); }));
    socket.on('player-blocked', guard(() => io.emit('player-blocked')));
    socket.on('screen-aspect', guard((ar) => {
      ar = Math.min(6, Math.max(0.3, +ar || 0));
      if (!ar || Math.abs(ar - live.aspect) < 0.01) return;
      live.aspect = ar;
      repo.setSetting('aspect', String(ar));
      broadcast();
    }));
    socket.on('player-ended', guard(({ seq } = {}) => {
      // acabou o vídeo que estava tocando no telão congelado: o telão vai para o cartaz (ou a logo)
      const sp = live.screenPlayer;
      if (sp && sp.seq === seq && live.frozen && live.screenSnap) {
        if (sp.after === 'loop') { sp.seek = 0; sp.seq++; return broadcast(); }
        sp.status = 'stopped'; sp.seq++;
        live.screenPlayer = null;
        const sn = live.screenSnap;
        sn.player = null;
        if (live.base) { sn.showBase = true; sn.base = live.base; sn.logo = false; } else sn.logo = true;
        sn.waiting = false;
        return broadcast();
      }
      const p = live.player;
      if (!p || p.seq !== seq || p.status !== 'playing') return;
      if (p.after === 'loop') { p.seek = 0; p.seq++; return broadcast(); }
      p.status = 'stopped';
      p.seq++;
      if (p.after === 'next' && live.kind === 'seq' && p.itemId === live.itemId) return handleCmd({ type: 'next' });
      if (p.after === 'next' && p.itemId && p.itemId === live.itemId) return nextItem(1) ?? broadcast();
      // vídeo acabou: vai direto para o cartaz fixo (como apertar Esc); sem cartaz, fica a logo da igreja — nunca a tela vazia
      if (p.after === 'tema' && p.type === 'video' && (live.kind === 'media' || live.kind === 'seq')) {
        if (live.base) { live.showBase = true; onlyOverlay('showBase'); } else { live.logo = true; onlyOverlay('logo'); }
      }
      broadcast();
    }));
    socket.on('cmd', guard((c) => {
      try {
        handleCmd(c);
      } catch (e) {
        console.error('cmd', c, e);
      }
    }));
  });

  // ---------------- API ----------------
  const ok = (res, data = { ok: true }) => res.json(data);
  // Endereços da rede deste computador, do mais provável (Wi-Fi/Ethernet da igreja) ao menos provável
  function lanIps() {
    const VIRTUAL = /virtual|vmware|vbox|hyper-v|vethernet|wsl|docker|loopback|bluetooth|tailscale|zerotier|vpn|tap|tun|hamachi|radmin/i;
    const list = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
      for (const n of addrs || []) {
        if (n.family !== 'IPv4' || n.internal || n.address.startsWith('169.254.')) continue;
        let score = 0;
        if (VIRTUAL.test(name)) score -= 10;
        if (/wi-?fi|wlan|wireless|sem fio/i.test(name)) score += 3;
        if (/ethernet|eth|en\d|conexão local/i.test(name)) score += 2;
        if (n.address.startsWith('192.168.')) score += 2;
        if (/^192\.168\.(56|99)\./.test(n.address)) score -= 6; // VirtualBox / redes internas
        if (n.address.startsWith('10.')) score += 1;
        if (/^172\.(1[6-9]|2\d|3[01])\./.test(n.address)) score -= 2; // comum em WSL/Docker/Hyper-V
        list.push({ ip: n.address, score });
      }
    }
    return list.sort((a, b) => b.score - a.score).map((x) => x.ip);
  }
  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (e) {
      console.error(e);
      res.status(400).json({ error: e.message });
    }
  };
  // Parear celular pelo QR: quem lê o QR que aparece NESTE computador já entra liberado (sem digitar PIN)
  const pairTokens = new Map(); // token -> expira em
  app.get('/api/pair', wrap(async (req, res) => {
    if (req.level !== 'local') throw new Error('O QR do celular só pode ser gerado no computador da projeção');
    const now = Date.now();
    for (const [t, exp] of pairTokens) if (exp < now) pairTokens.delete(t);
    const t = crypto.randomBytes(18).toString('base64url');
    pairTokens.set(t, now + 15 * 60e3);
    const ips = lanIps();
    const urls = (ips.length ? ips : ['localhost']).map((ip) => `http://${ip}:${port}/parear?t=${t}`);
    ok(res, { url: urls[0], others: urls.slice(1), qr: await QRCode.toDataURL(urls[0], { margin: 1, width: 260 }) });
  }));
  app.get('/parear', (req, res) => {
    const t = String(req.query.t || '');
    const exp = pairTokens.get(t);
    if (!exp || exp < Date.now()) return res.status(410).type('html').send('<meta name="viewport" content="width=device-width"><body style="font:16px system-ui;background:#0a0e14;color:#e6eaef;display:grid;place-items:center;height:90vh;text-align:center;padding:20px"><div><h2>QR vencido</h2><p>Abra de novo a janela <b>Celular</b> no computador da projeção e leia o QR novo.</p><p><a style="color:#7fc0f2" href="/entrar.html?next=/remote.html">Ou entre com o PIN</a></p></div>');
    res.setHeader('Set-Cookie', sec.cookieHeader(sec.createSession(req.headers['user-agent'])));
    res.redirect('/remote.html');
  });
  const ipOf = (req) => String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  app.get('/api/auth/status', (req, res) => ok(res, { level: req.level, hasPin: sec.hasPin() }));
  app.post('/api/auth/login', (req, res) => {
    const ip = ipOf(req);
    const wait = sec.blocked(ip);
    if (wait) return res.status(429).json({ error: `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.` });
    if (!sec.hasPin()) return res.status(400).json({ error: 'O PIN ainda não foi criado. No computador da projeção: Configurações › Segurança.' });
    if (!sec.checkPin(req.body?.pin)) { sec.fail(ip); return res.status(401).json({ error: 'PIN incorreto' }); }
    sec.success(ip);
    res.setHeader('Set-Cookie', sec.cookieHeader(sec.createSession(req.headers['user-agent'])));
    ok(res);
  });
  app.post('/api/auth/logout', (req, res) => {
    sec.endSession(sec.parseCookies(req.headers.cookie)[sec.COOKIE]);
    res.setHeader('Set-Cookie', sec.clearCookie());
    ok(res);
  });
  // Quantos telões (screen.html sem ?embed) estão abertos — o painel avisa se nenhum estiver
  const screenCount = () => [...io.sockets.sockets.values()].filter((so) => so.data.role === 'screen').length;
  const emitScreens = () => io.emit('screens', screenCount());
  function refreshAuth() {
    for (const so of io.sockets.sockets.values()) { so.data.ok = !!sec.level(so.request); so.emit('auth', { control: so.data.ok, hasPin: sec.hasPin() }); }
  }
  // Fechar o sistema (atalho "Fechar Projeção" e botão nas Configurações)
  // Liberar o celular no firewall do Windows (pede permissão de administrador)
  app.post('/api/system/firewall', wrap((req, res) => {
    if (process.platform !== 'win32') throw new Error('Só no Windows');
    const cmd = path.join(ROOT, 'Liberar-celular.cmd');
    if (!fs.existsSync(cmd)) throw new Error('Arquivo Liberar-celular.cmd não encontrado');
    spawn('cmd.exe', ['/c', cmd], { detached: true, windowsHide: true, stdio: 'ignore' }).unref();
    ok(res);
  }));
  app.get('/api/system/info', (req, res) => ok(res, { app: process.env.PROJECAO_APP === '1', platform: process.platform, version: pkgVersion }));
  app.post('/api/system/quit', (req, res) => { ok(res); console.log('\n  Sistema fechado pelo atalho.\n'); setTimeout(() => process.exit(0), 300); });
  app.get('/api/security', (req, res) => ok(res, { hasPin: sec.hasPin(), devices: sec.sessionCount(), controlKey: sec.controlKey() }));
  app.put('/api/security/pin', wrap((req, res) => { sec.setPin(req.body.pin); refreshAuth(); ok(res); }));
  app.delete('/api/security/pin', (req, res) => { sec.removePin(); refreshAuth(); ok(res); });
  app.post('/api/security/revoke', (req, res) => { sec.revokeAll(); refreshAuth(); ok(res); });
  app.post('/api/security/rotate-invites', (req, res) => { sec.rotateInvites(); ok(res); });
  app.post('/api/security/rotate-control', (req, res) => { sec.rotateControl(); ok(res, { controlKey: sec.controlKey() }); });


  app.get('/api/songs', (req, res) => ok(res, repo.listSongs(req.query.q || '')));
  app.get('/api/songs/:id', (req, res) => {
    const s = repo.getSong(+req.params.id);
    s ? ok(res, s) : res.status(404).json({ error: 'Louvor não encontrado' });
  });
  app.post('/api/songs', wrap((req, res) => {
    if (!String(req.body.source || '').trim()) throw new Error('A letra está vazia');
    const id = repo.createSong(req.body.source, { theme_id: req.body.theme_id });
    if (req.body.by === 'celular') io.emit('library');
    ok(res, { id });
  }));
  app.put('/api/songs/:id', wrap((req, res) => {
    repo.updateSong(+req.params.id, req.body.source, { theme_id: req.body.theme_id });
    handleCmd({ type: 'reload-song', id: +req.params.id });
    ok(res);
  }));
  app.delete('/api/songs/:id', (req, res) => {
    const id = +req.params.id;
    const row = repo.songRow(id);
    const items = repo.songItems(id);
    repo.deleteSong(id);
    if (row) pushUndo({ label: 'apagar o louvor “' + row.title + '”', undo: () => { repo.restoreSong(row, items); io.emit('library'); new Set(items.map((i) => i.service_id)).forEach((sid) => io.emit('service-changed', { id: sid, by: 'undo' })); }, redo: () => { repo.deleteSong(id); io.emit('library'); new Set(items.map((i) => i.service_id)).forEach((sid) => io.emit('service-changed', { id: sid, by: 'undo' })); } });
    ok(res);
  });

  // Importação em 2 passos: prévia (com aviso de duplicados) → confirmar
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 100 * 1024 * 1024, files: 500 } });
  app.post('/api/import/preview', upload.array('files'), wrap(async (req, res) => {
    const out = [];
    const add = (source, from) => {
      const p = parseSong(source);
      const dup = repo.findDuplicate(p.title || '', p.artist || '');
      out.push({
        from,
        source,
        title: p.title || 'Sem título',
        artist: p.artist,
        sections: p.sections.length,
        slides: buildSlides(p, { maxLines: 2 }).length,
        hasEn: p.hasEn,
        duplicateId: dup?.id || null,
        action: dup ? 'skip' : 'create',
      });
    };
    if (req.body.text) splitSongs(req.body.text).forEach((s) => add(s, 'texto colado'));
    for (const f of req.files || []) {
      const name = Buffer.from(f.originalname, 'latin1').toString('utf8');
      try {
        (await fileToSources(name, f.buffer)).forEach((s) => add(s, name));
      } catch (e) {
        out.push({ from: name, error: e.message, action: 'skip' });
      }
    }
    ok(res, out);
  }));
  app.post('/api/import/url', wrap(async (req, res) => {
    const url = String(req.body.url || '').trim();
    let source;
    try {
      source = await fetchLyrics(url, { fetchImpl: safeFetch });
    } catch (e) {
      // o site recusou (403) ou caiu: tenta a mesma música no LRCLIB pelo nome que está no link
      const m = url.match(/^https?:\/\/[^/]+\/([a-z0-9-]+)\/([a-z0-9-]*[a-z][a-z0-9-]*)\/?/i);
      const alt = m && (await findSameSong(m[2].replace(/-/g, ' '), m[1].replace(/-/g, ' '), safeFetch).catch(() => null));
      if (!alt) throw new Error(e.message + '. Também não achei em outra fonte: abra o site, copie a letra e cole em Colar texto.');
      source = alt;
    }
    const p = parseSong(source);
    const dup = repo.findDuplicate(p.title || '', p.artist || '');
    ok(res, [{ from: req.body.url, source, title: p.title, artist: p.artist, sections: p.sections.length,
      slides: buildSlides(p, { maxLines: 2 }).length, hasEn: p.hasEn, duplicateId: dup?.id || null, action: dup ? 'skip' : 'create' }]);
  }));
  // Buscar letra na internet e importar com 1 clique
  app.get('/api/lyrics/search', wrap(async (req, res) => ok(res, await searchLyricsOnline(req.query.q, { fetchImpl: safeFetch }))));
  // Ver a letra inteira ANTES de importar (o que foi baixado fica guardado uns minutos: importar depois não baixa de novo)
  const lyricCache = new Map(); // url → { source, at }
  async function onlineSource(body) {
    const url = String(body.url || '');
    if (!/^(https?:\/\/|ovh:|lrclib:)/.test(url)) throw new Error('Resultado inválido');
    const c = lyricCache.get(url);
    if (c && Date.now() - c.at < 20 * 60e3) return c.source;
    const source = await fetchOnlineResult(url, { fetchImpl: safeFetch, title: String(body.title || ''), artist: String(body.artist || '') });
    lyricCache.set(url, { source, at: Date.now() });
    if (lyricCache.size > 60) lyricCache.delete(lyricCache.keys().next().value);
    return source;
  }
  app.post('/api/lyrics/preview', wrap(async (req, res) => {
    const source = await onlineSource(req.body);
    const p = parseSong(source);
    const dup = repo.findDuplicate(p.title || '', p.artist || '');
    ok(res, { source, title: p.title, artist: p.artist, sections: p.sections.map((x) => ({ name: x.name || '', lines: (x.lines || []).map((l) => ({ pt: l.pt || '', en: l.en || '' })) })),
      slides: buildSlides(p, { maxLines: 2 }).length, hasEn: p.hasEn, duplicateId: dup?.id || null });
  }));
  app.post('/api/lyrics/import', wrap(async (req, res) => {
    const source = await onlineSource(req.body);
    const p = parseSong(source);
    const dup = repo.findDuplicate(p.title || '', p.artist || '');
    if (dup && !req.body.force) return ok(res, { id: dup.id, existed: true });
    const id = repo.createSong(source, {});
    queueOfficial(id);
    io.emit('library');
    ok(res, { id, existed: false });
  }));
  app.post('/api/import/commit', wrap((req, res) => {
    let created = 0, replaced = 0;
    for (const it of req.body.items || []) {
      if (!it.source) continue;
      if (it.action === 'create') { queueOfficial(repo.createSong(it.source)); created++; }
      if (it.action === 'replace' && it.duplicateId) { repo.updateSong(it.duplicateId, it.source, {}); replaced++; }
    }
    ok(res, { created, replaced });
  }));
  // ---------- Salvar arquivos direto no computador (aplicativo) ----------
  // No aplicativo, o download pelo navegador às vezes só abre a janela e não grava. Aqui o próprio sistema
  // grava na pasta Downloads (ou Documentos) e devolve o caminho para mostrar ao operador.
  function saveDir() {
    const home = os.homedir();
    const tries = [path.join(home, 'Downloads'), path.join(home, 'Documents'), path.join(home, 'Documentos'), home];
    const base = tries.find((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } }) || home;
    const dir = path.join(base, 'Projeção ADPC');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  const uniqueFile = (dir, name) => {
    let f = path.join(dir, name);
    for (let i = 2; fs.existsSync(f); i++) f = path.join(dir, name.replace(/(\.[^.]+)$/, ` (${i})$1`));
    return f;
  };
  const day = () => new Date().toLocaleDateString('sv-SE');
  app.post('/api/save/:what', wrap(async (req, res) => {
    const dir = saveDir();
    let file;
    if (req.params.what === 'tudo') {
      file = uniqueFile(dir, `projecao-completo-${day()}.zip`);
      const tmp = file + '.parcial';
      await buildFullZip(db, dataDir, tmp);
      fs.renameSync(tmp, file);
    } else if (req.params.what === 'louvores') {
      file = uniqueFile(dir, `backup-louvores-${day()}.json`);
      fs.writeFileSync(file, JSON.stringify({ app: 'projecao-igreja', version: 1, exportedAt: new Date().toISOString(), songs: repo.allSongsFull() }));
    } else if (req.params.what === 'temas') {
      const list = repo.listThemes();
      if (!list.length) throw new Error('Nenhum tema seu para exportar (crie um em + Criar tema)');
      file = uniqueFile(dir, `temas-projecao-${day()}.zip`);
      fs.writeFileSync(file, exportThemes(list, mediaDir));
    } else throw new Error('Arquivo desconhecido');
    ok(res, { file, size: fs.statSync(file).size });
  }));
  app.get('/api/export', (req, res) => {
    const name = `backup-louvores-${new Date().toLocaleDateString('sv-SE')}.json`;
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.json({ app: 'projecao-igreja', version: 1, exportedAt: new Date().toISOString(), songs: repo.allSongsFull() });
  });

  // Cultos
  // ---------------- Desfazer / refazer (Ctrl+Z / Ctrl+Y) ----------------
  // Cada mudança guarda como desfazer e refazer. Várias mudanças seguidas no mesmo culto (ex.: lote de vídeos)
  // viram um passo só.
  const undoStack = [];
  const redoStack = [];
  function pushUndo(entry) {
    const last = undoStack.at(-1);
    // exclusões em sequência (ex.: apagar 5 vídeos de uma vez) viram um passo só
    if (entry.group && last?.group === entry.group && Date.now() - last.t < 2500 && !redoStack.length) {
      const u = last.undo, r = last.redo;
      last.undo = () => { entry.undo(); u(); };
      last.redo = () => { r(); entry.redo(); };
      last.n = (last.n || 1) + 1;
      last.label = entry.groupLabel(last.n);
      last.t = Date.now();
      return io.emit('undo-state', undoInfo());
    }
    undoStack.push({ ...entry, t: Date.now() });
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
    io.emit('undo-state', undoInfo());
  }
  const undoInfo = () => ({ undo: undoStack.at(-1)?.label || '', redo: redoStack.at(-1)?.label || '' });
  // ---- Arquivos que chegaram DIRETO para a projeção (+ Arquivo, QR, link do celular) ----
  // Se saem da projeção e não são usados em mais nenhum culto/cartaz, vão para a lixeira (Ctrl+Z traz de volta).
  // O que foi enviado para a biblioteca da Mídia de propósito nunca é apagado aqui.
  const inboxGet = () => { try { const v = JSON.parse(repo.getSetting('media_inbox', '{}')); return { media: v.media || [], decks: v.decks || [] }; } catch { return { media: [], decks: [] }; } };
  const inboxSet = (v) => repo.setSetting('media_inbox', JSON.stringify(v));
  function inboxAdd(kind, v) { const ib = inboxGet(); if (!ib[kind].includes(v)) ib[kind].push(v); inboxSet(ib); }
  const usedInItems = (needle) => !!db.prepare('SELECT 1 FROM service_item WHERE instr(text, ?) > 0 LIMIT 1').get(needle);
  function sweepInbox() {
    const ib = inboxGet();
    let gone = 0;
    let posterNames = [];
    try { posterNames = JSON.parse(repo.getSetting('posters', '[]')); } catch {}
    ib.media = ib.media.filter((name) => {
      const enc = encodeURIComponent(name);
      if (usedInItems('/media/' + enc) || (live.base?.url || '').includes(enc) || posterNames.includes(name)) return true;
      const f = path.join(mediaDir, name);
      if (fs.existsSync(f)) { fs.mkdirSync(trashDir, { recursive: true }); const t = path.join(trashDir, name); fs.renameSync(f, t); try { fs.utimesSync(t, new Date(), new Date()); } catch {} gone++; }
      return false;
    });
    ib.decks = ib.decks.filter((id) => {
      if (usedInItems('"deck":"' + id + '"') || usedInItems('"deck":' + JSON.stringify(id))) return true;
      const src = path.join(decks.dir, id);
      if (fs.existsSync(src)) { fs.mkdirSync(trashDir, { recursive: true }); fs.rmSync(path.join(trashDir, 'deck-' + id), { recursive: true, force: true }); fs.renameSync(src, path.join(trashDir, 'deck-' + id)); try { fs.utimesSync(path.join(trashDir, 'deck-' + id), new Date(), new Date()); } catch {} gone++; }
      return false;
    });
    inboxSet(ib);
    if (gone) io.emit('library');
  }
  // Ctrl+Z: itens voltaram para a projeção → os arquivos deles voltam da lixeira
  function reviveFiles(rows) {
    let back = 0;
    for (const r of rows) {
      const t = String(r.text || '');
      for (const m of t.matchAll(/\/media\/([^"?#\\]+)/g)) {
        let name; try { name = path.basename(decodeURIComponent(m[1])); } catch { continue; }
        const f = path.join(mediaDir, name), tr = path.join(trashDir, name);
        if (!fs.existsSync(f) && fs.existsSync(tr)) { fs.renameSync(tr, f); inboxAdd('media', name); back++; }
      }
      const d = t.match(/"deck":"?([\w-]+)"?/);
      if (d) {
        const src = path.join(decks.dir, d[1]), tr = path.join(trashDir, 'deck-' + d[1]);
        if (!fs.existsSync(src) && fs.existsSync(tr)) { fs.renameSync(tr, src); inboxAdd('decks', d[1]); back++; }
      }
    }
    if (back) io.emit('library');
  }
  function trackService(sid, label, fn) {
    sid = +sid;
    if (!sid) return fn();
    const before = repo.snapshotItems(sid);
    const out = fn();
    const after = repo.snapshotItems(sid);
    if (JSON.stringify(before) === JSON.stringify(after)) return out;
    const last = undoStack.at(-1);
    const apply = (rows) => () => { repo.restoreItems(sid, rows); reviveFiles(rows); sweepInbox(); io.emit('service-changed', { id: sid, by: 'undo' }); };
    if (last && last.sid === sid && (last.base || last.label) === label && Date.now() - last.t < 2500 && !redoStack.length) {
      last.after = after; last.redo = apply(after); last.t = Date.now(); last.n = (last.n || 1) + 1;
      if (last.n > 1 && label.startsWith('adicionar')) last.label = 'adicionar ' + last.n + ' itens';
      last.base = label;
    } else pushUndo({ sid, label, undo: apply(before), redo: apply(after) });
    return out;
  }
  app.get('/api/undo', (req, res) => ok(res, undoInfo()));
  app.post('/api/undo', wrap((req, res) => {
    const e = undoStack.pop();
    if (!e) return ok(res, { label: '' });
    e.undo();
    redoStack.push(e);
    io.emit('undo-state', undoInfo());
    ok(res, { label: e.label, ...undoInfo() });
  }));
  app.post('/api/redo', wrap((req, res) => {
    const e = redoStack.pop();
    if (!e) return ok(res, { label: '' });
    e.redo();
    undoStack.push(e);
    io.emit('undo-state', undoInfo());
    ok(res, { label: e.label, ...undoInfo() });
  }));

  app.get('/api/services', (req, res) => ok(res, repo.listServices()));
  const templates = () => { try { return JSON.parse(repo.getSetting('templates', '[]')); } catch { return []; } };
  app.post('/api/services', wrap((req, res) => {
    const id = repo.createService(req.body.title || 'Culto', req.body.date || new Date().toLocaleDateString('sv-SE'));
    const tpl = req.body.template != null && templates()[+req.body.template];
    if (tpl) tpl.items.forEach((it) => { if (it.kind !== 'song' || repo.getSong(it.song_id)) repo.addItem(id, it); });
    ok(res, { id });
  }));
  // Escala do culto (quem dirige, prega, ministra, opera)
  app.get('/api/services/:id/scale', (req, res) => { try { ok(res, JSON.parse(repo.getSetting('scale_' + +req.params.id, '{}'))); } catch { ok(res, {}); } });
  app.put('/api/services/:id/scale', wrap((req, res) => {
    const keys = ['dirigente', 'pregador', 'louvor', 'operador', 'banda', 'obs'];
    const v = Object.fromEntries(keys.map((k) => [k, String(req.body[k] || '').slice(0, 200)]));
    repo.setSetting('scale_' + +req.params.id, JSON.stringify(v));
    io.emit('service-changed', { id: +req.params.id, by: 'scale' });
    ok(res, v);
  }));
  // Histórico: louvores cantados (um por culto/dia)
  app.get('/api/history', (req, res) => {
    const days = Math.min(365, +req.query.days || 120);
    const rows = db.prepare(`SELECT DISTINCT date(p.played_at) AS day, s.id, s.title, s.artist
      FROM play_log p JOIN song s ON s.id = p.song_id
      WHERE p.played_at >= datetime('now', 'localtime', ?) ORDER BY day DESC, s.title`).all(`-${days} days`);
    ok(res, rows);
  });
  // Modelos de culto (ex.: "Culto de domingo padrão")
  app.get('/api/templates', (req, res) => ok(res, templates().map((t, i) => ({ i, name: t.name, count: t.items.length }))));
  app.post('/api/templates', wrap((req, res) => {
    const svc = repo.getService(+req.body.service_id);
    if (!svc) throw new Error('Culto não encontrado');
    const name = String(req.body.name || svc.title).trim().slice(0, 60);
    const list = templates().filter((t) => t.name !== name);
    list.push({ name, items: svc.items.map((it) => ({ kind: it.kind, song_id: it.song_id, text: it.text, title: it.title })) });
    repo.setSetting('templates', JSON.stringify(list));
    ok(res, { count: list.length });
  }));
  // Tirar vários itens do culto de uma vez (seleção com Ctrl/Shift ou arrastando) — um passo só no Ctrl+Z
  app.post('/api/services/:id/remove', wrap((req, res) => {
    const sid = +req.params.id;
    const ids = (req.body.ids || []).map(Number).filter((id) => repo.itemServiceId(id) === sid);
    if (ids.length) trackService(sid, ids.length > 1 ? `tirar ${ids.length} itens` : 'remover item', () => ids.forEach((id) => repo.deleteItem(id)));
    sweepInbox();
    io.emit('service-changed', { id: sid, by: 'undo' });
    ok(res, { removed: ids.length });
  }));
  // Blocos prontos: um bloco com seus itens (louvores, vídeos, playbacks, cartazes…) para repetir
  // (ex.: "Quarta-feira", "Congresso de jovens"). Entram no culto com 1 clique.
  const blockTpls = () => { try { return JSON.parse(repo.getSetting('blocktpls', '[]')); } catch { return []; } };
  const BCOLORS = ['abertura', 'louvor', 'palavra', 'ofertas', 'avisos', 'outro'];
  app.get('/api/blocktpls', (req, res) => ok(res, blockTpls().map((t, i) => ({ i, name: t.name, color: t.color, minutes: t.minutes || 0, count: t.items.length, kinds: [...new Set(t.items.map((x) => x.kind))] }))));
  app.post('/api/blocktpls', wrap((req, res) => {
    const svc = repo.getService(+req.body.service_id);
    if (!svc) throw new Error('Culto não encontrado');
    const ids = (req.body.ids || []).map(Number);
    const items = svc.items.filter((it) => ids.includes(it.id) && it.kind !== 'block').map((it) => ({ kind: it.kind, song_id: it.song_id, text: it.text, title: it.title }));
    if (!items.length) throw new Error('Escolha os itens do bloco');
    const name = String(req.body.name || 'Bloco').trim().slice(0, 60) || 'Bloco';
    const color = BCOLORS.includes(req.body.color) ? req.body.color : 'outro';
    const list = blockTpls().filter((t) => t.name.toLowerCase() !== name.toLowerCase());
    list.push({ name, color, minutes: Math.max(0, Math.round(+req.body.minutes || 0)), items });
    repo.setSetting('blocktpls', JSON.stringify(list));
    ok(res, { count: items.length });
  }));
  app.delete('/api/blocktpls/:i', (req, res) => { const list = blockTpls(); list.splice(+req.params.i, 1); repo.setSetting('blocktpls', JSON.stringify(list)); ok(res); });
  app.post('/api/services/:id/blocktpl', wrap((req, res) => {
    const sid = +req.params.id;
    const t = blockTpls()[+req.body.i];
    if (!t || !repo.getService(sid)) throw new Error('Bloco não encontrado');
    let n = 0;
    trackService(sid, 'inserir o bloco “' + t.name + '”', () => {
      repo.addItem(sid, { kind: 'block', title: t.name, text: JSON.stringify({ minutes: t.minutes || 0, color: t.color || 'outro' }) });
      t.items.forEach((it) => { if (it.kind !== 'song' || repo.getSong(it.song_id)) { repo.addItem(sid, it); n++; } });
    });
    io.emit('service-changed', { id: sid, by: 'undo' });
    ok(res, { count: n });
  }));
  app.delete('/api/templates/:i', (req, res) => { const list = templates(); list.splice(+req.params.i, 1); repo.setSetting('templates', JSON.stringify(list)); ok(res); });
  // Igreja / tela de espera
  app.get('/api/settings/church', (req, res) => ok(res, { ...churchInfo(), deckId: repo.getSetting('wait_deck', ''), startScreen: repo.getSetting('start_screen', 'logo'), autoKw: repo.getSetting('auto_kw', '1') === '1' }));
  app.put('/api/settings/church', wrap((req, res) => {
    const b = req.body || {};
    if (b.name != null) repo.setSetting('church_name', String(b.name).slice(0, 80));
    if (b.logo != null) repo.setSetting('church_logo', String(b.logo));
    if (b.mark != null) repo.setSetting('church_mark', b.mark ? '1' : '0');
    if (b.start != null && /^\d{1,2}:\d{2}$/.test(b.start)) repo.setSetting('wait_start', b.start);
    if (b.waitText != null) repo.setSetting('wait_text', String(b.waitText).slice(0, 80));
    if (b.deckId != null) repo.setSetting('wait_deck', String(b.deckId));
    if (['logo', 'espera', 'preto', 'nada'].includes(b.startScreen)) repo.setSetting('start_screen', b.startScreen);
    if (b.safe != null && +b.safe >= 3 && +b.safe <= 20) repo.setSetting('screen_safe', String(Math.round(+b.safe)));
    if (typeof b.autoKw === 'boolean' && (repo.getSetting('auto_kw', '1') === '1') !== b.autoKw) {
      repo.setSetting('auto_kw', b.autoKw ? '1' : '0');
      // refaz os slides do louvor que está no ar
      if (live.kind === 'song' && live.songId) { const sg = repo.getSong(live.songId); if (sg) live.slides = slidesFor('song', sg); }
    }
    broadcast();
    ok(res, churchInfo());
  }));
  // Backup automático diário
  // sem pasta escolhida: Downloads › Projeção ADPC › Backups
  const backup = makeBackup({ db, dataDir, getDir: () => repo.getSetting('backup_dir', '') || (() => { const d = path.join(saveDir(), 'Backups'); fs.mkdirSync(d, { recursive: true }); return d; })() });
  async function backupIfDue() {
    if (repo.getSetting('backup_on', '0') !== '1') return;
    const today = new Date().toLocaleDateString('sv-SE');
    if (repo.getSetting('backup_last', '') === today) return;
    try {
      const r = await backup.run();
      repo.setSetting('backup_last', today);
      console.log('  Backup salvo em', r.file);
    } catch (e) {
      console.log('  Backup falhou:', e.message);
    }
  }
  setTimeout(backupIfDue, 60 * 1000);
  setInterval(backupIfDue, 60 * 60 * 1000);
  app.get('/api/settings/backup', (req, res) => ok(res, { dir: repo.getSetting('backup_dir', ''), on: repo.getSetting('backup_on', '0') === '1', last: repo.getSetting('backup_last', '') }));
  app.put('/api/settings/backup', wrap((req, res) => {
    const dir = String(req.body.dir || '').trim();
    if (dir && !fs.existsSync(dir)) throw new Error('Essa pasta não existe neste computador');
    repo.setSetting('backup_dir', dir);
    repo.setSetting('backup_on', req.body.on ? '1' : '0');
    ok(res);
  }));
  // Levar TUDO para outro computador: louvores, cultos, temas, Bíblias, configurações, mídias e apresentações
  app.get('/api/transfer/export', wrap(async (req, res) => {
    const tmp = path.join(os.tmpdir(), `projecao-completo-${Date.now()}.zip`);
    await buildFullZip(db, dataDir, tmp);
    res.download(tmp, `projecao-completo-${new Date().toLocaleDateString('sv-SE')}.zip`, () => fs.rmSync(tmp, { force: true }));
  }));
  const restoreUpload = multer({ storage: multer.diskStorage({ destination: os.tmpdir() }), limits: { fileSize: 50 * 1024 ** 3 } });
  app.post('/api/transfer/restore', restoreUpload.single('file'), wrap((req, res) => {
    if (!req.file) throw new Error('Escolha o arquivo projecao-completo (ou projecao-backup) .zip');
    try {
      let ok1 = false;
      try { const e = new AdmZip(req.file.path).getEntry('projecao.db'); ok1 = !!e && e.getData().subarray(0, 15).toString() === 'SQLite format 3'; } catch {}
      if (!ok1) throw new Error('Esse arquivo não é um backup completo da projeção');
      fs.copyFileSync(req.file.path, path.join(dataDir, 'restaurar.zip'));
    } finally { fs.rmSync(req.file.path, { force: true }); }
    ok(res, { restarting: true });
    // reinicia para trocar o banco com tudo fechado (o aplicativo reabre sozinho)
    setTimeout(() => process.exit(RESTART_CODE), 800);
  }));
  app.post('/api/backup/run', wrap(async (req, res) => {
    const r = await backup.run();
    repo.setSetting('backup_last', r.date);
    ok(res, r);
  }));
  app.get('/api/services/:id', (req, res) => {
    const s = repo.getService(+req.params.id);
    s ? ok(res, s) : res.status(404).json({ error: 'Culto não encontrado' });
  });
  app.put('/api/services/:id', wrap((req, res) => { repo.renameService(+req.params.id, req.body.title, req.body.date); ok(res); }));
  app.delete('/api/services/:id', (req, res) => { repo.deleteService(+req.params.id); sweepInbox(); ok(res); });
  app.post('/api/services/:id/items', wrap((req, res) => {
    if (req.guestSongOnly) {
      const song = repo.getSong(+req.body.song_id);
      if (!song) throw new Error('Louvor não encontrado');
      req.body = { kind: 'song', song_id: song.id, by: 'pedido', who: String(req.body.who || '').slice(0, 40) };
    }
    const id = trackService(req.params.id, 'adicionar item', () => repo.addItem(+req.params.id, req.body));
    if (req.body.by === 'pedido') {
      const song = req.body.song_id && repo.getSong(+req.body.song_id);
      io.emit('service-changed', { id: +req.params.id, by: 'pedido', text: (song?.title || 'louvor') + (req.body.who ? ' · ' + String(req.body.who).slice(0, 40) : '') });
    }
    if (req.body.kind === 'song') queueEnglish([+req.body.song_id]);
    if (req.body.by === 'celular') io.emit('service-changed', { id: +req.params.id, by: 'celular' });
    ok(res, { id });
  }));
  app.post('/api/services/:id/reorder', wrap((req, res) => {
    trackService(req.params.id, 'mudar a ordem', () => repo.reorderItems(+req.params.id, req.body.ids || []));
    if (req.body.by === 'celular') io.emit('service-changed', { id: +req.params.id, by: 'celular' });
    ok(res);
  }));
  app.put('/api/items/:id', wrap((req, res) => { trackService(repo.itemServiceId(+req.params.id), 'editar item', () => repo.updateItem(+req.params.id, req.body)); ok(res); }));
  app.delete('/api/items/:id', (req, res) => {
    const sid = repo.itemServiceId(+req.params.id);
    trackService(sid, 'remover item', () => repo.deleteItem(+req.params.id));
    sweepInbox();
    if (req.query.by === 'celular') io.emit('service-changed', { id: sid, by: 'celular' });
    ok(res);
  });

  // ---------------- Bíblia ----------------
  app.get('/api/bible/versions', (req, res) => ok(res, repo.listVersions()));
  app.get('/api/bible/chapter', (req, res) => {
    const { v = live.bibleMain, book, chapter } = req.query;
    ok(res, { verses: repo.getChapter(v, +book, +chapter), chapters: repo.chapterCount(v, +book) });
  });
  // Busca: referência ("jo 3 16") ou palavras ("amor paciente")
  app.get('/api/bible/search', (req, res) => {
    const q = String(req.query.q || '').trim();
    const v = req.query.v || live.bibleMain;
    const ref = parseRef(q);
    if (ref && repo.getChapter(v, ref.book, ref.chapter).length) return ok(res, { ref });
    ok(res, { hits: q.length >= 3 ? repo.searchBible(v, q, 80) : [] });
  });
  const bibleUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 80 * 1024 * 1024 } });
  app.post('/api/bible/import', bibleUpload.single('file'), wrap((req, res) => {
    if (!req.file) throw new Error('Escolha o arquivo da Bíblia (.json)');
    const v = parseBibleJson(req.file.buffer);
    v.code = req.body.code || v.code || req.file.originalname.replace(/\..*$/, '');
    v.name = req.body.name || v.name || v.code;
    v.lang = req.body.lang || v.lang || 'pt';
    v.license = req.body.license || v.license || '';
    ok(res, repo.importVersion(v));
  }));
  // Baixar versões do projeto thiagobodruk/bible direto pelo sistema
  app.get('/api/bible/catalog', (req, res) => ok(res, BIBLE_CATALOG));
  let bibleFetching = false;
  app.post('/api/bible/download', wrap(async (req, res) => {
    const item = BIBLE_CATALOG.find((x) => x.id === String(req.body.id || ''));
    if (!item) throw new Error('Versão não encontrada no catálogo');
    if (bibleFetching) throw new Error('Já está baixando uma versão, aguarde');
    bibleFetching = true;
    try {
      const r = await safeFetch(`https://raw.githubusercontent.com/thiagobodruk/bible/master/json/${item.id}.json`, { headers: { 'user-agent': 'projecao-igreja' } });
      if (!r.ok) throw new Error('Não consegui baixar (GitHub respondeu ' + r.status + ')');
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 30 * 1024 * 1024) throw new Error('Arquivo grande demais');
      const v = parseBibleJson(buf);
      v.books = v.books.slice(0, 66); // ignora livros extras (apócrifos)
      v.code = String(req.body.code || item.id.split('_')[1]).toUpperCase();
      v.name = item.name;
      v.lang = item.lang;
      v.license = 'Baixada de github.com/thiagobodruk/bible — o texto pertence aos seus donos';
      const out = repo.importVersion(v);
      io.emit('bible-versions');
      ok(res, out);
    } finally {
      bibleFetching = false;
    }
  }));
  app.get('/api/bible/history', (req, res) => ok(res, bibleHistory));
  // Versículo sobre a obra de Deus para a abertura do sistema (muda a cada dia)
  const OBRA = [[46, 15, 58], [50, 1, 6], [49, 2, 10], [19, 90, 17], [51, 3, 23], [40, 5, 16], [41, 16, 15], [23, 64, 8], [46, 3, 9], [48, 6, 9], [43, 9, 4], [19, 92, 4], [60, 4, 10]];
  app.get('/api/bible/obra', (req, res) => {
    const versions = repo.listVersions().filter((v) => v.lang === 'pt');
    const v = versions.find((x) => x.code === live.bibleMain) || versions.find((x) => x.code === 'BLIVRE') || versions[0];
    const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60e3) / 864e5);
    for (let k = 0; k < OBRA.length; k++) {
      const [b, c, n] = OBRA[(day + k) % OBRA.length];
      const verse = v && repo.getChapter(v.code, b, c).find((x) => x.verse === n);
      if (verse) return ok(res, { text: verse.text, ref: refText(b, c, n), version: v.name });
    }
    ok(res, { text: 'Portanto, meus amados irmãos, sede firmes, imóveis e sempre abundantes na obra do Senhor, sabendo que o vosso trabalho não é vão no Senhor.', ref: '1 Coríntios 15:58', version: 'Bíblia Livre' });
  });
  app.get('/api/bible/favorites', (req, res) => ok(res, readJson('bible_favs')));
  app.post('/api/bible/favorites', wrap((req, res) => {
    const { book, chapter, verse } = req.body;
    const favs = readJson('bible_favs');
    const i = favs.findIndex((f) => f.book === +book && f.chapter === +chapter && f.verse === +verse);
    if (i >= 0) favs.splice(i, 1);
    else favs.unshift({ book: +book, chapter: +chapter, verse: +verse });
    repo.setSetting('bible_favs', JSON.stringify(favs.slice(0, 300)));
    ok(res, favs);
  }));
  app.delete('/api/bible/versions/:code', (req, res) => { repo.deleteVersion(req.params.code); ok(res); });

  // ---------------- Mídia (fundos e logos) ----------------
  const MEDIA_EXT = { jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', gif: 'image', mp4: 'video', webm: 'video', mov: 'video', m4v: 'video', mp3: 'audio', wav: 'audio', m4a: 'audio', aac: 'audio', ogg: 'audio', oga: 'audio', opus: 'audio', flac: 'audio' };
  // arquivos colados ou vindos do WhatsApp/Telegram às vezes chegam sem extensão: usa o tipo informado
  const MIME_EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/aac': 'aac' };
  const extOf = (name, mime) => { const e = (String(name).match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase(); return MEDIA_EXT[e] ? e : MIME_EXT[String(mime || '').split(';')[0].trim()] || e; };
  const mediaUpload = multer({
    storage: multer.diskStorage({
      destination: mediaDir,
      filename: (req, f, cb) => {
        const orig = Buffer.from(f.originalname, 'latin1').toString('utf8');
        const ext = (orig.split('.').pop() || '').toLowerCase();
        const base = orig.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9-]+/g, '-').slice(0, 40) || 'midia';
        cb(null, `${base}-${Date.now().toString(36)}.${ext}`);
      },
    }),
    fileFilter: (req, f, cb) => cb(null, !!MEDIA_EXT[(f.originalname.split('.').pop() || '').toLowerCase()]),
    limits: { fileSize: 200 * 1024 ** 3 },
  });
  // nomes amigáveis dados pelo operador (o arquivo continua com o nome original)
  const mediaTitles = () => { try { return JSON.parse(repo.getSetting('media_titles', '{}')); } catch { return {}; } };
  const listMedia = () => {
    const titles = mediaTitles();
    const cuts = mediaCuts();
    return fs.readdirSync(mediaDir)
      .filter((f) => MEDIA_EXT[(f.split('.').pop() || '').toLowerCase()])
      .map((f) => {
        const st = fs.statSync(path.join(mediaDir, f));
        const cut = cuts[f];
        const type = MEDIA_EXT[f.split('.').pop().toLowerCase()];
        const th = type !== 'audio' && fs.existsSync(path.join(thumbDir, f + '.jpg')) ? '/thumbs/' + encodeURIComponent(f + '.jpg') + '?v=' + Math.round(st.mtimeMs) : '';
        return { name: f, title: titles[f] || '', cut: cut ? { a: +cut.a || 0, b: +cut.b || 0 } : null, url: '/media/' + encodeURIComponent(f), type, size: st.size, mtime: st.mtimeMs, thumb: th };
      })
      .sort((a, b) => b.mtime - a.mtime); // mais novos primeiro
  };
  app.put('/api/media/:name/cut', wrap((req, res) => {
    const name = path.basename(req.params.name);
    if (!fs.existsSync(path.join(mediaDir, name))) throw new Error('Arquivo não encontrado');
    const a = Math.max(0, +req.body.a || 0), b = Math.max(0, +req.body.b || 0);
    const all = mediaCuts();
    const prev = all[name] || null;
    if (!a && !b) delete all[name];
    else { if (b && b <= a + 0.5) throw new Error('O fim precisa ser depois do início'); all[name] = { a: Math.round(a * 10) / 10, b: Math.round(b * 10) / 10 }; }
    repo.setSetting('media_cuts', JSON.stringify(all));
    const put = (v) => { const x = mediaCuts(); if (v) x[name] = v; else delete x[name]; repo.setSetting('media_cuts', JSON.stringify(x)); io.emit('library'); };
    const next = all[name] || null;
    pushUndo({ label: 'cortar “' + (mediaTitles()[name] || name) + '”', undo: () => put(prev), redo: () => put(next) });
    // se esse arquivo está tocando agora, o player já passa a respeitar o corte
    if (live.player?.url && decodeURIComponent(live.player.url).endsWith('/' + name)) { Object.assign(live.player, cutOf(live.player.url)); live.player.seq++; broadcast(); }
    io.emit('library');
    ok(res, next || {});
  }));
  app.put('/api/media/:name', wrap((req, res) => {
    const t = mediaTitles();
    const n = path.basename(req.params.name);
    const title = String(req.body.title || '').trim().slice(0, 80);
    if (title) t[n] = title; else delete t[n];
    repo.setSetting('media_titles', JSON.stringify(t));
    ok(res);
  }));
  app.get('/api/media', (req, res) => ok(res, listMedia()));
  const thumbUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 400 * 1024, files: 1 } });
  app.post('/api/media/:name/thumb', thumbUpload.single('thumb'), wrap((req, res) => {
    const name = path.basename(req.params.name);
    if (!fs.existsSync(path.join(mediaDir, name)) || !req.file) throw new Error('Arquivo não encontrado');
    if (req.file.buffer[0] !== 0xff || req.file.buffer[1] !== 0xd8) throw new Error('Miniatura inválida');
    fs.writeFileSync(path.join(thumbDir, name + '.jpg'), req.file.buffer);
    ok(res, { thumb: '/thumbs/' + encodeURIComponent(name + '.jpg') });
  }));
  app.post('/api/media', mediaUpload.array('files', 50), wrap((req, res) => {
    if (!req.files?.length) throw new Error('Formato não aceito. Use imagem (jpg, png, webp), vídeo (mp4, webm, mov) ou áudio (mp3, wav, m4a)');
    ok(res, { files: req.files.map((f) => '/media/' + encodeURIComponent(f.filename)) });
  }));
  app.delete('/api/media/:name', (req, res) => {
    const name = path.basename(req.params.name);
    const f = path.join(mediaDir, name);
    if (f.startsWith(mediaDir) && fs.existsSync(f) && fs.statSync(f).isFile()) {
      // vai para a lixeira (dá para desfazer com Ctrl+Z); a lixeira se limpa sozinha depois de 7 dias
      const t = path.join(trashDir, name);
      const toTrash = () => { fs.mkdirSync(trashDir, { recursive: true }); if (fs.existsSync(f)) { fs.renameSync(f, t); try { fs.utimesSync(t, new Date(), new Date()); } catch {} } io.emit('library'); };
      toTrash();
      pushUndo({ group: 'media-del', groupLabel: (n) => 'apagar ' + n + ' mídias', label: 'apagar a mídia “' + (mediaTitles()[name] || name) + '”', undo: () => { if (fs.existsSync(t)) { fs.renameSync(t, f); } io.emit('library'); }, redo: toTrash });
    }
    ok(res);
  });

  // ---------------- Apresentações e envio de arquivos (operador e celular do pregador) ----------------
  const fixName = (n) => Buffer.from(n, 'latin1').toString('utf8');
  const baseName = (n) => fixName(n).replace(/\.(mp4|webm|mov|m4v|jpe?g|png|webp|gif|mp3|wav|m4a|aac|ogg|oga|opus|flac|pptx?|ppsx?|pps|odp|key|pdf)$/i, '').replace(/[_]+/g, ' ').trim().slice(0, 80) || 'Arquivo';
  const tmpUpload = multer({ dest: tmpDir, limits: { fileSize: 200 * 1024 ** 3 } });
  const PRES_EXT = /\.(pptx?|ppsx?|pps|odp|key)$/i;
  const SONG_EXT = /\.(txt|md|docx|xml|json|mufl|muf)$/i;
  // o que chega pelo celular / + Arquivo fica no TOPO da projeção (o mais recente em cima), fora de qualquer lote
  function toTop(sid, ids) {
    sid = +sid;
    ids = ids.filter(Boolean);
    if (!sid || !ids.length || !repo.getService(sid)) return;
    const all = repo.getService(sid).items.map((i) => i.id);
    trackService(sid, 'adicionar item', () => repo.reorderItems(sid, [...ids, ...all.filter((x) => !ids.includes(x))]));
  }
  // quiet: vários arquivos de uma vez avisam a tela UMA vez no fim (antes era um recarregamento por arquivo)
  function addToService(sid, item, quiet) {
    sid = +sid;
    if (!sid || !repo.getService(sid)) return null;
    const id = trackService(sid, 'adicionar item', () => repo.addItem(sid, item));
    if (!quiet) io.emit('service-changed', { id: sid });
    return id;
  }
  function mediaItem(file, author) {
    const orig = fixName(file.originalname);
    const ext = extOf(orig, file.mimetype);
    const type = MEDIA_EXT[ext];
    const safe = orig.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9-]+/g, '-').slice(0, 40) || 'midia';
    const name = `${safe}-${Date.now().toString(36)}.${ext}`;
    try { fs.renameSync(file.path, path.join(mediaDir, name)); } catch { fs.copyFileSync(file.path, path.join(mediaDir, name)); fs.rmSync(file.path, { force: true }); }
    const title = baseName(file.originalname) + (author ? ' · ' + author : '');
    return { kind: 'media', title, text: JSON.stringify({ type, url: '/media/' + encodeURIComponent(name), name: title, after: type === 'video' ? 'tema' : 'stop' }) };
  }
  const deckItem = (d) => ({ kind: 'deck', title: d.title + (d.author ? ' · ' + d.author : ''), text: JSON.stringify({ deck: d.id, count: d.count }) });

  app.get('/api/decks', (req, res) => ok(res, decks.list()));
  app.get('/api/decks/:id', (req, res) => ok(res, decks.get(req.params.id)));
  app.put('/api/decks/:id', wrap((req, res) => {
    const d = decks.update(req.params.id, req.body || {});
    if (live.deck?.id === d.id) { live.deck = { id: d.id, auto: d.auto, loop: d.loop }; startDeckTimer(); broadcast(); }
    io.emit('library');
    ok(res, d);
  }));
  app.delete('/api/decks/:id', (req, res) => {
    const id = String(req.params.id).replace(/[^a-z0-9]/gi, '');
    const src = path.join(decks.dir, id);
    const d = fs.existsSync(src) && decks.get?.(id);
    if (!d) { decks.remove(id); io.emit('library'); return ok(res); }
    const t = path.join(trashDir, 'slides-' + id);
    const toTrash = () => { fs.mkdirSync(trashDir, { recursive: true }); fs.rmSync(t, { recursive: true, force: true }); if (fs.existsSync(src)) fs.renameSync(src, t); io.emit('library'); };
    toTrash();
    pushUndo({ label: 'apagar “' + (d.title || 'slides') + '”', undo: () => { if (fs.existsSync(t) && !fs.existsSync(src)) fs.renameSync(t, src); io.emit('library'); }, redo: toTrash });
    ok(res);
  });
  // Slides já em imagem (PDF convertido no navegador, ou fotos)
  app.post('/api/decks', tmpUpload.array('files', 500), wrap((req, res) => {
    const files = (req.files || []).filter((f) => /\.(png|jpe?g|webp)$/i.test(fixName(f.originalname)));
    files.forEach((f) => { const ext = path.extname(fixName(f.originalname)).toLowerCase(); fs.renameSync(f.path, f.path + ext); f.path += ext; });
    const d = decks.create({ title: req.body.title, author: req.body.author, images: files.map((f) => f.path), auto: req.body.auto, loop: req.body.loop === '1' || req.body.loop === 'true' });
    const itemId = addToService(req.guestSid || req.body.service_id, deckItem(d), true);
    if (itemId) { inboxAdd('decks', d.id); toTop(req.guestSid || req.body.service_id, [itemId]); io.emit('service-changed', { id: +(req.guestSid || req.body.service_id) }); }
    io.emit('library');
    ok(res, { deck: d, itemId });
  }));
  // Carrossel a partir de imagens da biblioteca de mídia
  app.post('/api/decks/from-media', wrap((req, res) => {
    const names = (req.body.names || []).map((n) => path.join(mediaDir, path.basename(decodeURIComponent(n))));
    const ok2 = names.filter((f) => fs.existsSync(f));
    const d = decks.create({ title: req.body.title || 'Avisos', images: ok2, auto: req.body.auto ?? 8, loop: req.body.loop ?? true, move: false });
    const itemId = addToService(req.guestSid || req.body.service_id, deckItem(d), true);
    if (itemId) { inboxAdd('decks', d.id); toTop(req.guestSid || req.body.service_id, [itemId]); io.emit('service-changed', { id: +(req.guestSid || req.body.service_id) }); }
    io.emit('library');
    ok(res, { deck: d, itemId });
  }));
  // Envio geral: vídeo, imagem, áudio e PowerPoint. Entra direto no culto, se vier service_id.
  // Vídeo grande (1 GB, 10 GB, 50 GB…) escolhido NESTE computador: não copia pela rede.
  // Cria um "atalho" do arquivo na pasta de mídia (mesmo disco: instantâneo e sem ocupar espaço a mais);
  // em outro disco (pen drive, HD externo) copia direto pelo Windows, bem mais rápido que enviar.
  app.post('/api/media/link', wrap(async (req, res) => {
    const ip = String(req.socket.remoteAddress || '');
    if (!/^(::1|127\.|::ffff:127\.)/.test(ip)) return res.status(403).json({ error: 'Só neste computador' });
    const author = String(req.body.author || '').trim().slice(0, 60);
    const results = [];
    for (const src of (req.body.paths || []).slice(0, 50)) {
      const orig = path.basename(String(src || ''));
      try {
        const st = fs.statSync(src);
        const ext = extOf(orig, '');
        if (!st.isFile() || !MEDIA_EXT[ext]) throw new Error('Formato não aceito');
        const safe = orig.replace(/\.[^.]+$/, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9-]+/g, '-').slice(0, 40) || 'midia';
        const name = `${safe}-${Date.now().toString(36)}.${ext}`;
        const dest = path.join(mediaDir, name);
        let how = 'atalho';
        try { fs.linkSync(src, dest); } catch { how = 'copia'; await fs.promises.copyFile(src, dest); }
        const type = MEDIA_EXT[ext];
        const title = baseName(orig) + (author ? ' · ' + author : '');
        const it = { kind: 'media', title, text: JSON.stringify({ type, url: '/media/' + encodeURIComponent(name), name: title, after: type === 'video' ? 'tema' : 'stop' }) };
        const itemId = addToService(req.body.service_id, it, true);
        if (itemId) inboxAdd('media', name);
        results.push({ name: orig, ok: true, kind: 'media', type, itemId, url: '/media/' + encodeURIComponent(name), title, how });
      } catch (e) {
        results.push({ name: orig, ok: false, error: e.code === 'ENOENT' ? 'Arquivo não encontrado' : e.message });
      }
    }
    io.emit('library');
    toTop(req.body.service_id, results.map((r) => r.itemId));
    if (results.some((r) => r.itemId)) io.emit('service-changed', { id: +req.body.service_id });
    ok(res, { results });
  }));
  app.post('/api/upload', tmpUpload.array('files', 50), wrap(async (req, res) => {
    const author = String(req.body.author || '').trim().slice(0, 60);
    const results = [];
    for (const f of req.files || []) {
      const orig = fixName(f.originalname);
      const ext = extOf(orig, f.mimetype);
      try {
        if (MEDIA_EXT[ext]) {
          const it = mediaItem(f, author);
          const itemId = addToService(req.guestSid || req.body.service_id, it, true);
          if (itemId) inboxAdd('media', decodeURIComponent(JSON.parse(it.text).url.split('/media/')[1]));
          results.push({ name: orig, ok: true, kind: 'media', type: MEDIA_EXT[ext], itemId, url: JSON.parse(it.text).url, title: it.title });
        } else if (PRES_EXT.test(orig)) {
          const src = f.path + '.' + ext;
          fs.renameSync(f.path, src);
          const out = path.join(tmpDir, 'conv-' + Date.now().toString(36));
          try {
            const imgs = await convertPresentation(src, out);
            const d = decks.create({ title: baseName(orig), author, images: imgs });
            const itemId = addToService(req.guestSid || req.body.service_id, deckItem(d), true);
            if (itemId) inboxAdd('decks', d.id);
            results.push({ name: orig, ok: true, kind: 'deck', slides: d.count, itemId });
          } finally {
            fs.rmSync(src, { force: true });
            fs.rmSync(out, { recursive: true, force: true });
          }
        } else if (SONG_EXT.test(orig)) {
          // letra de música (.txt, .docx, OpenLyrics, MUFL, .json): vira louvor da biblioteca e entra na projeção
          const buf = fs.readFileSync(f.path);
          fs.rmSync(f.path, { force: true });
          const sources = await fileToSources(orig, buf);
          if (!sources.length) throw new Error('Não achei letra neste arquivo');
          for (const src of sources) {
            const p = parseSong(src);
            const dup = repo.findDuplicate(p.title || '', p.artist || '');
            const songId = dup ? dup.id : repo.createSong(src, {});
            if (!dup) queueOfficial(songId);
            const itemId = addToService(req.guestSid || req.body.service_id, { kind: 'song', song_id: songId }, true);
            results.push({ name: orig, ok: true, kind: 'song', songId, itemId, title: p.title || baseName(orig), existed: !!dup });
          }
        } else {
          fs.rmSync(f.path, { force: true });
          results.push({ name: orig, ok: false, error: ext === 'pdf' ? 'PDF deve ser enviado pela página (ele é convertido no navegador)' : 'Formato não aceito' });
        }
      } catch (e) {
        fs.rmSync(f.path, { force: true });
        results.push({ name: orig, ok: false, error: e.message });
      }
    }
    toTop(req.guestSid || req.body.service_id, results.map((r) => r.itemId));
    if (results.some((r) => r.itemId)) io.emit('service-changed', { id: +(req.guestSid || req.body.service_id) });
    io.emit('library');
    ok(res, { results });
  }));
  // Cartazes: mídias marcadas como cartaz (artes de congresso, do pregador, motions)
  const posters = () => { try { return JSON.parse(repo.getSetting('posters', '[]')); } catch { return []; } };
  app.get('/api/posters', (req, res) => {
    const all = listMedia();
    ok(res, posters().map((n) => all.find((m) => m.name === n)).filter(Boolean));
  });
  app.post('/api/posters', wrap((req, res) => {
    const add = req.body.names || [];
    repo.setSetting('posters', JSON.stringify([...add, ...posters().filter((n) => !add.includes(n))]));
    io.emit('library');
    ok(res);
  }));
  app.delete('/api/posters/:name', (req, res) => {
    const prev = posters();
    const next = prev.filter((n) => n !== req.params.name);
    if (next.length !== prev.length) pushUndo({ label: 'remover cartaz', undo: () => { repo.setSetting('posters', JSON.stringify(prev)); io.emit('library'); }, redo: () => { repo.setSetting('posters', JSON.stringify(next)); io.emit('library'); } });
    repo.setSetting('posters', JSON.stringify(next));
    io.emit('library');
    ok(res);
  });

  // Mídia por link (ex.: arrastar uma imagem/vídeo do WhatsApp Web ou Telegram Web)
  // Links de nuvem → link de download direto (Google Drive, Dropbox, OneDrive)
  function directLink(url) {
    let m = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*id=)([\w-]{10,})/);
    if (m) return `https://drive.usercontent.google.com/download?id=${m[1]}&export=download&confirm=t`;
    if (/dropbox\.com\//.test(url)) return url.replace(/([?&])dl=0/, '$1dl=1') + (/[?&]dl=/.test(url) ? '' : (url.includes('?') ? '&' : '?') + 'dl=1');
    if (/1drv\.ms\/|onedrive\.live\.com/.test(url) && !/download=1/.test(url)) return url + (url.includes('?') ? '&' : '?') + 'download=1';
    return url;
  }
  app.post('/api/media/url', wrap(async (req, res) => {
    const original = String(req.body.url || '').trim();
    if (/youtube\.com|youtu\.be/i.test(original)) throw new Error('Links do YouTube não podem ser baixados. Use o arquivo do playback (mp3) ou um link do Drive/Dropbox.');
    const url = directLink(original);
    let u;
    try { u = new URL(url); } catch { throw new Error('Link inválido'); }
    u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1)/i.test(u.hostname)) throw new Error('Esse link não pode ser baixado');
    const r = await safeFetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36' } });
    if (!r.ok) throw new Error('Não deu para baixar (' + r.status + ')');
    const mime = r.headers.get('content-type') || '';
    const cd = r.headers.get('content-disposition') || '';
    const cdName = decodeURIComponent((cd.match(/filename\*=UTF-8''([^;]+)/i) || cd.match(/filename="?([^";]+)"?/i) || [])[1] || '');
    if (/text\/html/i.test(mime)) throw new Error('O link abriu uma página, não o arquivo. No Drive, deixe o arquivo como “Qualquer pessoa com o link”.');
    const fileName = cdName || decodeURIComponent(u.pathname.split('/').pop() || '');
    const ext = extOf(fileName, mime);
    if (!MEDIA_EXT[ext]) throw new Error('O link não é um vídeo, imagem ou áudio');
    const len = +r.headers.get('content-length') || 0;
    if (len > 1024 * 1024 * 1024) throw new Error('Arquivo grande demais');
    const tmp = path.join(tmpDir, 'url-' + Date.now().toString(36));
    fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
    const base = (fileName || 'midia').replace(/\.[^.]+$/, '') || 'midia';
    const it = mediaItem({ path: tmp, originalname: Buffer.from(base + '.' + ext, 'utf8').toString('latin1'), mimetype: mime }, '');
    const itemId = req.body.no_item ? null : addToService(req.body.service_id, it);
    io.emit('library');
    ok(res, { ok: true, itemId, type: MEDIA_EXT[ext], url: JSON.parse(it.text).url });
  }));

  // QR code para o celular do pregador enviar arquivos direto para o culto
  app.get('/api/qr', wrap(async (req, res) => {
    const ips = lanIps();
    const base = ips.length ? `http://${ips[0]}:${port}` : `http://localhost:${port}`;
    let p = String(req.query.path || '/');
    if (!p.startsWith('/') || p.startsWith('//')) p = '/';
    // link do pregador / pedidos: leva a chave que só vale para aquele culto
    const m = p.match(/^\/(enviar|pedidos)\.html\?s=(\d+)$/);
    if (m) p += '&k=' + sec.inviteKey(m[2]);
    const url = base + p;
    ok(res, { url, qr: await QRCode.toDataURL(url, { margin: 1, width: 260 }) });
  }));

  // Controle por link: Stream Deck, botões físicos, atalhos (precisa da chave de controle)
  const CONTROL = { next: { type: 'next' }, prev: { type: 'prev' }, black: { type: 'black' }, clear: { type: 'clear' }, logo: { type: 'logo' }, waiting: { type: 'waiting' }, freeze: { type: 'freeze' }, cartaz: { type: 'base-show', value: undefined }, 'next-item': 'n+', 'prev-item': 'n-', play: { type: 'player', action: 'toggle' }, stop: { type: 'player', action: 'stop' } };
  app.all('/api/control/:action', (req, res) => {
    const k = String(req.query.k || req.headers['x-key'] || '');
    const good = Buffer.from(sec.controlKey());
    if (!k || k.length !== good.length || !crypto.timingSafeEqual(Buffer.from(k), good)) return res.status(401).json({ error: 'Chave de controle inválida' });
    const c = CONTROL[req.params.action];
    if (!c) return res.status(404).json({ error: 'Ação desconhecida', acoes: Object.keys(CONTROL) });
    try {
      if (c === 'n+') nextItem(1);
      else if (c === 'n-') { nextItem(-1); live.index = 0; broadcast(); }
      else if (c.type === 'base-show') handleCmd({ type: 'base-show', value: !live.showBase });
      else handleCmd({ ...c });
    } catch (e) { return res.status(400).json({ error: e.message }); }
    ok(res, { ok: true, action: req.params.action, slide: live.index + 1, de: live.slides.length });
  });

  // ---------------- Temas personalizados ----------------
  app.get('/api/themes', (req, res) => ok(res, repo.listThemes()));
  // Saídas (telas extras): tela de design, recortes e camadas de cada uma
  const readOutputs = () => { try { const v = JSON.parse(repo.getSetting('outputs', '[]')); return Array.isArray(v) ? v : []; } catch { return []; } };
  const cleanOutput = (o) => {
    const n = (v, d, a = 1, b = 20000) => Math.min(b, Math.max(a, Math.round(+v || d)));
    const rect = (r, W, H) => ({ x: n(r?.x, 0, -W, W), y: n(r?.y, 0, -H, H), w: n(r?.w, W, 1, W * 2), h: n(r?.h, H, 1, H * 2) });
    const canvas = { w: n(o.canvas?.w, 1920, 100), h: n(o.canvas?.h, 1080, 100) };
    const out = { w: n(o.out?.w, 1920, 100), h: n(o.out?.h, 1080, 100) };
    const sh = o.show || {};
    return {
      id: String(o.id || 'out-' + Date.now().toString(36)).replace(/[^\w-]/g, '').slice(0, 40),
      name: String(o.name || 'Tela').slice(0, 40),
      monitor: String(o.monitor || 'auto').slice(0, 40),
      canvas, out,
      slices: (Array.isArray(o.slices) ? o.slices : []).slice(0, 12).map((sl, i) => ({ id: String(sl.id || 's' + i).slice(0, 20), name: String(sl.name || 'Recorte ' + (i + 1)).slice(0, 30), src: rect(sl.src, canvas.w, canvas.h), dst: rect(sl.dst, out.w, out.h) })),
      show: { bg: sh.bg !== false, letra: sh.letra !== false, midia: sh.midia !== false, logo: sh.logo !== false },
      sound: !!o.sound,
    };
  };
  // Piloto automático (teste): o celular manda o que ouviu e o que decidiu, para ajustar depois
  app.post('/api/piloto/log', wrap((req, res) => {
    const dir = path.join(dataDir, 'piloto');
    fs.mkdirSync(dir, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const ev = (Array.isArray(req.body.events) ? req.body.events : []).slice(-3000);
    fs.appendFileSync(path.join(dir, day + '.jsonl'), JSON.stringify({ at: new Date().toISOString(), title: String(req.body.title || '').slice(0, 120), settings: req.body.settings || {}, slides: (req.body.slides || []).slice(0, 200), events: ev }) + '\n');
    ok(res, { saved: ev.length });
  }));
  app.get('/api/outputs', (req, res) => ok(res, readOutputs()));
  app.put('/api/outputs/:id', wrap((req, res) => {
    const o = cleanOutput({ ...(req.body || {}), id: req.params.id });
    let list = readOutputs();
    if (o.sound) list = list.map((x) => ({ ...x, sound: false }));
    const i = list.findIndex((x) => x.id === o.id);
    if (i >= 0) list[i] = o; else list.push(o);
    repo.setSetting('outputs', JSON.stringify(list.slice(-16)));
    io.emit('outputs', readOutputs());
    ok(res, o);
  }));
  app.delete('/api/outputs/:id', wrap((req, res) => {
    repo.setSetting('outputs', JSON.stringify(readOutputs().filter((x) => x.id !== req.params.id)));
    io.emit('output-close', req.params.id);
    io.emit('outputs', readOutputs());
    ok(res);
  }));
  app.post('/api/themes', wrap((req, res) => {
    const id = repo.saveTheme(req.body || {});
    io.emit('themes');
    broadcast();
    ok(res, { id });
  }));
  // Temas em lote: exporta todos (ou os escolhidos) num .zip com as imagens/vídeos; importa .zip ou .json
  app.get('/api/themes/export', wrap((req, res) => {
    const ids = String(req.query.ids || '').split(',').filter(Boolean);
    const list = repo.listThemes().filter((t) => !ids.length || ids.includes(t.id));
    if (!list.length) throw new Error('Nenhum tema seu para exportar (crie um em + Criar tema)');
    const buf = exportThemes(list, mediaDir);
    res.setHeader('content-type', 'application/zip');
    res.setHeader('content-disposition', `attachment; filename="temas-projecao-${new Date().toISOString().slice(0, 10)}.zip"`);
    res.end(buf);
  }));
  const themeUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 ** 3, files: 20 } });
  app.post('/api/themes/import', themeUpload.array('files', 20), wrap((req, res) => {
    if (!req.files?.length) throw new Error('Envie o arquivo .zip de temas');
    const names = [];
    for (const f of req.files) {
      const existingIds = new Set(repo.listThemes().map((t) => t.id));
      const fname = Buffer.from(f.originalname, 'latin1').toString('utf8');
      for (const t of importThemes(f.buffer, fname, { mediaDir, mediaExt: MEDIA_EXT, existingIds })) { repo.saveTheme(t); names.push(t.name); }
    }
    io.emit('themes');
    ok(res, { count: names.length, names });
  }));
  app.delete('/api/themes/:id', (req, res) => {
    repo.deleteTheme(req.params.id);
    if (live.themeId === req.params.id) live.themeId = 'brasa';
    io.emit('themes');
    broadcast();
    ok(res);
  });

  // ---------------- IA (opcional) ----------------
  const aiConf = () => ({ apiKey: repo.getSetting('ai_key', process.env.ANTHROPIC_API_KEY || ''), model: repo.getSetting('ai_model', DEFAULT_MODEL) });
  app.get('/api/settings/ai', (req, res) => {
    const { apiKey, model } = aiConf();
    ok(res, { hasKey: !!apiKey, keyHint: apiKey ? '••••' + apiKey.slice(-4) : '', model });
  });
  app.put('/api/settings/ai', wrap((req, res) => {
    if (typeof req.body.key === 'string') repo.setSetting('ai_key', req.body.key.trim());
    if (req.body.model) repo.setSetting('ai_model', String(req.body.model).trim());
    enFailed.clear();
    queueService(live.serviceId);
    ok(res);
  }));
  app.post('/api/ai/test', wrap(async (req, res) => {
    const text = await askClaude({ ...aiConf(), system: 'Responda apenas OK.', prompt: 'Teste', maxTokens: 10 });
    ok(res, { ok: true, text });
  }));
  app.post('/api/ai/translate', wrap(async (req, res) => {
    ok(res, { lines: await translateLines(req.body.lines || [], { ...aiConf(), title: req.body.title }) });
  }));
  // Inglês: encaixar a letra oficial (colada ou por link) nas linhas em português
  const stripEn = (src) => setEnStatus(String(src).replace(/\r/g, '').split('\n').filter((l) => !l.trim().startsWith('|')).join('\n'), '');
  async function alignSource(source, english) {
    const base = stripEn(source);
    const lyric = lyricLines(base).lyric;
    if (!lyric.length) throw new Error('A letra em português está vazia');
    const conf = aiConf();
    let ens;
    if (conf.apiKey) {
      ens = await alignOfficial(lyric.map((l) => l.text), english, { ...conf, title: parseSong(base).title });
    } else {
      const eng = englishLines(english);
      const plain = (t) => t.replace(/[*_^~]/g, '').trim().toLowerCase();
      if (eng.length === lyric.length) ens = eng;
      else {
        const uniq = [...new Set(lyric.map((l) => plain(l.text)))];
        const engU = [...new Set(eng.map((t) => t.toLowerCase()))].map((t) => eng.find((e) => e.toLowerCase() === t));
        if (uniq.length !== engU.length) {
          throw new Error(`As letras têm quantidades de linhas diferentes (${uniq.length} em PT, ${engU.length} em EN). Cadastre a chave da IA em Configurações para encaixar automaticamente, ou deixe o inglês com uma linha para cada linha em português.`);
        }
        const map = new Map(uniq.map((u, k) => [u, engU[k]]));
        ens = lyric.map((l) => map.get(plain(l.text)));
      }
    }
    const out = insertTranslations(base, new Map(lyric.map((l, k) => [l.i, ens[k]])));
    return setEnStatus(out, 'oficial');
  }
  // ---------- Inglês oficial (versões de músicas em inglês) ----------
  const officialTried = new Map(); // id → quando tentou (não fica tentando de novo toda hora)
  async function officialSource(song) {
    if (!song || song.has_en) return null;
    const p = parseSong(song.source);
    const lyric = lyricLines(stripEn(song.source)).lyric.map((l) => l.text);
    if (!lyric.length || looksEnglish(lyric.join('\n'))) return null; // já é em inglês
    const last = officialTried.get(song.id);
    if (last && Date.now() - last < 6 * 3600e3) return null;
    officialTried.set(song.id, Date.now());
    const found = await findOfficialEnglish({ title: p.title, artist: p.artist, firstLines: lyric.slice(0, 8).join('\n'), conf: aiConf(), fetchImpl: safeFetch });
    if (!found) return null;
    const source = await alignSource(song.source, found.lyrics);
    io.emit('en-found', { id: song.id, title: p.title, original: found.title, artist: found.artist, from: found.from });
    return { source, found };
  }
  // ao importar: procura o inglês oficial em segundo plano (sem traduzir; a tradução fica para quando for usar)
  const offQueue = [];
  let offBusy = false;
  function queueOfficial(id) {
    if (!id || repo.getSetting('official_en', '1') !== '1') return;
    offQueue.push(id);
    if (offBusy) return;
    offBusy = true;
    (async () => {
      while (offQueue.length) {
        const sid = offQueue.shift();
        try {
          const song = repo.getSong(sid);
          const r = await officialSource(song);
          if (r) { repo.updateSong(sid, r.source, { theme_id: song.theme_id }); handleCmd({ type: 'reload-song', id: sid }); io.emit('songs-changed', { id: sid }); }
        } catch (e) { console.log('  Inglês oficial:', e.message); }
      }
      offBusy = false;
    })();
  }
  app.post('/api/en/find', wrap(async (req, res) => {
    const source = String(req.body.source || '');
    const p = parseSong(source);
    const lyric = lyricLines(stripEn(source)).lyric.map((l) => l.text);
    const enTitle = String(req.body.enTitle || '').trim();
    // o operador escreveu o nome em inglês ("I Surrender" ou "I Surrender - Hillsong"): procura direto
    const found = enTitle
      ? await fetchEnglishLyrics({ title: enTitle.split(/\s+[-–]\s+/)[0], artist: enTitle.split(/\s+[-–]\s+/)[1] || '' }, safeFetch)
      : await findOfficialEnglish({ title: p.title || '', artist: p.artist || '', firstLines: lyric.slice(0, 8).join('\n'), conf: aiConf(), fetchImpl: safeFetch });
    if (!found) throw new Error(aiConf().apiKey ? 'Não achei a letra original em inglês. Se souber o nome em inglês, escreva no campo e procure de novo, ou cole a letra.' : 'Não achei. Escreva o nome da música em inglês (ex.: I Surrender) ou cadastre a chave da IA em Configurações para o sistema descobrir sozinho.');
    ok(res, { source: await alignSource(source, found.lyrics), found: { title: found.title, artist: found.artist, from: found.from } });
  }));
  async function autoTranslateSource(source) {
    const miss = missingTranslations(source);
    if (!miss.length) return null;
    const lines = await translateLines(miss.map((m) => m.text), { ...aiConf(), title: parseSong(source).title });
    return setEnStatus(insertTranslations(source, new Map(miss.map((m, k) => [m.i, lines[k]]))), 'automático');
  }
  app.post('/api/en/align', wrap(async (req, res) => {
    let english = String(req.body.english || '').trim();
    const url = String(req.body.url || '').trim();
    if (url) english = (await fetchLyrics(url, { fetchImpl: safeFetch })).split('\n').slice(1).join('\n');
    if (!english.trim()) throw new Error('Cole a letra oficial em inglês ou um link');
    ok(res, { source: await alignSource(req.body.source || '', english) });
  }));
  app.post('/api/songs/dedupe', wrap((req, res) => ok(res, repo.dedupeSongs({ dry: !!req.body.dry }))));
  app.post('/api/ai/keywords', wrap(async (req, res) => {
    ok(res, { chunks: await keywordChunks(req.body.chunks || [], { ...aiConf(), title: req.body.title }) });
  }));

  // ---------------- Atualização automática (GitHub) ----------------
  const DEFAULT_REPO = 'marcusdev2526/projecao-igreja';
  const updater = makeUpdater({
    root: ROOT,
    dataDir,
    outDir: process.env.PROJECAO_CODE_OUT || null,
    getRepo: () => repo.getSetting('update_repo', DEFAULT_REPO),
    getToken: () => repo.getSetting('update_token', ''),
  });
  let updating = false;
  app.get('/api/update/settings', (req, res) => ok(res, {
    repo: repo.getSetting('update_repo', DEFAULT_REPO),
    hasToken: !!repo.getSetting('update_token', ''),
    installed: updater.installed(),
    launcher: process.env.PROJECAO_LAUNCHER === '1',
  }));
  app.put('/api/update/settings', wrap((req, res) => {
    if (req.body.repo) repo.setSetting('update_repo', String(req.body.repo).trim());
    if (typeof req.body.token === 'string') repo.setSetting('update_token', req.body.token.trim());
    ok(res);
  }));
  app.get('/api/update/check', wrap(async (req, res) => ok(res, await updater.check())));
  app.post('/api/update/apply', wrap(async (req, res) => {
    if (updating) throw new Error('Já está atualizando');
    updating = true;
    try {
      const r = await updater.apply();
      const auto = process.env.PROJECAO_LAUNCHER === '1';
      ok(res, { ...r, restarting: auto });
      io.emit('updating');
      // reabre o sistema já atualizado (o inicializador reabre sozinho)
      if (auto) setTimeout(() => process.exit(RESTART_CODE), 700);
    } finally {
      updating = false;
    }
  }));

  // Endereços para abrir no celular (mesma rede Wi-Fi)
  app.get('/api/info', wrap(async (req, res) => {
    const ips = lanIps();
    const urls = ips.map((ip) => `http://${ip}:${port}`);
    const remote = (urls[0] || `http://localhost:${port}`) + '/remote.html';
    ok(res, { urls, remote, secure: ips[0] ? `https://${ips[0]}:${port}/remote.html` : '', qr: await QRCode.toDataURL(remote, { margin: 1, width: 220 }) });
  }));

  // Onde o culto estava quando o sistema fechou:
  //  • caiu sozinho / atualização (o aplicativo religa na hora): o telão volta sozinho para o mesmo ponto
  //  • fechou o aplicativo ou desligou o computador: o telão abre LIMPO; o painel mostra "Continuar de onde parou"
  function restoreSnap(snap) {
    live.serviceId = snap.serviceId ?? null;
    if (snap.itemId && live.serviceId) handleCmd({ type: 'item', id: snap.itemId, index: snap.index || 0 });
    else if (snap.kind === 'song' && snap.songId) handleCmd({ type: 'song', id: snap.songId, index: snap.index || 0 });
    else if (snap.kind === 'bible' && snap.bible) { loadBible(snap.bible.book, snap.bible.chapter, 1); live.index = Math.min(snap.index || 0, live.slides.length - 1); }
    if (live.slides.length) live.index = Math.min(snap.index || 0, live.slides.length - 1);
    live.clear = !!snap.clear;
    live.logo = !!snap.logo;
    live.waiting = !!snap.waiting;
    live.showBase = !!snap.showBase && !!live.base;
    live.startCover = false;
    if (live.player) live.player = { ...live.player, status: 'paused' };
  }
  try {
    const snap = JSON.parse(repo.getSetting('live_snapshot', 'null'));
    const recent = snap && Date.now() - (snap.at || 0) < 12 * 3600 * 1000;
    const hasContent = snap && (snap.itemId || snap.songId || snap.bible);
    if (recent && hasContent && process.env.PROJECAO_RESTORE === '1') {
      restoreSnap(snap);
      live.timing = { serviceStart: null, blockId: null, blockStart: null };
      if (live.title) console.log('  Voltando para onde estava: ' + live.title + ' (slide ' + (live.index + 1) + ')');
    } else if (recent && hasContent) {
      live.serviceId = snap.serviceId ?? null; // o painel abre no mesmo culto
      const svcItem = snap.itemId && snap.serviceId ? repo.getService(snap.serviceId)?.items.find((x) => x.id === snap.itemId) : null;
      const title = svcItem ? (svcItem.song_title || svcItem.title) : snap.songId ? repo.getSong(snap.songId)?.title : snap.bible ? refText(snap.bible.book, snap.bible.chapter) : '';
      live.resume = { ...snap, title: title || 'o último item', slide: (snap.index || 0) + 1 };
      console.log('  Telão começou limpo. No painel: "Continuar de onde parou" (' + live.resume.title + ')');
    }
  } catch (e) {
    console.log('  Não deu para ler o ponto do culto:', e.message);
  }

  // A mesma porta atende http:// e https:// (o celular precisa de https para liberar o microfone).
  // O primeiro byte da conexão diz qual é: 0x16 = começo de conexão segura.
  let tlsServer = null;
  try {
    tlsServer = https.createServer(loadCert(dataDir, lanIps()), app);
    io.attach(tlsServer);
  } catch (e) { console.log('  https indisponível:', e.message); }
  const front = net.createServer((sock) => {
    sock.once('data', (buf) => {
      sock.pause();
      sock.unshift(buf);
      (buf[0] === 0x16 && tlsServer ? tlsServer : server).emit('connection', sock);
      process.nextTick(() => sock.resume());
    });
    sock.on('error', () => {});
  });
  return new Promise((resolve) => {
    front.on('error', (e) => {
      if (e.code === 'EADDRINUSE') {
        console.log(`\n  O sistema já está aberto em outra janela (porta ${port} em uso).`);
        console.log(`  Use a janela que já está aberta e acesse http://localhost:${port}`);
        console.log('  ou feche a outra janela preta (Ctrl + C) e rode "npm start" de novo.\n');
        process.exit(1);
      }
      throw e;
    });
    front.listen(port, '0.0.0.0', () => {
      console.log(`\n  Projeção Igreja rodando:`);
      console.log(`  Painel do operador:  http://localhost:${port}`);
      console.log(`  Telão:               http://localhost:${port}/screen.html`);
      console.log(`  Retorno (palco):     http://localhost:${port}/stage.html`);
      console.log(`  Celular:             http://<ip-deste-computador>:${port}/remote.html\n`);
      if (!port) port = front.address().port;
      resolve({ server: front, port, io, db, handleCmd, live, publicState });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) startServer();
