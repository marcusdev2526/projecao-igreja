// Painel do operador
import { parseSong, buildSlides, slideMaxLines } from '/shared/parser.js';
import { createStage, slideHTML, stripMarkup, niceCase } from '/shared/render.js';
import { THEMES, THEME_CATS, themeById, FONTS, newCustomTheme, MOTIONS } from '/shared/themes.js';
import { BOOKS, parseRef, refText, bookName } from '/shared/bible.js';
import { initBibleView } from '/operator/bible.js';
import { initMedia } from '/operator/media.js';
import { initOrganize, saveFile } from '/operator/organize.js';
import { initExtras } from '/operator/extras.js';
import { initHelp } from '/operator/help.js';
let MEDIA = null;
import { renderProgress } from '/shared/progress.js';
import { autoKeywords, chunksOf, markChunk, wordFreq, applyChunks, missingTranslations, insertTranslations, setEnStatus, withAutoKeywords, setAutoKw, NO_AUTO_KW, HAS_KW_MARKUP } from '/shared/enhance.js';
import { askText } from '/operator/ask.js';
import { initQr } from '/operator/qr.js';
import { initWidgets } from '/operator/widgets-ui.js';
import { initStudio } from '/operator/studio.js';
import { initAddFiles } from '/operator/addfiles.js';
import { thumbImg, fillThumbs } from '/shared/thumbs.js';
import { initScreens } from '/operator/screens.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const api = async (url, opts = {}) => {
  const r = await fetch(url, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  if (r.status === 401) { location.href = '/entrar.html?next=' + encodeURIComponent(location.pathname + location.search); throw new Error('Digite o PIN'); }
  const data = await r.json();
  if (!r.ok) throw new Error(data.error || 'Erro');
  return data;
};
let toastT;
const toast = (msg) => {
  const t = $('toast');
  t.textContent = msg;
  // fica por cima até das janelas abertas (Configurações etc.)
  try { if (t.matches(':popover-open')) t.hidePopover(); t.showPopover(); } catch {}
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.classList.remove('on'); setTimeout(() => { try { t.hidePopover(); } catch {} }, 300); }, 3200);
};

const socket = io();
socket.on('auth', (a) => { if (!a.control) location.href = '/entrar.html?next=' + encodeURIComponent(location.pathname); });
// Passou algo (Bíblia, louvor, próximo…) com o telão congelado: avisa, porque o público não está vendo
const PROJECTS = new Set(['item', 'song', 'bible', 'goto', 'media', 'deck', 'next', 'prev']);
let fzWarnAt = 0;
const cmd = (c) => {
  socket.emit('cmd', c);
  const B = document.body.classList;
  // (com letra congelada, ← → passam no próprio telão: aí não é engano)
  if (B.contains('is-frozen') && PROJECTS.has(c?.type) && !((c.type === 'next' || c.type === 'prev') && B.contains('screen-nav'))) {
    const strip = document.getElementById('frozenStrip');
    strip?.classList.remove('shake'); void strip?.offsetWidth; strip?.classList.add('shake');
    // na Bíblia completa (sem os dois monitores à vista) também aparece uma mensagem
    if (!document.getElementById('bibleView').hidden && Date.now() - fzWarnAt > 6000) { fzWarnAt = Date.now(); toast('O telão está CONGELADO: isso só aparece para o público quando você soltar (botão “Soltar no telão” no topo)'); }
  }
};
let live = null; // estado do servidor
let service = null; // culto aberto
let selected = null; // {item, slides}
const songCache = new Map();
let customThemes = [];
const themeLabel = (id) => customThemes.find((t) => t.id === id)?.name || themeById(id).name;
const themeDefOf = (id) => customThemes.find((t) => t.id === id) || null;
async function loadThemes() {
  customThemes = await api('/api/themes');
  $('edTheme').innerHTML = '<option value="">Tema do culto (padrão)</option>' +
    [...THEMES, ...customThemes].map((t) => `<option value="${esc(t.id)}">Tema: ${esc(t.name)}</option>`).join('');
  if (live) $('themeName').textContent = themeLabel(live.themeId);
}
socket.on('themes', loadThemes);

// ---------------- Estado ao vivo ----------------
// Sistema reaberto depois de fechar (ou o computador desligou): o telão começou limpo; oferece voltar ao ponto
const resumeBar = document.createElement('div');
resumeBar.className = 'resume-bar';
resumeBar.hidden = true;
document.body.appendChild(resumeBar);
resumeBar.onclick = (e) => {
  const a = e.target.closest('[data-r]')?.dataset.r;
  if (a === 'go') { cmd({ type: 'resume' }); toast('Telão de volta de onde parou'); }
  if (a === 'no') cmd({ type: 'resume-dismiss' });
};
function showResume(r) {
  resumeBar.hidden = !r;
  if (!r) return;
  const when = r.at ? new Date(r.at).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const html = `<div class="rb-ic">↺</div><div class="rb-t"><b>O sistema foi fechado no meio da projeção</b><span>No telão estava: <b>${esc(r.title)}</b> · slide ${r.slide}${when ? ' · ' + when : ''}. O telão abriu limpo.</span></div>
    <button class="btn sm primary" data-r="go">Continuar de onde parou</button><button class="btn sm" data-r="no">Começar do zero</button>`;
  if (resumeBar.dataset.k !== html) { resumeBar.dataset.k = html; resumeBar.innerHTML = html; }
}
socket.on('state', (s) => {
  showResume(s.resume);
  const prevItem = live?.itemId;
  const prevMode = live?.mode;
  live = s;
  MEDIA?.renderPlayer(s);
  if (s.aspect) { document.documentElement.style.setProperty('--ar', s.aspect); document.body.classList.toggle('ar-wide', +s.aspect >= 2.05); }
  if (prevMode !== s.mode && service) renderItems();
  document.querySelectorAll('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === s.mode));
  $('themeName').textContent = themeLabel(s.themeId);
  $('trSel').value = s.transition || 'suave';
  $('lyStyle').value = s.lyricStyle || 'arte';
  $('trSpeedSel').value = s.trSpeed || 'normal';
  if ($('bibleMain').options.length) { $('bibleMain').value = s.bibleMain; $('bibleSecond').value = s.bibleSecond || ''; }
  $('blackBtn').classList.toggle('on', s.black);
  $('clearBtn').classList.toggle('on', s.clear);
  const prog = { slides: s.slides, index: s.index, onPick: (i) => cmd({ type: 'goto', index: i }) };
  renderProgress($('liveProg'), prog);
  renderProgress($('bvProg'), prog);
  // linha "Próximo" acima do telão
  $('nextLine').innerHTML = s.next
    ? `<b>Próximo:</b> ${esc(s.next.name || '')}${(s.next.lines || []).length ? ' — ' + esc(niceCase(stripMarkup(s.next.lines.map((l) => l.pt).join(' / '))).slice(0, 90)) : ''}`
    : s.total ? '<b>Próximo:</b> próximo item do culto' : '';
  document.querySelectorAll('.item').forEach((el) => el.classList.toggle('live', +el.dataset.id === s.itemId));
  // seleção acompanha o que está no ar (ex.: avançou pelo celular para o próximo louvor)
  // apresentando um lote: continua mostrando o lote inteiro e marca o item no ar
  if (selected?.block && selected.members.some((m) => m.id === s.itemId)) markLiveSlide();
  else if (s.itemId && s.itemId !== prevItem && service?.items.some((i) => i.id === s.itemId)) selectItem(s.itemId, { keepScroll: false });
  else if (selected?.item && s.mode !== selected.mode && selected.item.kind === 'song') { if (selected.libPreview) previewSong(selected.item.song_id); else selectItem(selected.item.id); }
  else markLiveSlide();
});

// ---------------- Biblioteca ----------------
const enBadge = (v) => (v === 2 ? '<span class="badge auto" title="Inglês traduzido automaticamente — revise no editor">EN auto</span>' : v ? '<span class="badge">EN</span>' : '');
let webQ = '';
let webRes = null;
let webBusy = false;
let webT;
const WEB_ICON = '<svg viewBox="0 0 24 24" class="bi"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>';
function webBlock(q) {
  if (q.length < 2) return '';
  if (webBusy) return `<div class="web-box"><div class="web-h">${WEB_ICON}Buscando “${esc(q)}” na internet…</div><div class="web-load"><i></i><i></i><i></i></div></div>`;
  if (webRes && webQ === q) {
    return `<div class="web-box"><div class="web-h">${WEB_ICON}Na internet <span>${webRes.length} resultado${webRes.length === 1 ? '' : 's'}</span></div>` +
      (webRes.length ? webRes.map((r, i) => {
        const have = webHave(r);
        return `<div class="web-row ${have ? 'have' : ''}" data-w="${i}"><div class="info"><div class="t">${esc(r.title)}${have ? ' <span class="badge ok">✓ na biblioteca</span>' : ''}</div><div class="a">${esc(r.artist || '—')} · <em>${esc(r.source)}</em></div></div>
        ${have ? `<button class="btn sm" data-wact="open" title="Abrir a letra">Abrir</button><button class="btn sm primary" data-wact="svc" title="Colocar no culto">+ Culto</button>`
          : `<button class="btn sm" data-wact="see" title="Ver a letra inteira antes de importar">👁 Ver</button><button class="btn sm" data-wact="imp" title="Baixar para a biblioteca">Importar</button><button class="btn sm primary" data-wact="svc" title="Baixar e já colocar no culto">+ Culto</button>`}</div>`;
      }).join('')
        : '<div class="empty">Nada encontrado. Tente com o nome do cantor, ex.: “Santo és Fernandinho”, ou um trecho da letra.</div>') + '</div>';
  }
  return `<button class="web-btn" id="webSearchBtn">${WEB_ICON}<span>Buscar <b>“${esc(q)}”</b> na internet</span><small>Letras.mus.br, LRCLIB e outros</small></button>`;
}
// já está na biblioteca? (importado agora, ou mesmo título e cantor)
const imported = new Map(); // link → id do louvor
let libIndex = new Map();
const normKey = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
function webHave(r) {
  if (imported.has(r.url)) return imported.get(r.url);
  return libIndex.get(normKey(r.title) + '|' + normKey(r.artist)) || null;
}
async function webSearch(q) {
  webQ = q; webBusy = true; webRes = null; loadSongs(true);
  try { webRes = await api('/api/lyrics/search?q=' + encodeURIComponent(q)); }
  catch (e) { webRes = null; toast(e.message || 'Sem internet'); }
  webBusy = false;
  if ($('search').value.trim() === q) loadSongs(true);
}
// Etiquetas e sugestões na biblioteca
const TAG_PRESETS = ['Adoração', 'Celebração', 'Ceia', 'Batismo', 'Oferta', 'Jovens', 'Infantil', 'Natal', 'Páscoa'];
let tagFilter = '';
const tagsOf = (s) => String(s.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
const daysSince = (d) => (d ? Math.floor((Date.now() - new Date(d.replace(' ', 'T'))) / 864e5) : null);
function renderTagRow(all) {
  const used = new Map();
  all.forEach((s) => tagsOf(s).forEach((t) => used.set(t, (used.get(t) || 0) + 1)));
  const tags = [...used.keys()].sort((a, b) => used.get(b) - used.get(a)).slice(0, 14);
  $('tagRow').innerHTML = `<button data-t="" class="${!tagFilter ? 'on' : ''}">Todos</button><button data-t="@sug" class="sug ${tagFilter === '@sug' ? 'on' : ''}" title="Louvores que a igreja canta, mas que não aparecem há mais de 2 meses">Sugestões</button>` +
    tags.map((t) => `<button data-t="${esc(t)}" class="${tagFilter === t ? 'on' : ''}">${esc(t)} <i>${used.get(t)}</i></button>`).join('');
}
{
  const tr = $('tagRow');
  const edge = () => tr.classList.toggle('at-end', tr.scrollLeft + tr.clientWidth >= tr.scrollWidth - 4);
  tr.addEventListener('scroll', edge, { passive: true });
  tr.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && tr.scrollWidth > tr.clientWidth) { e.preventDefault(); tr.scrollLeft += e.deltaY; } }, { passive: false });
  new ResizeObserver(edge).observe(tr);
  new MutationObserver(edge).observe(tr, { childList: true });
}
$('tagRow').onclick = (e) => { const b = e.target.closest('[data-t]'); if (!b) return; tagFilter = b.dataset.t; loadSongs(true); };
async function loadSongs(keepWeb = false) {
  const q = $('search').value.trim();
  let list = await api('/api/songs?q=' + encodeURIComponent($('search').value));
  renderTagRow(list);
  if (tagFilter === '@sug') list = list.filter((s) => s.plays > 0 && daysSince(s.last_played) > 60).sort((a, b) => b.plays - a.plays || daysSince(b.last_played) - daysSince(a.last_played));
  else if (tagFilter) list = list.filter((s) => tagsOf(s).includes(tagFilter));
  if (!keepWeb && q !== webQ) { webRes = null; webBusy = false; }
  list.forEach((x) => libIndex.set(normKey(x.title) + '|' + normKey(x.artist), x.id));
  $('songCount').textContent = `${list.length} louvor${list.length === 1 ? '' : 'es'}`;
  $('songList').innerHTML = (list.length
    ? list.map((s) => `<div class="song" draggable="true" data-id="${s.id}" title="Duplo clique: projetar agora · arraste para o telão ou para o culto">
        <div class="info"><div class="t">${esc(s.title)}</div><div class="a">${[s.artist && esc(s.artist), s.song_key && 'Tom ' + esc(s.song_key), s.bpm && esc(s.bpm) + ' BPM', tagFilter === '@sug' && `cantado ${s.plays}x, último há ${daysSince(s.last_played)} dias`].filter(Boolean).join(' · ') || '<span class="no-art">Sem artista</span>'}${tagsOf(s).length ? ' ' + tagsOf(s).slice(0, 3).map((t) => `<span class="tg">${esc(t)}</span>`).join('') : ''}</div></div>
        ${s.last_played && (Date.now() - new Date(s.last_played.replace(' ', 'T'))) < 21 * 864e5 ? `<span class="badge recent" title="Cantado em ${s.last_played.slice(0, 10).split('-').reverse().join('/')}">há ${Math.max(0, Math.round((Date.now() - new Date(s.last_played.replace(' ', 'T'))) / 864e5))}d</span>` : ''}
        ${enBadge(s.has_en)}
        <button class="mini" data-act="edit" title="Editar">✎</button>
        <button class="mini" data-act="add" title="Adicionar ao culto">＋</button></div>`).join('')
    : (tagFilter === '@sug' ? '<div class="empty">Nenhuma sugestão por enquanto: todos os louvores cantados apareceram nos últimos 2 meses.</div>' : tagFilter ? '<div class="empty">Nenhum louvor com essa etiqueta.</div>' : q ? '<div class="empty">Não está na biblioteca.</div>' : '<div class="empty">Nenhum louvor encontrado</div>')) + (tagFilter ? '' : webBlock(q));
  paintSongSel();
  // Sem resultado aqui: já procura na internet sozinho
  clearTimeout(webT);
  // busca na internet sozinha (mesmo achando aqui): outras versões, outros cantores, ou pelo trecho da letra
  if (!tagFilter && q.length >= 3 && !(webBusy && webQ === q) && !(webRes && webQ === q)) webT = setTimeout(() => { if ($('search').value.trim() === q) webSearch(q); }, list.length ? 700 : 400);
  // o que acabou de ser baixado fica marcado
  document.querySelectorAll('#songList .song').forEach((el) => el.classList.toggle('just-in', justIn.has(+el.dataset.id)));
}
$('songList').addEventListener('click', async (e) => {
  if (e.target.closest('#webSearchBtn')) return webSearch($('search').value.trim());
  const b = e.target.closest('[data-wact]');
  if (!b) return;
  const r = webRes?.[+b.closest('.web-row').dataset.w];
  if (!r) return;
  const have = webHave(r);
  if (b.dataset.wact === 'open' && have) return openEditor(have);
  if (b.dataset.wact === 'svc' && have) return addSongToService(have);
  if (b.dataset.wact === 'see') return previewWeb(r, b);
  return importWeb(r, b.dataset.wact === 'svc', b);
});
// clicar no nome do resultado também mostra a letra
$('songList').addEventListener('click', (e) => {
  if (e.target.closest('button')) return;
  const row = e.target.closest('.web-row');
  const r = row && webRes?.[+row.dataset.w];
  if (r && !webHave(r)) previewWeb(r, row.querySelector('[data-wact="see"]'));
});
async function importWeb(r, toSvc, b) {
  const old = b?.textContent;
  if (b) { b.disabled = true; b.textContent = 'Baixando…'; }
  try {
    const j = await api('/api/lyrics/import', { method: 'POST', body: { url: r.url, title: r.title, artist: r.artist } });
    imported.set(r.url, j.id);
    justIn.add(j.id);
    // continua na mesma busca: o louvor aparece em cima (na biblioteca) e a lista da internet fica, marcada
    await loadSongs(true);
    if (!document.querySelector(`#songList .song[data-id="${j.id}"]`)) await pinSong(j.id);
    document.querySelector(`#songList .song[data-id="${j.id}"]`)?.scrollIntoView({ block: 'nearest' });
    if (toSvc) await addSongToService(j.id);
    else toast(j.existed ? 'Esse louvor já estava na biblioteca' : `“${r.title}” baixado para a biblioteca`);
    return true;
  } catch (err) { toast(err.message || 'Não consegui importar'); if (b) { b.disabled = false; b.textContent = old; } return false; }
}
// Ver a letra inteira antes de importar (evita baixar a música errada)
let lpCur = null;
async function previewWeb(r, b) {
  lpCur = r;
  $('lpTitle').textContent = r.title;
  $('lpMeta').innerHTML = `${esc(r.artist || '—')} · <em>${esc(r.source || '')}</em>`;
  $('lpBody').innerHTML = '<div class="empty">Carregando a letra…</div>';
  $('lpNote').textContent = '';
  $('lpImp').disabled = $('lpSvc').disabled = true;
  if (!$('lyrPrev').open) $('lyrPrev').showModal();
  try {
    const p = await api('/api/lyrics/preview', { method: 'POST', body: { url: r.url, title: r.title, artist: r.artist } });
    if (lpCur !== r) return;
    $('lpTitle').textContent = p.title || r.title;
    $('lpMeta').innerHTML = `${esc(p.artist || r.artist || '—')} · <em>${esc(r.source || '')}</em> · ${p.slides} tela${p.slides === 1 ? '' : 's'}${p.hasEn ? ' · PT + EN' : ''}`;
    $('lpBody').innerHTML = p.sections.length ? p.sections.map((s) => `<div class="lp-sec">${s.name ? `<div class="lp-n">${esc(s.name)}</div>` : ''}${s.lines.map((l) => `<div>${esc(l.pt)}${l.en ? `<span class="lp-en">${esc(l.en)}</span>` : ''}</div>`).join('')}</div>`).join('')
      : `<pre class="lp-raw">${esc(p.source)}</pre>`;
    $('lpBody').scrollTop = 0;
    if (p.duplicateId) $('lpNote').textContent = 'Já existe um louvor com esse nome na biblioteca.';
    $('lpImp').disabled = $('lpSvc').disabled = false;
  } catch (err) {
    if (lpCur !== r) return;
    $('lpBody').innerHTML = `<div class="empty">${esc(err.message || 'Não consegui abrir a letra')}</div>`;
  }
}
$('lpClose').onclick = () => { lpCur = null; $('lyrPrev').close(); };
$('lpImp').onclick = async () => { const r = lpCur; if (r && await importWeb(r, false, $('lpImp'))) { $('lyrPrev').close(); loadSongs(true); } };
$('lpSvc').onclick = async () => { const r = lpCur; if (r && await importWeb(r, true, $('lpSvc'))) { $('lyrPrev').close(); loadSongs(true); } };
const justIn = new Set();
// louvor baixado que não bate com a busca (ex.: buscou por um trecho): mostra em cima mesmo assim
async function pinSong(id) {
  const s = await getSong(id).catch(() => null);
  if (!s) return;
  const lst = $('songList');
  const div = document.createElement('div');
  div.className = 'song just-in';
  div.draggable = true;
  div.dataset.id = id;
  div.innerHTML = `<div class="info"><div class="t">${esc(s.title)}</div><div class="a">${esc(s.artist || '')} · baixado agora</div></div><button class="mini" data-act="edit" title="Editar">✎</button><button class="mini" data-act="add" title="Adicionar ao culto">＋</button>`;
  lst.prepend(div);
}
let searchT;
$('search').oninput = () => { clearTimeout(searchT); searchT = setTimeout(loadSongs, 150); };
// Seleção de vários louvores: Ctrl+clique soma, Shift+clique pega o intervalo; arraste qualquer um selecionado para levar todos
let songSel = [];
let songAnchor = null;
function paintSongSel() {
  const on = new Set(songSel);
  document.querySelectorAll('#songList .song').forEach((el) => el.classList.toggle('msel', on.has(+el.dataset.id)));
  $('songSelBar').hidden = songSel.length < 2;
  $('songSelN').textContent = songSel.length;
}
$('songList').onclick = async (e) => {
  const row = e.target.closest('.song');
  if (!row) return;
  const id = +row.dataset.id;
  const act = e.target.dataset.act;
  if (act === 'edit') return openEditor(id);
  if (act === 'add') {
    if (songSel.length > 1 && songSel.includes(id)) return addSongsToService(songSel);
    return addSongToService(id);
  }
  if (e.ctrlKey || e.metaKey) { songSel = songSel.includes(id) ? songSel.filter((x) => x !== id) : [...songSel, id]; songAnchor = id; return paintSongSel(); }
  if (e.shiftKey && songAnchor != null) {
    const ids = [...document.querySelectorAll('#songList .song')].map((r) => +r.dataset.id);
    const a = ids.indexOf(songAnchor), b = ids.indexOf(id);
    if (a >= 0 && b >= 0) { songSel = ids.slice(Math.min(a, b), Math.max(a, b) + 1); return paintSongSel(); }
  }
  songSel = [id]; songAnchor = id; paintSongSel();
  previewSong(id);
};
async function addSongsToService(ids) {
  for (const sid of ids) await api(`/api/services/${service.id}/items`, { method: 'POST', body: { kind: 'song', song_id: sid } });
  await openService(service.id);
  toast(`${ids.length} louvores adicionados ao culto · Ctrl+Z desfaz`);
  songSel = []; paintSongSel();
}
$('songSelBar').onclick = (e) => {
  const a = e.target.closest('[data-sb]')?.dataset.sb;
  if (a === 'add') addSongsToService(songSel);
  else if (a === 'x') { songSel = []; paintSongSel(); }
};
// Teclas da seleção: Delete tira do culto, Ctrl+A seleciona tudo, Esc limpa (vale para a lista onde você clicou por último)
let selScope = null;
document.addEventListener('pointerdown', (e) => { selScope = e.target.closest('#itemList, #itemSelBar') ? 'items' : e.target.closest('#songList, #songSelBar') ? 'songs' : null; }, true);
document.addEventListener('keydown', (e) => {
  if (!selScope || e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 'a') {
    e.preventDefault();
    if (selScope === 'items' && service) { itemSel = new Set(service.items.map((i) => i.id)); paintItemSel(); }
    else { songSel = [...document.querySelectorAll('#songList .song')].map((r) => +r.dataset.id); paintSongSel(); }
  } else if (e.key === 'Escape' && (itemSel.size > 1 || songSel.length > 1 || document.body.classList.contains('isel'))) {
    e.stopImmediatePropagation();
    itemSel.clear(); songSel = []; paintItemSel(); paintSongSel();
    if (document.body.classList.contains('isel')) setISel(false);
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && selScope === 'items' && itemSel.size) {
    e.preventDefault();
    removeSelected();
  }
}, true);
$('songList').ondblclick = (e) => {
  const row = e.target.closest('.song');
  if (row && !e.target.dataset.act) cmd({ type: 'song', id: +row.dataset.id });
};

// ---------------- Culto ----------------
async function loadServices(selectId) {
  const list = await api('/api/services');
  if (!list.length) {
    const { id } = await api('/api/services', { method: 'POST', body: { title: 'Culto', date: new Date().toLocaleDateString('sv-SE') } });
    return loadServices(id);
  }
  const id = selectId || service?.id || list[0].id;
  $('serviceSel').innerHTML = list.map((s) => `<option value="${s.id}" ${s.id === id ? 'selected' : ''}>${esc(s.title)} · ${s.date.split('-').reverse().join('/')}</option>`).join('');
  await openService(id);
}
// itens que acabaram de chegar (envio, celular, QR): ✓ verde por alguns segundos
let arrived = new Set();
async function openService(id) {
  const prev = service?.id === id ? new Set(service.items.map((i) => i.id)) : null;
  service = await api('/api/services/' + id);
  if (prev) {
    const fresh = service.items.filter((i) => !prev.has(i.id) && i.kind !== 'block').map((i) => i.id);
    if (fresh.length) {
      fresh.forEach((x) => arrived.add(x));
      setTimeout(() => { fresh.forEach((x) => arrived.delete(x)); document.querySelectorAll('#itemList .item.arrived').forEach((el) => { if (!arrived.has(+el.dataset.id)) el.classList.remove('arrived'); }); }, 10000);
    }
  }
  cmd({ type: 'service', id: service.id });
  renderItems();
  document.dispatchEvent(new CustomEvent('service-opened'));
}
$('serviceSel').onchange = () => openService(+$('serviceSel').value);


const wantsEn = () => !!live && live.mode !== 'pt';
let enPending = new Set();
socket.on('en-queue', (ids) => { enPending = new Set(ids); if (service) renderItems(); });
let chT;
socket.on('songs-changed', async ({ id }) => {
  songCache.delete(id);
  if (!service?.items.some((it) => it.song_id === id)) return;
  service = await api('/api/services/' + service.id);
  renderItems();
  if (selected?.item?.song_id === id) { if (selected.libPreview) previewSong(id); else selectItem(selected.item.id, { fresh: true }); }
  clearTimeout(chT); chT = setTimeout(loadSongs, 800);
});
socket.on('library', () => { clearTimeout(chT); chT = setTimeout(() => loadSongs(true), 300); });
socket.on('en-error', ({ message }) => toast('Tradução automática: ' + message));
const BLOCK_COLORS = { abertura: '#5fd0b8', louvor: '#ff9a62', palavra: '#b88cff', ofertas: '#f0c654', avisos: '#7fa8e8', outro: '#9aa3ae' };
const jsonOf = (t) => { try { return JSON.parse(t || '{}'); } catch { return {}; } };
function blockRow(it) {
  const j = jsonOf(it.text);
  const cur = live?.timing?.blockId === it.id;
  return `<div class="item block ${cur ? 'cur' : ''}" draggable="true" data-id="${it.id}" style="--bc:${BLOCK_COLORS[j.color] || BLOCK_COLORS.outro}">
    <span class="ck"></span><span class="b-dot"></span><span class="b-name">${esc(it.title)}</span>
    <button class="b-play" data-act="playblk" title="Apresentar o lote: começa no primeiro item; → passa pelos próximos">▶</button>
    <button class="b-min" data-act="min" title="Tempo previsto (clique para mudar)">${j.minutes ? j.minutes + ' min' : 'sem tempo'}</button>
    <button class="b-save" data-act="savetpl" title="Guardar este bloco com os itens dele como bloco pronto (para repetir em outros cultos)">⤓</button>
    <button class="x" title="Remover bloco">×</button></div>`;
}
// "hoje 21:25" / "ontem 19:02" / "28/11 20:10": quando o item entrou na projeção
function addedTxt(it) {
  if (!it.added_at) return '';
  const d = new Date(String(it.added_at).replace(' ', 'T'));
  if (isNaN(d)) return '';
  const hm = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const day = d >= t0 ? 'hoje' : d >= t0 - 864e5 ? 'ontem' : d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
  return `<span class="added" title="Entrou na projeção em ${d.toLocaleString('pt-BR')}">${day} ${hm}</span> · `;
}
function renderItems() {
  let bc = '', loteIds = null;
  $('itemList').innerHTML = service.items.length
    ? service.items.map((it, i) => {
      if (it.kind === 'block') { const j = jsonOf(it.text); bc = BLOCK_COLORS[j.color] || BLOCK_COLORS.outro; loteIds = j.lote ? new Set(j.ids || []) : null; return blockRow(it); }
      if (loteIds && !loteIds.has(it.id)) { bc = ''; loteIds = null; } // fim do lote
      return `<div class="item ${bc ? 'in-block' : ''} ${selected?.item?.id === it.id ? 'sel' : ''} ${live?.itemId === it.id ? 'live' : ''} ${arrived.has(it.id) ? 'arrived' : ''}" draggable="true" data-id="${it.id}" style="${bc ? '--bc:' + bc : ''}">
        <span class="ck"></span><div class="n">${MEDIA ? MEDIA.badge(it) : i + 1}</div>
        <div class="info"><div class="t">${esc(it.kind === 'song' ? it.song_title : it.title || 'Aviso')}</div>
        <div class="a">${addedTxt(it)}${MEDIA?.itemSub(it) ? esc(MEDIA.itemSub(it)) : it.kind === 'song' ? (MEDIA?.hasAudio(it) ? '<span class="badge pb">playback</span> ' : '') + esc(it.song_artist || '') + (it.has_en ? ' · ' + enBadge(it.has_en) : enPending.has(it.song_id) ? ' · <span class="badge auto pulse">traduzindo…</span>' : wantsEn() ? ' · <span class="badge no-en" data-song="' + it.song_id + '" title="' + (aiState.hasKey ? 'Não deu para traduzir — clique para abrir' : 'Cadastre a chave da IA em Configurações para traduzir sozinho') + '">sem inglês</span>' : '') : it.kind === 'bible' ? 'Bíblia' : 'Aviso / texto'}</div></div>
        ${it.kind === 'song' ? '<button class="mini aud" data-act="aud" title="Playback (áudio junto com a letra)">' + (MEDIA ? MEDIA.icon('audio') : '♪') + '</button>' : '<button class="mini ren" data-act="ren" title="Mudar o nome">✎</button>'}
        <span class="arr-ok" title="Enviado ✓">✓</span><button class="x" title="Remover do culto">×</button></div>`;
    }).join('')
    : '<div class="empty">Adicione louvores pelo botão ＋ da lista ao lado</div>';
  // o que estava aberto no centro saiu da projeção: limpa (ou atualiza o lote)
  if (selected?.block) {
    if (!service.items.some((i) => i.id === selected.block.id)) { selected = null; renderSlides(); }
    else { const mem = blockMembers(selected.block.id); if (mem.join() !== selected.members.map((m) => m.id).join()) showBlock(selected.block.id); }
  } else if (selected?.item?.id && !selected.libPreview && !service.items.some((i) => i.id === selected.item.id)) { selected = null; renderSlides(); }
  const n = service.items.filter((i) => i.kind !== 'block').length;
  $('svcCount').textContent = n ? `${n} ${n === 1 ? 'item' : 'itens'}` : '';
  paintItemSel();
}
async function addSongToService(songId) {
  await api(`/api/services/${service.id}/items`, { method: 'POST', body: { kind: 'song', song_id: songId } });
  await openService(service.id);
  toast('Adicionado ao culto');
}
$('itemList').onclick = async (e) => {
  const row = e.target.closest('.item');
  if (!row) return;
  const id = +row.dataset.id;
  if (document.body.classList.contains('isel')) {
    if (rubberMoved) { rubberMoved = false; return; }
    if (e.shiftKey && itemAnchor != null) selRange(id);
    else {
      // marcar um lote/bloco marca (ou desmarca) junto tudo o que está dentro dele
      const grp = row.classList.contains('block') ? [id, ...blockMembers(id)] : [id];
      const on = !itemSel.has(id);
      grp.forEach((x) => (on ? itemSel.add(x) : itemSel.delete(x)));
      itemAnchor = id;
    }
    return paintItemSel();
  }
  if (e.target.dataset.song) return openEditor(+e.target.dataset.song);
  if (e.target.closest('[data-act="aud"]')) return MEDIA.openAudioFor(service.items.find((x) => x.id === id));
  if (e.target.closest('[data-act="ren"]')) return ADDF.rename(id);
  if (e.target.closest('[data-act="min"]')) {
    const it = service.items.find((x) => x.id === id);
    const j = jsonOf(it.text);
    const v = await askText(`Tempo previsto para "${it.title}" (minutos):`, j.minutes || '');
    if (v == null) return;
    j.minutes = Math.max(0, Math.round(+v || 0));
    await api('/api/items/' + id, { method: 'PUT', body: { text: JSON.stringify(j), title: it.title } });
    return openService(service.id);
  }
  if (e.target.closest('[data-act="playblk"]')) return playBlock(id);
  if (e.target.closest('[data-act="savetpl"]')) return saveBlockTpl(blockMembers(id), service.items.find((x) => x.id === id));
  if (e.target.classList.contains('x')) {
    const it = service.items.find((x) => x.id === id);
    if (it?.kind === 'block') {
      const mem = blockMembers(id);
      if (mem.length && confirm(`Apagar o lote “${it.title}” junto com os ${mem.length} ${mem.length === 1 ? 'item' : 'itens'} dentro dele?\n\nOK = apaga o lote e os itens\nCancelar = apaga só o nome do lote (os itens continuam na projeção)`)) {
        await api(`/api/services/${service.id}/remove`, { method: 'POST', body: { ids: [id, ...mem] } });
        if (selected?.block?.id === id || mem.includes(selected?.item?.id)) { selected = null; renderSlides(); }
        await openService(service.id);
        return toast(`Lote apagado com ${mem.length} ${mem.length === 1 ? 'item' : 'itens'} · Ctrl+Z desfaz`);
      }
    }
    await api('/api/items/' + id, { method: 'DELETE' });
    if (selected?.item?.id === id || selected?.block?.id === id) { selected = null; renderSlides(); }
    return openService(service.id);
  }
  if (rubberMoved) { rubberMoved = false; return; }
  // seleção como no Excel: Ctrl+clique soma, Shift+clique pega o intervalo
  if (e.ctrlKey || e.metaKey) { itemSel.has(id) ? itemSel.delete(id) : itemSel.add(id); itemAnchor = id; return paintItemSel(); }
  if (e.shiftKey && itemAnchor != null) { selRange(id); return paintItemSel(); }
  itemSel = new Set([id]); itemAnchor = id; paintItemSel();
  if (row.classList.contains('block')) return showBlock(id);
  selectItem(id);
};
// ---------- Seleção de vários itens do culto ----------
let itemSel = new Set();
let itemAnchor = null;
let rubberMoved = false;
function selRange(id) {
  const ids = service.items.map((i) => i.id);
  const a = ids.indexOf(itemAnchor), b = ids.indexOf(id);
  if (a < 0 || b < 0) return;
  itemSel = new Set(ids.slice(Math.min(a, b), Math.max(a, b) + 1));
}
function paintItemSel() {
  const have = new Set(service?.items.map((i) => i.id) || []);
  for (const id of itemSel) if (!have.has(id)) itemSel.delete(id);
  const isel = document.body.classList.contains('isel');
  document.querySelectorAll('#itemList .item').forEach((el) => el.classList.toggle('msel', (isel || itemSel.size > 1) && itemSel.has(+el.dataset.id)));
  $('itemSelBar').hidden = !isel && itemSel.size < 2;
  $('itemSelN').textContent = itemSel.size;
  const all = service?.items.length || 0;
  $('itemSelAll').checked = all > 0 && itemSel.size === all;
  $('itemSelAll').indeterminate = itemSel.size > 0 && itemSel.size < all;
  $('itemSelBar').querySelectorAll('.sb-acts button').forEach((b) => (b.disabled = !itemSel.size));
}
// modo "Selecionar": caixinhas em cada item; clicar marca/desmarca (não projeta)
function setISel(on) {
  document.body.classList.toggle('isel', on);
  $('itemSelMode').classList.toggle('on', on);
  $('itemSelMode').textContent = on ? '✓ Concluir' : '☑ Selecionar';
  if (!on) itemSel.clear();
  paintItemSel();
}
$('itemSelMode').onclick = () => setISel(!document.body.classList.contains('isel'));
$('itemSelAll').onchange = () => {
  if (!document.body.classList.contains('isel')) setISel(true);
  itemSel = $('itemSelAll').checked && service ? new Set(service.items.map((i) => i.id)) : new Set();
  paintItemSel();
};
// Juntar em lote: um bloco com nome e os itens marcados embaixo dele
async function groupLote() {
  const sel = orderedSel().filter((id) => service.items.find((i) => i.id === id)?.kind !== 'block');
  if (!sel.length) return toast('Marque os itens do lote');
  const name = await askText('Nome do lote (ex.: Conferência de Missões, Fotos do retiro):', '');
  if (name == null) return;
  const r = await api(`/api/services/${service.id}/items`, { method: 'POST', body: { kind: 'block', title: name.trim() || 'Lote', text: JSON.stringify({ color: 'outro', lote: true, ids: sel }) } });
  const orig = service.items.map((i) => i.id);
  const set = new Set(sel);
  const first = orig.findIndex((id) => set.has(id));
  const before = orig.slice(0, first).filter((id) => !set.has(id));
  const after = orig.slice(first).filter((id) => !set.has(id));
  const inPlace = true; // o lote guarda quais itens são dele: o que vem depois não entra
  const ids = [...before, r.id, ...sel, ...after];
  await api(`/api/services/${service.id}/reorder`, { method: 'POST', body: { ids } });
  itemSel.clear();
  await openService(service.id);
  setISel(false);
  toast(`Lote “${name.trim() || 'Lote'}” com ${sel.length} ${sel.length === 1 ? 'item' : 'itens'}${inPlace ? '' : ' (foi para o fim da projeção)'}`);
}
const orderedSel = () => service.items.filter((i) => itemSel.has(i.id)).map((i) => i.id);
// itens que pertencem a um bloco: do bloco até o próximo bloco
// Bloco comum: tudo até o próximo bloco. Lote: só os itens que são dele (o que chega depois não entra sozinho)
function blockMembers(blockId) {
  const out = [];
  let on = false, lote = null;
  for (const it of service.items) {
    if (it.id === blockId) { on = true; const j = jsonOf(it.text); if (j.lote) lote = new Set(j.ids || []); continue; }
    if (!on) continue;
    if (it.kind === 'block' || (lote && !lote.has(it.id))) break;
    out.push(it.id);
  }
  return out;
}
const isLote = (it) => it?.kind === 'block' && !!jsonOf(it.text).lote;
// depois de arrastar: cada lote guarda só os itens que continuam logo abaixo dele
async function syncLotes() {
  for (const b of service.items.filter(isLote)) {
    const j = jsonOf(b.text);
    const mem = blockMembers(b.id);
    if (mem.join() !== (j.ids || []).join()) { j.ids = mem; await api('/api/items/' + b.id, { method: 'PUT', body: { title: b.title, text: JSON.stringify(j) } }); }
  }
}
// põe itens dentro de um lote (logo depois dos que já são dele)
async function addToLote(blockId, newIds) {
  service = await api('/api/services/' + service.id);
  const b = service.items.find((i) => i.id === blockId);
  if (!b) return;
  const j = jsonOf(b.text);
  const mem = blockMembers(blockId);
  const ids = service.items.map((i) => i.id).filter((x) => !newIds.includes(x));
  const after = mem.length ? mem[mem.length - 1] : blockId;
  ids.splice(ids.indexOf(after) + 1, 0, ...newIds);
  j.lote = true; j.ids = [...mem, ...newIds];
  await api('/api/items/' + blockId, { method: 'PUT', body: { title: b.title, text: JSON.stringify(j) } });
  await api(`/api/services/${service.id}/reorder`, { method: 'POST', body: { ids } });
  await openService(service.id);
}
window.__addToLote = addToLote;
async function removeSelected() {
  const ids = orderedSel();
  if (!ids.length) return;
  await api(`/api/services/${service.id}/remove`, { method: 'POST', body: { ids } });
  if (selected && ids.includes(selected.item?.id)) { selected = null; renderSlides(); }
  itemSel.clear();
  await openService(service.id);
  toast(`${ids.length} ${ids.length === 1 ? 'item tirado' : 'itens tirados'} do culto · Ctrl+Z desfaz`);
}
async function saveBlockTpl(ids, block) {
  ids = ids.filter((id) => service.items.find((i) => i.id === id)?.kind !== 'block');
  if (!ids.length) return toast(block ? 'Esse bloco ainda não tem itens embaixo dele' : 'Selecione os itens do bloco');
  const name = await askText('Nome do bloco pronto (ex.: Quarta-feira, Congresso de jovens):', block?.title || '');
  if (!name) return;
  const j = block ? jsonOf(block.text) : {};
  await api('/api/blocktpls', { method: 'POST', body: { service_id: service.id, ids, name, color: j.color || 'outro', minutes: j.minutes || 0 } });
  toast(`Bloco pronto “${name}” salvo com ${ids.length} ${ids.length === 1 ? 'item' : 'itens'}. Use em “+ Bloco”.`);
}
$('itemSelBar').onclick = (e) => {
  const a = e.target.closest('[data-sb]')?.dataset.sb;
  if (a === 'del') removeSelected();
  else if (a === 'tpl') saveBlockTpl(orderedSel());
  else if (a === 'lote') groupLote();
  else if (a === 'x') { itemSel.clear(); setISel(false); }
};
// Laço de seleção: clique num espaço vazio da lista (ou Shift + arrastar sobre os itens) e arraste
(() => {
  const list = $('itemList');
  let band = null;
  list.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !service) return;
    const onItem = e.target.closest('.item');
    if (onItem && !e.shiftKey) return;
    if (e.target.closest('button')) return;
    if (onItem) list.querySelectorAll('.item').forEach((x) => (x.draggable = false));
    const base = e.ctrlKey || e.metaKey ? new Set(itemSel) : new Set();
    const lr = list.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY + list.scrollTop };
    band = { start, base, el: null, lr, id: e.pointerId };
    const move = (ev) => {
      if (!band) return;
      const y = ev.clientY + list.scrollTop;
      if (!band.el) {
        if (Math.abs(ev.clientX - start.x) + Math.abs(y - start.y) < 6) return;
        band.el = document.createElement('div');
        band.el.className = 'rubber';
        document.body.appendChild(band.el);
        list.setPointerCapture?.(band.id);
      }
      // rola sozinho perto das bordas
      if (ev.clientY > lr.bottom - 24) list.scrollTop += 14; else if (ev.clientY < lr.top + 24) list.scrollTop -= 14;
      const top = Math.min(start.y, y) - list.scrollTop, bot = Math.max(start.y, y) - list.scrollTop;
      const left = Math.max(lr.left, Math.min(start.x, ev.clientX)), right = Math.min(lr.right, Math.max(start.x, ev.clientX));
      Object.assign(band.el.style, { left: left + 'px', top: Math.max(lr.top, top) + 'px', width: Math.max(1, right - left) + 'px', height: Math.max(1, Math.min(lr.bottom, bot) - Math.max(lr.top, top)) + 'px' });
      itemSel = new Set(band.base);
      list.querySelectorAll('.item').forEach((r) => { const b = r.getBoundingClientRect(); if (b.bottom > top && b.top < bot) itemSel.add(+r.dataset.id); });
      paintItemSel();
      document.querySelectorAll('#itemList .item').forEach((el) => el.classList.toggle('msel', itemSel.has(+el.dataset.id)));
    };
    const up = () => {
      removeEventListener('pointermove', move, true);
      removeEventListener('pointerup', up, true);
      list.querySelectorAll('.item').forEach((x) => (x.draggable = true));
      if (band?.el) { band.el.remove(); rubberMoved = true; setTimeout(() => (rubberMoved = false), 0); const ids = orderedSel(); itemAnchor = ids.at(-1) ?? null; paintItemSel(); }
      band = null;
    };
    addEventListener('pointermove', move, true);
    addEventListener('pointerup', up, true);
  });
})();
$('itemList').ondblclick = (e) => {
  const row = e.target.closest('.item');
  if (row?.classList.contains('block')) return playBlock(+row.dataset.id);
  if (row && !e.target.classList.contains('x')) cmd({ type: 'item', id: +row.dataset.id, index: 0 });
};
// arrastar para reordenar
let dragId = null;
$('itemList').addEventListener('dragstart', (e) => { const r = e.target.closest('.item'); if (r) { dragId = +r.dataset.id; r.classList.add('dragging'); } });
$('itemList').addEventListener('dragend', () => { dragId = null; document.querySelectorAll('.item').forEach((x) => x.classList.remove('dragging', 'over')); });
$('itemList').addEventListener('dragover', (e) => {
  e.preventDefault();
  document.querySelectorAll('.item').forEach((x) => x.classList.remove('over'));
  e.target.closest('.item')?.classList.add('over');
});
$('itemList').addEventListener('drop', async (e) => {
  const target = e.target.closest('.item');
  let id = dragId;
  if (id == null) {
    // veio das fontes (louvor, versículo, mídia, apresentação): entra no culto onde foi solto
    const raw = e.dataTransfer.getData('application/x-projecao');
    if (!raw) return; // arquivo do computador: quem cuida é o "arrastar e soltar" geral
    e.preventDefault();
    e.stopPropagation();
    const p = JSON.parse(raw);
    const bodies = p.kind === 'songs' ? p.ids.map((sid) => ({ kind: 'song', song_id: sid })) : [itemFromPayload(p)].filter(Boolean);
    if (!bodies.length) return;
    const newIds = [];
    for (const body of bodies) newIds.push((await api(`/api/services/${service.id}/items`, { method: 'POST', body })).id);
    service = await api('/api/services/' + service.id);
    toast(newIds.length > 1 ? `${newIds.length} louvores adicionados ao culto` : 'Adicionado ao culto');
    id = newIds;
  } else e.preventDefault();
  // arrastou um item que faz parte da seleção: move todos os selecionados juntos; arrastou um lote: vai inteiro
  const dragged = !Array.isArray(id) && service.items.find((i) => i.id === id);
  const group = Array.isArray(id) ? id : dragged?.kind === 'block' ? [id, ...blockMembers(id)] : itemSel.size > 1 && itemSel.has(id) ? orderedSel() : [id];
  if (target && group.includes(+target.dataset.id)) { dragId = null; return; }
  let tid = target ? +target.dataset.id : null;
  // soltou no meio de um lote (e não é dele): entra antes do lote, para não quebrar o lote
  if (tid != null) {
    const lote = service.items.filter(isLote).find((b) => blockMembers(b.id).includes(tid));
    if (lote && !group.some((g) => blockMembers(lote.id).includes(g))) tid = lote.id;
  }
  const ids = service.items.map((i) => i.id).filter((i) => !group.includes(i));
  const at = tid != null ? ids.indexOf(tid) : ids.length;
  ids.splice(at < 0 ? ids.length : at, 0, ...group);
  await api(`/api/services/${service.id}/reorder`, { method: 'POST', body: { ids } });
  dragId = null;
  await openService(service.id);
  await syncLotes();
  openService(service.id);
});
function itemFromPayload(p) {
  if (p.kind === 'song') return { kind: 'song', song_id: p.id };
  if (p.kind === 'bible') return { kind: 'bible', title: refText(p.book, p.chapter, p.verse), text: JSON.stringify({ book: p.book, chapter: p.chapter, verse: p.verse }) };
  if (p.kind === 'media') return { kind: 'media', title: p.name, text: JSON.stringify({ type: p.mtype, url: p.url, name: p.name, after: p.mtype === 'video' ? 'tema' : 'stop' }) };
  if (p.kind === 'deck') return { kind: 'deck', title: p.title || 'Apresentação', text: JSON.stringify({ deck: p.id, count: p.count }) };
  return null;
}

// Aviso
let editingTextId = null;
$('addTextBtn').onclick = () => { editingTextId = null; $('txTitle').value = 'Avisos'; $('txText').value = ''; $('textItem').showModal(); };
$('txCancel').onclick = () => $('textItem').close();
// pela aba Avisos: abrir um aviso já existente para editar
document.addEventListener('edit-aviso', (e) => {
  const it = service?.items.find((i) => i.id === e.detail);
  if (!it) return;
  editingTextId = it.id; $('txTitle').value = it.title; $('txText').value = it.text; $('textItem').showModal();
});
// modelos prontos de aviso
$('txTpl')?.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tpl]');
  if (!b) return;
  const T = {
    boas: ['Boas-vindas', 'Seja bem-vindo à\n*ADPC MACAÉ*\n\nQue bom ter você\nconosco hoje!'],
    agenda: ['Agenda da semana', '*AGENDA*\n\nQuarta · 19h30\nCulto de oração\n\nSábado · 19h\nCulto de jovens'],
    aniv: ['Aniversariantes', '*PARABÉNS!*\nAniversariantes da semana\n\nNome · dia\nNome · dia'],
    oferta: ['Dízimos e ofertas', '*DÍZIMOS E OFERTAS*\n\n“Deus ama ao que dá com alegria”\n2 Coríntios 9:7'],
  }[b.dataset.tpl];
  if (!T) return;
  $('txTitle').value = T[0];
  $('txText').value = T[1];
  $('txText').focus();
});
$('txSave').onclick = async () => {
  const body = { kind: 'text', title: $('txTitle').value || 'Aviso', text: $('txText').value };
  if (editingTextId) await api('/api/items/' + editingTextId, { method: 'PUT', body });
  else await api(`/api/services/${service.id}/items`, { method: 'POST', body });
  $('textItem').close();
  await openService(service.id);
  if (editingTextId) selectItem(editingTextId);
};

// ---------------- Slides do item selecionado ----------------
async function getSong(id, fresh = false) {
  if (fresh || !songCache.has(id)) songCache.set(id, await api('/api/songs/' + id));
  return songCache.get(id);
}
function textSlides(item) {
  return String(item.text || '').split(/\n\s*\n/).map((t) => t.trim()).filter(Boolean)
    .map((text, index) => ({ index, kind: 'text', name: item.title || 'Aviso', text, lines: text.split('\n').map((pt) => ({ pt, en: '' })) }));
}
// ---------- Lote (bloco): ver os itens dele no centro e apresentar em sequência ----------
document.addEventListener('play-lote', (e) => playBlock(+e.detail));
function playBlock(id) {
  const first = blockMembers(id)[0];
  if (!first) return toast('Esse lote ainda não tem itens');
  cmd({ type: 'item', id: first, index: 0 });
  showBlock(id);
  toast('Apresentando o lote · use → para passar');
}
function showBlock(id) {
  const blk = service?.items.find((i) => i.id === id);
  if (!blk) return;
  selected = { block: blk, members: blockMembers(id).map((x) => service.items.find((i) => i.id === x)).filter(Boolean) };
  document.querySelectorAll('#itemList .item').forEach((el) => el.classList.toggle('sel', +el.dataset.id === id));
  renderSlides();
}
$('selTitle').addEventListener('click', (e) => {
  if (e.target.closest('[data-blkplay]') && selected?.block) playBlock(selected.block.id);
  if (e.target.closest('[data-blkadd]') && selected?.block) ADDF.open({ loteId: selected.block.id, loteName: selected.block.title });
});
function renderBlockSlides() {
  const { block, members } = selected;
  $('editSelBtn').hidden = true; $('addBibleBtn').hidden = true; $('prevAddBtn').hidden = true;
  $('selTitle').innerHTML = `<span class="pv-tag">Lote</span>${esc(block.title || 'Lote')} <span class="pv-art">· ${members.length} ${members.length === 1 ? 'item' : 'itens'}</span> <button class="btn sm primary blk-go" data-blkplay="1">▶ Apresentar o lote</button> <button class="btn sm blk-go" data-blkadd="1">＋ Adicionar ao lote</button>`;
  const card = (it, i) => {
    const j = jsonOf(it.text);
    if (it.kind === 'media' && j.type !== 'audio') {
      const name = decodeURIComponent(String(j.url || '').split('/media/')[1] || j.url || '');
      return `<div class="slide thumb" draggable="true" data-iid="${it.id}">${thumbImg({ name, url: j.url, type: j.type })}<span class="num">${i + 1} · ${esc(it.title || '')}</span></div>`;
    }
    const ic = { song: '♪', text: '✎', deck: '▤', bible: '✝', seq: '▤', media: '♫', draw: '🎲' }[it.kind] || '•';
    const name = it.kind === 'song' ? it.song_title : it.title || 'Item';
    return `<div class="slide blk-card" draggable="true" data-iid="${it.id}"><div class="tag"><span>${ic} ${esc({ song: 'Louvor', text: 'Aviso', deck: 'Apresentação', bible: 'Bíblia', seq: 'Sequência', media: 'Áudio', draw: 'Sorteio' }[it.kind] || 'Item')}</span><span class="num">${i + 1}</span></div><div class="pt">${esc(name)}</div></div>`;
  };
  $('slideGrid').innerHTML = members.length ? members.map(card).join('') : '<div class="empty">Lote vazio: arraste itens para baixo dele na Projeção</div>';
  fillThumbs($('slideGrid'));
  markLiveSlide(true);
}
async function selectItem(id, { fresh = false } = {}) {
  const item = service?.items.find((i) => i.id === id);
  if (!item || item.kind === 'block') return;
  const mode = live?.mode || 'pt';
  let slides;
  if (item.kind === 'bible') {
    const r = JSON.parse(item.text || '{}');
    return showBibleChapter(r.book, r.chapter, r.verse, item);
  }
  if (item.kind === 'draw') {
    const j = (() => { try { return JSON.parse(item.text || '{}'); } catch { return {}; } })();
    selected = { item, slides: [], draw: j, mode };
    document.querySelectorAll('.item').forEach((el) => el.classList.toggle('sel', +el.dataset.id === id));
    return renderSlides();
  }
  if (item.kind === 'media' || item.kind === 'deck' || item.kind === 'seq') {
    selected = { item, slides: [], media: true, mode };
    document.querySelectorAll('.item').forEach((el) => el.classList.toggle('sel', +el.dataset.id === id));
    return renderSlides();
  }
  if (item.kind === 'song') {
    const song = await getSong(item.song_id, fresh);
    const max = slideMaxLines(mode);
    slides = buildSlides(parseSong(live?.autoKw !== false ? withAutoKeywords(song.source, { title: song.title, max }) : song.source), { maxLines: max });
  } else slides = textSlides(item);
  selected = { item, slides, mode };
  document.querySelectorAll('.item').forEach((el) => el.classList.toggle('sel', +el.dataset.id === id));
  renderSlides();
}
function renderSlides() {
  $('editSelBtn').hidden = !selected || !!selected.bible;
  $('addBibleBtn').hidden = !selected?.bible || !!selected.item;
  $('prevAddBtn').hidden = !selected?.libPreview;
  document.body.classList.toggle('lib-preview', !!selected?.libPreview);
  if (!selected) {
    $('selTitle').textContent = 'Selecione um item do culto';
    $('slideGrid').innerHTML = '';
    return;
  }
  if (selected.bible) return renderBibleSlides();
  if (selected.block) return renderBlockSlides();
  const it = selected.item;
  if (selected.draw) {
    // Sorteio do culto: 1) mostrar no telão  2) ▶ sortear (abertura com a logo, 3-2-1, roleta e ganhador)
    const j = selected.draw;
    const won = new Set((j.winners || []).map((x) => x.toLowerCase()));
    const left = (j.names || []).filter((n) => j.remove === false || !won.has(n.toLowerCase())).length;
    const onAir = live?.itemId === it.id;
    $('editSelBtn').hidden = true;
    $('selTitle').textContent = it.title || 'Sorteio';
    $('slideGrid').innerHTML = `<div class="draw-card">
      <div class="dc-info"><b>${esc(j.title || 'Sorteio')}</b>${j.prize ? `<span>${esc(j.prize)}</span>` : ''}<em>${left} concorrendo${(j.winners || []).length ? ` · já sorteados: ${(j.winners || []).map(esc).join(', ')}` : ''}</em></div>
      <div class="dc-acts">
        <button class="btn ${onAir ? '' : 'primary'}" data-draw="show">${onAir ? 'No telão ✓' : '1 · Mostrar no telão'}</button>
        <button class="btn primary big" data-draw="run" ${left ? '' : 'disabled'}>${left ? `▶ ${onAir ? '' : '2 · '}Sortear${(j.winners || []).length ? ' o próximo' : ''}` : 'Todos já foram sorteados'}</button>
        <button class="btn" data-draw="edit">Editar nomes e prêmio</button>
      </div>
      <p class="muted small">Dica: com o sorteio no telão, a tecla → (Próximo) também sorteia.</p>
    </div>`;
    return;
  }
  if (selected.media) {
    $('editSelBtn').hidden = true;
    $('selTitle').textContent = it.title || 'Mídia';
    return MEDIA.renderSelected(it).then(() => markLiveSlide(true));
  }
  if (selected.libPreview) $('selTitle').innerHTML = `<span class="pv-tag">Prévia</span>${esc(it.song_title)}${it.artist ? ` <span class="pv-art">· ${esc(it.artist)}</span>` : ''}`;
  else $('selTitle').textContent = it.kind === 'song' ? it.song_title : it.title || 'Aviso';
  $('slideGrid').innerHTML = selected.slides.length
    ? selected.slides.map((s) => `<div class="slide" data-i="${s.index}" data-type="${esc(s.type || 'verso')}">
        <div class="tag"><span>${esc(s.name)}${s.parts > 1 ? ` · ${s.part}/${s.parts}` : ''}</span><span class="num">${s.index + 1}</span></div>
        ${s.lines.map((l) => `<div class="pt">${esc(niceCase(stripMarkup(l.pt)))}</div>${l.en ? `<div class="en">${esc(niceCase(l.en))}</div>` : ''}`).join('')}</div>`).join('')
    : '<div class="empty">Sem slides — edite a letra</div>';
  markLiveSlide(true);
}
function markLiveSlide(scroll) {
  if (selected?.block) {
    document.querySelectorAll('#slideGrid .slide').forEach((el) => el.classList.toggle('live', +el.dataset.iid === live?.itemId));
    const el = document.querySelector('#slideGrid .slide.live');
    if (el && scroll !== false) el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
    return;
  }
  const isLive = selected && live && (selected.bible
    ? live.kind === 'bible' && live.bible?.book === selected.bible.book && live.bible?.chapter === selected.bible.chapter
    : selected.libPreview ? live.kind === 'song' && live.songId === selected.item.song_id && !live.itemId
    : live.itemId === selected.item.id);
  document.querySelectorAll('.slide').forEach((el) => el.classList.toggle('live', isLive && +el.dataset.i === live.index));
  const el = document.querySelector('.slide.live');
  if (el && scroll !== false) el.scrollIntoView({ block: 'nearest', inline: document.body.classList.contains('strip') ? 'center' : 'nearest', behavior: 'smooth' });
}
// Trechos lado a lado: faixa que se arrasta para o lado (roda do mouse também anda para o lado)
function setStrip(on) {
  document.body.classList.toggle('strip', on);
  $('stripBtn').classList.toggle('on', on);
  $('stripBtn').textContent = on ? '▦ Grade' : '▭ Lado a lado';
  try { localStorage.setItem('slidesStrip', on ? '1' : '0'); } catch {}
  markLiveSlide(true);
}
$('stripBtn').onclick = () => setStrip(!document.body.classList.contains('strip'));
setStrip((() => { try { return localStorage.getItem('slidesStrip') === '1'; } catch { return false; } })());
$('slideGrid').addEventListener('wheel', (e) => {
  if (!document.body.classList.contains('strip') || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  e.preventDefault();
  $('slideGrid').scrollLeft += e.deltaY;
}, { passive: false });
{
  let sx = null, sl = 0, moved = false;
  const g = $('slideGrid');
  g.addEventListener('pointerdown', (e) => { if (!document.body.classList.contains('strip') || e.button !== 0 || e.pointerType === 'touch') return; sx = e.clientX; sl = g.scrollLeft; moved = false; });
  addEventListener('pointermove', (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx;
    if (!moved && Math.abs(dx) > 6) { moved = true; g.classList.add('dragging'); }
    if (moved) g.scrollLeft = sl - dx;
  });
  addEventListener('pointerup', () => { if (sx == null) return; sx = null; g.classList.remove('dragging'); if (moved) { const stop = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; g.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => g.removeEventListener('click', stop, true), 50); } });
}
$('slideGrid').onclick = (e) => {
  const d = e.target.closest('[data-draw]');
  if (d && selected?.draw) {
    const id = selected.item.id;
    if (d.dataset.draw === 'show') cmd({ type: 'item', id });
    if (d.dataset.draw === 'run') { if (live?.itemId !== id) cmd({ type: 'item', id }); setTimeout(() => cmd({ type: 'draw-run' }), live?.itemId === id ? 0 : 300); }
    if (d.dataset.draw === 'edit') document.dispatchEvent(new CustomEvent('draw-edit', { detail: selected.item }));
    return;
  }
  if (selected?.block) {
    if (e.target.closest('[data-blkplay]')) return playBlock(selected.block.id);
    const c = e.target.closest('.slide[data-iid]');
    if (c) cmd({ type: 'item', id: +c.dataset.iid, index: 0 });
    return;
  }
  const el = e.target.closest('.slide');
  if (!el || !selected) return;
  const index = +el.dataset.i;
  if (selected.bible) {
    const b = selected.bible;
    const sameChapter = live?.kind === 'bible' && live.bible?.book === b.book && live.bible?.chapter === b.chapter;
    if (sameChapter) cmd({ type: 'goto', index });
    else if (selected.item) cmd({ type: 'item', id: selected.item.id, index });
    else cmd({ type: 'bible', book: b.book, chapter: b.chapter, verse: +el.dataset.v });
    return;
  }
  // prévia da biblioteca: clicar no trecho projeta o louvor a partir dele
  if (selected.libPreview) {
    if (live?.kind === 'song' && live.songId === selected.item.song_id && !live.itemId) return cmd({ type: 'goto', index });
    return cmd({ type: 'song', id: selected.item.song_id, index });
  }
  if (live?.itemId === selected.item.id) {
    if (selected.item.kind === 'media' && live.player) return cmd({ type: 'player', action: live.player.status === 'stopped' ? 'restart' : 'toggle' });
    if (selected.item.kind === 'seq' && live.index === index && live.player?.seqIndex === index) return cmd({ type: 'player', action: live.player.status === 'stopped' ? 'restart' : 'toggle' });
    cmd({ type: 'goto', index });
  } else cmd({ type: 'item', id: selected.item.id, index });
};
// Clique num louvor da biblioteca: mostra a letra aqui no centro para conferir (não projeta, não entra no culto)
async function previewSong(id) {
  const song = await getSong(id, true).catch(() => null);
  if (!song) return;
  const mode = live?.mode || 'pt';
  const max = slideMaxLines(mode);
  const slides = buildSlides(parseSong(live?.autoKw !== false ? withAutoKeywords(song.source, { title: song.title, max }) : song.source), { maxLines: max });
  selected = { item: { id: null, kind: 'song', song_id: song.id, song_title: song.title, artist: song.artist }, slides, mode, libPreview: true };
  document.querySelectorAll('#itemList .item').forEach((el) => el.classList.remove('sel'));
  renderSlides();
  $('slideGrid').scrollTop = 0;
}
$('prevAddBtn').onclick = () => { if (selected?.libPreview) addSongToService(selected.item.song_id); };
$('editSelBtn').onclick = () => {
  if (!selected) return;
  if (selected.item.kind === 'song') openEditor(selected.item.song_id);
  else { editingTextId = selected.item.id; $('txTitle').value = selected.item.title; $('txText').value = selected.item.text; $('textItem').showModal(); }
};

// ---------------- Barra superior ----------------
$('modes').onclick = (e) => e.target.dataset.mode && cmd({ type: 'mode', value: e.target.dataset.mode });
$('blackBtn').onclick = () => cmd({ type: 'black' });
$('clearBtn').onclick = () => cmd({ type: 'clear' });
$('openScreen').onclick = () => window.open('/screen.html', 'telao', 'popup,width=1280,height=720');
// Aviso: telão fechado / painel sem conexão com o servidor
// Selo do telão: vermelho = fechado (clique abre) · verde = projetando
let chipN = 0, chipFrozen = false;
function paintChip() {
  const on = chipN > 0;
  $('screenWarn').innerHTML = on ? `<i></i>${chipFrozen ? 'Congelado' : 'Projetando'}${chipN > 1 ? ' · ' + chipN + ' telas' : ''}<b class="caret">▾</b>` : '<i></i>Telão fechado · abrir';
}
socket.on('state', (s) => { if (chipFrozen !== !!s.frozen) { chipFrozen = !!s.frozen; paintChip(); } });
socket.on('screens', (n) => {
  const on = n > 0;
  $('screenWarn').hidden = false;
  $('screenWarn').classList.toggle('on', on);
  chipN = n; paintChip();
  $('screenWarn').title = on ? 'O telão está aberto. Clique para fechar ou mostrar o telão.' : 'Nenhuma janela do telão está aberta. Clique para abrir.';
});
// Telão aberto: o selo verde vira um menu (fechar o telão, abrir/trazer de novo)
$('screenWarn').onclick = (e) => {
  if (!$('screenWarn').classList.contains('on')) return $('openScreen').click();
  e.stopPropagation();
  document.querySelector('.scr-menu')?.remove();
  const m = document.createElement('div');
  m.className = 'scr-menu';
  m.innerHTML = `<button data-s="front"><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>Mostrar o telão<small>Traz a janela do telão (no projetor, em tela cheia)</small></button>
    <button data-s="close" class="danger"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>Fechar o telão<small>Fecha a janela do projetor. O sistema continua aberto.</small></button>`;
  if (/Electron/i.test(navigator.userAgent) && !window.projApp) m.insertAdjacentHTML('beforeend', '<div class="scr-note"><b>Para escolher o monitor do telão:</b> feche o aplicativo e abra de novo (a atualização da troca de monitor só vale depois disso).</div>');
  // no aplicativo do Windows: escolher em qual monitor o telão fica
  if (window.projApp) {
    window.projApp.telaoInfo().then((inf) => {
      const opts = inf.displays.map((d) => `<button data-mon="${d.id}" class="mon ${inf.pref === d.id || (inf.pref === 'auto' && d.telao) ? 'cur' : ''}" ${d.panel ? 'disabled' : ''}><svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>Monitor ${d.n} · ${d.w}×${d.h}<small>${d.panel ? 'é onde está o painel' : d.telao ? 'o telão está aqui' : d.primary ? 'principal do Windows' : 'projetor / TV'}${d.label ? ' · ' + esc(d.label) : ''}</small></button>`).join('');
      m.insertAdjacentHTML('beforeend', `<div class="scr-sep">Telão em qual monitor?</div>${opts}
        <button data-mon="auto" class="mon ${inf.pref === 'auto' ? 'cur' : ''}"><svg viewBox="0 0 24 24"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M6 6l2 2M16 16l2 2M6 18l2-2M16 8l2-2"/><circle cx="12" cy="12" r="3"/></svg>Automático<small>Sempre o monitor que não tem o painel</small></button>
        <button data-mon="janela" class="mon ${inf.pref === 'janela' ? 'cur' : ''}"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/></svg>Janela (sem tela cheia)<small>Para testar com um monitor só · Ctrl+Alt+T também tira da tela cheia</small></button>
        <div class="scr-note">Atalhos: <b>Ctrl+Alt+M</b> passa o telão para o próximo monitor · botão direito em cima do telão também escolhe.</div>`);
      if (inf.displays.length < 2) m.insertAdjacentHTML('beforeend', '<div class="scr-note">Só 1 monitor ligado. Para usar o projetor, aperte Windows+P e escolha <b>Estender</b>.</div>');
    }).catch(() => {});
  }
  document.body.appendChild(m);
  const r = $('screenWarn').getBoundingClientRect();
  m.style.left = r.left + 'px';
  m.style.top = r.bottom + 6 + 'px';
  m.onclick = (ev) => {
    const mon = ev.target.closest('[data-mon]')?.dataset.mon;
    if (mon && window.projApp) { window.projApp.setTelao(mon).then(() => toast(mon === 'janela' ? 'Telão em janela' : mon === 'auto' ? 'Telão no monitor automático' : 'Telão mudou de monitor')); m.remove(); return; }
    const a = ev.target.closest('[data-s]')?.dataset.s;
    if (a === 'close') { socket.emit('screen-close'); toast('Telão fechado. Para abrir de novo, clique em “Telão fechado · abrir”.'); }
    if (a === 'front') $('openScreen').click();
    m.remove();
  };
  setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', off); } }), 0);
};
let lostT;
socket.on('disconnect', () => { clearTimeout(lostT); lostT = setTimeout(() => { $('connLost').hidden = false; }, 1500); });
socket.on('connect', () => { clearTimeout(lostT); $('connLost').hidden = true; });
$('openStage').onclick = () => window.open('/stage.html', 'retorno', 'popup,width=1280,height=720');
$('msgSend').onclick = () => { cmd({ type: 'message', value: $('msgIn').value }); toast($('msgIn').value ? 'Recado enviado ao retorno' : 'Recado removido'); };
$('msgIn').onkeydown = (e) => e.key === 'Enter' && $('msgSend').click();

$('phoneBtn').onclick = async () => {
  let p;
  try { p = await api('/api/pair'); } catch (e) { return toast(e.message); }
  $('qr').src = p.qr;
  $('phTip').textContent = p.url.replace(/\?.*$/, '').replace('/parear', '');
  $('phUrls').innerHTML = p.others.length ? p.others.map((u) => `<a href="${u}" target="_blank">${u.replace(/\/parear.*/, '')}</a>`).join(' · ') : '(só há uma rede)';
  $('phone').showModal();
};
$('phClose').onclick = () => $('phone').close();
$('phFirewall').onclick = async () => { try { await api('/api/system/firewall', { method: 'POST' }); toast('Aceite a permissão do Windows que vai aparecer'); } catch (e) { toast(e.message); } };

// Temas
function renderThemeGallery() {
  $('themeGrid').innerHTML = '';
  const sample = { lines: [{ pt: '_tudo é_ *graça*', en: 'It is all grace' }] };
  const all = [...customThemes.map((t) => ({ ...t, desc: 'Tema da igreja', cat: 'igreja' })), ...THEMES];
  const cats = { igreja: 'Temas da igreja', ...THEME_CATS };
  const order = Object.keys(cats);
  all.sort((a, b) => order.indexOf(a.cat) - order.indexOf(b.cat));
  let lastCat = null;
  for (const th of all) {
    if (th.cat !== lastCat) {
      lastCat = th.cat;
      const h = document.createElement('h3');
      h.className = 'theme-cat';
      h.textContent = cats[th.cat] || 'Outros';
      $('themeGrid').appendChild(h);
    }
    const card = document.createElement('div');
    card.className = 'theme-card' + (live?.themeId === th.id ? ' on' : '');
    card.innerHTML = `<div class="host"></div><div class="nm">${esc(th.name)}</div><div class="ds">${esc(th.desc)}</div>
      ${th.custom ? '<button class="btn sm edit">Editar</button>' : '<button class="btn sm edit" data-copy>Copiar e editar</button>'}`;
    $('themeGrid').appendChild(card);
    const st = createStage(card.querySelector('.host'));
    st.setTheme(th.id, th.custom ? th : null);
    // miniaturas sem animação (mais leve)
    st.el.classList.add('static');
    st.el.querySelectorAll('video').forEach((v) => v.pause());
    st.show(slideHTML(sample, 'pt'), { animate: false });
    card.onclick = (e) => {
      if (e.target.closest('.edit')) {
        e.stopPropagation();
        if (th.custom && th.bg?.type === 'design') { $('themes').close(); return STUDIO.openStudio(th); }
        const base = th.custom ? th : { ...newCustomTheme(), name: th.name + ' (cópia)', bg: { ...newCustomTheme().bg, type: th.id === 'simples' ? 'color' : 'anim', anim: th.id, color: '#000000' } };
        return openThemeEditor(base);
      }
      cmd({ type: 'theme', value: th.id });
      $('themes').close();
      toast('Tema: ' + th.name);
    };
  }
}
$('trSel').onchange = () => cmd({ type: 'transition', value: $('trSel').value });
$('lyStyle').onchange = () => { cmd({ type: 'lyric-style', value: $('lyStyle').value }); toast($('lyStyle').value === 'simples' ? 'Letra simples: linhas limpas, como a Bíblia' : 'Letra com destaque (estilo do tema)'); };
$('trSpeedSel').onchange = () => cmd({ type: 'transition', speed: $('trSpeedSel').value });
// Recado para o palco: abre uma caixinha acima da barra de comando
$('msgBtn').onclick = () => { $('msgPop').hidden = !$('msgPop').hidden; if (!$('msgPop').hidden) $('msgIn').focus(); };
$('msgSend').addEventListener('click', () => setTimeout(() => ($('msgPop').hidden = true), 50));

// ---------------- Fontes: abas da coluna da direita ----------------
$('srcTabs').onclick = (e) => {
  const b = e.target.closest('[data-src]');
  if (!b) return;
  $('srcTabs').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  try { localStorage.setItem('src', b.dataset.src); } catch {}
  window.dispatchEvent(new CustomEvent('libtab', { detail: b.dataset.src }));
  if (b.dataset.src === 'biblia') { renderBibleSrc(); setTimeout(() => $('bsQ').focus(), 30); }
};
setTimeout(() => { let t = 'louvores'; try { t = localStorage.getItem('src') || 'louvores'; } catch {} $('srcTabs').querySelector(`[data-src="${t}"]`)?.click(); }, 0);

// Bíblia rápida: digite a referência ou palavras; os versículos aparecem no centro, um clique manda para o telão
let bsT;
async function renderBibleSrc() {
  $('bsVer').textContent = (live?.bibleMain || '') + (live?.bibleSecond ? ' + ' + live.bibleSecond : '');
  const q = $('bsQ').value.trim();
  if (!q) {
    const hist = await api('/api/bible/history').catch(() => []);
    $('bsList').innerHTML = hist.length
      ? '<div class="sub-h">Lidos agora há pouco</div>' + hist.slice(0, 12).map((h) => `<div class="bs-hit" draggable="true" data-b="${h.book}" data-c="${h.chapter}" data-v="${h.verse || 1}"><b>${esc(refText(h.book, h.chapter, h.verse))}</b></div>`).join('')
      : '<div class="empty">Digite uma referência (ex.: jo 3 16, sl 23) ou palavras do versículo</div>';
    return;
  }
  const r = await api('/api/bible/search?q=' + encodeURIComponent(q) + '&v=' + encodeURIComponent(live?.bibleMain || ''));
  if (r.ref) {
    $('bsList').innerHTML = `<div class="bs-hit on" draggable="true" data-b="${r.ref.book}" data-c="${r.ref.chapter}" data-v="${r.ref.verse || 1}"><b>${esc(refText(r.ref.book, r.ref.chapter, r.ref.verse))}</b><span>Enter para abrir</span></div>`;
    return;
  }
  $('bsList').innerHTML = (r.hits || []).length
    ? r.hits.map((h) => `<div class="bs-hit" draggable="true" data-b="${h.book}" data-c="${h.chapter}" data-v="${h.verse}"><b>${esc(refText(h.book, h.chapter, h.verse))}</b><span>${esc(h.text.slice(0, 120))}</span></div>`).join('')
    : '<div class="empty">Nada encontrado</div>';
}
$('bsQ').oninput = () => { clearTimeout(bsT); bsT = setTimeout(renderBibleSrc, 220); };
$('bsQ').onkeydown = (e) => { if (e.key === 'Enter') $('bsList').querySelector('.bs-hit')?.click(); };
$('bsList').onclick = async (e) => {
  const h = e.target.closest('.bs-hit');
  if (!h) return;
  if (!$('bibleMain').value) await loadVersions();
  await showBibleChapter(+h.dataset.b, +h.dataset.c, +h.dataset.v);
  $('bsQ').blur(); // libera os atalhos (F, setas, Enter)
  $('bsList').querySelectorAll('.bs-hit').forEach((x) => x.classList.toggle('on', x === h));
};
$('bsFull').onclick = () => document.querySelector('#viewSeg [data-view="biblia"]').click();
// Modo culto (tela limpa) e painel claro: preferências deste computador
const pref = { get: (k) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } }, set: (k, v) => { try { localStorage.setItem(k, v ? '1' : '0'); } catch {} } };
// Aparência do painel: preto, grafite e três claros
const SKINS = [
  { id: 'preto', name: 'Preto', desc: 'Azul-marinho escuro da ADPC', light: false, sw: ['#060a11', '#0c1320', '#1f6fbf'] },
  { id: 'grafite', name: 'Grafite', desc: 'Cinza médio, confortável à noite', light: false, sw: ['#2a2c30', '#3c3f44', '#4d5054'] },
  { id: 'claro', name: 'Claro ADPC', desc: 'Cinza-azulado suave', light: true, sw: ['#eef2f6', '#dde3ea', '#1f6fbf'] },
  { id: 'areia', name: 'Claro areia', desc: 'Tom quente, cansa menos a vista', light: true, sw: ['#f3f0ea', '#e3ddd3', '#d9cdb9'] },
  { id: 'gelo', name: 'Claro gelo', desc: 'Cinza neutro, bem limpo', light: true, sw: ['#f4f4f5', '#e4e4e6', '#cfcfd3'] },
];
function getSkin() {
  let v = null;
  try { v = localStorage.getItem('skin'); } catch {}
  if (!SKINS.some((x) => x.id === v)) v = pref.get('light') ? 'claro' : 'preto';
  return v;
}
function applyPrefs() {
  const sk = SKINS.find((x) => x.id === getSkin());
  document.body.classList.toggle('focus', pref.get('focus'));
  document.body.classList.toggle('light', sk.light);
  SKINS.forEach((x) => document.body.classList.toggle('skin-' + x.id, x === sk));
  $('focusBtn').classList.toggle('on', pref.get('focus'));
  $('lightBtn').title = 'Aparência do painel: ' + sk.name;
}
$('focusBtn').onclick = () => { pref.set('focus', !pref.get('focus')); applyPrefs(); };
$('lightBtn').onclick = (e) => {
  e.stopPropagation();
  let pop = document.querySelector('.skin-pop');
  if (pop) { pop.remove(); return; }
  pop = document.createElement('div');
  pop.className = 'skin-pop';
  const cur = getSkin();
  pop.innerHTML = '<h4>Aparência do painel</h4>' + SKINS.map((x) => `<button data-skin="${x.id}" class="${x.id === cur ? 'on' : ''}"><span class="sw" style="--a:${x.sw[0]};--b:${x.sw[1]};--c:${x.sw[2]}"><i></i><i></i></span><span><b>${x.name}</b><small>${x.desc}</small></span></button>`).join('');
  document.body.appendChild(pop);
  const r = $('lightBtn').getBoundingClientRect();
  pop.style.top = r.bottom + 8 + 'px';
  pop.style.left = Math.min(window.innerWidth - 300, Math.max(8, r.right - 290)) + 'px';
  pop.onclick = (ev) => {
    const b = ev.target.closest('[data-skin]');
    if (!b) return;
    try { localStorage.setItem('skin', b.dataset.skin); } catch {}
    applyPrefs();
    pop.querySelectorAll('[data-skin]').forEach((x) => x.classList.toggle('on', x === b));
  };
  setTimeout(() => document.addEventListener('click', function close(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('click', close); } }), 0);
};
applyPrefs();
$('themeBtn').onclick = async () => { await loadThemes(); renderThemeGallery(); $('themes').showModal(); };
$('newThemeBtn').onclick = () => openThemeEditor(newCustomTheme());
// Temas em lote (.zip com as imagens e vídeos de fundo)
$('thExport').onclick = () => {
  if (!customThemes.length) return toast('Você ainda não tem temas próprios para exportar (use + Criar tema)');
  saveFile('temas', '/api/themes/export')
    .then((r) => toast(r ? `Temas salvos em ${r.file}` : `Exportando ${customThemes.length} ${customThemes.length === 1 ? 'tema' : 'temas'} (.zip)`))
    .catch((e) => toast(e.message));
};
$('thImport').onclick = () => $('thImportFile').click();
$('thImportFile').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const fd = new FormData();
  files.forEach((f) => fd.append('files', f));
  toast('Importando temas…');
  try {
    const j = await api('/api/themes/import', { method: 'POST', body: fd });
    await loadThemes();
    toast(`${j.count} ${j.count === 1 ? 'tema importado' : 'temas importados'}: ${j.names.slice(0, 4).join(', ')}${j.names.length > 4 ? '…' : ''}`);
  } catch (err) { toast(err.message); }
};
$('thClose').onclick = () => $('themes').close();

// Atalhos de teclado (fora de campos de texto)
// B Bíblia completa · L Louvores · P Projeção (Início) · C Congelar · T ou . tela preta · W ou , sem letra · O logo
// Alt+letra funciona em qualquer lugar (até dentro da Bíblia, onde digitar vai para a busca)
function goView(v) { document.querySelector(`#viewSeg [data-view="${v}"]`)?.click(); }
function goLouvores() {
  goView('inicio');
  $('srcTabs').querySelector('[data-src="louvores"]')?.click();
  setTimeout(() => { $('search')?.focus(); $('search')?.select(); }, 30);
}
const NAV_KEYS = { b: () => goView('biblia'), l: goLouvores, p: () => { goView('inicio'); document.activeElement?.blur?.(); }, c: () => cmd({ type: 'freeze' }) };
document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]')) return;
  const f = NAV_KEYS[e.key.toLowerCase()] || NAV_KEYS[{ KeyB: 'b', KeyL: 'l', KeyP: 'p', KeyC: 'c' }[e.code]];
  if (f) { e.preventDefault(); e.stopImmediatePropagation(); f(); }
}, true);
document.addEventListener('keydown', (e) => {
  // passador de slides: o botão "apresentar" manda F5/Shift+F5 — não deixa recarregar o painel no meio do culto
  if (e.key === 'F5' && !e.ctrlKey) { e.preventDefault(); return; }
  if (e.target.closest('input, textarea, select, dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (NAV_KEYS[k]) { e.preventDefault(); return NAV_KEYS[k](); }
  if (e.key === ',' || k === 'w') return cmd({ type: 'clear' });
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); cmd({ type: 'next' }); }
  else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); cmd({ type: 'prev' }); }
  else if (k === 't' || e.key === '.') cmd({ type: 'black' });
  else if (k === 'o') cmd({ type: 'logo' });
  else if (e.key === '0') cmd({ type: 'clear', value: true }); // 0: telão sem letra (fica só o fundo)
});

// Desfazer / refazer: Ctrl+Z e Ctrl+Y (ou Ctrl+Shift+Z). Dentro de campos de texto fica o desfazer normal do texto.
async function undoRedo(kind) {
  try {
    const r = await api('/api/' + kind, { method: 'POST' });
    if (!r.label) return toast(kind === 'undo' ? 'Nada para desfazer' : 'Nada para refazer');
    toast((kind === 'undo' ? '↶ Desfeito: ' : '↷ Refeito: ') + r.label);
    loadSongs(true);
  } catch (err) { toast(err.message); }
}
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  if (e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoRedo('undo'); }
  else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); undoRedo('redo'); }
});

// ---------------- Editor de louvor ----------------
let edId = null;
let edMode = 'pt-en';
const NEW_TEMPLATE = `Título do louvor
Artista:
Tom:

[Verso 1]
Primeira linha
| First line (tradução, opcional)
Segunda linha

[Refrão]
_tudo é_ *GRAÇA*
~o que me basta~
`;

let edHadMarkup = false;
// "Estilo:" no cabeçalho do louvor (vazio = segue o padrão do culto)
const STYLE_RE = /^\s*estilo\s*:\s*(.*)$/im;
const edStyleNow = () => { const m = $('edSource').value.match(STYLE_RE); const v = m ? (/simples|b[ií]blia|normal|limp/i.test(m[1]) ? 'simples' : 'arte') : ''; return v || live?.lyricStyle || 'arte'; };
function setStyleHeader(source, v) {
  const lines = String(source || '').replace(/\r/g, '').split('\n').filter((l) => !/^\s*estilo\s*:/i.test(l));
  if (!v) return lines.join('\n');
  let at = 0;
  while (at < lines.length && !lines[at].trim()) at++;
  at++;
  while (at < lines.length && /^(artista|autor|artist|author|tom|key|bpm|tags|ordem|order|notas?|note|ingl[eê]s|english|destaque)\s*:/i.test(lines[at].trim())) at++;
  lines.splice(at, 0, 'Estilo: ' + (v === 'simples' ? 'simples' : 'com destaque'));
  return lines.join('\n');
}
async function openEditor(id) {
  edId = id || null;
  if (id) {
    const s = await getSong(id, true);
    $('edSource').value = s.source;
    $('edTheme').value = s.theme_id || '';
    $('edTitle').textContent = 'Editar: ' + s.title;
  } else {
    $('edSource').value = NEW_TEMPLATE;
    $('edTheme').value = '';
    $('edTitle').textContent = 'Novo louvor';
  }
  $('edDelete').hidden = !id;
  edHadMarkup = HAS_KW_MARKUP($('edSource').value);
  $('edAutoKw').checked = !NO_AUTO_KW.test($('edSource').value);
  $('editor').showModal();
  syncMetaBar();
  renderEditorPreview();
  $('edSource').focus();
}
// Barra de dados: tom, BPM e etiquetas (gravados nas linhas "Tom:", "BPM:" e "Tags:" da letra)
const KEYS = ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B'];
$('edKey').innerHTML = '<option value="">—</option>' + KEYS.flatMap((k) => [k, k + 'm']).map((k) => `<option>${k}</option>`).join('');
function setMeta(src, re, label, value) {
  const lines = src.split('\n');
  const i = lines.findIndex((l) => re.test(l));
  if (i >= 0) { if (value) lines[i] = label + ': ' + value; else lines.splice(i, 1); return lines.join('\n'); }
  if (!value) return src;
  // depois do título e das outras linhas de dados
  let at = 1;
  while (at < lines.length && /^\s*[\p{L} ]+\s*:/u.test(lines[at]) && !/^\s*\[/.test(lines[at])) at++;
  lines.splice(at, 0, label + ': ' + value);
  return lines.join('\n');
}
const RE_KEY = /^\s*(tom|key)\s*:/i;
const RE_BPM = /^\s*bpm\s*:/i;
const RE_TAGS = /^\s*tags\s*:/i;
function syncMetaBar() {
  const p = parseSong($('edSource').value);
  if (document.activeElement !== $('edKey')) { const k = p.key || ''; if (k && ![...$('edKey').options].some((o) => o.value === k)) $('edKey').insertAdjacentHTML('beforeend', `<option>${esc(k)}</option>`); $('edKey').value = k; }
  if (document.activeElement !== $('edBpm')) $('edBpm').value = p.bpm || '';
  const cur = (p.tags || []).map((t) => String(t).trim()).filter(Boolean);
  const all = [...new Set([...TAG_PRESETS, ...cur])];
  // atualiza no lugar (sem recriar os botões) para não perder o clique que está acontecendo
  const html = all.map((t) => `<button type="button" data-tag="${esc(t)}">${esc(t)}</button>`).join('');
  if ($('edTags').dataset.h !== html) { $('edTags').innerHTML = html; $('edTags').dataset.h = html; }
  $('edTags').querySelectorAll('[data-tag]').forEach((b) => b.classList.toggle('on', cur.includes(b.dataset.tag)));
}
function edMetaChange(re, label, value) {
  edUndo.push($('edSource').value);
  $('edUndo').disabled = false;
  $('edSource').value = setMeta($('edSource').value, re, label, value);
  syncMetaBar();
  renderEditorPreview();
}
$('edKey').onchange = () => edMetaChange(RE_KEY, 'Tom', $('edKey').value);
$('edBpm').onchange = () => edMetaChange(RE_BPM, 'BPM', String(Math.round(+$('edBpm').value) || ''));
$('edTags').onclick = (e) => {
  const b = e.target.closest('[data-tag]');
  if (!b) return;
  const cur = (parseSong($('edSource').value).tags || []).map((t) => String(t).trim()).filter(Boolean);
  const t = b.dataset.tag;
  const next = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t];
  edMetaChange(RE_TAGS, 'Tags', next.join(', '));
};
$('edTagNew').onkeydown = (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const t = $('edTagNew').value.trim().replace(/,/g, ' ');
  if (!t) return;
  const cur = (parseSong($('edSource').value).tags || []).map((x) => String(x).trim()).filter(Boolean);
  if (!cur.includes(t)) edMetaChange(RE_TAGS, 'Tags', [...cur, t].join(', '));
  $('edTagNew').value = '';
};
let edT;
$('edSource').oninput = () => { clearTimeout(edT); edT = setTimeout(() => { renderEditorPreview(); syncMetaBar(); }, 250); };
$('edTheme').onchange = renderEditorPreview;
$('edModes').onclick = (e) => { if (e.target.dataset.mode) { edMode = e.target.dataset.mode; renderEditorPreview(); } };
function renderEditorPreview() {
  document.querySelectorAll('#edModes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === edMode));
  const p = parseSong($('edSource').value);
  // a prévia mostra igual ao telão: com o destaque automático quando ele vale para este louvor
  const autoOn = live?.autoKw !== false && !NO_AUTO_KW.test($('edSource').value) && !HAS_KW_MARKUP($('edSource').value);
  const slides = buildSlides(autoOn ? parseSong(withAutoKeywords($('edSource').value, { title: p.title, max: slideMaxLines(edMode) })) : p, { maxLines: slideMaxLines(edMode) });
  $('edAutoKw').checked = !NO_AUTO_KW.test($('edSource').value);
  { const m = $('edSource').value.match(STYLE_RE); $('edStyle').value = m ? (/simples|b[ií]blia|normal|limp/i.test(m[1]) ? 'simples' : 'arte') : ''; }
  const order = p.arrangement.join(' → ');
  $('edMeta').innerHTML = `<b>${esc(p.title || 'Sem título')}</b>${p.artist ? ' · ' + esc(p.artist) : ''}${p.key ? ' · Tom ' + esc(p.key) : ''}<br>
    ${p.sections.length} partes · ${slides.length} slides · ${p.hasEn ? (p.enStatus === 'auto' ? '<span class="ed-en">inglês automático (ao salvar, fica como revisado)</span>' : p.enStatus === 'oficial' ? 'inglês oficial' : 'com tradução EN') : 'sem tradução'}<br>Ordem: ${esc(order || '—')}`;
  const themeId = $('edTheme').value || live?.themeId || 'brasa';
  const box = $('edPreviews');
  box.innerHTML = '';
  box.classList.add('static');
  slides.slice(0, 40).forEach((s) => {
    const pv = document.createElement('div');
    pv.className = 'pv';
    pv.innerHTML = `<div class="host"></div><div class="cap">${s.index + 1}. ${esc(s.name)}</div>`;
    box.appendChild(pv);
    const st = createStage(pv.querySelector('.host'));
    st.setTheme(themeId, themeDefOf(themeId));
    st.show(slideHTML(s, edMode, { style: edStyleNow() }), { animate: false });
  });
}
// Sugestões automáticas (palavra-chave e tradução) com desfazer
let edUndo = [];
const edTitleNow = () => parseSong($('edSource').value).title;
function edSet(text, msg) {
  edUndo.push($('edSource').value);
  $('edUndo').disabled = false;
  $('edSource').value = text;
  renderEditorPreview();
  if (msg) toast(msg);
}
$('edUndo').onclick = () => {
  if (!edUndo.length) return;
  $('edSource').value = edUndo.pop();
  $('edUndo').disabled = !edUndo.length;
  renderEditorPreview();
};
let aiState = { hasKey: false };
const loadAi = async () => (aiState = await api('/api/settings/ai'));
$('edKw').onclick = async () => {
  const src = $('edSource').value;
  const title = edTitleNow();
  const { chunks } = chunksOf(src, 2);
  const todo = chunks.map((ch) => ch.map((l) => l.text));
  const pending = todo.filter((ch) => !ch.some((t) => /[*_^~]/.test(t))).length;
  if (!pending) return toast('Todos os slides já têm destaque. Use Desfazer ou edite à mão.');
  const freq = wordFreq(src);
  let marked = todo.map((ch) => markChunk(ch, { title, freq }));
  if (aiState.hasKey) {
    $('edKw').disabled = true;
    toast('Pedindo sugestões para a IA…');
    try {
      const ai = (await api('/api/ai/keywords', { method: 'POST', body: { chunks: todo, title } })).chunks;
      marked = marked.map((m, k) => (todo[k].some((t) => /[*_^~]/.test(t)) ? todo[k] : ai[k] || m));
    } catch (e) {
      toast(e.message + ' — usei a sugestão automática');
    } finally {
      $('edKw').disabled = false;
    }
  }
  edSet(applyChunks(src, 2, marked), `Destaque sugerido em ${pending} slide(s). Confira na prévia; ↶ desfaz.`);
};
$('edTr').onclick = async () => {
  const src = $('edSource').value;
  const miss = missingTranslations(src);
  if (!miss.length) return toast('Todas as linhas já têm tradução');
  $('edTr').disabled = true;
  toast(`Traduzindo ${miss.length} linha(s)${aiState.hasKey ? ' com a IA' : ' (tradutor gratuito; com a chave da IA fica melhor)'}…`);
  try {
    const { lines } = await api('/api/ai/translate', { method: 'POST', body: { lines: miss.map((m) => m.text), title: edTitleNow() } });
    edSet(setEnStatus(insertTranslations(src, new Map(miss.map((m, k) => [m.i, lines[k]]))), 'automático'), 'Tradução sugerida inserida. Revise antes de salvar; ↶ desfaz.');
  } catch (e) {
    toast(e.message);
  } finally {
    $('edTr').disabled = false;
  }
};
$('editor').addEventListener('close', () => { edUndo = []; $('edUndo').disabled = true; });
// Inglês oficial: encaixa a letra original nas linhas em português
$('edOfficial').onclick = () => {
  $('enUrl').value = '';
  $('enName').value = '';
  $('enFound').hidden = true;
  $('enText').value = '';
  $('enHint').textContent = aiState.hasKey ? 'A IA encaixa cada linha no lugar certo.' : 'Sem a chave da IA: uma linha em inglês para cada linha em português.';
  $('enDlg').showModal();
};
$('enAuto').onclick = () => { $('enDlg').close(); $('edTr').click(); };
// Procura a letra ORIGINAL em inglês (LRCLIB e outras fontes abertas) e encaixa nas linhas em português
$('enFind').onclick = async () => {
  const btn = $('enFind');
  btn.disabled = true; btn.textContent = 'Procurando…';
  $('enFound').hidden = true;
  try {
    const { source, found } = await api('/api/en/find', { method: 'POST', body: { source: $('edSource').value, enTitle: $('enName').value.trim() } });
    $('enDlg').close();
    edSet(source, `Letra original encaixada: ${found.title}${found.artist ? ' — ' + found.artist : ''} (${found.from}). Confira na prévia PT+EN e salve; ↶ desfaz.`);
    edMode = 'pt-en';
    renderEditorPreview();
  } catch (e) {
    $('enFound').hidden = false;
    $('enFound').textContent = e.message;
  } finally {
    btn.disabled = false; btn.textContent = 'Procurar original';
  }
};
$('enName').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); $('enFind').click(); } };
// inglês oficial achado sozinho depois de importar
socket.on('en-found', (f) => toast(`Inglês oficial colocado em “${f.title}”: ${f.original}${f.artist ? ' — ' + f.artist : ''}`));
$('enCancel').onclick = () => $('enDlg').close();
$('enGo').onclick = async () => {
  const btn = $('enGo');
  btn.disabled = true; btn.textContent = 'Encaixando…';
  try {
    const { source } = await api('/api/en/align', { method: 'POST', body: { source: $('edSource').value, url: $('enUrl').value.trim(), english: $('enText').value } });
    $('enDlg').close();
    edSet(source, 'Inglês oficial encaixado. Confira na prévia (PT+EN) e salve; ↶ desfaz.');
    edMode = 'pt-en';
    renderEditorPreview();
  } catch (e) {
    toast(e.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Encaixar';
  }
};
// Biblioteca: remover duplicados
$('dedupeBtn').onclick = async (e) => {
  e.preventDefault();
  const d = await api('/api/songs/dedupe', { method: 'POST', body: { dry: true } });
  if (!d.removed) return toast('Nenhum louvor repetido encontrado');
  if (!confirm(`Encontrei ${d.removed} louvor(es) repetido(s) com a letra igual.\nRemover e deixar só uma cópia de cada? (Os cultos continuam funcionando.)`)) return;
  const r = await api('/api/songs/dedupe', { method: 'POST', body: {} });
  toast(`${r.removed} repetido(s) removido(s)`);
  songCache.clear();
  loadSongs();
  openService(service.id);
};

// Configurações
async function openSettings() {
  await loadAi();
  $('stKey').value = '';
  $('stKeyInfo').textContent = aiState.hasKey ? `Chave cadastrada (${aiState.keyHint}). Deixe em branco para manter.` : 'Nenhuma chave cadastrada.';
  $('stModel').value = aiState.model || '';
  $('stTestRes').textContent = '';
  await loadUpdateSettings();
  $('upApply').hidden = !upState?.available;
  $('settings').showModal();
}
$('settingsBtn').onclick = openSettings;

// ---------------- Atualizações ----------------
let upState = null;
const fmtDate = (d) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '');
async function loadUpdateSettings() {
  const u = await api('/api/update/settings');
  $('upRepo').value = u.repo;
  $('upToken').value = '';
  $('upToken').placeholder = u.hasToken ? 'Token cadastrado (deixe em branco para manter)' : 'deixe em branco se for público';
  $('upInfo').textContent = u.installed?.sha ? `Versão instalada: ${u.installed.sha.slice(0, 7)} · ${fmtDate(u.installed.date)}` : 'Versão instalada: pacote manual (zip)';
  return u;
}
async function saveUpdateSettings() {
  const body = { repo: $('upRepo').value.trim() };
  if ($('upToken').value.trim()) body.token = $('upToken').value.trim();
  await api('/api/update/settings', { method: 'PUT', body });
}
async function checkUpdate({ silent = false } = {}) {
  try {
    upState = await api('/api/update/check');
    $('updBadge').hidden = !upState.available;
    $('upApply').hidden = !upState.available;
    if (!silent) $('upInfo').textContent = upState.available
      ? `Versão nova disponível: ${upState.latest.short} · ${fmtDate(upState.latest.date)} — ${upState.latest.message}`
      : upState.tests === 'falhou' && upState.installed?.sha !== upState.latest.sha ? `Há uma versão nova (${upState.latest.short}), mas ela não passou nos testes automáticos. Ela não será instalada até ser corrigida.`
      : upState.tests === 'rodando' && upState.installed?.sha !== upState.latest.sha ? `Há uma versão nova (${upState.latest.short}) sendo testada agora. Procure de novo em alguns minutos.`
      : `Você já está na versão mais recente (${upState.latest.short}).`;
  } catch (e) {
    if (!silent) $('upInfo').textContent = '⚠ ' + e.message;
  }
}
$('upCheck').onclick = async () => { await saveUpdateSettings(); $('upInfo').textContent = 'Procurando…'; checkUpdate(); };
async function applyUpdate() {
  if (!confirm('Instalar a atualização agora? O telão fica alguns segundos sem resposta enquanto o sistema reabre.')) return;
  $('settings').close();
  $('updOverlay').hidden = false;
  try {
    const r = await api('/api/update/apply', { method: 'POST' });
    if (!r.restarting) {
      $('updOverlay').hidden = true;
      return alert('Atualização baixada. Feche a janela preta e abra o sistema de novo (npm start) para terminar.');
    }
    // espera o sistema reabrir e recarrega a página
    await new Promise((ok) => setTimeout(ok, 2500));
    for (let i = 0; i < 60; i++) {
      try { await fetch('/api/info', { cache: 'no-store' }); location.reload(); return; } catch { await new Promise((ok) => setTimeout(ok, 1000)); }
    }
    $('updOverlay').hidden = true;
    toast('O sistema demorou para voltar. Confira a janela preta.');
  } catch (e) {
    $('updOverlay').hidden = true;
    toast(e.message);
  }
}
$('upApply').onclick = applyUpdate;
$('updBadge').onclick = applyUpdate;
// telas abertas em outros computadores recarregam sozinhas depois da atualização
socket.on('updating', () => { $('updOverlay').hidden = false; setTimeout(function wait() { fetch('/api/info', { cache: 'no-store' }).then(() => location.reload(), () => setTimeout(wait, 1500)); }, 3000); });
$('stClose').onclick = () => $('settings').close();
$('stSave').onclick = async () => {
  const body = { model: $('stModel').value.trim() };
  if ($('stKey').value.trim()) body.key = $('stKey').value.trim();
  await api('/api/settings/ai', { method: 'PUT', body });
  await loadAi();
  $('settings').close();
  toast('Configurações salvas');
};
$('stTest').onclick = async () => {
  if ($('stKey').value.trim()) await api('/api/settings/ai', { method: 'PUT', body: { key: $('stKey').value.trim(), model: $('stModel').value.trim() } });
  $('stTestRes').textContent = 'Testando…';
  try {
    await api('/api/ai/test', { method: 'POST' });
    $('stTestRes').textContent = '✅ Conectado';
    await loadAi();
  } catch (e) {
    $('stTestRes').textContent = '❌ ' + e.message;
  }
};

$('edCancel').onclick = () => $('editor').close();
// Tirar destaque: limpa as marcações da letra (traduções e cabeçalho ficam) e não destaca mais sozinho
$('edNoKw').onclick = () => {
  const src = $('edSource').value.split('\n').map((l) => {
    if (/^\s*\|/.test(l) || /^\s*\[.*\]\s*$/.test(l) || /^\s*[\p{L} ]{2,20}:\s/u.test(l)) return l;
    return l.replace(/[*^~]/g, '').replace(/(^|\s)_([^_\n]+)_/g, '$1$2').replace(/\s+/g, ' ').trim();
  }).join('\n');
  edSet(setAutoKw(src, false), 'Destaque tirado: a letra fica toda igual (Desfazer volta)');
};
$('edStyle').onchange = () => edSet(setStyleHeader($('edSource').value, $('edStyle').value), $('edStyle').value === 'simples' ? 'Este louvor aparece simples, como a Bíblia' : $('edStyle').value ? 'Este louvor aparece com destaque' : 'Este louvor segue o padrão do culto');
$('edAutoKw').onchange = () => edSet(setAutoKw($('edSource').value, $('edAutoKw').checked), $('edAutoKw').checked ? 'Destaque automático ligado neste louvor' : 'Este louvor fica sem destaque (a não ser o que você marcar)');
$('edSave').onclick = async () => {
  let src0 = $('edSource').value;
  // tirou todo o destaque que tinha marcado: entende que é para ficar SEM destaque (não destaca sozinho de novo)
  if (edHadMarkup && !HAS_KW_MARKUP(src0) && !NO_AUTO_KW.test(src0)) { src0 = setAutoKw(src0, false); $('edSource').value = src0; toast('Destaque tirado: este louvor não vai destacar palavras sozinho (dá para religar em “Destaque automático”)'); }
  const body = { source: parseSong(src0).enStatus === 'auto' ? setEnStatus(src0, '') : src0, theme_id: $('edTheme').value };
  try {
    if (edId) await api('/api/songs/' + edId, { method: 'PUT', body });
    else {
      const { id } = await api('/api/songs', { method: 'POST', body });
      edId = id;
    }
    songCache.delete(edId);
    $('editor').close();
    toast('Louvor salvo');
    await loadSongs();
    if (service) await openService(service.id);
    if (selected?.item?.song_id === edId) { if (selected.libPreview) previewSong(edId); else selectItem(selected.item.id, { fresh: true }); }
  } catch (e) {
    toast(e.message);
  }
};
$('edDelete').onclick = async () => {
  if (!edId || !confirm('Excluir este louvor? Ele também sai dos cultos.')) return;
  await api('/api/songs/' + edId, { method: 'DELETE' });
  $('editor').close();
  toast('Louvor excluído');
  loadSongs();
  if (service) openService(service.id);
};
$('newSongBtn').onclick = () => openEditor(null);

// ---------------- Importação ----------------
let imFiles = [];
let imRows = [];
$('importBtn').onclick = () => {
  imFiles = [];
  $('imText').value = '';
  $('imUrl').value = '';
  $('imFileList').textContent = '';
  $('imStep1').hidden = false;
  $('imStep2').hidden = true;
  $('importer').showModal();
};
$('imClose').onclick = () => $('importer').close();
const setFiles = (files) => {
  imFiles = [...files];
  $('imFileList').textContent = imFiles.length ? `${imFiles.length} arquivo(s): ${imFiles.map((f) => f.name).join(', ')}` : '';
};
$('imFiles').onchange = (e) => setFiles(e.target.files);
$('drop').ondragover = (e) => { e.preventDefault(); $('drop').classList.add('over'); };
$('drop').ondragleave = () => $('drop').classList.remove('over');
$('drop').ondrop = (e) => { e.preventDefault(); $('drop').classList.remove('over'); setFiles(e.dataTransfer.files); };
$('imPreview').onclick = async () => {
  // link no campo de link, ou um link sozinho colado na caixa de texto: busca a página
  const pasted = $('imText').value.trim();
  if ($('imUrl').value.trim() && !pasted && !imFiles.length) return $('imUrlBtn').click();
  if (/^https?:\/\/\S+$/i.test(pasted) && !imFiles.length) { $('imUrl').value = pasted; $('imText').value = ''; return $('imUrlBtn').click(); }
  const fd = new FormData();
  if ($('imText').value.trim()) fd.append('text', $('imText').value);
  imFiles.forEach((f) => fd.append('files', f));
  if (!$('imText').value.trim() && !imFiles.length) return toast('Cole uma letra ou escolha arquivos');
  try {
    imRows = await api('/api/import/preview', { method: 'POST', body: fd });
  } catch (e) {
    return toast(e.message);
  }
  showImportRows();
};
$('imUrlBtn').onclick = async () => {
  const url = $('imUrl').value.trim();
  if (!url) return toast('Cole o link da página da letra');
  $('imUrlBtn').disabled = true;
  toast('Buscando a letra…');
  try {
    imRows = await api('/api/import/url', { method: 'POST', body: { url } });
    showImportRows();
    toast('Confira a letra antes de importar: dá para editar depois no editor');
  } catch (e) {
    toast(e.message);
  } finally {
    $('imUrlBtn').disabled = false;
  }
};
$('imUrl').onkeydown = (e) => e.key === 'Enter' && $('imUrlBtn').click();
function showImportRows() {
  $('imRows').innerHTML = imRows.map((r, i) => r.error
    ? `<tr><td>—</td><td colspan="4" class="err">${esc(r.error)}</td><td>${esc(r.from)}</td></tr>`
    : `<tr><td><select class="sel" data-i="${i}">
          <option value="create" ${r.action === 'create' ? 'selected' : ''}>Criar</option>
          ${r.duplicateId ? `<option value="replace">Substituir existente</option>` : ''}
          <option value="skip" ${r.action === 'skip' ? 'selected' : ''}>Pular</option></select></td>
        <td><b>${esc(r.title)}</b>${r.duplicateId ? '<div class="dup">Já existe na biblioteca</div>' : ''}</td>
        <td>${esc(r.artist || '—')}</td><td>${r.slides}</td><td>${r.hasEn ? '<span class="badge">EN</span>' : ''}</td><td class="muted small">${esc(r.from)}</td></tr>`).join('');
  $('imRows').querySelectorAll('select').forEach((s) => (s.onchange = () => { imRows[+s.dataset.i].action = s.value; summary(); }));
  $('imAll').value = 'new';
  summary();
  $('imStep1').hidden = true;
  $('imStep2').hidden = false;
}
function summary() {
  const n = (a) => imRows.filter((r) => r.action === a).length;
  $('imSummary').textContent = `${n('create')} novo(s) · ${n('replace')} substituição(ões) · ${n('skip')} pulado(s)`;
  const total = n('create') + n('replace');
  $('imCommit').textContent = total ? `Importar ${total} louvor${total > 1 ? 'es' : ''}` : 'Importar';
  $('imCommit').disabled = !total;
}
$('imAll').onchange = () => {
  const mode = $('imAll').value;
  imRows.forEach((r) => {
    if (r.error) return;
    if (mode === 'none') r.action = 'skip';
    else if (r.duplicateId) r.action = mode === 'replace' ? 'replace' : 'skip';
    else r.action = 'create';
  });
  $('imRows').querySelectorAll('select').forEach((s) => (s.value = imRows[+s.dataset.i].action));
  summary();
};
$('imBack').onclick = () => { $('imStep1').hidden = false; $('imStep2').hidden = true; };
$('imCommit').onclick = async () => {
  const btn = $('imCommit');
  btn.disabled = true; btn.textContent = 'Importando…';
  let r;
  try { r = await api('/api/import/commit', { method: 'POST', body: { items: imRows } }); }
  catch (e) { summary(); throw e; }
  $('importer').close();
  toast(`Importados: ${r.created} novo(s), ${r.replaced} substituído(s)`);
  songCache.clear();
  loadSongs();
};

// ---------------- Mídia ----------------
let mediaList = [];
async function loadMedia() {
  mediaList = (await api('/api/media')).filter((m) => m.type !== 'audio');
  return mediaList;
}
async function uploadMedia(files) {
  const fd = new FormData();
  [...files].forEach((f) => fd.append('files', f));
  toast('Enviando ' + files.length + ' arquivo(s)…');
  const r = await api('/api/media', { method: 'POST', body: fd });
  await loadMedia();
  toast('Arquivo(s) enviado(s)');
  return r.files;
}
async function renderMediaLib() {
  await loadMedia();
  $('mlGrid').innerHTML = mediaList.length
    ? mediaList.map((m) => `<div class="ml-item">${thumbImg(m, 'class="th"')}
        <div class="meta"><span title="${esc(m.name)}"><span class="badge">${m.type === 'video' ? 'Vídeo' : 'Imagem'}</span> ${esc(m.name)}</span><button class="btn sm danger" data-del="${esc(m.name)}">Excluir</button></div></div>`).join('')
    : '<div class="empty">Nenhuma mídia ainda. Envie vídeos ou imagens para usar como fundo e logos.</div>';
  fillThumbs($('mlGrid'));
}
$('mediaBtn').onclick = async () => { await renderMediaLib(); $('mediaLib').showModal(); };
$('mlClose').onclick = () => $('mediaLib').close();
$('mlUpload').onchange = async (e) => { if (e.target.files.length) { await uploadMedia(e.target.files); renderMediaLib(); } e.target.value = ''; };
$('mlGrid').onclick = async (e) => {
  const n = e.target.dataset.del;
  if (!n || !confirm('Excluir ' + n + '?')) return;
  await api('/api/media/' + encodeURIComponent(n), { method: 'DELETE' });
  renderMediaLib();
};
$('mlGrid').ondragover = (e) => { e.preventDefault(); $('mlGrid').classList.add('over'); };
$('mlGrid').ondragleave = () => $('mlGrid').classList.remove('over');
$('mlGrid').ondrop = async (e) => { e.preventDefault(); $('mlGrid').classList.remove('over'); await uploadMedia(e.dataTransfer.files); renderMediaLib(); };

// ---------------- Editor de tema ----------------
let teDraft = null;
let teStage = null;
let teSample = 0;
const TE_SAMPLES = [
  { lines: [{ pt: '^sem^ *VOCÊ*', en: 'Without You' }, { pt: '~não sei pra onde ir~', en: "I don't know where to go" }] },
  { lines: [{ pt: 'Santo és, Senhor', en: 'Holy are You, Lord' }, { pt: 'Digno de todo louvor', en: 'Worthy of all praise' }] },
  { kind: 'bible', name: 'João 3:16', ref: { pt: 'João 3:16', en: 'John 3:16' }, versions: { pt: 'BLIVRE', en: 'KJV' },
    lines: [{ pt: 'Porque Deus amou ao mundo de tal maneira, que deu o seu Filho unigênito; para que todo aquele que nele crê não pereça, mas tenha a vida eterna.', en: 'For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.' }] },
];
const getK = (o, k) => k.split('.').reduce((a, x) => a?.[x], o);
const setK = (o, k, v) => { const ks = k.split('.'); const last = ks.pop(); ks.reduce((a, x) => (a[x] ||= {}), o)[last] = v; };
const fillSelect = (sel, items, withNone) => { sel.innerHTML = (withNone ? `<option value="">${withNone}</option>` : '') + items.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(''); };

async function openThemeEditor(theme) {
  teDraft = JSON.parse(JSON.stringify(theme));
  const base = newCustomTheme();
  teDraft.bg = { ...base.bg, ...teDraft.bg };
  teDraft.text = { ...base.text, ...teDraft.text };
  teDraft.logo = { ...base.logo, ...teDraft.logo };
  teDraft.transition ||= base.transition;
  teDraft.clearLogo ??= false;
  teDraft.text = { ...(teDraft.text || {}) };
  teDraft.text.simple ??= false;
  await loadMedia();
  fillSelect($('teAnim'), THEMES.filter((t) => t.id !== 'simples').map((t) => [t.id, t.name]));
  fillSelect($('teKw'), FONTS.kw.map((f) => [f, f]));
  fillSelect($('teBody'), FONTS.body.map((f) => [f, f]));
  fillSelect($('teSerif'), FONTS.serif.map((f) => [f, f]));
  refreshMediaSelects();
  $('teName').value = teDraft.name || 'Novo tema';
  $('teDelete').hidden = !teDraft.id;
  document.querySelectorAll('#teForm [data-k]').forEach((el) => {
    const v = getK(teDraft, el.dataset.k);
    if (el.type === 'checkbox') el.checked = v !== false;
    else el.value = v ?? '';
  });
  if ($('themes').open) $('themes').close();
  $('themeEd').showModal();
  if (!teStage) teStage = createStage($('teStage'), { live: true });
  teStage.themeKey = null;
  applyTeAr();
  updateThemeForm();
}
// Formato da tela na prévia: o tema guarda o formato em que foi montado (padrão = o telão conectado)
const AR_NAMES = { 1.7778: '16:9', 1.6: '16:10', 1.3333: '4:3', 2.3704: '21:9', 3.5556: '32:9', 0.5625: 'Vertical 9:16', 1: 'Quadrado' };
function arName(r) { const k = Object.keys(AR_NAMES).find((k) => Math.abs(k - r) < 0.02); return k ? AR_NAMES[k] : r.toFixed(2).replace('.', ',') + ':1'; }
function applyTeAr() {
  const a = teDraft.ar || 'auto';
  const tel = +live?.aspect || 16 / 9;
  let r = a === 'auto' ? tel : a === 'custom' ? (+teDraft.arW || 1920) / (+teDraft.arH || 1080) : +a;
  if (!isFinite(r) || r <= 0) r = 16 / 9;
  r = Math.min(6, Math.max(0.3, r));
  $('teStage').style.setProperty('--te-ar', r);
  $('teStage').parentElement.style.setProperty('--te-ar', r);
  document.querySelectorAll('#teAr button').forEach((b) => b.classList.toggle('on', b.dataset.ar === a));
  $('teArCustom').hidden = a !== 'custom';
  if (a === 'custom') { $('teArW').value = teDraft.arW || 1920; $('teArH').value = teDraft.arH || 1080; }
  const w = Math.round(1080 * r);
  $('teArInfo').textContent = `Prévia em ${arName(r)} (${r >= 1 ? w + '×1080' : '1080×' + Math.round(1080 / r)})` + (a === 'auto' ? ' — formato detectado do telão.' : ` · telão conectado: ${arName(tel)}.`) + ' O formato fica salvo no tema.';
}
$('teAr').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  teDraft.ar = b.dataset.ar === 'auto' ? undefined : b.dataset.ar;
  applyTeAr();
};
$('teArW').oninput = $('teArH').oninput = () => { teDraft.arW = +$('teArW').value || 1920; teDraft.arH = +$('teArH').value || 1080; applyTeAr(); };
function refreshMediaSelects() {
  const type = teDraft.bg.type;
  fillSelect($('teMedia'), mediaList.filter((m) => m.type === (type === 'video' ? 'video' : 'image')).map((m) => [m.url, m.name]), type === 'video' ? '— escolha um vídeo —' : '— escolha uma imagem —');
  $('teMedia').value = teDraft.bg.media || '';
  fillSelect($('teLogo'), mediaList.filter((m) => m.type === 'image').map((m) => [m.url, m.name]), 'Sem logo');
  $('teLogo').value = teDraft.logo.media || '';
}
function updateThemeForm() {
  const type = teDraft.bg.type;
  document.querySelectorAll('#teBgType button').forEach((b) => b.classList.toggle('on', b.dataset.v === type));
  document.querySelectorAll('#teForm [data-show]').forEach((el) => (el.hidden = !el.dataset.show.split(' ').includes(type)));
  teDraft.bg.motion ??= 'none'; teDraft.bg.mcolor ??= '#ffffff'; teDraft.bg.speed ??= 100; teDraft.bg.mint ??= 60;
  if (!$('teMotion').options.length) $('teMotion').innerHTML = MOTIONS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
  $('teMotion').value = teDraft.bg.motion;
  document.querySelectorAll('#teForm [data-mo]').forEach((el) => { if (teDraft.bg.motion === 'none' || teDraft.bg.motion === 'zoom') el.hidden = true; else if (!el.dataset.show || el.dataset.show.split(' ').includes(type)) el.hidden = false; });
  document.querySelectorAll('#teForm [data-k]').forEach((i) => { const v = getK(teDraft, i.dataset.k); if (v == null) return; if (i.type === 'checkbox') i.checked = !!v; else if (document.activeElement !== i) i.value = v; });
  document.querySelectorAll('#teForm output').forEach((o) => {
    const v = getK(teDraft, o.dataset.o);
    o.textContent = ['text.size', 'text.kwSize', 'bg.dim', 'bg.speed', 'bg.mint'].includes(o.dataset.o) ? v + '%' : v + 'px';
  });
  document.querySelectorAll('#teSample button').forEach((b) => b.classList.toggle('on', +b.dataset.v === teSample));
  if (type === 'design') { teDraft.bg.layers ||= []; $('teDzInfo').textContent = teDraft.bg.layers.length ? teDraft.bg.layers.length + ' camada(s) · ajuste cores, mistura e movimento no Estúdio' : 'Ainda sem camadas: abra o Estúdio e escolha um modelo'; }
  teStage.setTheme('preview', { ...teDraft, name: $('teName').value });
  teStage.show(slideHTML(TE_SAMPLES[teSample], teSample === 0 ? 'pt' : 'pt-en', { style: teDraft?.text?.simple ? 'simples' : 'arte' }), { animate: false });
}
$('teForm').oninput = (e) => {
  const k = e.target.dataset.k;
  if (!k) return;
  let v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
  if (e.target.type === 'range') v = +v;
  setK(teDraft, k, v);
  updateThemeForm();
};
$('teBgType').onclick = (e) => {
  const v = e.target.dataset.v;
  if (!v) return;
  teDraft.bg.type = v;
  if ((v === 'image' || v === 'video') && !mediaList.some((m) => m.url === teDraft.bg.media && m.type === (v === 'video' ? 'video' : 'image'))) teDraft.bg.media = '';
  refreshMediaSelects();
  updateThemeForm();
};
$('teSample').onclick = (e) => { if (e.target.dataset.v) { teSample = +e.target.dataset.v; updateThemeForm(); } };
$('teUpload').onchange = async (e) => {
  if (!e.target.files.length) return;
  const [url] = await uploadMedia(e.target.files);
  e.target.value = '';
  const isVideo = /\.(mp4|webm|mov|m4v)$/i.test(decodeURIComponent(url));
  teDraft.bg.type = isVideo ? 'video' : 'image';
  teDraft.bg.media = url;
  refreshMediaSelects();
  updateThemeForm();
};
async function saveTheme(apply) {
  teDraft.name = $('teName').value.trim() || 'Tema';
  if ((teDraft.bg.type === 'image' || teDraft.bg.type === 'video') && !teDraft.bg.media) return toast('Escolha o arquivo do fundo ou troque o tipo de fundo');
  const { id } = await api('/api/themes', { method: 'POST', body: teDraft });
  teDraft.id = id;
  await loadThemes();
  if (apply) cmd({ type: 'theme', value: id });
  $('themeEd').close();
  toast(apply ? 'Tema salvo e aplicado no telão' : 'Tema salvo');
}
$('teSave').onclick = () => saveTheme(false);
$('teApply').onclick = () => saveTheme(true);
$('teCancel').onclick = () => $('themeEd').close();
$('teDelete').onclick = async () => {
  if (!teDraft.id || !confirm('Excluir o tema "' + teDraft.name + '"?')) return;
  await api('/api/themes/' + encodeURIComponent(teDraft.id), { method: 'DELETE' });
  await loadThemes();
  $('themeEd').close();
  toast('Tema excluído');
};
$('themeEd').addEventListener('close', () => teStage?.el.querySelectorAll('video').forEach((v) => v.pause()));

// ---------------- Bíblia ----------------
let versions = [];
const verName = (code) => versions.find((v) => v.code === code)?.name || code;
async function loadVersions() {
  versions = await api('/api/bible/versions');
  const opts = versions.map((v) => [v.code, `${v.code} · ${v.name}`]);
  // tradução (embaixo do versículo): só versões em inglês
  const en = versions.filter((v) => /^en/i.test(v.lang || '')).map((v) => [v.code, `${v.code} · ${v.name}`]);
  fillSelect($('bibleMain'), opts);
  fillSelect($('bibleSecond'), en, 'Nenhuma');
  for (const id of ['bibleMain', 'bibleSecond']) $(id).insertAdjacentHTML('beforeend', '<option disabled>──────────</option><option value="__more">＋ Baixar mais versões…</option>');
  if (live) { $('bibleMain').value = live.bibleMain; $('bibleSecond').value = live.bibleSecond || ''; }
  $('biVersions').innerHTML = versions.map((v) => `<div class="ver-row"><span><b>${esc(v.code)}</b> · ${esc(v.name)} <span class="muted small">(${v.verses} versículos)</span></span><button class="btn sm danger" data-delv="${esc(v.code)}">Remover</button></div>`).join('');
}

async function showBibleChapter(book, chapter, verse, item = null) {
  const main = $('bibleMain').value || live?.bibleMain;
  const second = $('bibleSecond').value;
  const [a, b] = await Promise.all([
    api(`/api/bible/chapter?v=${encodeURIComponent(main)}&book=${book}&chapter=${chapter}`),
    second ? api(`/api/bible/chapter?v=${encodeURIComponent(second)}&book=${book}&chapter=${chapter}`) : { verses: [] },
  ]);
  const en = new Map(b.verses.map((v) => [v.verse, v.text]));
  const slides = a.verses.map((v, index) => ({ index, verse: v.verse, lines: [{ pt: v.text, en: en.get(v.verse) || '' }] }));
  selected = { item, bible: { book, chapter }, slides, mode: live?.mode, focusVerse: verse };
  document.querySelectorAll('.item').forEach((el) => el.classList.toggle('sel', item && +el.dataset.id === item.id));
  renderSlides();
}
function renderBibleSlides() {
  const { book, chapter } = selected.bible;
  $('selTitle').textContent = `${refText(book, chapter)} · ${verName($('bibleMain').value)}${$('bibleSecond').value ? ' + ' + $('bibleSecond').value : ''}`;
  $('slideGrid').innerHTML = selected.slides.map((s) => `<div class="slide" data-i="${s.index}" data-v="${s.verse}">
      <div class="tag"><span>Versículo ${s.verse}</span><span class="num">${s.index + 1}</span></div>
      <div class="pt">${esc(s.lines[0].pt)}</div>${s.lines[0].en ? `<div class="en">${esc(s.lines[0].en)}</div>` : ''}</div>`).join('')
    || '<div class="empty">Capítulo não encontrado nesta versão</div>';
  markLiveSlide(false);
  const f = selected.focusVerse && document.querySelector(`.slide[data-v="${selected.focusVerse}"]`);
  if (f) { f.scrollIntoView({ block: 'center' }); f.style.outline = '2px dashed var(--accent2)'; }
}
$('addBibleBtn').onclick = async () => {
  if (!selected?.bible || !service) return;
  const { book, chapter } = selected.bible;
  const verse = selected.focusVerse || (live?.kind === 'bible' && live.bible?.book === book && live.bible?.chapter === chapter ? live.slide?.verse : 1) || 1;
  await api(`/api/services/${service.id}/items`, { method: 'POST', body: { kind: 'bible', title: refText(book, chapter, verse), text: JSON.stringify({ book, chapter, verse }) } });
  await openService(service.id);
  toast('Leitura adicionada ao culto');
};

// Importar versão
// Baixar versões da internet (catálogo do projeto thiagobodruk/bible)
const FREE_BIBLES = new Set(['pt_tb', 'en_kjv', 'en_asv', 'en_bbe', 'en_darby', 'en_dra', 'en_gnv', 'en_web', 'en_webu', 'en_webbe', 'en_webus', 'en_wmb', 'en_wmbbe', 'en_ylt98', 'en_bsb', 'en_mbsb', 'en_lsv', 'en_fbv', 'en_engrv', 'en_kjvcpb', 'en_wbms', 'en_t4t', 'en_jub', 'es_rv1909', 'es_rvr1909']);
let bcCat = [];
let bcLang = 'pt';
const bcCode = (id) => id.split('_')[1].toUpperCase().slice(0, 16);
async function renderCatalog() {
  if (!bcCat.length) { try { bcCat = await api('/api/bible/catalog'); } catch { bcCat = []; } }
  const have = new Set(versions.map((v) => v.code));
  const q = $('bcQ').value.trim().toLowerCase();
  const list = bcCat.filter((b) => b.lang === bcLang && (!q || (b.name + ' ' + b.id).toLowerCase().includes(q)));
  $('bcList').innerHTML = list.map((b) => {
    const inst = have.has(bcCode(b.id));
    return `<div class="bc-row"><div><b>${esc(b.name)}</b> <span class="muted small">${bcCode(b.id)}</span>${FREE_BIBLES.has(b.id) ? ' <span class="pd">livre</span>' : ''}</div>
      ${inst ? '<span class="bc-ok">✓ instalada</span>' : `<button class="btn sm" data-dl="${esc(b.id)}">Baixar</button>`}</div>`;
  }).join('') || '<div class="empty">Nenhuma versão encontrada</div>';
}
$('bcQ').oninput = renderCatalog;
$('bcLang').onclick = (e) => { const b = e.target.closest('[data-l]'); if (!b) return; bcLang = b.dataset.l; $('bcLang').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); renderCatalog(); };
$('bcList').onclick = async (e) => {
  const b = e.target.closest('[data-dl]');
  if (!b) return;
  const item = bcCat.find((x) => x.id === b.dataset.dl);
  if (!FREE_BIBLES.has(item.id) && !confirm(`“${item.name}” tem direitos autorais da editora.\n\nSó instale se a igreja tiver permissão para projetar essa versão. Continuar?`)) return;
  b.disabled = true; b.textContent = 'Baixando…';
  try {
    const r = await api('/api/bible/download', { method: 'POST', body: { id: item.id } });
    toast(`${item.name}: ${r.verses} versículos instalados`);
    await loadVersions();
    renderCatalog();
  } catch (err) { toast(err.message || 'Não consegui baixar'); b.disabled = false; b.textContent = 'Baixar'; }
};
$('bibleImportBtn').onclick = async () => { await loadVersions(); renderCatalog(); $('bibleImp').showModal(); };
$('biCancel').onclick = () => $('bibleImp').close();
$('biVersions').onclick = async (e) => {
  const c = e.target.dataset.delv;
  if (!c || !confirm('Remover a versão ' + c + '?')) return;
  await api('/api/bible/versions/' + encodeURIComponent(c), { method: 'DELETE' });
  loadVersions();
};
$('biSave').onclick = async () => {
  const f = $('biFile').files[0];
  if (!f) return toast('Escolha o arquivo');
  const fd = new FormData();
  fd.append('file', f);
  fd.append('code', $('biCode').value);
  fd.append('name', $('biName').value);
  fd.append('lang', $('biLang').value);
  toast('Importando… pode levar alguns segundos');
  try {
    const r = await api('/api/bible/import', { method: 'POST', body: fd });
    toast(`${r.code}: ${r.verses} versículos importados`);
    await loadVersions();
  } catch (err) { toast(err.message); }
};

// ---------------- Início ----------------
loadSongs();
loadServices();
loadThemes();
loadVersions();
loadAi();
setTimeout(() => checkUpdate({ silent: true }), 4000);
// procura de novo sozinho a cada 10 minutos e quando você volta para a janela (no máximo 1 vez a cada 2 min)
let lastUpCheck = Date.now();
const upTick = () => { if (Date.now() - lastUpCheck < 120000) return; lastUpCheck = Date.now(); checkUpdate({ silent: true }); };
setInterval(() => { lastUpCheck = 0; upTick(); }, 10 * 60000);
addEventListener('focus', upTick);
initOrganize({ api, cmd, toast, esc, socket, getService: () => service, openService, loadServices, getLive: () => live, renderItems: () => service && renderItems(), BLOCK_COLORS });
initExtras({ api, cmd, toast, esc, socket, getService: () => service, openService, getLive: () => live });
MEDIA = initMedia({ api, cmd, toast, esc, socket, getService: () => service, openService, getLive: () => live, selectItem: (id) => selectItem(id) });
initBibleView({ api, cmd, toast, esc, getLive: () => live, getService: () => service, openService, loadVersions, onState: (fn) => socket.on('state', fn), itemBadge: (it) => (MEDIA ? MEDIA.badge(it) : ''), openItem: (id) => { goView('inicio'); selectItem(id); } });
// "×" para apagar a busca de uma vez (biblioteca, mídia e Bíblia)
for (const id of ['search', 'mediaSearch', 'bvQ']) {
  const inp = $(id);
  if (!inp) continue;
  const wrap = document.createElement('div');
  wrap.className = 'q-wrap';
  const cs = getComputedStyle(inp);
  wrap.style.margin = cs.margin;
  inp.style.margin = '0';
  inp.parentNode.insertBefore(wrap, inp);
  wrap.appendChild(inp);
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'q-x';
  x.title = 'Apagar a busca (Esc)';
  x.setAttribute('aria-label', 'Apagar a busca');
  x.textContent = '×';
  wrap.appendChild(x);
  const sync = () => wrap.classList.toggle('has', !!inp.value);
  inp.addEventListener('input', sync);
  x.onclick = () => { inp.value = ''; inp.dispatchEvent(new Event('input', { bubbles: true })); sync(); inp.focus(); };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Escape' && inp.value) { e.preventDefault(); e.stopPropagation(); x.click(); } });
  setInterval(sync, 700); // também quando o valor muda por código (busca automática, ajuda)
  sync();
}
// Recolher as colunas (como a barra lateral do Claude): mais espaço para a prévia e os trechos
{
  const RAIL = [
    ['louvores', 'Louvores', '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>'],
    ['biblia', 'Bíblia', '<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M12 6v7M9 9h6"/>'],
    ['cartazes', 'Cartazes', '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6"/>'],
    ['midia', 'Mídia', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/>'],
    ['apresentacoes', 'Slides', '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>'],
    ['avisos', 'Avisos', '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M16 9a4 4 0 0 1 0 6"/>'],
  ];
  $('rightRail').innerHTML = RAIL.map(([k, t, svg]) => `<button data-rail="${k}" title="${t}"><svg viewBox="0 0 24 24">${svg}</svg><span>${t}</span></button>`).join('');
  const apply = () => {
    let st = {};
    try { st = JSON.parse(localStorage.getItem('cols') || '{}'); } catch {}
    document.body.classList.toggle('left-min', !!st.left);
    document.body.classList.toggle('right-min', !!st.right);
    $('rightRail').hidden = !st.right;
    // o botão fica no fim das abas (aberta) ou no topo da coluna de ícones (recolhida)
    if (st.right) $('rightRail').prepend($('rightTg')); else $('library').prepend($('rightTg'));
    $('leftTg').title = st.left ? 'Abrir a Projeção' : 'Recolher a Projeção (fica só a lista de ícones)';
    $('rightTg').title = st.right ? 'Abrir a biblioteca' : 'Recolher a biblioteca (Louvores, Bíblia, Mídia…)';
    $('rightRail').querySelectorAll('[data-rail]').forEach((b) => b.classList.toggle('on', $('srcTabs').querySelector(`[data-src="${b.dataset.rail}"]`)?.classList.contains('on')));
  };
  const flip = (side, val) => {
    let st = {};
    try { st = JSON.parse(localStorage.getItem('cols') || '{}'); } catch {}
    st[side] = val ?? !st[side];
    try { localStorage.setItem('cols', JSON.stringify(st)); } catch {}
    apply();
    dispatchEvent(new Event('resize'));
  };
  $('leftTg').onclick = () => flip('left');
  $('rightTg').onclick = () => flip('right');
  $('rightRail').onclick = (e) => {
    const b = e.target.closest('[data-rail]');
    if (!b) return;
    flip('right', false);
    $('srcTabs').querySelector(`[data-src="${b.dataset.rail}"]`)?.click();
  };
  // coluna recolhida: clicar num ícone da Projeção funciona igual; dois cliques no título reabrem
  document.querySelector('.left-col').addEventListener('dblclick', (e) => { if (document.body.classList.contains('left-min') && e.target.closest('.col-title')) flip('left', false); });
  // Ctrl+Shift+← / → recolhe/abre as colunas
  document.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || !e.shiftKey || e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); flip('left'); }
    if (e.key === 'ArrowRight') { e.preventDefault(); flip('right'); }
  });
  apply();
}
initQr({ api, cmd, toast, getService: () => service, openService });
initWidgets({ cmd, toast, esc, socket, api, getService: () => service, openService });
const ADDF = initAddFiles({ api, toast, esc, socket, getService: () => service, openService, askText });
const STUDIO = initStudio({ api, cmd, toast, esc, getLive: () => live, loadThemes, openThemeEditor: (t) => openThemeEditor(t) });
initScreens({ api, toast, esc, socket, getLive: () => live, openStudio: (t) => STUDIO.openStudio(t) });
$('newDesignBtn').onclick = () => { $('themes').close(); STUDIO.openStudio(); };
$('teDzOpen').onclick = () => STUDIO.openStudio({ ...teDraft, name: $('teName').value }, { onDone: (layers, ar) => { teDraft.bg.layers = layers; if (ar) teDraft.ar = ar; teStage.themeKey = null; updateThemeForm(); } });
initHelp();

// Barra de cima sempre inteira: se não couber, vai escondendo os textos (ícones continuam, com dica ao passar o mouse)
{ const top = document.querySelector('.top'); let busy = false;
  const fit = () => { busy = true;
    for (let l = 0; l <= 6; l++) { top.dataset.fit = l; if (top.scrollWidth <= top.clientWidth + 1) break; }
    requestAnimationFrame(() => { busy = false; }); };
  let raf = 0; const later = () => { if (busy) return; cancelAnimationFrame(raf); raf = requestAnimationFrame(fit); };
  new ResizeObserver(later).observe(top);
  new MutationObserver((ms) => { if (ms.some((m) => m.target !== top)) later(); }).observe(top, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class'] });
  document.fonts?.ready.then(later); fit(); }

// botão da faixa "Telão congelado": solta (ou sai do ensaio) de qualquer tela
document.getElementById('fzRelease').onclick = () => {
  if (document.getElementById('frozenStrip').classList.contains('reh')) cmd({ type: 'rehearsal', value: false });
  cmd({ type: 'freeze', value: false });
};

// ganhador do sorteio do culto: atualiza a lista e avisa
socket.on('draw-winner', (w) => {
  setTimeout(() => toast(`Ganhador${w.prize ? ' (' + w.prize + ')' : ''}: ${w.winner}`), 5200);
  if (selected?.draw && selected.item.id === w.itemId) setTimeout(() => selectItem(w.itemId), 600);
});
